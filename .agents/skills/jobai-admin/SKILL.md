---
name: jobai-admin
display_name: JobAI 招聘 Agent CLI 运维与代码/页面迭代
description: 通过 hire CLI 管理JobAI 招聘 Agent 系统（AI 初面招聘后台）全量超级管理员能力、前端页面零停机线上迭代及代码/面试协议发布。用于 AI 工作台本地设备永久授权绑定、候选人筛选评估与简历附件管理、HR 岗位账号管理、飞书机器人绑定/日报推送/飞书日历同步、以及本地页面与代码校验构建、零停机发布上线与秒级回滚。不用于候选人自助投递、非本项目网站部署或直接修改生产数据库。
version: "1.0.0"
---

# JobAI 招聘 Agent · CLI 运维与代码/页面迭代

## 1. CLI 入口与 AI 工作台永久授权

项目目录：`<your-project-dir>`

1. 在项目目录运行 `npm run cli -- --help`（或直接运行 `./cli/jobai.mjs --help`）查看全部命令；AI 工作台自动化执行优先附带 `--json`。
2. 每次操作前先运行 `npm run cli -- auth status --json` 核验当前设备永久授权状态与目标服务地址。
3. 首次连接或新增 AI 工作台设备时，发起永久授权配对：
   - 阻塞等待模式：`npm run cli -- auth login --server http://127.0.0.1:8790 --name "<设备名>"`
   - AI 工作台非阻塞模式：`npm run cli -- auth login --server http://127.0.0.1:8790 --name "<设备名>" --no-wait --json`
   将返回的 6 位配对短码（`HIR-XXXXXX`）与 `/admin#cli?code=HIR-XXXXXX` 审批链接交给超级管理员。管理员在后台「CLI 设备与发布」点击 **「批准永久授权」** 后，CLI 自动领取（或运行 `auth claim`）并写入永久令牌（`expires_at = NULL`，与超级管理员具备同等全量权限，持续有效直至后台主动吊销）。
4. 设备凭据保存在 `~/.jobai/credentials.json`（权限 `0600`）。严禁读取、打印、上传或复制该凭据文件内容。

## 2. 全量超级管理员能力路由

完整命令参数与示例见 [references/command-reference.md](references/command-reference.md)：

- **健康与数据总览**：`health`、`stats`
- **永久设备管理**：`auth login / claim / status / whoami / devices / approve / reject / revoke / logout`
- **候选人与简历附件**：`candidates list / get / review / rescore / attachments / attach / detach / schedule`
- **面试日程与飞书日历**：`schedules list / sync / delete`
- **用户与 HR 岗位管理**：`users list / create / update / disable / enable / delete`
- **飞书机器人与自动日报**：`bots list / create / update / test / push-daily / delete`
- **操作审计**：`audit list`

执行任何写操作（状态流转、删除、吊销、发版、回滚）前，先通过对应的 `list` / `get` 命令核对目标 ID 与当前状态；完成后复查实际结果并向用户回报关键单号与变更摘要。

## 3. 代码迭代、页面零停机发布与回滚

标准发版与回滚 SOP 见 [references/iteration-workflow.md](references/iteration-workflow.md)：

1. **仅前端页面迭代（`web/`）**：
   - 修改本地 `web/` 文件后，运行 `npm run cli -- web deploy --note "<迭代说明>" --json`。
   - CLI 自动执行 JS 语法检查（`node --check`）、文件安全过滤（拒绝 `.env`、隐藏文件与越界路径）、计算清单 SHA-256 并推送至服务端零停机生效，生成发布号 `WEB-...`。
   - 发布后用 `npm run cli -- web releases --json` 与 `health --json` 确认 `active_web_release` 与响应头 `X-Hire-Web-Release`。
2. **全栈代码 + 页面 + 协议迭代**：
   - 本地修改后端 `src/`、前端 `web/` 或面试协议 `agent/brief.md` 后，先运行 `npm run cli -- code check --json` 通过 `typecheck` + `build` + `test` 门禁。
   - 运行 `npm run cli -- code deploy --note "<本次迭代说明>" --json`（如同步更新面试协议，附加 `--push-brief`）自动完成校验、页面零停机发布与代码迭代单归档（`CODE-...`）。
   - 仅热更新 AI 面试协议可运行 `npm run cli -- code brief-deploy --note "<说明>" --json`。
3. **秒级回滚**：
   - 页面异常：`npm run cli -- web rollback <WEB-...|disk> --json`
   - 协议异常：`npm run cli -- code rollback <CODE-...|disk> --json`
