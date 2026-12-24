import Anthropic from "@anthropic-ai/sdk";
import {
  DIMENSION_KEYS,
  DOMAIN_FIT_TIERS,
  EVIDENCE_TIERS,
  slotsFor,
  standardFor,
  type DimensionKey,
  type EvidenceTier,
  type OpsTrack,
} from "../contracts/rubric.js";
import {
  applyBarRaiserAudit,
  BarRaiserAuditJsonSchema,
  BarRaiserAuditOutputSchema,
  CHECK_STATUSES,
  CROSS_CHECK_STATUSES,
  LLM_FLAGS,
  ScoreOutputJsonSchema,
  ScoreOutputSchema,
  type AuditReportRecord,
  type BarRaiserAuditOutput,
  type CheckStatus,
  type ScoreOutput,
} from "../contracts/score-output.js";
import type { Submission } from "../contracts/submission.js";
import { computeScore } from "../scoring/compute.js";
import type { Signals } from "../scoring/signals.js";
import type { WorkSnapshot } from "../services/works-fetcher.js";
import {
  buildBarRaiserSystemPrompt,
  buildBarRaiserUserPrompt,
  buildSystemPrompt,
  buildUserPrompt,
  generateDataBoundaryTag,
  type ScoringJobContext,
  type ScoringResumeContext,
} from "./prompt.js";

export interface ScoreRequest {
  submission: Submission;
  track: OpsTrack;
  injectionHits: string[];
  jobContext?: ScoringJobContext;
  resumeContext?: ScoringResumeContext;
  workSnapshots?: WorkSnapshot[];
  signals?: Signals;
  /** 是否开启 Pass 2 Bar Raiser 批判性审计（默认 true，对初评 >= 72 或含风险标记触发） */
  enableBarRaiser?: boolean;
  /** 强制触发 Pass 2 审计（无论初评分高低） */
  forceAudit?: boolean;
}

export interface ScoreResult {
  output: ScoreOutput;
  model: string;
  auditReport?: AuditReportRecord;
}

export interface Scorer {
  score(req: ScoreRequest): Promise<ScoreResult>;
}

export class ScoringError extends Error {}

export const BAR_RAISER_TRIGGER_SCORE = 72;

export function shouldTriggerBarRaiser(pass1Total: number, flags: readonly string[], signals?: Signals, force?: boolean): boolean {
  if (force) return true;
  if (pass1Total >= BAR_RAISER_TRIGGER_SCORE) return true;
  if (flags.some((f) => f !== "paste")) return true;
  if (signals?.impossible_typing_speed || signals?.transcript_rewrite_drift?.suspected || (signals?.prompt_injection.length ?? 0) > 0) {
    return true;
  }
  return false;
}

function normalizeEvidenceTier(raw: unknown): EvidenceTier | undefined {
  if (typeof raw !== "string") return undefined;
  const s = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (s === "e3_artifact" || s === "e3artifact") return "E3_artifact";
  if (s === "e3_falsifiable" || s === "e3falsifiable" || s === "e3") return "E3_falsifiable";
  if (s === "e2") return "E2";
  if (s === "e1") return "E1";
  if (s === "e0") return "E0";
  return (EVIDENCE_TIERS as readonly string[]).includes(raw.trim()) ? (raw.trim() as EvidenceTier) : undefined;
}

function normalizeCheckStatus(raw: unknown): CheckStatus {
  if (typeof raw !== "string") return "unmet";
  const s = raw.trim().toLowerCase();
  if (s === "met" || s === "pass" || s === "yes" || s === "true") return "met";
  if (s === "partial" || s === "part" || s === "half") return "partial";
  return (CHECK_STATUSES as readonly string[]).includes(s) ? (s as CheckStatus) : "unmet";
}

