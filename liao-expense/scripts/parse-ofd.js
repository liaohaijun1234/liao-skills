/**
 * 解析 12306 新版数电票（电子发票·铁路电子客票）的 OFD 附件
 *
 * 背景：2026 年起 12306 推送的数电票 PDF 为图片型（无文本层），parse-train 的
 * 文本提取全部落空。但 12306 邮件压缩包内同时附带 OFD 原始文件（zip 容器），
 * 其中 Doc_0/Attachs/rai_issuer_*.xml 是财政部 XBRL 结构化数据，字段完整且
 * 比 PDF 文本提取更可靠。本模块负责解包 OFD 并提取字段。
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const decompress = require('decompress');
const decompressUnzip = require('decompress-unzip');

// 从 XBRL 中提取单个 rai: 字段
function pickXbrl(xml, tag) {
  const m = xml.match(new RegExp(`<rai:${tag}[^>]*>([^<]*)</rai:${tag}>`));
  return m ? m[1].trim() : null;
}

// 解析 OFD 内的 XBRL，返回结构化字段（解析失败返回 null）
async function extractOfdFields(ofdPath) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'liao-ofd-'));
  try {
    const files = await decompress(ofdPath, tmpDir, { plugins: [decompressUnzip()] });
    const xbrlFile = files.find(f => /rai_issuer.*\.xml$/i.test(f.path));
    if (!xbrlFile) return null;

    const xml = xbrlFile.data.toString('utf8');
    return {
      typeOfVoucher: pickXbrl(xml, 'TypeOfVoucher'),
      ticketNumber: pickXbrl(xml, 'ElectronicInvoiceRailwayETicketNumber'),
      invoiceDate: pickXbrl(xml, 'DateOfIssue'),
      typeOfBusiness: pickXbrl(xml, 'TypeOfBusiness'), // 售 / 退
      departStation: pickXbrl(xml, 'DepartureStation'),
      arriveStation: pickXbrl(xml, 'DestinationStation'),
      trainNo: pickXbrl(xml, 'TrainNumber'),
      travelDate: pickXbrl(xml, 'TravelDate'),
      departTime: pickXbrl(xml, 'DepartureTime'),
      seatClass: pickXbrl(xml, 'SeatLevel'),
      fare: pickXbrl(xml, 'Fare'),
    };
  } finally {
    // 清理临时目录（best-effort）
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
  }
}

/**
 * 将 OFD 解析为火车票数据对象（与 parse-train.js 的 parseTrainPdf 输出同构）
 * 仅处理铁路电子客票的「售」票；退票返回 null 交由上层走原有兜底（待人工）。
 */
async function parseOfdTrain(ofdPath) {
  const f = await extractOfdFields(ofdPath);
  if (!f) return null;

  if (!f.typeOfVoucher || !f.typeOfVoucher.includes('铁路电子客票')) return null;
  if (f.typeOfBusiness && f.typeOfBusiness !== '售') return null;

  const fare = f.fare ? parseFloat(f.fare) : null;
  if (!fare || !f.travelDate || !f.departStation || !f.arriveStation) return null;

  // 与 parse-train.js 一致的进项税算法（延迟 require 避免循环依赖）
  const { calculateTax } = require('./parse-train');

  return {
    type: 'train',
    sourcePath: ofdPath,
    date: f.travelDate,
    departDate: f.travelDate,
    arriveDate: f.travelDate, // 火车票当天到达
    invoiceDate: f.invoiceDate, // 开票日期（用于判断同月份闭环）
    departStation: f.departStation,
    arriveStation: f.arriveStation,
    trainNo: f.trainNo,
    seatClass: f.seatClass,
    price: fare,
    taxAmount: calculateTax(fare),
    passengerName: null,
    ofdTicketNumber: f.ticketNumber, // 数电票发票号，供去重与追溯
  };
}

/**
 * 为图片型 PDF 寻找同目录的 OFD 兄弟文件：
 * 1. 同名 .ofd（如 26219153885002400649.pdf ↔ 26219153885002400649.ofd）
 * 2. PDF 文件名中的 20 位发票号对应 <发票号>.ofd（如 mail_165_2611...pdf ↔ 2611...ofd）
 */
function findOfdForPdf(pdfPath) {
  const dir = path.dirname(pdfPath);
  const base = path.basename(pdfPath, path.extname(pdfPath));

  const sameName = path.join(dir, base + '.ofd');
  if (fs.existsSync(sameName)) return sameName;

  const m = base.match(/(\d{20})/);
  if (m) {
    const byNumber = path.join(dir, m[1] + '.ofd');
    if (fs.existsSync(byNumber)) return byNumber;
  }

  return null;
}

module.exports = {
  parseOfdTrain,
  findOfdForPdf,
  extractOfdFields,
};
