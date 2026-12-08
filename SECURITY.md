# Security Policy

## 安全设计原则

JobAI 在处理候选人隐私数据与企业密钥时默认遵循以下安全机制：

1. **候选人联系方式加密存储**：候选人手机号与联系方式采用 `AES-256-GCM` 加密落库（密钥由 `CONTACT_ENC_KEY` 提供），AI 评分环节自动剥离姓名与手机号（脱敏送评）。
2. **后台会话与防 CSRF 保护**：管理员会话 Cookie 启用 `HttpOnly`、`SameSite=Lax` 与 `HMAC-SHA256` 签名；写接口带权限与作用域校验。
3. **SSRF 防护**：所有可配置的外部 Webhook / 模型接口均通过 URL 校验阻止内网回环、链路本地及云元数据地址（如 `169.254.169.254`、`100.100.100.200`）。
4. **CLI 永久授权审计**：本地设备授权采用 6 位一次性配对码 + 后台超级管理员人工审批，令牌仅以哈希形式存库，支持随时一键吊销，所有敏感写操作进入审计日志。
5. **前端零停机发布安全边界**：`jobai web deploy` 严格校验扩展名白名单，拦截 `.env`、隐藏文件与路径穿越（`..`）。

## 生产部署安全清单

- 务必使用 `./scripts/init-env.sh` 生成独立的 32 字节随机 `SESSION_SECRET` 与 `CONTACT_ENC_KEY`。
- 务必修改默认的 `ADMIN_PASSWORD`，建议开启飞书 OAuth 并限制 `ADMIN_FEISHU_ALLOW`。
- 生产环境建议部署在 Nginx / Caddy HTTPS 反向代理之后，并设置 `TRUST_PROXY=true`。
- 切勿备份或提交 `.env` 及 `~/.jobai/credentials.json` 到任何公开或共享存储。

## 漏洞反馈

如果你发现了安全漏洞（如认证绕过、注入、SSRF、密钥泄露等），请**不要**直接在公开 Issue 中披露复现细节，请通过 GitHub Repository 的 **Security Advisories（私密漏洞报告）** 提交，我们将在第一时间响应并修复。
