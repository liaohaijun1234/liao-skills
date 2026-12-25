/**
 * 填充 Excel 报销模板
 *
 * 闭环行程规则：
 * 1. 必须是沈阳 <-> 北京的往返闭环
 * 2. 两张车票必须在同一月份
 * 3. 未闭环车票不予报销
 * 4. 出差天数 = 返回日期 - 出发日期 + 1
 * 5. 出差补助 = 出差天数 × 120 - 30
 */

const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { prepareReimbursementTrainData } = require('./round-trip');

// 日期转 Excel 序列号
function dateToExcelSerial(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return '';
  // 统一用本地日期构造, 避免 UTC 字符串(new Date('2026-05-31'))与本地基准混用
  // 导致负时区(UTC-X)下序列号差1天(中国 UTC+8 恰好 floor 掉不出错, 但移到海外会错)
  const date = new Date(y, m - 1, d);
  const base = new Date(1899, 11, 30); // Excel 1900 基准
  return Math.round((date - base) / (1000 * 60 * 60 * 24));
}

// 查找模板文件
function findTemplate(templatePath) {
  // 1. 用户显式指定 (TEMPLATE_PATH)
  if (templatePath && fs.existsSync(templatePath)) {
    return templatePath;
  }

  // 2. skill 自带模板 (assets/templates/)
  const builtIn = path.join(__dirname, '../assets/templates/差旅报销费用模板.xlsx');
  if (fs.existsSync(builtIn)) {
    return builtIn;
  }

  // 3. 兜底: assets/templates/ 下任意 xlsx
  const innerDir = path.join(__dirname, '../assets/templates');
  if (fs.existsSync(innerDir)) {
    const xlsxFiles = fs.readdirSync(innerDir).filter(f => f.endsWith('.xlsx'));
    if (xlsxFiles.length > 0) {
      return path.join(innerDir, xlsxFiles[0]);
    }
  }

  return null;
}

// 校验模板结构
function validateTemplate(workbook) {
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) {
    return { valid: false, reason: '找不到工作表' };
  }

  // 检查 B2 单元格是否为 "火车票费用"
  const b2 = sheet['B2'];
  if (!b2 || !b2.v || !b2.v.toString().includes('火车票费用')) {
    return { valid: false, reason: 'B2 不是 "火车票费用"，模板结构可能已改变' };
  }

  // 检查 B3 单元格是否为 "出发时间"
  const b3 = sheet['B3'];
  if (!b3 || !b3.v || !b3.v.toString().includes('出发时间')) {
    return { valid: false, reason: 'B3 不是 "出发时间"，模板结构可能已改变' };
  }

  return { valid: true };
}

