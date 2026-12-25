# liao-skills

liao-skills 是一组个人效率 skill 的集合仓库。每个子目录是一个独立的 skill，包含可运行的脚本和说明文档。

目前仓库里只有一个 skill：**liao-expense**（差旅报销自动化）。

## 仓库里的 skill

| Skill | 目录 | 用途 |
|-------|------|------|
| liao-expense | `liao-expense/` | 从 QQ 邮箱抓取火车票和滴滴打车发票，按开票月份归档，计算往返出差报销，填写差旅报销 Excel 模板，并生成进项税抵扣明细 |

liao-expense 适合需要按月整理火车票和打车发票、手工填写报销单的人。它把"从邮箱里找发票、抄写金额、算补助和税额"这几步自动化，生成的报销单和明细表仍需要人工核对后再使用。

它不处理增值税专用发票的认证和抵扣申报，不向公司报销系统提交，也不处理酒店、机票、餐饮等其他发票。

详细用法见 [liao-expense/README.md](liao-expense/README.md)。
