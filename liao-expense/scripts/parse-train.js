/**
 * 火车票 PDF 解析
 */

const path = require('path');

// 标准化日期格式：2026-05-06
function normalizeDate(dateStr) {
  // 匹配 2026年05月06日 或 2026年5月6日
  const match = dateStr.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
  if (match) {
    const [, y, m, d] = match;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  // 已经是 YYYY-MM-DD 格式
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return dateStr;
  }

  return dateStr;
}

// 从文件名提取日期
function extractDateFromFilename(filePath) {
  const filename = path.basename(filePath);
  // 匹配：火车票2026年01月01日.pdf（示例文件名）
  const match = filename.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
  if (match) {
    const [, y, m, d] = match;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  return null;
}

// 提取日期（出发/乘车日期，从文件名或 YYYYMMDD 格式）
function extractDate(text, filePath) {
  // 先从文件名提取（最可靠）
  const fromFilename = extractDateFromFilename(filePath);
  if (fromFilename) {
    return fromFilename;
  }

  // 从文本提取 YYYYMMDD 格式（第一个有效日期是出发日期）
  const datePattern = /\D(\d{4})(\d{2})(\d{2})\D/g;
  const dates = [];
  let match;
  while ((match = datePattern.exec(text)) !== null) {
    const year = parseInt(match[1], 10);
    if (year >= 2020 && year <= 2030) {
      dates.push(`${match[1]}-${match[2]}-${match[3]}`);
    }
  }

  // 第一个日期是出发日期
  if (dates.length >= 1) {
    return dates[0];
  }

  return null;
}

// 提取开票日期（第二个 YYYYMMDD 格式的日期）
function extractInvoiceDate(text) {
  // 找出所有 YYYYMMDD 格式的日期，且年份在合理范围内（2020-2030）
  const datePattern = /\D(\d{4})(\d{2})(\d{2})\D/g;
  const dates = [];
  let match;
  while ((match = datePattern.exec(text)) !== null) {
    const year = parseInt(match[1], 10);
    if (year >= 2020 && year <= 2030) {
      dates.push(`${match[1]}-${match[2]}-${match[3]}`);
    }
  }

  // 第二个日期是开票日期
  if (dates.length >= 2) {
    if (dates.length > 2) {
      // 位置法假设"第2个日期=开票日期"; 出现>2个日期时该假设可能不成立, 需人工核对
      console.log(`    ⚠ 火车票解析到 ${dates.length} 个日期 ${dates.join(', ')}，取第2个作为开票日期(位置法)，请人工核对`);
    }
    return dates[1];
  }

  // 如果只有一个日期，返回它（通常出发日期和开票日期接近）
  if (dates.length === 1) {
    return dates[0];
  }

  return null;
}

// 提取金额
function extractPrice(text, filePath) {
  // 从文件名提取：火车票2026年01月01日_100元.pdf 这种格式（示例文件名）
  const filename = path.basename(filePath);
  const filenameMatch = filename.match(/_(\d+(\.\d{1,2})?)元/);
  if (filenameMatch) {
    return parseFloat(filenameMatch[1]);
  }

  // 从文本提取
  const patterns = [
    /[:：]\s*(\d+\.\d{2})/, // 匹配 :100.00
    /[¥￥]\s*(\d+\.?\d*)/,
    /(\d+\.?\d*)\s*元/,
    /票价\D*(\d+\.?\d*)/,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      return parseFloat(match[1]);
    }
  }
  return null;
}

// 提取车次
function extractTrainNo(text) {
  // G123, D456, C789, Z101, T202, K303
  const match = text.match(/\b([GDCZTK]\d{1,5})\b/);
  return match ? match[1] : null;
}

