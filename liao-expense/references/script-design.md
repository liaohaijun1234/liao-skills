# 脚本设计文档

## 整体流程

```
┌─────────────────────────────────────────────────────────────────┐
│                        主流程                                    │
├─────────────────────────────────────────────────────────────────┤
│  1. 连接 QQ 邮箱                                                │
│  2. 搜索指定月份的发票邮件                                       │
│  3. 逐个处理邮件：                                               │
│     ├─ 直接 PDF 附件 → 下载                                      │
│     ├─ ZIP/RAR 附件 → 下载 + 解压 + 提取 PDF                    │
│     └─ 邮件正文中的下载链接 → 识别 + 下载 PDF                    │
│  4. 分类（火车票 / 滴滴）                                        │
│  5. 解析关键字段                                                │
│  6. 按规则重命名归档                                            │
│  7. 计算进项税额                                                │
│  8. 填充 Excel 报销模板                                         │
│  9. 输出汇总报告                                                │
└─────────────────────────────────────────────────────────────────┘
```

---

## 脚本一：fetch-email.js（邮箱抓取）

### 功能

- 连接 QQ 邮箱 IMAP 服务器
- 按月份筛选邮件
- 识别三种发票来源：PDF 附件、压缩包附件、邮件正文中的下载链接

### 核心逻辑

```javascript
// 1. 邮件搜索条件: SINCE 当月1日 AND BEFORE 下月1日 (IMAP 端按月过滤)
//    ⚠ BEFORE 必须用下月1日, 不能用当月最后一天 (BEFORE 是"严格早于当天"且只精确到日,
//      用当月最后一天会漏掉最后一天; 2026-07 实测 BEFORE 06-30 返回 0, BEFORE 07-01 返回目标月全部邮件)
const searchCriteria = [
  ['SINCE', monthFirstDay],       // 当月1日
  ['BEFORE', nextMonthFirstDay],  // 下月1日
];
// 2. 关键词过滤在拉取后内存进行 (SUBJECT 含 发票/火车票/铁路/12306/滴滴/打车 等)

// 2. 发件人白名单过滤
const ALLOWED_SENDERS = [
  '12306@rails.com.cn',      // 12306 官方
  'noreply@didi.cn',         // 滴滴官方
  'fapiao@didi.global',      // 滴滴发票
  // 可扩展...
];

// 3. 附件处理规则
function processAttachment(attachment) {
  if (attachment.contentType === 'application/pdf') {
    return { type: 'pdf', data: attachment.content };
  }
  if (attachment.contentType === 'application/zip' || 
      attachment.filename.match(/\.(zip|rar|7z)$/i)) {
    return { type: 'archive', data: attachment.content, filename: attachment.filename };
  }
  return null;
}

// 4. 正文链接识别规则
function extractDownloadLinks(htmlContent) {
  const links = [];
  
  // 匹配：下载发票、查看发票、发票下载 等按钮/链接
  const downloadPatterns = [
    /<a[^>]*href="([^"]+)"[^>]*>.*?(下载发票|发票下载|查看发票).*?<\/a>/gi,
    /<a[^>]*href="([^"]+)"[^>]*>.*?电子发票.*?<\/a>/gi,
    /window\.open\(['"]([^'"]+\.pdf)['"]/gi,
  ];
  
  // 提取所有链接后，访问链接检测是否为 PDF
  return links;
}

// 5. 压缩包处理
function extractPdfFromArchive(archiveBuffer, originalName) {
  // 使用 decompress 解压
  // 筛选 .pdf 文件
  // 如果有多个 PDF，全部提取（后续流程分类）
  // 返回：[{ filename, content }, ...]
}
```

### 输出

下载到临时目录 `temp/{timestamp}/`，保留原始文件名，供后续解析分类。

---

## 脚本二：classify-invoice.js（发票分类）

### 功能

三级判定发票类型：火车票 / 滴滴打车 / unclear（待人工） / 其他（跳过）

### 判断优先级（由强到弱）

| 优先级 | 信号 | 说明 |
|-------|------|------|
| 0. 排除 | 文件名含「行程报销单/行程单」 | 直接归 other（滴滴附带的行程明细单，非发票） |
| 1. 发件人强信号 | 邮件来源：`12306`/`rails.com` -> 火车票；`didi` -> 滴滴 | **最可靠，不依赖 PDF 文本**。图片型/特殊编码 PDF 文本提取失败也能正确分类 |
| 2. 文件名 | 含「火车票/train」-> 火车票；含「滴滴/didi/打车」-> 滴滴 | 本地模式或来源未知时用 |
| 3. PDF 文本评分 | 关键词计数 + 12306/G车次/金额 特征加分 | 兜底 |
| 4. unclear 兜底 | 文本提取失败(<50字符)且来源未知 | 归 unclear，**不静默丢弃**，流程末尾汇总提示人工核对 |

> 关键改进：早期版本仅靠 PDF 文本分类，图片型火车票(文本提取失败)会被误判为 other 丢弃，导致闭环缺票。改用邮件发件人强信号后根治此问题。发件人由 `fetch-email.js` 保存时随文件元数据传递。

---

## 脚本三：parse-train.js（火车票解析）

### 功能

从火车票 PDF 中提取结构化字段

### 提取字段

| 字段 | 提取规则 |
|------|---------|
| 出发日期 | 匹配 `\d{4}年\d{1,2}月\d{1,2}日` 或 `\d{4}-\d{2}-\d{2}` |
| 出发时间 | 匹配 `\d{2}:\d{2}`（靠近出发站的） |
| 出发站 | 车票左上方车站名 |
| 到达站 | 车票右上方车站名 |
| 车次 | 匹配 `^[GDCZTK]\d+$` |
| 座位等级 | 二等座、一等座、商务座、硬座、硬卧、软卧、无座 |
| 票价 | 匹配 `¥\s*\d+\.?\d*` 或 `\d+\.?\d*\s*元` |
| 乘客姓名 | 匹配姓名（需结合上下文，避免误匹配） |