function normalizeCrossStatus(raw: unknown): "verified" | "minor_gap" | "conflict" | "unverifiable" {
  if (typeof raw !== "string") return "unverifiable";
  const s = raw.trim().toLowerCase();
  if ((CROSS_CHECK_STATUSES as readonly string[]).includes(s)) {
    return s as "verified" | "minor_gap" | "conflict" | "unverifiable";
  }
  if (s.includes("conflict") || s.includes("mismatch")) return "conflict";
  if (s.includes("minor") || s.includes("gap")) return "minor_gap";
  if (s.includes("verif") || s.includes("match") || s.includes("consistent")) return "verified";
  return "unverifiable";
}

/** 容忍常见的小偏差：字符串数字、大小写、旧 key 别名、超范围标记 */
function normalize(json: unknown): unknown {
  if (!json || typeof json !== "object") return json;
  const o = { ...(json as Record<string, unknown>) };

  if (typeof o.domain_fit_tier === "string") {
    const up = o.domain_fit_tier.trim().toUpperCase();
    if ((DOMAIN_FIT_TIERS as readonly string[]).includes(up)) o.domain_fit_tier = up;
    else o.domain_fit_tier = "T2";
  }

  if (Array.isArray(o.dimensions)) {
    o.dimensions = o.dimensions.map((d) => {
      if (!d || typeof d !== "object") return d;
      const item = { ...(d as Record<string, unknown>) };
      if (typeof item.score === "string") item.score = Number(item.score);
      if (item.evidence_tier !== undefined) {
        const tier = normalizeEvidenceTier(item.evidence_tier);
        if (tier) item.evidence_tier = tier;
        else delete item.evidence_tier;
      }
      if (Array.isArray(item.atomic_checks)) {
        item.atomic_checks = item.atomic_checks
          .filter((c) => c && typeof c === "object")
          .map((c) => {
            const co = c as Record<string, unknown>;
            return {
              id: String(co.id ?? "").trim() || "check",
              status: normalizeCheckStatus(co.status),
              evidence_quote: String(co.evidence_quote ?? co.quote ?? co.evidence ?? "").trim(),
            };
          });
      }
      if (!Array.isArray(item.evidence)) item.evidence = [];
      if (!Array.isArray(item.counter_evidence)) item.counter_evidence = [];
      if (typeof item.reason !== "string") item.reason = "";
      return item;
    });
  }

  if (o.cross_verification && typeof o.cross_verification === "object") {
    const cv = { ...(o.cross_verification as Record<string, unknown>) };
    for (const field of [
      "timeline_consistency",
      "role_ownership_consistency",
      "metrics_consistency",
      "skill_claim_consistency",
    ]) {
      const entry = cv[field];
      if (entry && typeof entry === "object") {
        const e = entry as Record<string, unknown>;
        cv[field] = {
          status: normalizeCrossStatus(e.status),
          note: String(e.note ?? "").trim(),
          resume_quote: String(e.resume_quote ?? "").trim(),
          interview_quote: String(e.interview_quote ?? "").trim(),
        };
      } else {
        cv[field] = { status: "unverifiable", note: "", resume_quote: "", interview_quote: "" };
      }
    }
    const auth = cv.ai_authenticity_signal;
    if (auth && typeof auth === "object") {
      const a = auth as Record<string, unknown>;
      const st = String(a.status ?? "natural").trim().toLowerCase();
      cv.ai_authenticity_signal = {
        status: st === "suspect_ai" || st === "polished" || st === "natural" ? st : "natural",
        note: String(a.note ?? "").trim(),
        evidence: Array.isArray(a.evidence) ? a.evidence.map((x) => String(x ?? "").trim()).filter(Boolean) : [],
      };
    } else {
      cv.ai_authenticity_signal = { status: "natural", note: "", evidence: [] };
    }
    o.cross_verification = cv;
  }

  if (Array.isArray(o.flags)) {
    o.flags = o.flags.filter((f) => (LLM_FLAGS as readonly unknown[]).includes(f));
  }
  return o;
}

