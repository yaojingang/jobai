import { DIMENSION_KEYS, DOMAIN_FIT_TIERS, EVIDENCE_TIERS, standardFor } from "../contracts/rubric.js";
import { applyBarRaiserAudit, LLM_FLAGS, type AuditReportRecord } from "../contracts/score-output.js";
import { computeScore } from "../scoring/compute.js";
import {
  buildBarRaiserSystemPrompt,
  buildBarRaiserUserPrompt,
  buildSystemPrompt,
  buildUserPrompt,
  generateDataBoundaryTag,
} from "./prompt.js";
import {
  parseBarRaiserAuditOutput,
  parseScoreOutput,
  ScoringError,
  shouldTriggerBarRaiser,
  type ScoreRequest,
  type ScoreResult,
  type Scorer,
} from "./scorer.js";

export type DeepSeekEffort = "low" | "high" | "max";

export interface DeepSeekOptions {
  apiKey: string;
  model: string;
  baseUrl: string;
  effort: DeepSeekEffort;
  timeoutMs?: number;
}

type FetchFn = typeof fetch;

// DeepSeek 的 JSON 模式只保证输出合法 JSON，不校验结构，需要在提示词里给出完整 v2.1 示例（证据先行顺序）
const EXAMPLE = {
  ops_track_confirmed: "content_growth | project | data 三选一",
  domain_fit_tier: `${DOMAIN_FIT_TIERS.join(" | ")} 三选一`,
  cross_verification: {
    timeline_consistency: { status: "verified | minor_gap | conflict | unverifiable", note: "一句话说明", resume_quote: "", interview_quote: "" },
    role_ownership_consistency: { status: "verified | minor_gap | conflict | unverifiable", note: "一句话说明", resume_quote: "", interview_quote: "" },
    metrics_consistency: { status: "verified | minor_gap | conflict | unverifiable", note: "一句话说明", resume_quote: "", interview_quote: "" },
    skill_claim_consistency: { status: "verified | minor_gap | conflict | unverifiable", note: "一句话说明", resume_quote: "", interview_quote: "" },
    ai_authenticity_signal: { status: "natural | polished | suspect_ai", note: "一句话说明", evidence: [] },
  },
  dimensions: DIMENSION_KEYS.map((key) => ({
    key,
    atomic_checks: standardFor(key, "content_growth").checks.map((c) => ({
      id: c.id,
      status: "met | partial | unmet",
      evidence_quote: "候选人原话短句，unmet 时可留空",
    })),
    counter_evidence: ["刻意找出的缺失点、模糊归因或待核实疑点"],
    evidence_tier: `${EVIDENCE_TIERS.join(" | ")}`,
    evidence: ["核心候选人原话片段"],
    reason: "一句话总结该维度判定依据",
  })),
  highlights: ["亮点"],
  concerns: ["疑点"],
  flags: [`从 ${LLM_FLAGS.join(" / ")} 中选择，没有则为空数组`],
  bonus: { geo: false, seo: false, automation: false, note: "一句话实证依据" },
  live_interview_questions: ["正式面试建议追问的问题"],
  summary: "120 字以内的整体评价",
};

export const DEEPSEEK_FORMAT_NOTE = `

输出格式：只输出一个合法 json 对象，不要输出其他文字。字符串值内部引用候选人原话时请使用中文引号「」或单引号，严禁出现未转义的英文双引号 " 或原始换行。字段顺序与类型严格按下方示例（务必先填 atomic_checks、counter_evidence、evidence_tier，不需要输出数字总分），dimensions 必须包含示例中的全部 11 个 key，flags 只能使用示例中列出的取值。
EXAMPLE JSON OUTPUT:
${JSON.stringify(EXAMPLE, null, 2)}`;

const BAR_RAISER_EXAMPLE = {
  adjustments: [
    {
      key: "ai_case_authenticity",
      check_id: "c3_baseline",
      new_check_status: "partial",
      new_evidence_tier: "E2",
      reason: "concerns 明确指出缺少改造前耗时基线且无外部工件，原判定偏宽",
    },
  ],
  added_flags: [],
  removed_flags: [],
  domain_fit_tier_override: null,
  concerns_append: [],
  live_interview_questions_append: [],
  injection_detected: false,
  audit_summary: "一句话总结本次 Bar Raiser 审计结论",
};

