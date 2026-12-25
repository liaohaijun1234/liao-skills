/**
 * 从 QQ 邮箱抓取发票
 * 支持三种来源：
 *   1. 直接 PDF 附件
 *   2. ZIP/RAR 压缩包附件
 *   3. 邮件正文中的下载链接
 */

const Imap = require('imap');
const { simpleParser } = require('mailparser');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const cheerio = require('cheerio');
const decompress = require('decompress');
const decompressUnzip = require('decompress-unzip');

// 发件人白名单
const ALLOWED_SENDERS = [
  '12306@rails.com.cn',
  'noreply@didi.cn',
  'fapiao@didi.global',
  'fapiao@didi.com',
];

// 搜索关键词
const SEARCH_KEYWORDS = [
  '发票',
  '火车票',
  '铁路',
  '12306',
  '电子客票',
  '滴滴',
  '打车',
  '网约车',
];

// 解析月份参数为 IMAP 搜索日期范围
// 用 SINCE 当月1日 AND BEFORE 下月1日 覆盖当月整天（含最后一天）
// ⚠ IMAP BEFORE 是"严格早于当天"且只精确到日: BEFORE <当月最后一天> 会漏掉最后一天,
//   必须用 BEFORE <下月1日> (2026-07 实测: BEFORE 06-30 返回 0, BEFORE 07-01 返回目标月全部邮件)
function parseMonth(monthStr) {
  const [year, month] = monthStr.split('-').map(Number);
  const sinceDate = new Date(year, month - 1, 1);  // 当月1日
  const beforeDate = new Date(year, month, 1);     // 下月1日
  return { sinceDate, beforeDate, year, month };
}

// 连接 IMAP
function connectImap(config) {
  return new Promise((resolve, reject) => {
    const imap = new Imap({
      user: config.email,
      password: config.password,
      host: 'imap.qq.com',
      port: 993,
      tls: true,
      // 校验 QQ 邮箱 IMAP 证书(正规 CA 签发, 无需禁用; rejectUnauthorized:false 会放行中间人)
      tlsOptions: { rejectUnauthorized: true },
      connTimeout: 60000,
      authTimeout: 30000,
    });

    imap.once('ready', () => resolve(imap));
    imap.once('error', reject);
    imap.connect();
  });
}

// 搜索邮件: IMAP 端按月过滤 (SINCE 当月1日 AND BEFORE 下月1日)
async function searchEmails(imap, { sinceDate, beforeDate }) {
  return new Promise((resolve, reject) => {
    imap.openBox('INBOX', true, (err) => {
      if (err) return reject(err);

      const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      console.log(`    搜索范围: SINCE ${fmt(sinceDate)} AND BEFORE ${fmt(beforeDate)}`);

      imap.search([['SINCE', sinceDate], ['BEFORE', beforeDate]], (err, uids) => {
        if (err) return reject(err);
        resolve(uids);
      });
    });
  });
}

// 获取邮件内容
async function fetchEmail(imap, uid) {
  return new Promise((resolve, reject) => {
    const fetch = imap.fetch(uid, { bodies: '', struct: true });

    fetch.on('message', (msg) => {
      msg.on('body', (stream) => {
        simpleParser(stream, (err, parsed) => {
          if (err) return reject(err);
          resolve(parsed);
        });
      });
    });

    fetch.once('error', reject);
  });
}

// 保存附件
async function saveAttachment(attachment, outputDir, prefix = '') {
  // 确保目录存在
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  const filename = prefix + attachment.filename;
  const filePath = path.join(outputDir, filename);
  fs.writeFileSync(filePath, attachment.content);
  return filePath;
}