// 提取车站
function extractStations(text) {
  // 城市英文映射
  const cityMap = {
    'Shenyang': '沈阳',
    'Beijingchaoyang': '北京',
    'Beijing': '北京',
    'Shanghai': '上海',
    'Guangzhou': '广州',
    'Shenzhen': '深圳',
  };

  // 先尝试从英文城市名提取
  const cityPattern = /\n([A-Z][a-z]+)\n/g;
  const cities = [];
  let match;
  while ((match = cityPattern.exec(text)) !== null) {
    cities.push(match[1]);
  }

  if (cities.length >= 2) {
    return {
      departStation: cityMap[cities[0]] || cities[0],
      arriveStation: cityMap[cities[1]] || cities[1],
    };
  }

  // 如果没有英文，尝试从中文提取
  const commonStations = [
    '北京', '北京西', '北京南', '北京东', '北京北',
    '上海', '上海虹桥', '上海南', '上海站',
    '沈阳', '沈阳北', '沈阳南',
  ];

  const stationPattern = /([一-龥]{2,4}(?:站|西|东|南|北|虹桥)?)/g;
  const matches = text.match(stationPattern) || [];

  const stations = matches.filter(m =>
    commonStations.some(s => m.includes(s) || s.includes(m))
  );

  const uniqueStations = [...new Set(stations)];

  return {
    departStation: uniqueStations[0] || null,
    arriveStation: uniqueStations[1] || uniqueStations[0] || null,
  };
}

// 提取座位等级
function extractSeatClass(text) {
  const classes = ['二等座', '一等座', '商务座', '硬座', '硬卧', '软卧', '无座', '动卧'];
  for (const cls of classes) {
    if (text.includes(cls)) {
      return cls;
    }
  }
  return null;
}

// 计算可抵扣进项税
function calculateTax(price) {
  if (!price) return 0;
  // 火车票抵扣 9%：票价 ÷ 1.09 × 0.09
  return Math.round(price / 1.09 * 0.09 * 100) / 100;
}

// 解析单个火车票 PDF
function parseTrainPdf(classifiedFile) {
  const { path: filePath, text } = classifiedFile;

  const date = extractDate(text, filePath);
  const invoiceDate = extractInvoiceDate(text);
  const price = extractPrice(text, filePath);
  const trainNo = extractTrainNo(text);
  const stations = extractStations(text);
  const seatClass = extractSeatClass(text);
  const taxAmount = calculateTax(price);

  return {
    type: 'train',
    sourcePath: filePath,
    date,
    departDate: date,
    arriveDate: date, // 火车票当天到达
    invoiceDate,      // 开票日期（用于判断同月份闭环）
    departStation: stations.departStation,
    arriveStation: stations.arriveStation,
    trainNo,
    seatClass,
    price,
    taxAmount,
    passengerName: null, // 可选，暂不提取
  };
}

// 批量解析
async function parseAllTrain(classifiedFiles) {
  return Promise.all(classifiedFiles.map(file => parseTrainPdfWithFallback(file)));
}

/**
 * 解析单个火车票：PDF 文本提取优先；新版数电票（图片型 PDF，无文本层）提取失败时
 * 回退解析同目录的 OFD 兄弟文件（12306 压缩包内附带，XBRL 字段完整）。
 * 归档仍用 PDF（sourcePath 保持 PDF 路径），OFD 只作为数据来源。
 */
async function parseTrainPdfWithFallback(classifiedFile) {
  const result = parseTrainPdf(classifiedFile);

  // 关键字段缺失视为 PDF 解析失败（图片型数电票文本层只有零星符号）
  const parseFailed = !result.price || !result.departStation || !result.date;
  if (!parseFailed) return result;

  const { findOfdForPdf, parseOfdTrain } = require('./parse-ofd');
  const ofdPath = findOfdForPdf(classifiedFile.path);
  if (!ofdPath) return result;

  let ofdResult = null;
  try {
    ofdResult = await parseOfdTrain(ofdPath);
  } catch (e) {
    console.log(`    ⚠ OFD 解析失败(${path.basename(ofdPath)}): ${e.message}`);
    return result;
  }
  if (!ofdResult) return result;

  console.log(
    `    ↻ 图片型 PDF 无文本层，已从 OFD 提取: ${ofdResult.trainNo} ` +
    `${ofdResult.departStation}→${ofdResult.arriveStation} ¥${ofdResult.price.toFixed(2)}`
  );
  return { ...ofdResult, sourcePath: classifiedFile.path };
}

module.exports = {
  parseTrainPdf,
  parseTrainPdfWithFallback,
  parseAllTrain,
  calculateTax,
  extractDate,
  extractPrice,
  extractStations,
};