export const BAR_RAISER_FORMAT_NOTE = `

输出格式：只输出一个合法 json 对象，字符串值内禁止未转义英文双引号 "（请用「」或单引号）。domain_fit_tier_override 仅在需下调相关性等级时填 "T2" 或 "T3"，否则填 null；无调整时 adjustments 为空数组 []。
EXAMPLE JSON OUTPUT:
${JSON.stringify(BAR_RAISER_EXAMPLE, null, 2)}`;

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

  private async callChat(systemContent: string, userContent: string, maxTokens: number): Promise<{ content: string; model: string }> {
    const res = await this.fetchFn(`${this.opts.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.opts.apiKey}` },
      body: JSON.stringify({
        model: this.opts.model,
        thinking: { type: "enabled" },
        reasoning_effort: this.opts.effort,
        response_format: { type: "json_object" },
        max_tokens: maxTokens,
        messages: [
          { role: "system", content: systemContent },
          { role: "user", content: userContent },
        ],
      }),
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10 * 60_000),
    });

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
    if (!content) throw new ScoringError("DeepSeek 返回了空内容");
    return { content, model: data.model ?? this.opts.model };
  }

  async score(req: ScoreRequest): Promise<ScoreResult> {
    const boundary = generateDataBoundaryTag();
    const userPrompt = buildUserPrompt(
      req.submission,
      req.track,
      req.injectionHits,
      req.jobContext,
      req.resumeContext,
      req.workSnapshots,
      req.signals,
      boundary,
    );

    const pass1Res = await this.callChat(buildSystemPrompt(req.jobContext, boundary) + DEEPSEEK_FORMAT_NOTE, userPrompt, 64000);
    const pass1Output = parseScoreOutput(pass1Res.content);
    const pass1Computed = computeScore(pass1Output, pass1Output.ops_track_confirmed, {
      signals: req.signals,
      jobRubricConfig: req.jobContext?.rubricConfig,
    });

    if (
      req.enableBarRaiser !== false &&
      shouldTriggerBarRaiser(pass1Computed.total, pass1Output.flags, req.signals, req.forceAudit)
    ) {
      try {
        const auditRes = await this.callChat(
          buildBarRaiserSystemPrompt(req.jobContext, boundary) + BAR_RAISER_FORMAT_NOTE,
          buildBarRaiserUserPrompt({ pass1UserPrompt: userPrompt, pass1Output, pass1Computed }),
          32768,
        );
        const auditParsed = parseBarRaiserAuditOutput(auditRes.content);
        const merged = applyBarRaiserAudit(pass1Output, auditParsed);
        const finalComputed = computeScore(merged.output, merged.output.ops_track_confirmed, {
          signals: req.signals,
          jobRubricConfig: req.jobContext?.rubricConfig,
        });
        const auditReport: AuditReportRecord = {
          status: merged.applied.length > 0 || merged.addedFlags.length > 0 ? "applied" : "clean",
          auditor_model: auditRes.model,
          cross_model: false,
          pass1_total: pass1Computed.total,
          final_total: finalComputed.total,
          delta: finalComputed.total - pass1Computed.total,
          adjustments_applied: merged.applied,
          added_flags: merged.addedFlags,
          injection_detected: auditParsed.injection_detected,
          audit_summary: auditParsed.audit_summary || "Bar Raiser 复核完成",
        };
        return { output: merged.output, model: pass1Res.model, auditReport };
      } catch (err) {
        return {
          output: pass1Output,
          model: pass1Res.model,
          auditReport: {
            status: "skipped",
            pass1_total: pass1Computed.total,
            final_total: pass1Computed.total,
            delta: 0,
            adjustments_applied: [],
            added_flags: [],
            injection_detected: false,
            audit_summary: "Bar Raiser 审计超时或异常，已优雅降级保留 Pass 1 结果",
            skip_reason: err instanceof Error ? err.message : String(err),
          },
        };
      }
    }

    return {
      output: pass1Output,
      model: pass1Res.model,
      auditReport: {
        status: "not_triggered",
        pass1_total: pass1Computed.total,
        final_total: pass1Computed.total,
        delta: 0,
        adjustments_applied: [],
        added_flags: [],
        injection_detected: false,
        audit_summary: "未达到 Bar Raiser 审计触发阈值",
      },
    };
  }
}
