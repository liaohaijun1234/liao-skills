/**
 * 发票分类
 * 判断 PDF 是火车票、滴滴打车，还是其他类型
 */

const fs = require('fs');
const path = require('path');
const pdfParse = require('pdf-parse');

// 火车票关键词
const TRAIN_KEYWORDS = [
  '铁路',
  '中国铁路',
  '12306',
  '火车票',
  '乘车',
  '车站',
  '二等座',
  '一等座',
  '商务座',
  '硬座',
  '硬卧',
  '软卧',
  '高铁',
  '动车',
];

// 滴滴打车关键词
const DIDI_KEYWORDS = [
  '滴滴',
  '滴滴出行',
  'DiDi',
  '嘀嘀',
  '网约车',
  '北京嘀嘀无限',
  '小桔科技',
];

// 提取 PDF 文本
async function extractText(pdfPath) {
  try {
    const dataBuffer = fs.readFileSync(pdfPath);
    const data = await pdfParse(dataBuffer);
    return data.text;
  } catch (e) {
    console.log(`    解析失败: ${pdfPath}`);
    return '';
  }
}

// 判断类型
function classifyText(text, filePath = '', sender = '') {
  const filename = path.basename(filePath).toLowerCase();
  const from = (sender || '').toLowerCase();

  // 1. 先排除非发票文件：行程单 / 行程报销单（滴滴随发票附带的明细单，无独立税额，不进报销）
  if (filename.includes('行程报销单') || filename.includes('行程单')) {
    return 'other';
  }

  // 2. 邮件来源强信号（最可靠，不依赖 PDF 文本提取——图片型 PDF 也能正确分类）
  if (from.includes('12306') || from.includes('rails.com')) {
    return 'train';
  }
  if (from.includes('didi')) {
    return 'didi';
  }

  // 3. 文件名判断
  if (filename.includes('火车票') || filename.includes('train')) {
    return 'train';
  }
  if (filename.includes('滴滴') || filename.includes('didi') || filename.includes('打车')) {
    return 'didi';
  }

  // 4. 文本内容评分（兜底，本地模式或来源未知时）
  let trainScore = TRAIN_KEYWORDS.filter(k =>
    text.includes(k)
  ).length;

  // 火车票的特殊标识：12306、车次格式、金额格式
  if (/12306/.test(text)) trainScore += 3;
  if (/\bG\d{3,4}\b/.test(text)) trainScore += 2; // Gxxx 车次
  if (/\b\d+\.\d{2}\b/.test(text)) trainScore += 1; // 金额

  const didiScore = DIDI_KEYWORDS.filter(k =>
    text.includes(k)
  ).length;

  if (trainScore > didiScore && trainScore >= 1) {
    return 'train';
  }
  if (didiScore > trainScore && didiScore >= 1) {
    return 'didi';
  }

  // 5. 文本提取失败的疑似发票（图片型 PDF 等，来源未知）-> unclear，不静默丢弃，待人工核对
  if (text.trim().length < 50) {
    return 'unclear';
  }

  return 'other';
}

// 分类单个文件
async function classifyFile(item) {
  // 兼容路径字符串或 {path, sender, subject} 对象
  const filePath = typeof item === 'string' ? item : item.path;
  const sender = typeof item === 'string' ? '' : (item.sender || '');
  const subject = typeof item === 'string' ? '' : (item.subject || '');
  const text = await extractText(filePath);
  const type = classifyText(text, filePath, sender);
  return {
    path: filePath,
    type,
    text: (type === 'train' || type === 'didi') ? text : null, // 只保留有用文本
    sender,
    subject,
  };
}

// 批量分类
async function classifyAll(items) {
  const result = {
    train: [],
    didi: [],
    other: [],
    unclear: [],
  };

  for (const item of items) {
    const classified = await classifyFile(item);
    if (classified.type === 'train') {
      result.train.push(classified);
    } else if (classified.type === 'didi') {
      result.didi.push(classified);
    } else if (classified.type === 'unclear') {
      result.unclear.push(classified);
    } else {
      result.other.push(classified.path);
    }
  }

  return result;
}

module.exports = {
  classifyFile,
  classifyAll,
  extractText,
};
