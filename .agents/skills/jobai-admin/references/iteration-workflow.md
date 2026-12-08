# 代码与前端页面 CLI 迭代发版 SOP

## 场景 A：前端页面零停机迭代（`web/`）

适用于优化 `web/admin.html`、`web/admin.css`、`web/admin.js`、`web/base.css`、`web/login.html`、`web/index.html` 等页面文件：

1. 先检查当前状态：
   `npm run cli -- auth status --json`
   `npm run cli -- web releases --json`
2. 在本地修改 `web/` 代码（严格遵守JobAI 开源版 UI 规范：品牌色 `#0F62FE`、14px 卡片圆角、36px 等高控件、`<select>` 倒三角右侧 12px 且 `padding-right: 36px`）。
3. 执行零停机发布：
   `npm run cli -- web deploy --note "简述本次页面优化点" --json`
   - CLI 会自动对全部 `.js` 执行 `node --check`，过滤隐藏文件与非法后缀，并计算每个文件及整包 SHA-256。
4. 核验上线结果：
   - 运行 `npm run cli -- health --json` 核对 `active_web_release` 已切换为新发布单号 `WEB-...`。
   - 检查页面响应头 `X-Hire-Web-Release` 与浏览器真实渲染无控制台报错。
5. 若发现页面回归，立即秒级回滚：
   `npm run cli -- web rollback <上一个WEB发布单号或disk> --json`

## 场景 B：全栈代码 + 页面迭代（`src/` + `web/`）

适用于新增/修改后端接口、评分规则、飞书集成或前后端联动改动：

1. 在本地完成 `src/`、`web/` 与 `tests/` 修改。
2. 运行门禁检查：
   `npm run cli -- code check --json`
   确保 `typecheck`（0 错）、`build`（编译通过）、`test`（单测与集成测试全部通过）。
3. 执行一体化发布归档：
   `npm run cli -- code deploy --note "简述本次全栈迭代内容" --json`
   - 自动复跑校验门禁、将最新 `web/` 零停机发布上线，并在服务端 `code_releases` 写入 Git Commit、分支、校验结果与发布号 `CODE-...`。
   - 若本次修改了 `agent/brief.md`，附加 `--push-brief` 同步热更新线上 AI 面试协议。
4. 如需将本地 `src/` 后端改动部署至远程容器环境，按项目 `Dockerfile` 重建镜像重启服务即可；本地 `tsx watch` 开发进程会自动重载后端代码。

## 安全红线

- 严禁读取、输出或提交 `~/.jobai/credentials.json` 或 `.env` 密钥内容。
- 严禁向 `web/` 目录放入 `.env`、私钥或临时调试脚本后再执行 `web deploy`。
- 写操作与发布前务必确认目标 `--server` 地址无误。
