# JobAI 生产部署与配置指南

本文档面向希望将 **JobAI 开源版** 部署到自有服务器并替换成自己企业品牌与岗位的团队。

---

## 1. 环境要求

| 部署方式 | 必备组件 | 推荐配置 |
|---|---|---|
| **方式 A：Docker Compose（推荐）** | Docker 24+、Docker Compose v2 | 2 核 2G 内存、20G 磁盘、Linux / macOS |
| **方式 B：Node.js 原生运行** | Node.js >= 24、PostgreSQL 17 | 同上 |

---

## 2. 环境变量初始化与安全配置

首次部署时，建议直接运行仓库内置脚本生成 `.env`（会自动生成 32 字节随机 `SESSION_SECRET`、`CONTACT_ENC_KEY` 与数据库密码，并设置 `0600` 权限）：

```bash
chmod +x scripts/init-env.sh
./scripts/init-env.sh
```

随后按需编辑 `.env` 中的核心字段：

| 变量名 | 是否必填 | 说明 |
|---|---|---|
| `PUBLIC_BASE_URL` | **必填** | 对外访问完整地址（不带末尾斜杠），如 `https://hire.yourdomain.com` |
| `TRUST_PROXY` | 反代必填 | 部署在 Nginx / Caddy / Cloudflare 后设为 `true` |
| `POSTGRES_PASSWORD` | **必填** | Docker 生产模式数据库密码（`init-env.sh` 已自动生成） |
| `SESSION_SECRET` | **必填** | 会话签名密钥，至少 32 字符（`init-env.sh` 已自动生成） |
| `CONTACT_ENC_KEY` | **必填** | 候选人手机号 AES-256-GCM 加密密钥（Base64 编码 32 字节，**上线后勿随意更换，否则历史加密手机号无法解密**） |
| `ADMIN_PASSWORD` | 推荐必填 | 超级管理员初始密码（请替换默认 `JobAIAdmin@2026` 为强密码） |
| `SCORER` | 必填 | `mock`（免 Key 体验）/ `deepseek`（含 OpenAI 兼容网关）/ `claude` |
| `DEEPSEEK_API_KEY` | 按需 | `SCORER=deepseek` 时必填；配合 `DEEPSEEK_BASE_URL` 可接入任意 OpenAI 兼容中转 |
| `ANTHROPIC_API_KEY` | 按需 | `SCORER=claude` 时必填 |
| `FEISHU_*` | 可选 | 飞书 OAuth 登录与群机器人 Webhook（均可在后台后续动态配置） |

> **安全提示**：切勿将 `.env` 提交到 Git 仓库或上传到公开网盘。

---

## 3. 方式 A：Docker Compose 一键部署（推荐）

```bash
# 构建并后台启动 PostgreSQL 17 + JobAI
docker compose -f compose.prod.yaml up -d --build

# 查看日志（首次启动会自动执行全部 SQL 迁移）
docker compose -f compose.prod.yaml logs -f app

# 验证健康检查
curl -fsS http://127.0.0.1:8790/healthz
```

容器端口默认仅绑定在 `127.0.0.1:8790`，配合下方 Nginx / Caddy 提供公网 HTTPS 访问。

### 日常更新与数据备份

```bash
# 拉取新代码后零数据丢失重建应用容器
docker compose -f compose.prod.yaml up -d --build app

# 备份 PostgreSQL 数据
docker compose -f compose.prod.yaml exec -T postgres \
  pg_dump -U hire hire > backup-$(date +%Y%m%d).sql
```

---

## 4. 方式 B：Node.js 原生部署

如果你已有独立的 PostgreSQL 17 实例：

```bash
npm ci
npm run build
npm run migrate

# 建议使用 PM2 或 systemd 托管
NODE_ENV=production node dist/main.js
```

---

## 5. Nginx HTTPS 反向代理参考

```nginx
server {
    listen 80;
    server_name hire.yourdomain.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name hire.yourdomain.com;

    ssl_certificate     /etc/letsencrypt/live/hire.yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/hire.yourdomain.com/privkey.pem;

    client_max_body_size 20m; # 支持候选人 PDF 简历与附件上传

    location / {
        proxy_pass http://127.0.0.1:8790;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s; # 兼容 AI 建岗与流式评分耗时
    }
}
```

配置完成后，务必将 `.env` 中的 `PUBLIC_BASE_URL` 设为 `https://hire.yourdomain.com`、`TRUST_PROXY=true`，然后重启应用容器。

---

## 6. 首次登录后的推荐配置步骤

登录管理后台 `https://hire.yourdomain.com/admin`：

1. **配置真实 AI 模型（「系统设置 → 模型配置」）**
   - 添加你的 DeepSeek、Anthropic Claude 或 OpenAI 兼容聚合网关 Key 并测试连通性。
   - 分别指定「初面评分」、「简历初筛」与「AI 岗位生成」使用的模型。
2. **创建你的公司岗位（「系统设置 → 岗位管理」）**
   - 点击 **「新增岗位」**，选择 **「AI 一键生成」** 或 **「基于模板复制」**。
   - 设置岗位 Slug（如 `ai-pm`、`frontend`、`growth`）、招聘负责人姓名与头衔、岗位说明与 10 题面试协议。
   - 保存发布后即可直接分享 `https://hire.yourdomain.com/<slug>` 给候选人。
3. **切换准入模式（「系统设置 → 面试流程模式」）**
   - **开放面试模式**：候选人打开落地页即可领码面试。
   - **先交简历再面试模式**：候选人先上传 PDF 简历，由 AI 自动初筛或人工审核通过后再发放面试码。
4. **添加岗位 HR 账号（「系统设置 → HR 账号」）**
   - 可为不同岗位分配专属 HR 账号，仅查看和管理其负责岗位的候选人。
5. **配置飞书群通知与自动日报（可选，「系统设置 → 飞书机器人」）**
   - 填入飞书自定义机器人 Webhook（支持加签密钥），开启新提交即时卡片通知或每日定时汇总推送。

---

## 7. 替换默认品牌与文案

本开源版已全面去除私有品牌信息，默认使用中性占位品牌 `JobAI` 与示例岗位 `GEO 运营`。如需深度定制：

- **快速方式（无需改代码）**：直接在管理后台「岗位管理」新建你的岗位，修改主理人名称、岗位文案和自定义 HTML 页面，并设为启用。
- **源码级定制**：全局搜索替换 `web/index.html`、`web/admin.html`、`web/login.html`、`web/submit.html` 中的 `JobAI` 名称与 SVG Logo，然后重新构建容器或使用 `npm run cli -- web deploy` 零停机发布。

---

## 8. 常见排查

- **启动报 `CONTACT_ENC_KEY: 必须是 base64 编码的 32 字节密钥`**
  运行 `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` 生成并写回 `.env`。
- **启动报 `SCORER=deepseek 时需要 DEEPSEEK_API_KEY`**
  首次体验可将 `.env` 中 `SCORER=mock` 先启动，再到管理后台配置在线模型；或直接填入 `DEEPSEEK_API_KEY`。
- **候选人页面生成的面试链接仍是 `http://localhost:8790`**
  修改 `.env` 的 `PUBLIC_BASE_URL` 为实际公网 HTTPS 域名并重启 `app` 容器即可（页面 Canonical、MCP 地址和面试指令会自动重写）。
