/**
 * 滴滴发票 PDF 解析
 */

const path = require('path');

// 标准化日期格式
function normalizeDate(dateStr) {
  const match = dateStr.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
  if (match) {
    const [, y, m, d] = match;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return dateStr;
  }
  return dateStr;
}

// 从文件名提取月份
function extractMonthFromFilename(filePath) {
  const filename = path.basename(filePath);
  const match = filename.match(/(\d{4})年(\d{1,2})月/);
  if (match) {
    const [, y, m] = match;
    return `${y}-${m.padStart(2, '0')}`;
  }
  return null;
}

// 提取开票日期 (仅从 PDF 文本; 文件名只有月份, 不能用来编造具体日期)
function extractInvoiceDate(text) {
  const patterns = [
    /开票日期[：:]\s*(\d{4}年\d{1,2}月\d{1,2}日)/,
    /开票日期\D*(\d{4}-\d{2}-\d{2})/,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      return normalizeDate(match[1]);
    }
  }
  return null;
}

// 提取发票号码
function extractInvoiceNo(text) {
  const patterns = [
    /发票号码[：:]\s*(\d{8,20})/,
    /No[：:]\s*(\d{8,20})/,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      return match[1];
    }
  }
  return null;
}

// 提取金额
function extractAmounts(text) {
  let totalAmount = null;
  let taxAmount = null;
  let withoutTaxAmount = null;

  // 价税合计 - 支持 ¥ 在前面或后面
  const totalPatterns = [
    /(?:价税合计|小写|合计)[^\d¥￥]*[¥￥]?\s*(\d+\.?\d*)/, // ¥ 在前面或没有
    /(?:价税合计|小写|合计)[^\d¥￥]*(\d+\.?\d*)\s*[¥￥]?/, // ¥ 在后面
  ];

  for (const pattern of totalPatterns) {
    const match = text.match(pattern);
    if (match) {
      totalAmount = parseFloat(match[1]);
      break;
    }
  }

  // 税额: 滴滴普票"合计"行格式为 <金额>¥<税额>¥ (税额是列头, 与数值不同行且中间夹单价, 不能用"税额后取数")
  // 合计行示例(数字为编造的示例值): "合    计100.00¥3.00¥" -> 税额 3.00 (100.00×3%)
  const taxPatterns = [
    /合\s*计\s*[¥￥]?\s*\d+\.?\d*\s*[¥￥]\s*(\d+\.?\d*)/,  // 合计行: 金额¥税额¥
    /税\s*额[^\d¥￥]*[¥￥]\s*(\d+\.?\d*)/,                  // 兜底: 税额标签 + ¥
  ];

  for (const pattern of taxPatterns) {
    const match = text.match(pattern);
    if (match) {
      taxAmount = parseFloat(match[1]);
      break;
    }
  }

  // 不含税金额 (仅匹配"不含税"/"金额"标签; 去掉与价税合计撞的"合计"兜底)
  const withoutTaxPatterns = [
    /(?:不含税|金额)[^\d¥￥]*[¥￥]?\s*(\d+\.?\d*)/,
  ];

  for (const pattern of withoutTaxPatterns) {
    const match = text.match(pattern);
    if (match) {
      withoutTaxAmount = parseFloat(match[1]);
      break;
    }
  }

  // 如果某些字段没有提取到，用其他方式推导
  if (totalAmount && taxAmount && !withoutTaxAmount) {
    withoutTaxAmount = Math.round((totalAmount - taxAmount) * 100) / 100;
  }

  if (totalAmount && withoutTaxAmount && !taxAmount) {
    taxAmount = Math.round((totalAmount - withoutTaxAmount) * 100) / 100;
  }

  return {
    totalAmount,
    taxAmount,
    withoutTaxAmount,
  };
}

// 解析单个滴滴发票 PDF
function parseDidiPdf(classifiedFile) {
  const { path: filePath, text } = classifiedFile;

  const invoiceDate = extractInvoiceDate(text);
  const invoiceNo = extractInvoiceNo(text);
  const amounts = extractAmounts(text);
  // 月份: 优先用开票日期; 文本提取失败时用文件名月份(仅月份, 不编造日期)
  const filenameMonth = extractMonthFromFilename(filePath);
  const invoiceMonth = invoiceDate ? invoiceDate.substring(0, 7) : filenameMonth;

  return {
    type: 'didi',
    sourcePath: filePath,
    invoiceDate,
    invoiceMonth,
    invoiceNo,
    totalAmount: amounts.totalAmount,
    taxAmount: amounts.taxAmount,
    withoutTaxAmount: amounts.withoutTaxAmount,
  };
}

// 批量解析
async function parseAllDidi(classifiedFiles) {
  return classifiedFiles.map(file => parseDidiPdf(file));
}

module.exports = {
  parseDidiPdf,
  parseAllDidi,
  extractInvoiceDate,
  extractAmounts,
};
