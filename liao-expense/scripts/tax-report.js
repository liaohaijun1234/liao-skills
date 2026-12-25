/**
 * 生成进项税抵扣明细 CSV 报告
 */

const fs = require('fs');
const path = require('path');

// 生成 CSV 内容
function generateCsv(invoiceDataList) {
  const headers = [
    '日期',
    '类型',
    '票据号码',
    '总金额',
    '可抵扣税额',
    '不含税金额',
    '归档文件名',
  ];

  const rows = invoiceDataList.map(item => {
    if (item.type === 'train') {
      return [
        item.date || '',
        '火车票',
        // 数电票发票号唯一且可用于对账，优先于车次号（老版 PDF 无发票号）
        item.ofdTicketNumber || item.trainNo || '',
        item.price ? item.price.toFixed(2) : '',
        item.taxAmount ? item.taxAmount.toFixed(2) : '',
        item.price ? (item.price - item.taxAmount).toFixed(2) : '',
        item.archiveFileName || '',
      ];
    } else if (item.type === 'didi') {
      return [
        item.invoiceDate || '',
        '滴滴打车',
        item.invoiceNo || '',
        item.totalAmount ? item.totalAmount.toFixed(2) : '',
        item.taxAmount ? item.taxAmount.toFixed(2) : '',
        item.withoutTaxAmount ? item.withoutTaxAmount.toFixed(2) : '',
        item.archiveFileName || '',
      ];
    }
    return [];
  });

  // 汇总行
  const totalRow = [
    '合计',
    '',
    '',
    invoiceDataList.reduce((sum, i) => sum + (i.price || i.totalAmount || 0), 0).toFixed(2),
    invoiceDataList.reduce((sum, i) => sum + (i.taxAmount || 0), 0).toFixed(2),
    invoiceDataList.reduce((sum, i) => {
      if (i.type === 'train') {
        return sum + (i.price ? (i.price - (i.taxAmount || 0)) : 0);
      } else {
        return sum + (i.withoutTaxAmount || 0);
      }
    }, 0).toFixed(2),
    '',
  ];

  const allRows = [headers, ...rows, totalRow];

  // CSV 格式化：加引号，处理中文
  return allRows
    .map(row => row.map(cell => `"${cell}"`).join(','))
    .join('\n');
}

// 主函数
async function generateTaxReport(invoiceDataList, options) {
  const { outputDir, month } = options;

  const csvContent = generateCsv(invoiceDataList);
  const outputPath = path.join(outputDir, `${month}进项税抵扣明细.csv`);

  // 添加 BOM 让 Excel 正确识别 UTF-8
  const BOM = '﻿';
  fs.writeFileSync(outputPath, BOM + csvContent, 'utf8');

  return outputPath;
}

module.exports = {
  generateTaxReport,
  generateCsv,
};
