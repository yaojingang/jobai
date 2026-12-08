import { DIMENSION_KEYS } from "../contracts/rubric.js";
import { LLM_FLAGS } from "../contracts/score-output.js";
import { buildSystemPrompt, buildUserPrompt } from "./prompt.js";
import { parseScoreOutput, ScoringError, type ScoreRequest, type ScoreResult, type Scorer } from "./scorer.js";

export type DeepSeekEffort = "low" | "high" | "max";

export interface DeepSeekOptions {
  apiKey: string;
  model: string;
  baseUrl: string;
  effort: DeepSeekEffort;
  timeoutMs?: number;
}

type FetchFn = typeof fetch;

// DeepSeek 的 JSON 模式只保证输出合法 JSON，不校验结构，需要在提示词里给出完整示例
const EXAMPLE = {
  dimensions: DIMENSION_KEYS.map((key) => ({ key, score: 3, evidence: ["候选人原话片段"], reason: "一句话给分依据" })),
  ops_track_confirmed: "content_growth | project | data 三选一",
  highlights: ["亮点"],
  concerns: ["疑点"],
  flags: [`从 ${LLM_FLAGS.join(" / ")} 中选择，没有则为空数组`],
  bonus: { geo: false, seo: false, automation: false, note: "一句话依据" },
  live_interview_questions: ["正式面试建议追问的问题"],
  summary: "100 字以内的整体评价",
};

export const DEEPSEEK_FORMAT_NOTE = `

输出格式：只输出一个 json 对象，不要输出其他文字。字段与类型严格按下面的示例，dimensions 必须包含示例中的全部 11 个 key，score 为 1 到 5 的整数，flags 只能使用示例中列出的取值。
EXAMPLE JSON OUTPUT:
${JSON.stringify(EXAMPLE, null, 2)}`;

interface ChatResponse {
  model?: string;
  choices?: { finish_reason?: string; message?: { content?: string | null } }[];
  error?: { message?: string };
}

export class DeepSeekScorer implements Scorer {
  constructor(
    private readonly opts: DeepSeekOptions,
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  async score(req: ScoreRequest): Promise<ScoreResult> {
    const res = await this.fetchFn(`${this.opts.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.opts.apiKey}` },
      body: JSON.stringify({
        model: this.opts.model,
        thinking: { type: "enabled" },
        reasoning_effort: this.opts.effort,
        response_format: { type: "json_object" },
        max_tokens: 64000,
        messages: [
          { role: "system", content: buildSystemPrompt(req.jobContext) + DEEPSEEK_FORMAT_NOTE },
          { role: "user", content: buildUserPrompt(req.submission, req.track, req.injectionHits, req.jobContext) },
        ],
      }),
      // 思考模式耗时较长；服务端在开始推理前会用空行保活
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10 * 60_000),
    });

    // 非流式响应可能带保活空行，JSON.parse 会忽略首尾空白
    const text = await res.text();
    let data: ChatResponse;
    try {
      data = JSON.parse(text) as ChatResponse;
    } catch {
      throw new ScoringError(`DeepSeek 返回无法解析（HTTP ${res.status}）`);
    }
    if (!res.ok) {
      const reason = data.error?.message ?? "";
      if (res.status === 401) throw new ScoringError("DeepSeek 密钥无效或已失效");
      if (res.status === 402) throw new ScoringError("DeepSeek 账户余额不足");
      if (res.status === 429) throw new ScoringError("DeepSeek 并发或频率超限，稍后重试");
      throw new ScoringError(`DeepSeek 请求失败（HTTP ${res.status}）${reason}`);
    }

    const choice = data.choices?.[0];
    if (choice?.finish_reason === "length") throw new ScoringError("评分输出被截断（max_tokens）");
    if (choice?.finish_reason === "content_filter") throw new ScoringError("DeepSeek 内容审核拦截了这份记录");
    const content = choice?.message?.content?.trim();
    // JSON 模式下非法输出会被替换为空格
    if (!content) throw new ScoringError("DeepSeek 返回了空内容");
    return { output: parseScoreOutput(content), model: data.model ?? this.opts.model };
  }
}