// 填充火车票数据（只填充闭环行程的车票）
function fillTrainData(sheet, trips, startRow = 4) {
  const MAX_TRIPS = 2; // 模板火车票区第4-7行 = 4行 = 最多2次往返(每次占2行)
  const tripsToFill = trips.slice(0, MAX_TRIPS);
  if (trips.length > MAX_TRIPS) {
    console.log(`  ⚠ 模板仅支持 ${MAX_TRIPS} 次往返(第4-7行)，本月有 ${trips.length} 次，超出部分未写入报销单(已归档/计税，需手工补录):`);
    trips.slice(MAX_TRIPS).forEach((t, i) => {
      console.log(`    - 第${MAX_TRIPS + i + 1}次: ${t.departDate} -> ${t.returnDate}, ¥${t.totalTrainFee}`);
    });
  }

  // 先清空火车票区域（第4-7行）的旧数据
  for (let row = 4; row <= 7; row++) {
    ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'K'].forEach(col => {
      delete sheet[`${col}${row}`];
    });
  }

  // 每次闭环行程占2行（去程 + 返程）
  let currentRow = startRow;

  tripsToFill.forEach(trip => {
    // 去程：沈阳 -> 北京
    if (trip.goTicket) {
      sheet[`B${currentRow}`] = { t: 'n', v: dateToExcelSerial(trip.goTicket.departDate), z: 'yyyy-mm-dd' };
      sheet[`C${currentRow}`] = { t: 's', v: trip.goTicket.departStation || '沈阳' };
      sheet[`D${currentRow}`] = { t: 'n', v: dateToExcelSerial(trip.goTicket.arriveDate), z: 'yyyy-mm-dd' };
      sheet[`E${currentRow}`] = { t: 's', v: trip.goTicket.arriveStation || '北京' };
      sheet[`F${currentRow}`] = { t: 'n', v: 1 };
      sheet[`G${currentRow}`] = { t: 's', v: '火车' };
      sheet[`H${currentRow}`] = { t: 'n', v: trip.goTicket.price || 0 };
      currentRow++;
    }

    // 返程：北京 -> 沈阳
    if (trip.returnTicket) {
      sheet[`B${currentRow}`] = { t: 'n', v: dateToExcelSerial(trip.returnTicket.departDate), z: 'yyyy-mm-dd' };
      sheet[`C${currentRow}`] = { t: 's', v: trip.returnTicket.departStation || '北京' };
      sheet[`D${currentRow}`] = { t: 'n', v: dateToExcelSerial(trip.returnTicket.arriveDate), z: 'yyyy-mm-dd' };
      sheet[`E${currentRow}`] = { t: 's', v: trip.returnTicket.arriveStation || '沈阳' };
      sheet[`F${currentRow}`] = { t: 'n', v: 1 };
      sheet[`G${currentRow}`] = { t: 's', v: '火车' };
      sheet[`H${currentRow}`] = { t: 'n', v: trip.returnTicket.price || 0 };

      // 在去程行填写出差天数和补助
      const firstRowOfTrip = currentRow - 1;
      sheet[`I${firstRowOfTrip}`] = { t: 'n', v: trip.days }; // 出差天数
      sheet[`K${firstRowOfTrip}`] = { t: 'n', v: trip.allowance }; // 补助金额
      currentRow++;
    }
  });

  return tripsToFill.length * 2; // 返回实际填充的行数
}

// 填充滴滴打车数据
function fillDidiData(sheet, didiData, startRow = 14) {
  // 先清空打车区域（第14-15行）的旧数据
  for (let row = 14; row <= 15; row++) {
    delete sheet[`B${row}`];
    delete sheet[`C${row}`];
  }

  // 模板打车区仅 2 行(第14-15行)
  const maxRows = 2;
  const data = didiData.slice(0, maxRows);
  if (didiData.length > maxRows) {
    console.log(`  ⚠ 模板打车区仅 ${maxRows} 行(第14-15行)，本月有 ${didiData.length} 张滴滴发票，超出部分未写入报销单(已归档/计税，需手工补录):`);
    didiData.slice(maxRows).forEach((d, i) => {
      console.log(`    - 第${maxRows + i + 1}张: ${d.invoiceDate || '?'} ¥${d.totalAmount || 0}`);
    });
  }

  data.forEach((item, index) => {
    const row = startRow + index;

    // B 列：费用日期
    if (item.invoiceDate) {
      sheet[`B${row}`] = { t: 'n', v: dateToExcelSerial(item.invoiceDate), z: 'yyyy-mm-dd' };
    }

    // C 列：费用金额
    if (item.totalAmount) {
      sheet[`C${row}`] = { t: 'n', v: item.totalAmount };
    }
  });
}

