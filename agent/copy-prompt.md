# 候选人复制的指令

候选人页面提供两种指令，`{code}` 由页面在领取面试码后自动填入。

## 短指令（工作台能联网时使用）

```text
请帮我完成JobAI「GEO 运营」岗位的 AI 初面。
1. 先读取面试说明：https://jobai.example.com/i/geo-ops/brief.md
2. 我的面试码：{code}
请严格按说明的流程，以招聘负责人的名义和我开始一对一面试，一次只问一个问题。
```

适用：Claude、ChatGPT（联网）、Codex、Claude Code、Cursor、Kimi、元宝、OpenClaw 等能读取网页的 AI 工作台。

## 完整指令（工作台无法联网时使用）

页面把 `brief.md` 的正文（去掉 frontmatter）直接拼在下面这段话之后，候选人一次复制整段：

```text
请帮我完成JobAI「GEO 运营」岗位的 AI 初面。我的面试码：{code}
下面是面试说明，请严格按说明的流程，以招聘负责人的名义和我开始一对一面试，一次只问一个问题。

<brief.md 正文>
```

## MCP 安装（二期上线，适合 Claude Desktop、Claude Code、Cursor）

```json
{
  "mcpServers": {
    "jobai": { "url": "https://jobai.example.com/mcp" }
  }
}
```

安装后对 AI 说："用 jobai 开始JobAI 运营面试，面试码 {code}"。MCP 提供 `get_brief`、`start_interview`、`submit_interview` 三个工具。
