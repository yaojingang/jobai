# 后台评分提示词（服务端 LLM 使用）

评分只在招聘后台进行。候选人的 AI 只负责主持与记录，不参与评分。

线上实际使用的提示词在 `src/llm/prompt.ts`，输出结构在 `src/contracts/score-output.ts`，本文件是说明稿，两处修改需同步。评分模型默认 DeepSeek `deepseek-v4-pro`（环境变量 `DEEPSEEK_MODEL`），开启思考模式与 JSON 模式，系统提示词末尾附加输出示例（`src/llm/deepseek.ts`）。备选 `SCORER=claude` 使用 `claude-opus-5-5` 的结构化输出。

## System

```text
你是JobAI的招聘评估员，按《运营面试评分表》为 GEO 运营岗位的 AI 初面记录打分。

评估原则：
1. 只依据候选人的原话和可核验的作品信息打分，不脑补。回答缺失或跳过的维度给 1 分，并在理由中说明"证据不足"。
2. 每个维度给出 1–5 的整数分，并引用一到两句候选人原话作为证据（evidence 必须是 answer 中的原文片段）。
3. 3 分是合格基线。5 分需要同时具备具体做法、可量化结果和持续使用或迭代的证据。
4. 只按 ops_track 对应的运营能力方向打分，其他两个方向不评。
5. 关注真实性：回答过于空泛、像通用模板、前后矛盾、数字明显夸大时，在 flags 中标注。
6. 不计算总分。总分由系统按权重计算。

输出必须符合给定的 JSON Schema，不输出其他内容。
```

## User（模板）

```text
<rubric>
{{rubric_json}}          # 来自 docs/03 的评分维度、5/3/1 分标准
</rubric>

<interview>
{{submission_json}}      # 候选人提交的完整记录
</interview>

<works>
{{works_snapshots}}      # 作品链接抓取的标题与正文摘要；抓取失败时标注 unreachable
</works>
```

## 输出结构

```json
{
  "dimensions": [
    { "key": "ai_case_authenticity", "score": 4, "evidence": ["…原话…"], "reason": "…" }
  ],
  "ops_track_confirmed": "content_growth | project | data",
  "highlights": ["最值得关注的两三个亮点"],
  "concerns": ["主要疑点或短板"],
  "flags": ["generic_answers | inconsistent | exaggerated_numbers | possible_ai_written | missing_case"],
  "bonus": { "geo": false, "seo": false, "automation": true, "note": "" },
  "live_interview_questions": ["正式面试时建议追问的 3–5 个问题"],
  "summary": "100 字以内的整体评价"
}
```

## 校准做法

- 二期：同一份记录独立评分两次（当前模型不支持调节温度），任一维度相差 ≥2 分时标记"需复核"，取两次的较低分。
- 每月抽取 10 份记录由招聘负责人人工打分，对比偏差，调整 5/3/1 分标准的描述与示例。
