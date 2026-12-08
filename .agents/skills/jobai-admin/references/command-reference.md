# JobAI 招聘 Agent CLI 命令参考（`hire`）

入口：`npm run cli -- <模块> <子命令> [选项]`（所有命令均支持 `--json` 输出结构化 JSON，支持 `--server <URL>` 临时覆盖服务地址）。

## 1. 设备永久授权 (`auth`)

| 命令 | 说明 |
|---|---|
| `auth login --server <URL> [--name <名>] [--timeout 300] [--no-wait]` | 发起配对获取 `HIR-XXXXXX` 与审批链接；默认轮询等待管理员批准并保存永久令牌 |
| `auth claim --server <URL> --code <HIR-XXXXXX> --poll-secret <secret>` | 配合 `--no-wait` 在管理员批准后领取并保存永久令牌 |
| `auth status` | 校验本机永久授权状态与目标服务端连通性 |
| `auth whoami` | 查看当前永久设备身份与角色（`super_admin`） |
| `auth devices` | 列出所有待审批、永久授权中、已吊销的 CLI 设备 |
| `auth approve <HIR-XXXXXX\|id>` | 通过已授权 CLI 批准另一台待配对设备 |
| `auth reject <HIR-XXXXXX\|id>` | 拒绝待配对设备 |
| `auth revoke <deviceId>` | 立即吊销设备永久授权 |
| `auth logout [--revoke]` | 删除本机 `~/.jobai/credentials.json`（加 `--revoke` 同时吊销服务端令牌） |

## 2. 候选人、简历附件与面试安排 (`candidates` / `schedules`)

```bash
# 查看核心统计与 14 日趋势
npm run cli -- stats --json

# 筛选候选人（按进度/回答Agent/方向/推荐结论/关键词/排序）
npm run cli -- candidates list --status new --agent "Claude Code" --rec 优先约面 --sort score_desc --json

# 查看候选人完整详情（评分、11 维度、问答、简历附件、面试日程）
npm run cli -- candidates get 2 --json

# 更新候选人状态与备注
npm run cli -- candidates review 2 --status invite --notes "已约周三下午复试" --json

# 触发重新 AI 评分
npm run cli -- candidates rescore 2 --json

# 上传/查看/删除简历附件
npm run cli -- candidates attach 2 ./resume.pdf --json
npm run cli -- candidates attachments 2 --json
npm run cli -- candidates detach 2 1 --json

# 安排面试并自动同步飞书日历
npm run cli -- candidates schedule 2 \
  --title "GEO 运营复试 - 林晓" \
  --start "2026-12-08T14:00:00+08:00" \
  --end "2026-12-08T15:00:00+08:00" \
  --interviewer "招聘负责人" \
  --location "飞书视频会议" --json

# 管理面试日程与重试日历同步
npm run cli -- schedules list --json
npm run cli -- schedules sync 1 --json
npm run cli -- schedules delete 1 --json
```

## 3. 用户与 HR 岗位管理 (`users`)

```bash
npm run cli -- users list --json
npm run cli -- users create --username hr_zhang --name "张敏" --password "StrongPassword123" --role hr --title "HRBP" --email hr@example.com --json
npm run cli -- users update 1 --title "高级招聘经理" --json
npm run cli -- users disable 1 --json
npm run cli -- users enable 1 --json
npm run cli -- users delete 1 --json
```

## 4. 飞书机器人与自动日报 (`bots`)

```bash
npm run cli -- bots list --json
npm run cli -- bots create \
  --name "招聘核心群机器人" \
  --webhook "https://open.feishu.cn/open-apis/bot/v2/hook/xxxx" \
  --secret "可选签名密钥" \
  --daily-enabled true \
  --daily-time "18:00" \
  --calendar-enabled true \
  --app-id "cli_xxxx" \
  --app-secret "app_secret_xxxx" \
  --calendar-id "primary" --json

npm run cli -- bots test 1 --json
npm run cli -- bots push-daily 1 --json
npm run cli -- bots delete 1 --json
```

## 5. 前端页面发布、代码迭代与审计 (`web` / `code` / `audit`)

```bash
# 查看本地 Git、构建与远端线上版本
npm run cli -- code status --json

# 仅执行本地类型检查 + 构建 + 单元测试/集成测试
npm run cli -- code check --json

# 仅推送本地 web/ 前端页面零停机生效
npm run cli -- web deploy --note "优化候选人列表筛选栏" --json
npm run cli -- web releases --json
npm run cli -- web rollback WEB-20261207-140000-ABCD --json
npm run cli -- web rollback disk --json

# 全流程代码 + 页面迭代发布（可选同步热更新面试协议 brief.md）
npm run cli -- code deploy --note "新增候选人导出与详情图表优化" --push-brief --json
npm run cli -- code brief-deploy --note "更新 Q10 考察口径" --json
npm run cli -- code releases --json
npm run cli -- code rollback disk --json

# 查询审计日志
npm run cli -- audit list --limit 30 --json
```
