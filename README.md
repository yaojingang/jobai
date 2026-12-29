# JobAI

> **AI-Native First-Round Recruiting & Interview Agent System**
> 让候选人用自己最熟悉的 AI 工作台（ChatGPT / Claude / Cursor / Codex / Kimi / 豆包等）完成 10–15 分钟一对一结构化 AI 初面；后台自动脱敏评分、支持多岗位配置与 AI 建岗、多 HR 协作、飞书集成与前端零停机发布。

[![CI](https://github.com/yaojingang/jobai/actions/workflows/ci.yml/badge.svg)](https://github.com/yaojingang/jobai/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D24-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-ESM-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-0f62fe.svg)](./LICENSE)

---

## 为什么做 JobAI？

传统招聘初面往往面临两个痛点：
- **筛选效率低**：简历文字同质化严重，HR 和用人经理每天需要反复进行高度重复的 15 分钟初筛电话。
- **无法考察真实 AI 实战力**：对 AI 时代的运营、增长、产品、研发岗位来说，纸面简历很难反映候选人把 AI 落地成工作流和提效工具的真实能力。

**JobAI 采用「BYO-AI（自带 AI 工作台）」初面范式：**
1. 候选人打开岗位专属落地页（如 `/geo-ops` 或任意新增岗位 `/<slug>`），填写姓名/手机号（或上传 PDF 简历初筛）领取唯一面试码。
2. 候选人复制一段指令到自己日常使用的 AI 工作台（支持 **MCP / HTTP 自动提交 / 离线 JSON 粘贴** 三级兜底）。
3. AI 依据岗位专属面试协议（`brief.md`），在不上传原始私人记忆的前提下，与候选人完成 10 道分层追问与场景推演，经候选人确认后结构化提交。
4. 后台自动剥离姓名与手机号后交由评分模型（DeepSeek / Claude / 任意 OpenAI 兼容网关 / Mock）进行多维打分、证据摘录与推荐分级（A / B / C / D），并实时通知招聘团队。

---

## 系统架构

```mermaid
flowchart LR
  subgraph Candidate["候选人侧（BYO-AI）"]
    LP["岗位公开页 /<slug><br/>开放面试 或 简历初筛模式"]
    AI["候选人常用 AI 工作台<br/>ChatGPT / Claude / Cursor / Kimi / 豆包"]
    PASTE["离线兜底提交页 /submit"]
  end

  subgraph Core["JobAI Server（Node.js 24 + Hono + TypeScript）"]
    API["HTTP API & MCP Server (/mcp)<br/>多岗位路由 / SSR 零闪跳"]
    JOB["岗位中心 & AI 建岗引擎<br/>模板克隆 / AI 一键生成 JD、协议与落地页"]
    WORKER["异步脱敏评分 Worker<br/>DeepSeek / Claude / OpenAI 兼容 / Mock"]
    ADMIN["管理后台 /admin<br/>候选人看板 / HR 权限 / 系统设置 / 审计日志"]
    CLI["jobai CLI 零停机发布<br/>前端页面热更新 / 协议发布 / 秒级回滚"]
  end

  subgraph Infra["数据与协作"]
    PG[("PostgreSQL 17<br/>AES-256-GCM 加密联系方式")]
    FS["飞书集成（可选）<br/>OAuth / 群机器人 / 自动日报 / 日历同步"]
  end

  LP -->|领取面试码 & 指令| AI
  AI -->|MCP / HTTP POST| API
  AI -.->|无法联网时输出 JSON| PASTE --> API
  API --> PG
  API --> WORKER --> PG
  WORKER --> FS
  ADMIN --> API
  JOB --> PG
  CLI --> API
```

---

## 核心特性

- **BYO-AI 零门槛初面闭环**：内置 `/mcp`（MCP Server）、HTTP API 与离线 JSON 粘贴提交页三重通道，兼容市面上所有主流 AI 客户端，支持语音转文字回答、精简卡片式候选人引导页与隐私边界声明。
- **双模式准入与开放式简历补传**：支持全局切换「开放面试（领码即面，对话中引导随交简历、支持 multipart 一体提交与 24 小时补传令牌）」或「先交简历，初筛通过再发面试码」，内置 PDF/Word 简历提取（学校、年龄、工作年限等）与 5 维简历 AI 评估。
- **Scoring v2 原子化评分与防通胀复核**：结合原子检查清单、证据等级封顶、作品链接自动抓取核验、成对排序校准与人工复核确认/撤回，降低高分通胀并提升排序可信度。
- **全周期招聘漏斗管理**：覆盖 `待Agent面 → 已Agent面 → 待初试 → 已初试 → 复试中 → 已录用` 全流程，支持任意环节本轮 Pass 归因与一键恢复，以及飞书日报卡片 2.0 推送。
- **个人 AI 面试成长报告（`/r/:token`）与未来合作池**：
  - 双轨隔离生成面向候选人的温和、鼓励向《个人 AI 面试成长报告》，严格剥离内部风控标记与扣分项，包含三维 Apple 风格能力圆环、可交互 11 维能力雷达与细项剖析、Q1–Q10 对话节奏图、高光证据卡片、成长建议、一键 Canvas 分享长图以及「未来合作意向」留存与候选人满意度反馈。
- **阿里云短信延迟通知（Dysmsapi OpenAPI V3）**：
  - 零外部 SDK 依赖原生实现 `ACS3-HMAC-SHA256` 签名、`SendSms` 发送与 `QuerySendDetails` 运营商回执同步；仅对识别到有效 11 位手机号且完成 AI 初面的 Pass 候选人触发 15–60 分钟缓冲延迟发信，支持 21:00–09:00 夜间静默顺延、缓冲期内 HR 恢复阶段自动撤销、每日上限熔断、演练模式（Dry Run）与字段级 AES-256-GCM 凭据加密。
- **候选人进度与报告统一查询入口（`/result`）**：
  - 招聘页直达单输入框查询（输入姓名、11 位手机号或面试码均可），覆盖全 7 个漏斗阶段与未识别手机号场景，支持同名隐私防撞自动核验（手机号后 4 位 / 面试码）与历史记录秒级按需补生成。
- **多岗位中心与双模式建岗**：
  - 每个岗位拥有独立公开路径（`/<slug>`）、专属面试码前缀（如 `GEO-`、`PM-`）、独立面试协议（`brief.md`）、独立评分规则与自定义前台页面。
  - **模板派生模式**：一键克隆标准模板页与面试协议，可视化编辑英雄区、岗位亮点、要求与 FAQ 文案。
  - **AI 一键生成模式**：输入岗位名称与 JD 需求，由 AI 自动生成完整岗位说明、10 题分层面试协议、评分维度与可预览的前台 HTML 页面。
- **异步脱敏 AI 评分与模型路由**：
  - 联系方式采用 **AES-256-GCM** 加密存储；送审 AI 评分前自动剔除姓名与手机号。
  - 后台「系统设置 → 模型配置」支持热插拔多供应商（DeepSeek、Anthropic Claude、OpenAI 兼容聚合网关），支持按任务（初面评分 / 简历初筛 / AI 建岗）独立路由。
- **精细化候选人管理后台**：
  - 一屏紧凑 9 列看板（默认隐藏列表手机号保护隐私，详情抽屉按权限查看）、多岗位隔离与筛选、评分证据高亮、简历附件上传与预览、约面排期、审核备注与人工改判。
  - SSR 首屏状态注入与骨架屏，左侧菜单与内容区零闪跳体验。
- **多角色协作与飞书生态（全部可选）**：
  - 支持超级管理员 + 岗位级 HR 账号权限隔离。
  - 支持飞书 OAuth 登录、多飞书群机器人通知、定时自动日报推送与飞书日历一键同步。
- **AI 友好的 CLI 运维与零停机发布**：
  - 内置 `jobai` CLI（支持 6 位配对码审批的永久设备令牌）和配套 Agent Skill（`.agents/skills/jobai-admin/`）。
  - 支持 `jobai web deploy` 前端页面零停机发布、`jobai code brief-deploy` 面试协议热更新以及秒级回滚。

---

## 3 分钟快速启动（Docker Compose）

适合在本地或云服务器快速体验完整功能（默认使用免 Key 的 `mock` 评分模式，启动后可在后台随时切换真实 AI 模型）：

```bash
# 1. 克隆仓库
git clone https://github.com/yaojingang/jobai.git
cd jobai

# 2. 自动生成包含随机密钥的 .env（不会覆盖已有 .env）
chmod +x scripts/init-env.sh
./scripts/init-env.sh

# 3. 按需修改 .env 中的 PUBLIC_BASE_URL 与 ADMIN_PASSWORD（可选）
# 默认管理员密码：JobAIAdmin@2026

# 4. 启动 PostgreSQL 17 + JobAI 应用容器
docker compose -f compose.prod.yaml up -d --build
```

启动完成后访问：
- **默认岗位候选人页**：`http://localhost:8790/geo-ops`
- **管理后台**：`http://localhost:8790/admin`（默认密码见 `.env` 中的 `ADMIN_PASSWORD`）
- **健康检查**：`http://localhost:8790/healthz`

> 生产环境 HTTPS（Nginx / Caddy）、自有域名配置、AI 真实模型切换与企业品牌定制，请参阅完整指南：[DEPLOY.md](./DEPLOY.md)。

---

## 本地开发

需要 **Node.js >= 24** 与 **Docker**（用于运行 PostgreSQL 17）：

```bash
# 1. 安装依赖
npm ci

# 2. 初始化 .env（确保 DATABASE_URL 指向 127.0.0.1:54339）
./scripts/init-env.sh

# 3. 启动本地 PostgreSQL 17
npm run db:up

# 4. 执行数据库迁移
npm run migrate

# 5. （可选）写入演示候选人数据
npm run seed:demo

# 6. 启动开发模式（监听 8790）
npm run dev
```

常用质量检查与测试命令：

```bash
npm run typecheck                                    # TypeScript 类型检查
npm run build                                        # 构建 dist/
node --check web/admin.js web/candidate.js web/report.js web/result.js cli/jobai.mjs  # 前端与 CLI 语法检查
npm test                                             # 运行全部单元测试与集成测试
```

---

## CLI 与零停机迭代

JobAI 自带命令行工具 `cli/jobai.mjs`（`npm run cli -- <command>`），可在本地终端或 AI Coding Agent（Cursor / Codex / Claude Code 等）中直接管理线上系统：

```bash
# 1. 发起本地设备授权配对（在后台「CLI 设备与发布」批准后永久生效）
npm run cli -- auth login --server http://127.0.0.1:8790 --name "dev-laptop"

# 2. 查看线上健康状态与候选人统计
npm run cli -- health --json
npm run cli -- stats --json

# 3. 前端 web/ 零停机热发布与秒级回滚
npm run cli -- web deploy --note "优化候选人页面文案"
npm run cli -- web rollback <WEB-RELEASE-NO|disk>

# 4. 校验并发布代码 / 热更新面试协议
npm run cli -- code check
npm run cli -- code brief-deploy --note "更新面试问题"

# 5. 查看阿里云短信通道状态与发送流水
npm run cli -- sms status
npm run cli -- sms logs --limit 30
```

---

## 目录结构

```text
jobai/
├── agent/                  # 默认岗位面试协议（brief.md）与评分规则（rubric.md）
├── cli/                    # jobai CLI（设备授权、后台运维、前端零停机发布与回滚）
├── docs/                   # 产品设计、系统架构、面试协议与评分规则文档
├── schemas/                # 面试提交 JSON Schema（interview-submission.v1.json）
├── scripts/                # 初始化脚本（init-env.sh）、PG 初始化与演示数据脚本
├── src/
│   ├── db/                 # PostgreSQL 连接池与 15 个幂等 SQL 迁移文件
│   ├── http/               # Hono 应用路由（公开页、MCP、候选人 API、后台与岗位 API）
│   ├── llm/                # 多模型评分与 AI 生成适配层（DeepSeek / Claude / Mock）
│   ├── services/           # 岗位管理、AI 建岗、页面渲染、简历解析、飞书与发布服务
│   └── worker/             # 异步评分、简历初筛与定时日报 Worker
├── tests/                  # 单元测试与端到端集成测试（Vitest）
├── web/                    # 无构建零依赖原生前端（岗位页、结果查询页、个人报告页、提交页、登录页、管理后台）
├── .agents/skills/         # 配套 AI 工作台 Skill（jobai-admin）
├── compose.yaml            # 本地开发数据库 Compose
├── compose.prod.yaml       # 一体化生产部署 Compose
├── Dockerfile              # 多阶段最小化 Node 24 镜像
├── DEPLOY.md               # 生产部署、AI 模型配置与品牌定制指南
├── CONTRIBUTING.md         # 贡献指南
└── SECURITY.md             # 安全设计说明与漏洞反馈策略
```

---

## 延伸文档

- [部署、AI 模型配置与品牌定制指南](./DEPLOY.md)
- [产品与交互设计](./docs/01-产品与交互设计.md)
- [系统架构说明](./docs/02-系统架构.md)
- [面试协议与评分规则](./docs/03-面试协议与评分规则.md)
- [安全策略](./SECURITY.md) · [贡献指南](./CONTRIBUTING.md)

---

## License

本项目采用 [MIT License](./LICENSE) 开源，你可以自由用于企业内部部署、二次开发或商业化定制。
