# QQ 邮箱配置说明

## 前置条件

使用本 Skill 前需要开启 QQ 邮箱的 IMAP 服务并获取授权码。

---

## 步骤一：开启 IMAP 服务

1. 登录 QQ 邮箱网页版：https://mail.qq.com
2. 点击顶部「设置」→「账户」
3. 找到「POP3/IMAP/SMTP/Exchange/CardDAV/CalDAV服务」
4. 勾选「开启 IMAP/SMTP 服务」
5. 保存更改

---

## 步骤二：获取授权码

1. 在同一设置页面，点击「生成授权码」
2. 按照提示发送验证短信
3. 复制生成的 16 位授权码（格式类似：`abcdefghijklmnop`）

---

## 步骤三：配置 Skill

### 配置示例（请替换为你自己的邮箱与授权码）

```env
QQ_EMAIL=your-qq@qq.com
QQ_IMAP_PASSWORD=你的16位授权码
```

### 方式一：环境变量（推荐）

```bash
# Windows PowerShell
$env:QQ_EMAIL = "your-qq@qq.com"
$env:QQ_IMAP_PASSWORD = "your-auth-code"

# Git Bash
export QQ_EMAIL="your-qq@qq.com"
export QQ_IMAP_PASSWORD="your-auth-code"
```

### 方式二：配置文件

在 Skill 根目录创建 `.env` 文件：

```env
QQ_EMAIL=your-qq@qq.com
QQ_IMAP_PASSWORD=your-auth-code
```

---

## 连接信息

| 配置项 | 值 |
|-------|---|
| IMAP 服务器 | `imap.qq.com` |
| IMAP 端口 | `993` |
| 加密方式 | `SSL/TLS` |
| SMTP 服务器 | `smtp.qq.com` |
| SMTP 端口 | `465` |

---

## 常见问题

### Q: 授权码忘记了怎么办？
A: 重新进入邮箱设置，再次「生成授权码」即可，旧授权码会失效。

### Q: 为什么连接失败？
A: 检查以下几点：
1. 确认 IMAP 服务已开启
2. 确认使用的是「授权码」而非 QQ 密码
3. 确认网络能连接外网（部分公司内网可能屏蔽）
4. 确认 QQ 账号没有异地登录保护拦截

### Q: 会读取我所有邮件吗？
A: 不会。脚本只搜索主题含「发票」「火车票」「滴滴」的邮件，且只下载 PDF 附件。

### Q: 会删除我的邮件吗？
A: 不会。脚本是只读操作，不会修改或删除邮箱中的任何邮件。

---

## 安全提示

⚠️ **切勿将授权码提交到代码仓库或公开分享**  
⚠️ 授权码等同于邮箱密码，请妥善保管  
⚠️ 如果怀疑泄露，立即在邮箱设置中「关闭 IMAP 服务」并重新生成授权码
