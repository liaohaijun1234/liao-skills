/**
 * 闭环行程检测与报销计算
 *
 * 规则：
 * 1. 必须是沈阳 <-> 北京的往返闭环行程
 * 2. 两张车票的**开票日期**必须在同一月份（出发日期可以跨月）
 * 3. 没有闭环的车票不予报销
 * 4. 出差天数 = 返回日期 - 出发日期 + 1（按乘车日期计算）
 * 5. 出差补助 = 出差天数 × 120 - 30
 */

// 标准化车站名称
function normalizeStation(station) {
  if (!station) return '';
  const s = station.replace(/站$/, '');
  if (s.includes('沈阳')) return '沈阳';
  if (s.includes('北京')) return '北京';
  return s;
}

// 检测闭环行程
function detectRoundTrips(trainTickets) {
  const trips = [];
  const usedTickets = new Set();

  // 按开票日期排序（优先）；开票日期相同时按出发日期排序，保证去程（出发早）在返程前
  const sortedTickets = [...trainTickets].sort((a, b) => {
    const dateA = a.invoiceDate || a.departDate;
    const dateB = b.invoiceDate || b.departDate;
    const primary = new Date(dateA) - new Date(dateB);
    if (primary !== 0) return primary;
    // 开票日期相同（如同天开票的往返票）：按出发日期排，去程在前，配对才不会错过
    const depA = a.departDate || a.date;
    const depB = b.departDate || b.date;
    return new Date(depA) - new Date(depB);
  });

  for (let i = 0; i < sortedTickets.length; i++) {
    if (usedTickets.has(i)) continue;

    const goTicket = sortedTickets[i];
    const goStation = normalizeStation(goTicket.departStation);
    // 使用开票日期判断月份
    const goMonth = goTicket.invoiceDate
      ? goTicket.invoiceDate.substring(0, 7)
      : goTicket.departDate
        ? goTicket.departDate.substring(0, 7)
        : null;

    // 沈阳 -> 北京 作为去程
    if (goStation === '沈阳') {
      // 寻找后续的北京 -> 沈阳作为返程
      for (let j = i + 1; j < sortedTickets.length; j++) {
        if (usedTickets.has(j)) continue;

        const returnTicket = sortedTickets[j];
        const returnStation = normalizeStation(returnTicket.departStation);
        // 使用开票日期判断月份
        const returnMonth = returnTicket.invoiceDate
          ? returnTicket.invoiceDate.substring(0, 7)
          : returnTicket.departDate
            ? returnTicket.departDate.substring(0, 7)
            : null;

        // 北京出发 且 开票月份相同
        if (returnStation === '北京' && goMonth === returnMonth) {
          // 找到闭环行程
          usedTickets.add(i);
          usedTickets.add(j);

          // 出差天数按乘车日期计算
          const departDate = goTicket.departDate;
          const arriveDate = returnTicket.departDate;

          // 计算出差天数
          const days = Math.round(
            (new Date(arriveDate) - new Date(departDate)) / (1000 * 60 * 60 * 24) + 1
          );

          // 计算出差补助
          const allowance = days * 120 - 30;

          trips.push({
            goTicket,
            returnTicket,
            departDate,
            returnDate: arriveDate,
            days,
            allowance,
            month: goMonth,
            totalTrainFee: goTicket.price + returnTicket.price,
          });
          break;
        }
      }
    }
  }

  // 找出未闭环的车票（不予报销）
  const unclosedTickets = sortedTickets.filter((_, i) => !usedTickets.has(i));

  return {
    trips,
    unclosedTickets,
  };
}

// 为报销准备火车票数据（只保留闭环行程的车票）
function prepareReimbursementTrainData(trainTickets) {
  const { trips, unclosedTickets } = detectRoundTrips(trainTickets);

  // 展开所有闭环行程中的车票
  const reimbursableTickets = [];
  trips.forEach(trip => {
    reimbursableTickets.push(trip.goTicket);
    reimbursableTickets.push(trip.returnTicket);
  });

  // 计算总补助金额（每次闭环行程的补助）
  const totalAllowance = trips.reduce((sum, trip) => sum + trip.allowance, 0);

  return {
    reimbursableTickets,
    unclosedTickets,
    trips,
    totalAllowance,
  };
}

module.exports = {
  detectRoundTrips,
  prepareReimbursementTrainData,
  normalizeStation,
};
