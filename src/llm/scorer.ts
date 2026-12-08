import Anthropic from "@anthropic-ai/sdk";
import { DIMENSION_KEYS, slotsFor, type OpsTrack } from "../contracts/rubric.js";
import { LLM_FLAGS, ScoreOutputJsonSchema, ScoreOutputSchema, type ScoreOutput } from "../contracts/score-output.js";
import type { Submission } from "../contracts/submission.js";
import { buildSystemPrompt, buildUserPrompt, type ScoringJobContext } from "./prompt.js";

export interface ScoreRequest {
  submission: Submission;
  track: OpsTrack;
  injectionHits: string[];
  jobContext?: ScoringJobContext;
}

export interface ScoreResult {
  output: ScoreOutput;
  model: string;
}

export interface Scorer {
  score(req: ScoreRequest): Promise<ScoreResult>;
}

export class ScoringError extends Error {}

/** 容忍常见的小偏差：分数写成字符串、给出评分表以外的标记 */
function normalize(json: unknown): unknown {
  if (!json || typeof json !== "object") return json;
  const o = { ...(json as Record<string, unknown>) };
  if (Array.isArray(o.dimensions)) {
    o.dimensions = o.dimensions.map((d) =>
      d && typeof d === "object" && typeof (d as { score?: unknown }).score === "string"
        ? { ...d, score: Number((d as { score: string }).score) }
        : d,
    );
  }
  if (Array.isArray(o.flags)) o.flags = o.flags.filter((f) => (LLM_FLAGS as readonly unknown[]).includes(f));
  return o;
}

/** 解析并校验模型输出，失败时抛出带原因的错误，由任务队列重试 */
export function parseScoreOutput(text: string): ScoreOutput {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ScoringError("评分模型返回的不是 JSON");
  }
  const parsed = ScoreOutputSchema.safeParse(normalize(json));
  if (!parsed.success) {
    throw new ScoringError(`评分结果结构不符：${parsed.error.issues.map((i) => i.message).join("; ")}`);
  }
  return parsed.data;
}

type MessagesClient = Pick<Anthropic["beta"]["messages"], "create">;

export class ClaudeScorer implements Scorer {
  private readonly messages: MessagesClient;

  constructor(
    private readonly model: string,
    client?: { beta: { messages: MessagesClient } },
  ) {
    // 不传 apiKey：SDK 依次读取 ANTHROPIC_API_KEY、ANTHROPIC_AUTH_TOKEN 与 `ant auth login` 的登录信息
    this.messages = (client ?? new Anthropic()).beta.messages;
  }

  async score(req: ScoreRequest): Promise<ScoreResult> {
    const response = await this.messages.create({
      model: this.model,
      max_tokens: 16000,
      // 安全分类器拒答时由服务端按类别改用推荐模型重跑
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {
        effort: "high",
        format: { type: "json_schema", schema: ScoreOutputJsonSchema as unknown as Record<string, unknown> },
      },
      system: buildSystemPrompt(req.jobContext),
      messages: [{ role: "user", content: buildUserPrompt(req.submission, req.track, req.injectionHits, req.jobContext) }],
    });

    if (response.stop_reason === "refusal") {
      throw new ScoringError(`评分模型拒绝了请求：${response.stop_details?.category ?? "未知类别"}`);
    }
    if (response.stop_reason === "max_tokens") {
      throw new ScoringError("评分输出被截断（max_tokens）");
    }
    const text = response.content
      .filter((b): b is Extract<typeof b, { type: "text" }> => b.type === "text")
      .map((b) => b.text)
      .join("");
    return { output: parseScoreOutput(text), model: response.model };
  }
}

/**
 * 本地开发与测试用的规则评分：按回答里是否有数字、持续使用、迭代等信号给分。
 * 仅用于跑通流程，结果不代表真实评估。
 */
export class MockScorer implements Scorer {
  async score(req: ScoreRequest): Promise<ScoreResult> {
    const { submission: sub, track } = req;
    const answer = (slot: string) => {
      const q = sub.qa.find((x) => x.slot === slot);
      if (!q || q.status === "skipped") return "";
      return [q.answer, ...(q.follow_ups ?? []).map((f) => f.answer)].join(" ");
    };
    const rate = (text: string) => {
      if (!text.trim()) return 1;
      let s = 2;
      if (text.length >= 40) s += 1;
      if (/\d/.test(text)) s += 1;
      if (/(持续|一直|每周|每天|每月|个月|迭代|版|闭环|验证|复盘)/.test(text)) s += 1;
      return Math.min(5, s);
    };
    const dimensions = DIMENSION_KEYS.map((key) => {
      const text = slotsFor(key, sub.brief_version).map(answer).join(" ");
      const first = text.split(/[。！？\n]/).find((s) => s.trim()) ?? "";
      return {
        key,
        score: rate(text),
        evidence: first ? [first.trim().slice(0, 80)] : [],
        reason: "规则评分（本地模拟）",
      };
    });
    const extra = `${sub.supplements?.geo_seo_automation ?? ""} ${sub.qa.map((q) => q.answer).join(" ")}`;
    const output: ScoreOutput = {
      dimensions,
      ops_track_confirmed: track,
      highlights: ["本地模拟评分，未调用评分模型"],
      concerns: [],
      flags: [],
      bonus: {
        geo: /GEO|AI 搜索|AI 回答/i.test(extra),
        seo: /SEO/i.test(extra),
        automation: /(自动化|工作流|脚本|n8n|Zapier|MCP)/i.test(extra),
        note: "关键词匹配",
      },
      live_interview_questions: ["请具体演示你提到的工具或流程。"],
      summary: "本地模拟评分结果，仅用于验证流程。",
    };
    return { output: ScoreOutputSchema.parse(output), model: "mock" };
  }
}