// 提取邮件正文中的下载链接
function extractDownloadLinks(html) {
  if (!html) return [];

  const $ = cheerio.load(html);
  const links = [];

  // 查找包含发票下载关键词的链接
  $('a').each((i, el) => {
    const text = $(el).text().trim();
    const href = $(el).attr('href');

    if (href && /(下载|发票|电子发票|PDF)/i.test(text)) {
      links.push({
        text,
        href: href.startsWith('http') ? href : null,
      });
    }
  });

  // 正则匹配 PDF 链接
  const pdfRegex = /https?:\/\/[^"'<>\s]+\.pdf/gi;
  const matches = html.match(pdfRegex) || [];
  matches.forEach(m => {
    if (!links.some(l => l.href === m)) {
      links.push({ text: 'PDF_LINK', href: m });
    }
  });

  return links.filter(l => l.href).map(l => l.href);
}

// 从链接下载 PDF
async function downloadPdfFromLink(url, outputDir, prefix = '') {
  try {
    // 确保输出目录存在
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    const response = await axios({
      url,
      method: 'GET',
      responseType: 'arraybuffer',
      timeout: 30000,
    });

    // 检查是否为 PDF
    const contentType = response.headers['content-type'] || '';
    if (contentType.includes('pdf') || url.endsWith('.pdf')) {
      let filename = prefix + 'download_' + path.basename(url) || `${prefix}invoice_${Date.now()}.pdf`;
      if (!filename.toLowerCase().endsWith('.pdf')) {
        filename = filename + '.pdf';
      }
      const filePath = path.join(outputDir, filename);
      fs.writeFileSync(filePath, response.data);
      return filePath;
    }
  } catch (e) {
    console.log(`    下载失败: ${url} - ${e.message}`);
  }
  return null;
}

// 从压缩包中提取 PDF
async function extractPdfFromArchive(archivePath, outputDir) {
  const pdfFiles = [];
  try {
    // 确保输出目录存在
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    const files = await decompress(archivePath, outputDir, {
      plugins: [decompressUnzip()],
    });

    for (const file of files) {
      if (file.path.toLowerCase().endsWith('.pdf')) {
        const targetPath = path.join(outputDir, path.basename(file.path));
        fs.writeFileSync(targetPath, file.data);
        pdfFiles.push(targetPath);
      }
    }
  } catch (e) {
    console.log(`    解压失败: ${e.message}`);
  }
  return pdfFiles;
}

// 检查邮件是否包含发票相关关键词
function isInvoiceEmail(email) {
  const subject = (email.subject || '').toLowerCase();
  return SEARCH_KEYWORDS.some(keyword =>
    subject.includes(keyword.toLowerCase())
  );
}

// 主入口
async function fetchEmails(config) {
  const { email, password, month, outputDir } = config;
  const monthInfo = parseMonth(month);

  console.log(`  连接邮箱: ${email}`);
  const imap = await connectImap({ email, password });

  console.log(`  搜索 ${month} 的发票邮件...`);
  const uids = await searchEmails(imap, monthInfo);
  console.log(`  找到 ${uids.length} 封目标月邮件，正在筛选发票...`);

  const allFiles = [];
  let processed = 0;
  let matchedByMonth = 0;

  for (let i = 0; i < uids.length; i++) {
    const uid = uids[i];

    try {
      const email = await fetchEmail(imap, uid);

      // 关键词过滤：只处理发票相关邮件
      if (!isInvoiceEmail(email)) {
        continue;
      }

      // 时区兜底: IMAP 端已按 SINCE/BEFORE 过滤目标月, 此处再校验一次邮件日期(防 IMAP 时区偏差)
      const emailDate = email.date;
      if (emailDate) {
        const emailMonth = emailDate.getFullYear() + '-' + String(emailDate.getMonth() + 1).padStart(2, '0');
        if (emailMonth !== month) {
          continue; // 跳过非目标月份邮件
        }
        matchedByMonth++;
      }

      processed++;
      console.log(`  [${processed}] ${email.subject || '(无主题)'}`);
      const prefix = `mail_${uid}_`;
      // 记录邮件来源（发件人），作为下游分类的最强信号
      const sender = (email.from && email.from.text) ? email.from.text : '';
      const subject = email.subject || '';
      const makeItem = (p) => ({ path: p, sender, subject });

      // 处理附件
      if (email.attachments && email.attachments.length > 0) {
        for (const att of email.attachments) {
          const ext = path.extname(att.filename).toLowerCase();

          if (ext === '.pdf') {
            // 直接 PDF 附件
            const savedPath = await saveAttachment(att, outputDir, prefix);
            allFiles.push(makeItem(savedPath));
            console.log(`    ✓ 保存 PDF: ${att.filename}`);
          } else if (ext === '.zip' || ext === '.rar' || ext === '.7z') {
            // 压缩包附件
            const archivePath = await saveAttachment(att, outputDir, prefix);
            console.log(`    解压压缩包: ${att.filename}`);
            const pdfs = await extractPdfFromArchive(archivePath, outputDir);
            allFiles.push(...pdfs.map(makeItem));
            console.log(`      提取 ${pdfs.length} 个 PDF`);
            // 删除压缩包
            fs.unlinkSync(archivePath);
          }
        }
      }

      // 处理正文中的下载链接
      if (email.html) {
        const links = extractDownloadLinks(email.html);
        if (links.length > 0) {
          console.log(`    找到 ${links.length} 个下载链接`);
          for (let j = 0; j < links.length; j++) {
            const link = links[j];
            const pdfPath = await downloadPdfFromLink(link, outputDir, `${prefix}link${j}_`);
            if (pdfPath) {
              allFiles.push(makeItem(pdfPath));
              console.log(`      ✓ 下载 PDF`);
            }
          }
        }
      }
    } catch (e) {
      console.log(`    ✗ 处理失败: ${e.message}`);
    }
  }

  imap.end();
  return allFiles;
}

module.exports = {
  fetchEmails,
  extractDownloadLinks,
  downloadPdfFromLink,
  extractPdfFromArchive,
};
