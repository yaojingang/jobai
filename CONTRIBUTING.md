# Contributing to JobAI

感谢你对 **JobAI** 开源项目的关注与支持！欢迎通过 Issue、Discussion 或 Pull Request 参与贡献。

## 开发环境准备

- Node.js >= 24
- Docker & Docker Compose（用于运行本地 PostgreSQL 17）

```bash
# 1. 安装依赖
npm ci

# 2. 初始化本地环境变量
./scripts/init-env.sh

# 3. 启动本地数据库（监听 127.0.0.1:54339）
npm run db:up

# 4. 执行数据库迁移并启动开发服务
npm run migrate
npm run dev
```

## 提交前检查

提交 Pull Request 前，请确保以下命令全部通过：

```bash
npm run typecheck
npm run build
node --check web/admin.js && node --check web/candidate.js
npm test
```

## 分支与提交规范

- `feat:` 新增功能（如新的 AI 评分供应商、岗位模板或通知渠道）
- `fix:` 缺陷修复
- `docs:` 文档与部署指南完善
- `refactor:` 代码重构（不改变外部行为）
- `test:` 单元测试或集成测试补充

## 隐私与安全注意事项

- **严禁提交 `.env` 文件**、真实 API Key、真实候选人简历/手机号或企业内网地址。
- 新增外部 HTTP 请求（如 Webhook、自定义 AI 网关）时，请务必沿用 `src/lib/net.ts` 的 SSRF 防护校验。
- 新增涉及候选人隐私的字段时，请参考 `src/lib/crypto.ts`（AES-256-GCM 加密）与脱敏展示规范。
