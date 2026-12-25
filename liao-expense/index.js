/**
 * 差旅报销自动化 Skill 主入口
 *
 * 按月份分组处理：
 *   - 抓取指定月份的发票
 *   - 按开票日期分组
 *   - 每个月一个独立文件夹
 *   - 不跨月计算费用
 *
 * 用法：
 *   node index.js --month 2026-06
 *   node index.js --month 2026-05 --month 2026-06
 *   node index.js --from 2026-01 --to 2026-06
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');

// 配置
const config = {
  // 邮箱凭证只从环境变量读取，绝不硬编码；缺失则跳过抓取、改用本地发票目录
  email: process.env.QQ_EMAIL || '',
  imapPassword: process.env.QQ_IMAP_PASSWORD || '',
  outputBaseDir: process.env.OUTPUT_DIR || './outputs',
  // 模板路径优先用 TEMPLATE_PATH；留空则由 fill-template.js 的 findTemplate 搜索
  templatePath: process.env.TEMPLATE_PATH || '',
  months: [], // 处理的月份列表
};

// 确保目录存在
function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

// 按月份分组发票数据
function groupByMonth(invoiceDataList) {
  const groups = {};

  for (const item of invoiceDataList) {
    let month = null;

    if (item.type === 'train') {
      // 火车票：从开票日期提取月份（关键：使用开票日期，不是出发日期）
      if (item.invoiceDate) {
        month = item.invoiceDate.substring(0, 7); // YYYY-MM
      } else if (item.date) {
        //  fallback：如果没有开票日期，使用出发日期
        month = item.date.substring(0, 7);
      }
    } else if (item.type === 'didi') {
      // 滴滴发票：使用开票月份
      month = item.invoiceMonth;
    }

    if (!month) {
      month = 'unknown-month';
    }

    if (!groups[month]) {
      groups[month] = { train: [], didi: [] };
    }

    if (item.type === 'train') {
      groups[month].train.push(item);
    } else if (item.type === 'didi') {
      groups[month].didi.push(item);
    }
  }

  return groups;
}

// 处理单个月份
async function processMonth(month, trainData, didiData, templatePath) {
  const [y, m] = month.split('-');
  const monthDirName = `${y}年${m}月`;
  const monthDir = path.join(config.outputBaseDir, monthDirName);

  console.log(`\n【处理 ${monthDirName}】`);

  // 创建月份目录
  ensureDir(monthDir);
  ensureDir(path.join(monthDir, '发票PDF'));
  ensureDir(path.join(monthDir, '报销单'));

  // 步骤 1: 重命名归档发票（闭环车票 + 未闭环车票 + 滴滴全部归档；未闭环车票留底供人工处理）
  console.log('  归档发票 PDF...');
  const { prepareReimbursementTrainData } = require('./scripts/round-trip');
  const { reimbursableTickets, unclosedTickets } = prepareReimbursementTrainData(trainData);

  // 归档：可报销闭环车票 + 未闭环车票(留底) + 滴滴
  const { renameAll } = require('./scripts/rename-files');
  const archiveResult = await renameAll([...reimbursableTickets, ...unclosedTickets, ...didiData], {
    outputDir: path.join(monthDir, '发票PDF'),
  });
  console.log(`    ✓ ${archiveResult.success.length} 个文件已归档`);
  if (archiveResult.skipped.length > 0) {
    console.log(`    ⚠ ${archiveResult.skipped.length} 个重复文件已跳过`);
  }
  if (unclosedTickets.length > 0) {
    console.log(`    ℹ ${unclosedTickets.length} 张未闭环车票已归档（待人工处理）`);
  }

  // 步骤 2: 填充报销模板
  console.log('  生成报销单...');
  const { fillTemplate } = require('./scripts/fill-template');
  const result = await fillTemplate(trainData, didiData, {
    templatePath,
    outputDir: path.join(monthDir, '报销单'),
    month,
  });

  // 步骤 3: 生成进项税报告（只包含闭环车票）
  console.log('  生成进项税抵扣明细...');
  const { generateTaxReport } = require('./scripts/tax-report');
  const reportPath = await generateTaxReport([...reimbursableTickets, ...didiData], {
    outputDir: monthDir,
    month,
  });
  console.log(`    ✓ ${path.basename(reportPath)}`);

  return {
    month,
    monthDir,
    trainCount: reimbursableTickets.length,
    unclosedCount: unclosedTickets.length,
    didiCount: didiData.length,
    trainAmount: result.totalTrainFee,
    allowance: result.totalAllowance,
    didiAmount: result.totalDidiFee,
    totalAmount: result.totalReimbursement,
    taxAmount: [...reimbursableTickets, ...didiData].reduce((sum, d) => sum + (d.taxAmount || 0), 0),
    excelPath: result.path,
    reportPath,
    trips: result.trips,
    unclosedTickets,
  };
}

// 主流程
async function main() {
  console.log('=' .repeat(60));
  console.log('  差旅报销自动化 Skill - 按月份分组处理');
  console.log('=' .repeat(60));
  console.log(`  目标月份：${config.months.join(', ')}`);
  console.log(`  输出目录：${config.outputBaseDir}`);
  console.log('');

  // 临时目录
  const tempDir = path.join(config.outputBaseDir, '_temp');
  ensureDir(tempDir);

  // ============ 阶段 1: 抓取邮件中的发票 ============
  let allFiles = [];

  if (!config.email || !config.imapPassword) {
    console.log('【阶段 1】未配置 QQ_EMAIL / QQ_IMAP_PASSWORD，跳过邮件抓取');
    console.log('  ℹ 改用本地发票目录模式（参考 references/email-config.md 配置邮箱以启用抓取）');
  } else {
    console.log('【阶段 1】从 QQ 邮箱抓取发票...');
    try {
      for (const month of config.months) {
        console.log(`  抓取 ${month}...`);
        const { fetchEmails } = require('./scripts/fetch-email');
        const files = await fetchEmails({
          email: config.email,
          password: config.imapPassword,
          month,
          outputDir: path.join(tempDir, month),
        });
        console.log(`    找到 ${files.length} 个文件`);
        allFiles.push(...files);
      }
      console.log(`  共计抓取 ${allFiles.length} 个发票文件`);
    } catch (e) {
      console.log(`  ⚠ 邮箱连接失败: ${e.message}`);
      // 尝试复用 _temp 缓存（上次抓取的文件），避免彻底失败
      for (const month of config.months) {
        const cacheDir = path.join(tempDir, month);
        if (fs.existsSync(cacheDir)) {
          const cachedPdfs = fs.readdirSync(cacheDir)
            .filter(f => f.toLowerCase().endsWith('.pdf'))
            .map(f => path.join(cacheDir, f));
          if (cachedPdfs.length > 0) {
            allFiles.push(...cachedPdfs.map(p => ({ path: p, sender: '', subject: '' })));
            console.log(`  ♻ 复用 ${month} 缓存：${cachedPdfs.length} 个文件（sender 为空，分类退化为文件名/PDF文本判定，图片型 PDF 可能误判为 unclear 待人工）`);
          }
        }
      }
      if (allFiles.length === 0) {
        console.log(`  切换到本地发票目录模式...`);
      }
    }
  }

  // 如果没抓到文件，尝试从本地发票目录读取
  if (allFiles.length === 0) {
    const localInvoiceDirs = [
      process.env.LOCAL_INVOICE_DIR,                // 优先: 用户显式指定
      path.join(__dirname, '../../../发票模版'),      // 兜底: skill 在 .claude/skills-src 下时
      path.join(__dirname, '../../发票模版'),         // 兜底: skill 根上一级
    ].filter(Boolean);

    for (const dir of localInvoiceDirs) {
      if (fs.existsSync(dir)) {
        console.log(`  查找本地发票目录: ${dir}`);
        // 递归查找 PDF 文件
        const findPdfs = (currentDir) => {
          const files = [];
          const entries = fs.readdirSync(currentDir, { withFileTypes: true });
          for (const entry of entries) {
            const fullPath = path.join(currentDir, entry.name);
            if (entry.isDirectory()) {
              files.push(...findPdfs(fullPath));
            } else if (entry.name.toLowerCase().endsWith('.pdf')) {
              files.push(fullPath);
            }
          }
          return files;
        };

        const localPdfs = findPdfs(dir);
        if (localPdfs.length > 0) {
          allFiles = localPdfs.map(p => ({ path: p, sender: '', subject: '' }));
          console.log(`  ✓ 在本地目录找到 ${localPdfs.length} 个发票文件`);
          break;
        }
      }
    }
  }

  if (allFiles.length === 0) {
    console.log('');
    console.log('❌ 未找到任何发票文件');
    console.log('   请检查：');
    console.log('   1. QQ 邮箱网络连接是否正常');
    console.log('   2. 本地发票目录是否存在 PDF 文件');
    process.exit(0);
  }
  console.log('');

  // ============ 阶段 2: 分类发票 ============
  console.log('【阶段 2】分类发票...');
  const { classifyAll } = require('./scripts/classify-invoice');
  const classified = await classifyAll(allFiles);
  console.log(`  ✓ 火车票：${classified.train.length} 张`);
  console.log(`  ✓ 滴滴打车：${classified.didi.length} 张`);
  console.log(`  ✓ 其他：${classified.other.length} 张（跳过）`);
  if (classified.unclear.length > 0) {
    console.log(`  ⚠ 疑似发票待人工核对（${classified.unclear.length} 张，文本提取失败）：`);
    for (const u of classified.unclear) {
      const src = u.sender ? `（来自 ${u.sender}）` : '（来源未知）';
      console.log(`    - ${path.basename(u.path)} ${src}`);
    }
  }
  console.log('');

  // ============ 阶段 3: 解析发票 ============
  console.log('【阶段 3】解析发票内容...');
  const { parseAllTrain } = require('./scripts/parse-train');
  const { parseAllDidi } = require('./scripts/parse-didi');

  const trainDataRaw = await parseAllTrain(classified.train);
  const didiData = await parseAllDidi(classified.didi);

  // 火车票去重：同一发票可能经多封邮件重复抓取（如 12306 重发、附件+压缩包各来一份）。
  // 优先按 OFD 数电票发票号去重（唯一且权威）；PDF 文本解析的票按 车次+乘车日期+票价
  // 去重（同一发票的两份拷贝字段必然一致）。字段缺失的票不参与去重，保留待人工处理。
  const seenTrainKeys = new Set();
  const trainData = [];
  for (const t of trainDataRaw) {
    const key = t.ofdTicketNumber
      || [t.trainNo, t.date, t.price].filter(v => v != null && v !== '').join('|');
    if (key && seenTrainKeys.has(key)) {
      console.log(`    ⚠ 重复火车票已去重: ${t.trainNo || path.basename(t.sourcePath)} ${t.date || ''}`);
      continue;
    }
    if (key) seenTrainKeys.add(key);
    trainData.push(t);
  }

  console.log(`  ✓ 解析火车票：${trainData.length} 张（去重前 ${trainDataRaw.length} 张）`);
  console.log(`  ✓ 解析滴滴发票：${didiData.length} 张`);
  console.log('');

  // ============ 阶段 3.5: 发票数据一致性校验 ============
  console.log('【阶段3.5】发票数据一致性校验...');
  const consistencyWarnings = [];
  for (const t of trainData) {
    // 火车票税额由票价推算(price÷1.09×9%), 自洽性恒成立; 真实风险是票价没提到->抵扣低估
    if (!t.price || t.price <= 0) {
      consistencyWarnings.push(`火车票未提取到票价(税额将为0, 抵扣低估): ${(t.departStation || '?')} -> ${(t.arriveStation || '?')} ${t.date || '?'}`);
    }
  }
  for (const d of didiData) {
    // 滴滴税额/不含税是从PDF分别提取的, 用 不含税+税额≈价税合计 反向校验提取是否正确
    if (d.totalAmount != null && d.taxAmount != null && d.withoutTaxAmount != null) {
      const diff = Math.abs(d.withoutTaxAmount + d.taxAmount - d.totalAmount);
      if (diff > 0.02) {
        consistencyWarnings.push(`滴滴发票金额不自洽: 不含税${d.withoutTaxAmount} + 税额${d.taxAmount} ≠ 价税合计${d.totalAmount} (差${diff.toFixed(2)}): ${d.invoiceNo || '?'}`);
      }
    }
  }
  if (consistencyWarnings.length === 0) {
    console.log('  ✓ 无一致性异常');
  } else {
    console.log(`  ⚠ ${consistencyWarnings.length} 条异常(请人工核对):`);
    consistencyWarnings.forEach(w => console.log(`    - ${w}`));
  }
  console.log('');

  // ============ 阶段 4: 按月份分组 ============
  console.log('【阶段 4】按开票月份分组...');
  const allInvoices = [...trainData, ...didiData];
  const monthGroups = groupByMonth(allInvoices);

  const sortedMonths = Object.keys(monthGroups).sort();
  for (const month of sortedMonths) {
    const group = monthGroups[month];
    console.log(`  ${month}: 火车票 ${group.train.length} 张, 滴滴 ${group.didi.length} 张`);
  }
  console.log('');

  // ============ 阶段 5: 逐个月份处理 ============
  console.log('【阶段 5】按月份生成报销单...');
  const results = [];

  for (const month of sortedMonths) {
    // 日期缺失无法归月的发票：归档到目标月份的「发票PDF/」留底（待人工处理），但不生成报销单
    if (!/^\d{4}-\d{2}$/.test(month)) {
      const group = monthGroups[month];
      // 归到命令行指定的目标月份（取第一个）；文件名带「待处理_」前缀以便区分
      const targetMonth = config.months[0] || 'unknown';
      const [ty, tm] = targetMonth.split('-');
      const targetDir = path.join(config.outputBaseDir, `${ty}年${tm}月`, '发票PDF');
      ensureDir(targetDir);
      const { renameAll } = require('./scripts/rename-files');
      const r = await renameAll([...group.train, ...group.didi], { outputDir: targetDir });
      console.log(`【待处理】${group.train.length + group.didi.length} 张发票日期缺失无法归月，已归档到「${ty}年${tm}月/发票PDF/」供人工处理（${r.success.length} 个文件）`);
      continue;
    }
    const group = monthGroups[month];
    const result = await processMonth(
      month,
      group.train,
      group.didi,
      config.templatePath
    );
    results.push(result);
  }

  // ============ 汇总统计 ============
  console.log('\n' + '=' .repeat(60));
  console.log('  ✅ 全部处理完成！');
  console.log('=' .repeat(60));
  console.log('');

  console.log('📊 各月份汇总:');
  console.log('-' .repeat(60));

  let grandTotal = 0;
  let grandTax = 0;
  let totalUnclosed = 0;

  for (const r of results) {
    grandTotal += r.totalAmount || 0;
    grandTax += r.taxAmount || 0;
    totalUnclosed += r.unclosedCount || 0;

    const [y, m] = r.month.split('-');
    console.log(`  ${y}年${m}月:`);
    console.log(`    闭环行程: ${r.trips ? r.trips.length : 0} 次`);
    console.log(`    火车票: ${r.trainCount} 张,  ¥${r.trainAmount.toFixed(2)}`);
    console.log(`    出差补助: ¥${(r.allowance || 0).toFixed(2)}`);
    console.log(`    滴滴打车: ${r.didiCount} 张,  ¥${r.didiAmount.toFixed(2)}`);
    console.log(`    月度合计: ¥${r.totalAmount.toFixed(2)}`);
    console.log(`    可抵扣税: ¥${r.taxAmount.toFixed(2)}`);
    if (r.unclosedCount > 0) {
      console.log(`    ⚠ 未闭环车票: ${r.unclosedCount} 张（不予报销）`);
    }
    console.log(`    报销单: ${r.monthDir}/报销单/`);
    console.log(`    发票归档: ${r.monthDir}/发票PDF/`);
    console.log('');
  }

  console.log('-' .repeat(60));
  console.log(`  📈 总计报销费用: ¥${grandTotal.toFixed(2)}`);
  console.log(`  💰 可抵扣税额: ¥${grandTax.toFixed(2)}`);
  if (totalUnclosed > 0) {
    console.log(`  ⚠ 累计未闭环车票: ${totalUnclosed} 张（不予报销）`);
  }
  console.log(`  📂 输出根目录: ${config.outputBaseDir}`);
  console.log('');

  // 清理临时目录（可选，先保留方便排查问题）
  // fs.rmSync(tempDir, { recursive: true, force: true });
}

// 生成月份范围
function generateMonthRange(from, to) {
  const months = [];
  const [fromY, fromM] = from.split('-').map(Number);
  const [toY, toM] = to.split('-').map(Number);

  let currentY = fromY;
  let currentM = fromM;

  while (currentY < toY || (currentY === toY && currentM <= toM)) {
    months.push(`${currentY}-${String(currentM).padStart(2, '0')}`);
    currentM++;
    if (currentM > 12) {
      currentM = 1;
      currentY++;
    }
  }

  return months;
}

// 解析自然语言月份格式
// 支持：2026-06、2026年6月、6月、六月份、6月份、2026年06月
function parseMonthString(str) {
  const now = new Date();
  const currentYear = now.getFullYear();

  // 格式 1: 2026-06
  const match1 = str.match(/^(\d{4})-(\d{1,2})$/);
  if (match1) {
    const [, y, m] = match1;
    return `${y}-${String(m).padStart(2, '0')}`;
  }

  // 格式 2: 2026年6月
  const match2 = str.match(/(\d{4})年(\d{1,2})月/);
  if (match2) {
    const [, y, m] = match2;
    return `${y}-${String(m).padStart(2, '0')}`;
  }

  // 格式 3: 6月 / 六月份 / 6月份
  const match3 = str.match(/(\d{1,2})月/);
  if (match3) {
    const m = parseInt(match3[1], 10);
    return `${currentYear}-${String(m).padStart(2, '0')}`;
  }

  return null;
}

// 命令行参数解析
function parseArgs() {
  const args = process.argv.slice(2);
  const months = [];
  let fromMonth = null;
  let toMonth = null;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--month' && args[i + 1]) {
      const parsed = parseMonthString(args[i + 1]);
      if (parsed) {
        months.push(parsed);
      }
      i++;
    }
    if (args[i] === '--from' && args[i + 1]) {
      fromMonth = parseMonthString(args[i + 1]);
      i++;
    }
    if (args[i] === '--to' && args[i + 1]) {
      toMonth = parseMonthString(args[i + 1]);
      i++;
    }
  }

  if (fromMonth && toMonth) {
    config.months = generateMonthRange(fromMonth, toMonth);
  } else if (months.length > 0) {
    config.months = months;
  } else {
    // 默认当前月
    const now = new Date();
    config.months = [`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`];
  }
}

// 运行
parseArgs();
main().catch(err => {
  console.error('\n❌ 运行出错：', err.message);
  console.error(err.stack);
  process.exit(1);
});
