# 差旅报销自动化 Skill (liao-expense)

从 QQ 邮箱抓取火车票、滴滴打车发票，按开票月份归档；只对沈阳↔北京往返闭环车票计算报销并填入差旅报销 Excel 模板，同时生成可抵扣进项税明细 CSV。

> 完整报销规则、能力边界、脚本说明见 [SKILL.md](SKILL.md)（Claude Code 入口）；字段映射 / 邮箱配置 / 脚本设计细节见 [references/](references/)，输出风险见 [reports/output-risk-profile.md](reports/output-risk-profile.md)。本 README 只讲怎么用。

---

## 快速开始

### 1. 安装依赖

```bash
cd .claude/skills-src/liao-expense
npm install
```

### 2. 配置 QQ 邮箱（启用邮件抓取；不配则改用本地发票目录）

开启 IMAP 并取授权码（详见 [references/email-config.md](references/email-config.md)），任选一种方式配置：

方式一：环境变量
```bash
# PowerShell
$env:QQ_EMAIL = "your-qq@qq.com"
$env:QQ_IMAP_PASSWORD = "你的16位授权码"

# Git Bash
export QQ_EMAIL="your-qq@qq.com"
export QQ_IMAP_PASSWORD="你的16位授权码"
```

方式二：根目录 `.env` 文件（已被 .gitignore 屏蔽，不会提交）
```env
QQ_EMAIL=your-qq@qq.com
QQ_IMAP_PASSWORD=你的16位授权码
```

> ⚠️ 授权码 = 邮箱密码级别，切勿提交仓库。

### 3. 运行

```bash
# 单月
node index.js --month 2026-06

# 多月
node index.js --month 2026-05 --month 2026-06

# 月份范围
node index.js --from 2026-01 --to 2026-06
```

月份支持 `2026-06`、`2026年6月`、`6月`；不传默认当前月。

### 4. 输出（按开票月份独立分组，不跨月）

```
outputs/
├── 2026年6月/
│   ├── 发票PDF/                    # 闭环+未闭环+待处理+滴滴，全部归档留底
│   ├── 报销单/2026年6月差旅报销费用_<时间戳>.xlsx
│   └── 2026-06进项税抵扣明细.csv
└── _temp/                          # 邮件抓取临时目录，可删
```

> 运行前不要删 outputs 根目录：各月独立、报销单带时间戳不覆盖、归档同名按"内容相同跳过 / 不同加序号"处理。误删根目录会丢其他月数据。

---

## 配置项

| 配置项 | 环境变量 | 默认 | 说明 |
|-------|---------|------|------|
| 邮箱地址 | `QQ_EMAIL` | 空 | 缺失则跳过抓取、改本地模式 |
| IMAP 授权码 | `QQ_IMAP_PASSWORD` | 空 | 同上 |
| 输出目录 | `OUTPUT_DIR` | `./outputs` | - |
| Excel 模板路径 | `TEMPLATE_PATH` | 空 | 空则用内置 `assets/templates/` |
| 本地发票目录 | `LOCAL_INVOICE_DIR` | 空 | 本地模式时指定 PDF 所在目录 |

---

## 安全提示

- 授权码只从环境变量 / `.env` 读取，不硬编码；`.env` 已被 .gitignore 屏蔽
- 脚本对邮箱只读，不修改 / 删除任何邮件
- 发票 PDF 含姓名等个人信息，输出均在 `outputs/`（已 gitignore）
- 历史版本曾误把授权码写入代码 / 文档，已清除；若用过旧版请立即在 QQ 邮箱重置授权码

---

## 常见问题

**Q: 连接邮箱失败？**
A: 检查网络、确认 IMAP 已开启、授权码正确（非 QQ 密码）。

**Q: 某些发票没抓到？**
A: 在 `scripts/fetch-email.js` 的 `SEARCH_KEYWORDS` 补充关键词。

**Q: 车站名解析不对？**
A: 在 `scripts/parse-train.js` 补充车站名映射。

**Q: 报销模板路径不对？**
A: 设 `TEMPLATE_PATH` 环境变量，或改 `scripts/fill-template.js` 的 `findTemplate`。

**Q: 出差路线不是沈阳↔北京，或补助标准不同？**
A: 改 `scripts/round-trip.js` 的 `normalizeStation` 与补助公式（当前硬编码）。

---

## 参考

- [SKILL.md](SKILL.md) — 完整规则、能力边界、脚本说明（Claude Code 入口）
- [references/email-config.md](references/email-config.md) — 邮箱配置
- [references/field-mapping.md](references/field-mapping.md) — 字段映射
- [references/script-design.md](references/script-design.md) — 脚本设计
- [reports/output-risk-profile.md](reports/output-risk-profile.md) — 输出风险评估