---

## 脚本四：parse-didi.js（滴滴发票解析）

### 功能

从滴滴电子发票 PDF 中提取结构化字段

### 提取字段

| 字段 | 提取规则 |
|------|---------|
| 开票日期 | 匹配 `开票日期：?\s*(\d{4}年\d{1,2}月\d{1,2}日)` |
| 发票号码 | 匹配 `发票号码：?\s*(\d{8,20})` |
| 价税合计 | 匹配 `(小写|合计).*?¥\s*(\d+\.?\d*)` |
| 税额 | 匹配 `税额\s*¥\s*(\d+\.?\d*)` |
| 不含税金额 | 匹配 `(金额|不含税)\s*¥\s*(\d+\.?\d*)` |

---

## 脚本五：rename-files.js（重命名归档）

### 功能

按规则重命名发票文件并归档到输出目录

### 命名规则

```javascript
// 火车票：火车票{YYYY年MM月DD日}.pdf
// 示例：火车票2026年05月06日.pdf
function trainFileName(dateStr) {
  const [y, m, d] = normalizeDate(dateStr);
  return `火车票${y}年${m}月${d}日.pdf`;
}

// 滴滴：滴滴打车发票{YYYY年}M月.pdf
// 示例：滴滴打车发票2026年6月.pdf
function didiFileName(monthStr) {
  const [y, m] = normalizeMonth(monthStr);
  const mNoZero = parseInt(m, 10);
  return `滴滴打车发票${y}年${mNoZero}月.pdf`;
}
```

### 冲突处理

```javascript
// 文件已存在时的处理策略
function handleConflict(targetPath, contentBuffer) {
  if (filesAreIdentical(existingContent, contentBuffer)) {
    // 内容完全相同：跳过
    return { action: 'skip', reason: 'duplicate-content' };
  }
  
  // 内容不同：追加序号
  let suffix = 1;
  let newPath = addSuffix(targetPath, suffix);
  while (fs.existsSync(newPath)) {
    suffix++;
    newPath = addSuffix(targetPath, suffix);
  }
  
  return { action: 'rename', newPath };
}
```

---

## 脚本六：fill-template.js（填充 Excel 模板）

### 功能

将解析后的发票数据填入差旅报销 Excel 模板

### 写入位置

| 数据类型 | 起始行 | 结束行 | 列映射 |
|---------|-------|-------|-------|
| 火车票 | 4 | 7 | B（日期）、C（出发地）、D（日期）、E（到达地）、F（人数）、G（工具）、H（费用） |
| 滴滴打车 | 14 | 15 | B（日期）、C（金额） |

### 注意事项

1. **不修改公式**：只写入纯数据单元格，保护已有计算公式
2. **保留样式**：使用 xlsx 库时保留原有的单元格格式、字体、边框等
3. **另存新文件**：不覆盖原始模板，输出到 `outputs/{年月}差旅报销费用.xlsx`
4. **空行处理**：数据不足时留空，不删除行

---

## 脚本七：tax-report.js（进项税报告）

### 功能

生成可抵扣进项税额汇总报告 CSV

### CSV 列

| 列名 | 来源 |
|------|------|
| 日期 | 火车票出发日期 / 滴滴开票日期 |
| 类型 | "火车票" / "滴滴打车" |
| 票据号码 | 火车票车次 / 滴滴发票号 |
| 总金额 | 价税合计 |
| 可抵扣税额 | 计算/提取的税额 |
| 不含税金额 | 总金额 - 税额 |
| 归档文件名 | 重命名后的文件名 |

---

## 脚本八：round-trip.js（闭环行程检测与报销计算）

### 功能

筛选可报销的火车票：必须是 **沈阳 ↔ 北京** 的往返闭环，且两张车票**开票日期在同一月份**（乘车日期可跨月）。未闭环的车票不予报销，也不归档、不计税。

### 核心规则

| 规则 | 实现 |
|------|------|
| 站点标准化 | `normalizeStation`：含"沈阳"归沈阳、含"北京"归北京，去"站"后缀 |
| 闭环配对 | 去程沈阳->北京，在后续车票中找返程北京->沈阳 |
| 同月判定 | 用**开票日期**（`invoiceDate`）取 YYYY-MM 比较；缺失才回退出发日期 |
| 出差天数 | 返程乘车日期 − 去程乘车日期 + 1 |
| 出差补助 | 天数 × 120 − 30（代码写入静态值，非 Excel 公式） |

### 输出

```js
{
  trips: [{ goTicket, returnTicket, days, allowance, totalTrainFee, ... }],
  unclosedTickets: [...],      // 未闭环，不予报销
  reimbursableTickets: [...],  // 闭环车票展平
  totalAllowance,
}
```

> ⚠ 站点对（沈阳/北京）与补助公式（×120−30）当前**硬编码**在脚本中。若出差路线或补助标准不同，需修改 `normalizeStation` 与 `allowance` 计算。
> ⚠ 同月判定依赖 `parse-train.js` 提取的 `invoiceDate`；该字段缺失会回退到出发日期判月，跨月往返票将无法配对闭环。

---

## 依赖包

| 包名 | 用途 |
|------|------|
| `imap` | IMAP 邮箱连接 |
| `mailparser` | 邮件解析 |
| `pdf-parse` | PDF 文本提取 |
| `xlsx` | Excel 读写 |
| `decompress` | 解压 zip/rar |
| `axios` | 下载邮件正文中的发票链接 |
| `cheerio` | HTML 解析提取链接 |
