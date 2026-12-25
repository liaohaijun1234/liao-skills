# 安全审查与门禁真实状态 (2026-07-10)

> 第四轮诊断产出。`trust_check` 对 Node.js skill 结构性失效（检测器 Python 专用），无法替代人工审查。本文手动审查网络/文件写入/凭证行为，并诚实记录 `trust_check` / `compile_skill` 的真实状态--不假装过了。

---

## 一、trust_check 为何对 liao-expense 失效

`trust_check_scripts.py` 的检测器是 Python 专用：

| 检测项 | 检测器 | liao-expense 实际（Node） | 结果 |
|--------|--------|--------------------------|------|
| `has_argparse` | `"argparse" in text` | `process.argv` 手写解析 | 不认 |
| `has_main_guard` | `'if __name__ == "__main__"'` | 无（Node 不用此模式） | 不认 |
| `uses_network` | `urlopen`/`Request`/`requests.` | `axios`、`imap` | 不认 |

所有脚本被归 `INTERNAL_SCRIPT_INTERFACE`（"internal-module"），`script_count: 0`，网络/文件写入零扫描。`ok:false` 的失败项 `remote_inline_execution must be forbid for governed release` 是 **governed 级**要求，与 Production 级无关，且基础扫描实质未执行。

补 `security/network_policy.json` 或 `agents/interface.yaml` **无法解决**此失效--根因在检测器不认 Node，不在缺声明文件。故不补（避免装饰性结构），改用人工审查。

---

## 二、人工网络/文件写入/凭证审查

### 网络行为（trust_check 盲区，手动审）

| 脚本 | 行为 | 目标 | 评估 |
|------|------|------|------|
| `fetch-email.js` | IMAP 连接 | `imap.qq.com:993` TLS | ✅ 仅连 QQ 官方 IMAP，只读（openBox INBOX true），不删邮件 |
| `fetch-email.js` | axios 下载 | 邮件正文中的发票 PDF 链接 | ⚠️ 链接来自邮件正文，理论上可被构造。但只下 `.pdf` 后缀且校验 content-type，非 PDF 不存；下载到 `outputs/_temp/`（已 gitignore） |
| `fetch-email.js` | decompress 解压 | 邮件 zip 附件 | ⚠️ 解压 zip 有路径穿越风险（zip slip），当前用 `decompress` 库 + `path.basename` 取文件名，**已规避**典型 zip slip（不保留原始子路径） |

### TLS 证书验证（本轮修复）

- **修复前**：`fetch-email.js:58` `tlsOptions: { rejectUnauthorized: false }`--IMAP 禁用 TLS 证书验证，中间人攻击风险。trust_check 完全没抓到（不认 `imap`/`tlsOptions`）。
- **修复后**：`rejectUnauthorized: true`，恢复 QQ 邮箱 IMAP 证书校验。
- **验证**：实测 `rejectUnauthorized:true` 能正常连接 QQ 邮箱（QQ 用正规 CA 证书，无需禁用）；e2e `--month 2026-06` 抓到目标月邮件、检出闭环行程、税 ¥52.54（示例值），功能未受影响。
- `debug-june.js`（第一轮已删）曾有同样问题，已随删除消除。

### 文件写入

| 脚本 | 写入位置 | 评估 |
|------|---------|------|
| `index.js` | `outputs/<月>/`、`outputs/_temp/` | ✅ 集中 outputs/，已 gitignore |
| `rename-files.js` | `outputs/<月>/发票PDF/` | ✅ `fs.copyFileSync`，仅 outputs/ |
| `fill-template.js` | `outputs/<月>/报销单/` | ✅ `XLSX.writeFile` 另存新文件，不覆盖原模板 |
| `tax-report.js` | `outputs/<月>/<月>进项税抵扣明细.csv` | ✅ 仅 outputs/ |

所有写入集中在 `outputs/`（`.gitignore` 已排除）。不写 skill 目录本身、不写用户家目录、不写系统位置。`fill-template.js` 另存带时间戳新文件，不覆盖原模板。

### 凭证处理

- ✅ 邮箱授权码只从环境变量 / `.env` 读取（`process.env.QQ_EMAIL` / `QQ_IMAP_PASSWORD`），不硬编码（第一轮已验证）。
- ✅ `.env` 在 `.gitignore`，未入库（第一轮 `git check-ignore` 确认）。
- ✅ `scan_secrets`（trust_check 的密钥扫描）虽因脚本未识别而未跑，但人工 grep 确认代码/文档无 16+ 位授权码硬编码。
- ⚠️ `.env` 注释自述"此授权码曾暴露过，建议重置"--属用户账号操作，代码层面已清。

### 敏感数据处理

- ✅ 发票 PDF 含姓名等个人信息，输出均在 `outputs/`（gitignore）。
- ✅ `parse-train.js` / `parse-didi.js` 不提取身份证号字段（第二轮 grep 确认）。
- ✅ 调试日志不打印授权码（只打印邮箱地址）。

---

## 三、compile_skill 真实状态

`compile_skill` `ok:true` 但 `warn`：

- `source: frontmatter-fallback`、`canonical_metadata: missing`、`ir_schema_version: none`
- 编译契约 `workflow.steps: []`、`resources.scripts: 0`、`trigger.should_trigger: []`--**全空壳**，因无 Skill IR（`skill-ir/` 目录缺失），只能用 frontmatter 兜底生成形式契约。

**未建 Skill IR**（诚实选择）：Skill IR 的价值是"机器可读契约供其他工具消费"。liao-expense 当前个人用 Production 级，无下游工具消费 IR，建 IR 属装饰性结构（违背 yao authoring discipline）。若未来要进 registry/供其他工具编排，再建。

---

## 四、archetype 判定

当前 `archetype: Production`（第一轮从 Scaffold 升，第三轮 trigger_eval + resource_boundary 达标实证支撑）。

**未升 Governed**（诚实判断）：liao-expense 处理真实税务报销+邮箱凭证，**够 governed 边缘**（税务合规 operationally critical）。但：

- governed 要 `trust report` + `reports/output_quality_scorecard.md` + `owner` + `review cadence` + `rollback boundary`，门禁成本高。
- `trust_check` 因 Node 盲仍会 `ok:false`（`remote_inline_execution` governed 要求），升 governed 也过不了 trust_check，除非改 yao 检测器（改 yao 非改 skill）。
- 当前个人用，Production 够。若要团队/组织复用，再按 governed 补门禁，并接受 trust_check 对 Node 的已知失效。

---

## 五、本轮修复总结

| 项 | 改动 | 验证 |
|----|------|------|
| TLS 证书验证 | `rejectUnauthorized: false` -> `true` | 实测连 QQ 邮箱成功 + e2e 正常 |
| 人工安全审查 | 本文档 | 覆盖网络/文件写入/凭证/敏感数据 |
| 门禁诚实记录 | 本文档 | trust_check Node 盲、compile_skill 空壳，不假装过 |

## 六、仍开放

- `trust_check` 对 Node.js skill 结构性失效是 **yao 检测器的局限**，非 liao-expense 可修。若 yao 后续扩展 Node 检测器（axios/imap/process.argv），可重跑。
- governed 级门禁未补（archetype 未升），见第四节判断。
- 授权码轮换仍待用户在 QQ 邮箱操作（历轮遗留）。