// 重算模板公式单元格的缓存值
// SheetJS 社区版写文件不重算公式, 缓存值会停在模板示例数据上(如 M8=2960)。
// 这里按模板已知公式结构手动重算, 让缓存值=实际值:
//   M{row} = K{row} + H{row}  (火车票每行小计: 补助 + 票价)
//   M8 = M4+M5+M6+M7         (火车票区合计)
//   E9 = M8                   (报销总额)
//   M14 = C14, M15 = C15      (打车小计)
// 公式保留(Excel 打开仍可编辑重算), 仅修正缓存值。
function recalcFormulas(sheet) {
  const num = (k) => {
    const c = sheet[k];
    return c && typeof c.v === 'number' ? c.v : 0;
  };

  // 火车票区每行小计 M4-M7
  for (const row of [4, 5, 6, 7]) {
    const h = num(`H${row}`);  // 票价
    const k = num(`K${row}`);  // 补助
    const m = h + k;
    if (sheet[`M${row}`] || h || k) {
      sheet[`M${row}`] = { t: 'n', v: Math.round(m * 100) / 100, f: `K${row}+H${row}` };
    }
  }

  // 火车票区合计 M8 = M4+M5+M6+M7
  const m8 = [4, 5, 6, 7].reduce((s, r) => s + num(`M${r}`), 0);
  sheet['M8'] = { t: 'n', v: Math.round(m8 * 100) / 100, f: 'M4+M5+M6+M7' };

  // 报销总额 E9 = M8
  sheet['E9'] = { t: 'n', v: Math.round(m8 * 100) / 100, f: 'M8' };

  // 打车小计 M14=C14, M15=C15
  for (const row of [14, 15]) {
    const c = num(`C${row}`);
    if (sheet[`M${row}`] || c) {
      sheet[`M${row}`] = { t: 'n', v: Math.round(c * 100) / 100, f: `C${row}` };
    }
  }
}

// 主函数
async function fillTemplate(trainData, didiData, options) {
  const { templatePath, outputDir, month } = options;

  // 1. 检测闭环行程
  const { trips, unclosedTickets, reimbursableTickets, totalAllowance } =
    prepareReimbursementTrainData(trainData);

  // 2. 输出闭环行程信息
  console.log(`  检测到 ${trips.length} 次闭环行程`);
  trips.forEach((trip, i) => {
    console.log(`    行程 ${i + 1}: ${trip.departDate} -> ${trip.returnDate}, ${trip.days}天, 补助 ¥${trip.allowance}`);
  });

  if (unclosedTickets.length > 0) {
    console.log(`  ⚠ ${unclosedTickets.length} 张车票未闭环，不予报销:`);
    unclosedTickets.forEach(t => {
      console.log(`    - ${t.date || t.departDate} ${t.departStation} -> ${t.arriveStation}`);
    });
  }

  // 查找模板
  const actualTemplatePath = findTemplate(templatePath);
  if (!actualTemplatePath) {
    throw new Error('找不到 Excel 报销模板，请检查 templatePath 配置');
  }

  console.log(`  使用模板: ${actualTemplatePath}`);

  // 读取模板
  const workbook = XLSX.readFile(actualTemplatePath);

  // 校验模板
  const validation = validateTemplate(workbook);
  if (!validation.valid) {
    throw new Error(`模板校验失败: ${validation.reason}`);
  }

  const sheet = workbook.Sheets[workbook.SheetNames[0]];

  // 填充数据（只填充闭环行程）
  fillTrainData(sheet, trips);
  fillDidiData(sheet, didiData);

  // 重算模板公式缓存值(修 SheetJS 不重算导致 M列/报销总额 残留模板示例值的问题)
  recalcFormulas(sheet);

  // 生成输出文件名（带时间戳避免文件锁定问题）
  const [y, m] = month.split('-');
  const timestamp = Date.now().toString().slice(-6);
  const outputFileName = `${y}年${m}月差旅报销费用_${timestamp}.xlsx`;
  const outputPath = path.join(outputDir, outputFileName);

  // 保存文件
  XLSX.writeFile(workbook, outputPath);

  // 计算总报销金额
  const totalTrainFee = trips.reduce((sum, trip) => sum + trip.totalTrainFee, 0);
  const totalDidiFee = didiData.reduce((sum, d) => sum + (d.totalAmount || 0), 0);
  const totalReimbursement = totalTrainFee + totalAllowance + totalDidiFee;

  console.log(`  报销汇总: 火车票 ¥${totalTrainFee} + 补助 ¥${totalAllowance} + 打车 ¥${totalDidiFee} = ¥${totalReimbursement}`);

  return {
    path: outputPath,
    trips,
    unclosedTickets,
    totalTrainFee,
    totalAllowance,
    totalDidiFee,
    totalReimbursement,
  };
}

module.exports = {
  fillTemplate,
  validateTemplate,
  fillTrainData,
  fillDidiData,
  findTemplate,
  dateToExcelSerial,
};