function safeParseJsonObject(text: string): unknown {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  const candidate = match ? match[0] : cleaned;
  try {
    return JSON.parse(candidate);
  } catch {
    // 轻量容错：去除尾逗号与控制字符后再尝试一次
    const repaired = candidate
      .replace(/,\s*([}\]])/g, "$1")
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ");
    return JSON.parse(repaired);
  }
}

/** 解析并校验 Pass 1 评分模型输出，失败时抛出带原因的错误，由任务队列重试 */
export function parseScoreOutput(text: string): ScoreOutput {
  let json: unknown;
  try {
    json = safeParseJsonObject(text);
  } catch {
    throw new ScoringError("评分模型返回的不是 JSON");
  }
  const parsed = ScoreOutputSchema.safeParse(normalize(json));
  if (!parsed.success) {
    throw new ScoringError(`评分结果结构不符：${parsed.error.issues.map((i) => i.message).join("; ")}`);
  }
  return parsed.data;
}

/** 解析并校验 Pass 2 Bar Raiser 审计输出 */
export function parseBarRaiserAuditOutput(text: string): BarRaiserAuditOutput {
  let json: unknown;
  try {
    json = safeParseJsonObject(text);
  } catch {
    throw new ScoringError("Bar Raiser 审计返回的不是 JSON");
  }
  const raw = json && typeof json === "object" ? { ...(json as Record<string, unknown>) } : json;
  if (raw && typeof raw === "object") {
    const r = raw as Record<string, unknown>;
    if (Array.isArray(r.added_flags)) r.added_flags = r.added_flags.filter((f) => (LLM_FLAGS as readonly unknown[]).includes(f));
    else r.added_flags = [];
    if (Array.isArray(r.removed_flags)) r.removed_flags = r.removed_flags.filter((f) => (LLM_FLAGS as readonly unknown[]).includes(f));
    else r.removed_flags = [];
    if (typeof r.domain_fit_tier_override === "string") {
      const up = r.domain_fit_tier_override.trim().toUpperCase();
      r.domain_fit_tier_override = (DOMAIN_FIT_TIERS as readonly string[]).includes(up) ? up : null;
    } else if (r.domain_fit_tier_override !== undefined) {
      r.domain_fit_tier_override = null;
    }
    if (!Array.isArray(r.concerns_append)) r.concerns_append = [];
    if (!Array.isArray(r.live_interview_questions_append)) r.live_interview_questions_append = [];
    if (typeof r.injection_detected !== "boolean") r.injection_detected = false;
    if (typeof r.audit_summary !== "string") r.audit_summary = "";
    if (Array.isArray(r.adjustments)) {
      r.adjustments = r.adjustments
        .filter((a) => a && typeof a === "object" && (DIMENSION_KEYS as readonly unknown[]).includes((a as { key?: unknown }).key))
        .map((a) => {
          const item = { ...(a as Record<string, unknown>) };
          if (item.check_id == null || String(item.check_id).trim() === "") delete item.check_id;
          else item.check_id = String(item.check_id).trim();
          if (item.new_check_status == null || String(item.new_check_status).trim() === "") {
            delete item.new_check_status;
          } else {
            item.new_check_status = normalizeCheckStatus(item.new_check_status);
          }
          if (item.new_evidence_tier == null || String(item.new_evidence_tier).trim() === "") {
            delete item.new_evidence_tier;
          } else {
            const t = normalizeEvidenceTier(item.new_evidence_tier);
            if (t) item.new_evidence_tier = t;
            else delete item.new_evidence_tier;
          }
          if (!item.reason || typeof item.reason !== "string") item.reason = "Bar Raiser 证据复核校准";
          return item;
        });
    } else {
      r.adjustments = [];
    }
  }
  const parsed = BarRaiserAuditOutputSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ScoringError(`Bar Raiser 审计结构不符：${parsed.error.issues.map((i) => i.message).join("; ")}`);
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

    const response = await this.messages.create({
      model: this.model,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {
        effort: "high",
        format: { type: "json_schema", schema: ScoreOutputJsonSchema as unknown as Record<string, unknown> },
      },
      system: buildSystemPrompt(req.jobContext, boundary),
      messages: [{ role: "user", content: userPrompt }],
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
    const pass1Output = parseScoreOutput(text);
    const pass1Computed = computeScore(pass1Output, pass1Output.ops_track_confirmed, {
      signals: req.signals,
      jobRubricConfig: req.jobContext?.rubricConfig,
    });

    if (
      req.enableBarRaiser !== false &&
      shouldTriggerBarRaiser(pass1Computed.total, pass1Output.flags, req.signals, req.forceAudit)
    ) {
      try {
        const auditRes = await this.messages.create({
          model: this.model,
          max_tokens: 8000,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          output_config: {
            effort: "high",
            format: { type: "json_schema", schema: BarRaiserAuditJsonSchema as unknown as Record<string, unknown> },
          },
          system: buildBarRaiserSystemPrompt(req.jobContext, boundary),
          messages: [
            {
              role: "user",
              content: buildBarRaiserUserPrompt({
                pass1UserPrompt: userPrompt,
                pass1Output,
                pass1Computed,
              }),
            },
          ],
        });
        const auditText = auditRes.content
          .filter((b): b is Extract<typeof b, { type: "text" }> => b.type === "text")
          .map((b) => b.text)
          .join("");
        const auditParsed = parseBarRaiserAuditOutput(auditText);
        const merged = applyBarRaiserAudit(pass1Output, auditParsed);
        const finalComputed = computeScore(merged.output, merged.output.ops_track_confirmed, {
          signals: req.signals,
          jobRubricConfig: req.jobContext?.rubricConfig,
        });
        return {
          output: merged.output,
          model: response.model,
          auditReport: {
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
          },
        };
      } catch (err) {
        return {
          output: pass1Output,
          model: response.model,
          auditReport: {
            status: "skipped",
            pass1_total: pass1Computed.total,
            final_total: pass1Computed.total,
            delta: 0,
            adjustments_applied: [],
            added_flags: [],
            injection_detected: false,
            audit_summary: "Bar Raiser 审计异常，已安全降级保留 Pass 1 结果",
            skip_reason: err instanceof Error ? err.message : String(err),
          },
        };
      }
    }

    return {
      output: pass1Output,
      model: response.model,
      auditReport: {
        status: "not_triggered",
        pass1_total: pass1Computed.total,
        final_total: pass1Computed.total,
        delta: 0,
        adjustments_applied: [],
        added_flags: [],
        injection_detected: false,
        audit_summary: "未触发 Bar Raiser 阈值",
      },
    };
  }
}

/**
 * 本地开发与测试用的规则评分器（v2.1）：按原话证据生成原子检查项、证据等级与交叉核验结构。
 * 仅用于跑通流程，结果不代表真实评估。
 */
export class MockScorer implements Scorer {
  async score(req: ScoreRequest): Promise<ScoreResult> {
    const { submission: sub, track } = req;
    const hasReachableWork = (req.workSnapshots ?? []).some((w) => w.status === "reachable") || (sub.supplements?.works?.length ?? 0) > 0;
    const answer = (slot: string) => {
      const q = sub.qa.find((x) => x.slot === slot);
      if (!q || q.status === "skipped") return "";
      return [q.answer, ...(q.follow_ups ?? []).map((f) => f.answer)].join(" ");
    };

    const fullText = `${sub.context.summary} ${sub.supplements?.geo_seo_automation ?? ""} ${sub.qa.map((q) => q.answer).join(" ")}`;
    const isT1 = /GEO|SEO|SEM|小红书|知乎|公众号|抖音|KOL|KOC|搜索流量|自然流量|内容矩阵/i.test(fullText);
    const isT2 = /项目管理|客户交付|增长|转化率|漏斗|数据分析|品牌|营销/i.test(fullText);
    const domainFitTier = isT1 ? "T1" : isT2 ? "T2" : "T3";

    const dimensions = DIMENSION_KEYS.map((key: DimensionKey) => {
      const text = slotsFor(key, sub.brief_version).map(answer).join(" ").trim();
      const first = text.split(/[。！？\n]/).find((s) => s.trim()) ?? "";
      const std = standardFor(key, track);
      const hasNum = /\d/.test(text);
      const hasIter = /(持续|一直|每周|每天|每月|个月|迭代|版|闭环|验证|复盘|抽查|人工|核对)/.test(text);
      const hasDetail = text.length >= 45;

      const checks = std.checks.map((c, idx) => {
        if (!text) return { id: c.id, status: "unmet" as CheckStatus, evidence_quote: "" };
        if (c.bar_raiser) {
          const ok = hasReachableWork && hasNum && hasIter && hasDetail;
          return { id: c.id, status: (ok ? "met" : hasIter && hasNum ? "partial" : "unmet") as CheckStatus, evidence_quote: first.slice(0, 80) };
        }
        const status: CheckStatus =
          idx === 0
            ? hasDetail
              ? "met"
              : "partial"
            : idx === 1
              ? hasNum || hasDetail
                ? "met"
                : "partial"
              : idx === 2
                ? hasNum
                  ? "met"
                  : "partial"
                : hasIter
                  ? "met"
                  : "partial";
        return { id: c.id, status, evidence_quote: first.slice(0, 80) };
      });

      const evidence_tier: EvidenceTier = !text
        ? "E0"
        : hasReachableWork && hasNum && hasIter
          ? "E3_artifact"
          : hasNum && hasIter && hasDetail
            ? "E3_falsifiable"
            : hasDetail
              ? "E2"
              : "E1";

      return {
        key,
        atomic_checks: checks,
        counter_evidence: hasReachableWork ? [] : ["未附外部公开工件链接"],
        evidence_tier,
        evidence: first ? [first.trim().slice(0, 80)] : [],
        reason: "规则模拟评分（v2.1 原子清单）",
      };
    });

    const output: ScoreOutput = {
      ops_track_confirmed: track,
      domain_fit_tier: domainFitTier,
      cross_verification: {
        timeline_consistency: { status: req.resumeContext ? "verified" : "unverifiable", note: "本地模拟核验", resume_quote: "", interview_quote: "" },
        role_ownership_consistency: { status: req.resumeContext ? "verified" : "unverifiable", note: "本地模拟核验", resume_quote: "", interview_quote: "" },
        metrics_consistency: { status: "unverifiable", note: "本地模拟核验", resume_quote: "", interview_quote: "" },
        skill_claim_consistency: { status: req.resumeContext ? "verified" : "unverifiable", note: "本地模拟核验", resume_quote: "", interview_quote: "" },
        ai_authenticity_signal: { status: "natural", note: "本地模拟评估", evidence: [] },
      },
      dimensions,
      highlights: ["本地模拟评分（v2.1 原子清单），未调用外部 LLM"],
      concerns: [],
      flags: [],
      bonus: {
        geo: /GEO|AI 搜索|AI 回答/i.test(fullText),
        seo: /SEO/i.test(fullText),
        automation: /(自动化|工作流|脚本|n8n|Zapier|MCP|流水线)/i.test(fullText),
        note: "关键词匹配（本地模拟）",
      },
      live_interview_questions: ["请具体演示你提到的工具或流程，并展开讲讲改造前后的数据基线。"],
      summary: "本地模拟评分结果（v2.1），仅用于验证流程。",
    };
    const parsed = ScoreOutputSchema.parse(output);
    const computed = computeScore(parsed, track, { signals: req.signals, jobRubricConfig: req.jobContext?.rubricConfig });
    return {
      output: parsed,
      model: "mock",
      auditReport: {
        status: "clean",
        auditor_model: "mock",
        cross_model: false,
        pass1_total: computed.total,
        final_total: computed.total,
        delta: 0,
        adjustments_applied: [],
        added_flags: [],
        injection_detected: false,
        audit_summary: "本地模拟审计通过",
      },
    };
  }
}
