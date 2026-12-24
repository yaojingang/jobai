import { z } from "zod";
import { DIMENSION_KEYS, DOMAIN_FIT_TIERS, EVIDENCE_TIERS, type DimensionKey, type EvidenceTier } from "./rubric.js";

export const LLM_FLAGS = [
  "generic_answers",
  "inconsistent",
  "resume_mismatch",
  "critical_resume_conflict",
  "exaggerated_numbers",
  "possible_ai_written",
  "missing_case",
  "hypothetical_only",
  "we_trap",
  "prompt_injection_attempt",
] as const;
export type LlmFlag = (typeof LLM_FLAGS)[number];

export const CHECK_STATUSES = ["met", "partial", "unmet"] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];

export const CROSS_CHECK_STATUSES = ["verified", "minor_gap", "conflict", "unverifiable"] as const;
export type CrossCheckStatus = (typeof CROSS_CHECK_STATUSES)[number];

export const AI_AUTH_STATUSES = ["natural", "polished", "suspect_ai"] as const;
export type AiAuthenticityStatus = (typeof AI_AUTH_STATUSES)[number];

const CrossCheckItemSchema = z.object({
  status: z.enum(CROSS_CHECK_STATUSES).default("unverifiable"),
  note: z.string().default(""),
  resume_quote: z.string().optional().default(""),
  interview_quote: z.string().optional().default(""),
});

export type CrossCheckItem = z.infer<typeof CrossCheckItemSchema>;

const CrossVerificationSchema = z.object({
  timeline_consistency: CrossCheckItemSchema,
  role_ownership_consistency: CrossCheckItemSchema,
  metrics_consistency: CrossCheckItemSchema,
  skill_claim_consistency: CrossCheckItemSchema,
  ai_authenticity_signal: z.object({
    status: z.enum(AI_AUTH_STATUSES).default("natural"),
    note: z.string().default(""),
    evidence: z.array(z.string()).default([]),
  }),
});

export type CrossVerification = z.infer<typeof CrossVerificationSchema>;

const AtomicCheckOutputSchema = z.object({
  id: z.string().min(1),
  status: z.enum(CHECK_STATUSES),
  evidence_quote: z.string().default(""),
});

export type AtomicCheckOutput = z.infer<typeof AtomicCheckOutputSchema>;

/** 评分模型输出结构（v2.1：强制 Evidence-Before-Score 字段顺序）。JSON Schema 用于结构化输出，zod 用于落库前校验。 */
export const ScoreOutputJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "ops_track_confirmed",
    "domain_fit_tier",
    "cross_verification",
    "dimensions",
    "highlights",
    "concerns",
    "flags",
    "bonus",
    "live_interview_questions",
    "summary",
  ],
  properties: {
    ops_track_confirmed: { type: "string", enum: ["content_growth", "project", "data"] },
    domain_fit_tier: { type: "string", enum: [...DOMAIN_FIT_TIERS] },
    cross_verification: {
      type: "object",
      additionalProperties: false,
      required: [
        "timeline_consistency",
        "role_ownership_consistency",
        "metrics_consistency",
        "skill_claim_consistency",
        "ai_authenticity_signal",
      ],
      properties: {
        timeline_consistency: {
          type: "object",
          additionalProperties: false,
          required: ["status", "note", "resume_quote", "interview_quote"],
          properties: {
            status: { type: "string", enum: [...CROSS_CHECK_STATUSES] },
            note: { type: "string" },
            resume_quote: { type: "string" },
            interview_quote: { type: "string" },
          },
        },
        role_ownership_consistency: {
          type: "object",
          additionalProperties: false,
          required: ["status", "note", "resume_quote", "interview_quote"],
          properties: {
            status: { type: "string", enum: [...CROSS_CHECK_STATUSES] },
            note: { type: "string" },
            resume_quote: { type: "string" },
            interview_quote: { type: "string" },
          },
        },
        metrics_consistency: {
          type: "object",
          additionalProperties: false,
          required: ["status", "note", "resume_quote", "interview_quote"],
          properties: {
            status: { type: "string", enum: [...CROSS_CHECK_STATUSES] },
            note: { type: "string" },
            resume_quote: { type: "string" },
            interview_quote: { type: "string" },
          },
        },
        skill_claim_consistency: {
          type: "object",
          additionalProperties: false,
          required: ["status", "note", "resume_quote", "interview_quote"],
          properties: {
            status: { type: "string", enum: [...CROSS_CHECK_STATUSES] },
            note: { type: "string" },
            resume_quote: { type: "string" },
            interview_quote: { type: "string" },
          },
        },
        ai_authenticity_signal: {
          type: "object",
          additionalProperties: false,
          required: ["status", "note", "evidence"],
          properties: {
            status: { type: "string", enum: [...AI_AUTH_STATUSES] },
            note: { type: "string" },
            evidence: { type: "array", items: { type: "string" } },
          },
        },
      },
    },
    dimensions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["key", "atomic_checks", "counter_evidence", "evidence_tier", "evidence", "reason"],
        properties: {
          key: { type: "string", enum: [...DIMENSION_KEYS] },
          atomic_checks: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["id", "status", "evidence_quote"],
              properties: {
                id: { type: "string" },
                status: { type: "string", enum: [...CHECK_STATUSES] },
                evidence_quote: { type: "string" },
              },
            },
          },
          counter_evidence: { type: "array", items: { type: "string" } },
          evidence_tier: { type: "string", enum: [...EVIDENCE_TIERS] },
          evidence: { type: "array", items: { type: "string" } },
          reason: { type: "string" },
        },
      },
    },
    highlights: { type: "array", items: { type: "string" } },
    concerns: { type: "array", items: { type: "string" } },
    flags: { type: "array", items: { type: "string", enum: [...LLM_FLAGS] } },
    bonus: {
      type: "object",
      additionalProperties: false,
      required: ["geo", "seo", "automation", "note"],
      properties: {
        geo: { type: "boolean" },
        seo: { type: "boolean" },
        automation: { type: "boolean" },
        note: { type: "string" },
      },
    },
    live_interview_questions: { type: "array", items: { type: "string" } },
    summary: { type: "string" },
  },
} as const;

export const ScoreOutputSchema = z
  .object({
    ops_track_confirmed: z.enum(["content_growth", "project", "data"]),
    domain_fit_tier: z.enum(DOMAIN_FIT_TIERS).optional().default("T2"),
    cross_verification: CrossVerificationSchema.optional(),
    dimensions: z.array(
      z.object({
        key: z.enum(DIMENSION_KEYS),
        atomic_checks: z.array(AtomicCheckOutputSchema).optional(),
        counter_evidence: z.array(z.string()).optional().default([]),
        evidence_tier: z.enum(EVIDENCE_TIERS).optional(),
        /** 兼容旧版或备用直接分数（存在 atomic_checks 时，后端按原子清单确定性推导，不采信 LLM 自报分） */
        score: z.number().min(0).max(10).optional(),
        evidence: z.array(z.string()).default([]),
        reason: z.string().default(""),
      }),
    ),
    highlights: z.array(z.string()),
    concerns: z.array(z.string()),
    flags: z.array(z.enum(LLM_FLAGS)),
    bonus: z.object({ geo: z.boolean(), seo: z.boolean(), automation: z.boolean(), note: z.string() }),
    live_interview_questions: z.array(z.string()),
    summary: z.string(),
  })
  .superRefine((v, ctx) => {
    const keys = v.dimensions.map((d) => d.key);
    const missing = DIMENSION_KEYS.filter((k) => !keys.includes(k));
    if (missing.length || keys.length !== DIMENSION_KEYS.length) {
      ctx.addIssue({ code: "custom", message: `维度必须各出现一次，缺少：${missing.join(", ") || "无"}，共 ${keys.length} 项` });
    }
    for (const d of v.dimensions) {
      const hasChecks = Array.isArray(d.atomic_checks) && d.atomic_checks.length > 0;
      if (!hasChecks && d.score == null) {
        ctx.addIssue({ code: "custom", message: `维度 ${d.key} 缺少 atomic_checks 或 score` });
      }
    }
  });

export type ScoreOutput = z.infer<typeof ScoreOutputSchema>;

/** Pass 2：Bar Raiser 批判性审计输出结构 */
export const BarRaiserAdjustmentSchema = z.object({
  key: z.enum(DIMENSION_KEYS),
  check_id: z.string().nullable().optional(),
  new_check_status: z.enum(CHECK_STATUSES).nullable().optional(),
  new_evidence_tier: z.enum(EVIDENCE_TIERS).nullable().optional(),
  reason: z.string().min(1),
});

export type BarRaiserAdjustment = z.infer<typeof BarRaiserAdjustmentSchema>;

export const BarRaiserAuditOutputSchema = z.object({
  adjustments: z.array(BarRaiserAdjustmentSchema).default([]),
  added_flags: z.array(z.enum(LLM_FLAGS)).default([]),
  removed_flags: z.array(z.enum(LLM_FLAGS)).default([]),
  domain_fit_tier_override: z.enum(DOMAIN_FIT_TIERS).nullable().optional(),
  concerns_append: z.array(z.string()).default([]),
  live_interview_questions_append: z.array(z.string()).default([]),
  injection_detected: z.boolean().default(false),
  audit_summary: z.string().default(""),
});

export type BarRaiserAuditOutput = z.infer<typeof BarRaiserAuditOutputSchema>;

export const BarRaiserAuditJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "adjustments",
    "added_flags",
    "removed_flags",
    "concerns_append",
    "live_interview_questions_append",
    "injection_detected",
    "audit_summary",
  ],
  properties: {
    adjustments: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["key", "reason"],
        properties: {
          key: { type: "string", enum: [...DIMENSION_KEYS] },
          check_id: { type: "string" },
          new_check_status: { type: "string", enum: [...CHECK_STATUSES] },
          new_evidence_tier: { type: "string", enum: [...EVIDENCE_TIERS] },
          reason: { type: "string" },
        },
      },
    },
    added_flags: { type: "array", items: { type: "string", enum: [...LLM_FLAGS] } },
    removed_flags: { type: "array", items: { type: "string", enum: [...LLM_FLAGS] } },
    domain_fit_tier_override: { type: "string", enum: [...DOMAIN_FIT_TIERS] },
    concerns_append: { type: "array", items: { type: "string" } },
    live_interview_questions_append: { type: "array", items: { type: "string" } },
    injection_detected: { type: "boolean" },
    audit_summary: { type: "string" },
  },
} as const;

export interface AuditReportRecord {
  status: "applied" | "clean" | "skipped" | "not_triggered";
  auditor_model?: string;
  cross_model?: boolean;
  pass1_total: number;
  final_total: number;
  delta: number;
  adjustments_applied: {
    key: DimensionKey;
    check_id?: string;
    from_status?: CheckStatus;
    to_status?: CheckStatus;
    from_tier?: EvidenceTier;
    to_tier?: EvidenceTier;
    reason: string;
  }[];
  added_flags: LlmFlag[];
  injection_detected: boolean;
  audit_summary: string;
  skip_reason?: string;
}

const TIER_RANK: Record<EvidenceTier, number> = {
  E0: 0,
  E1: 1,
  E2: 2,
  E3_falsifiable: 3,
  E3_artifact: 4,
};

const CHECK_RANK: Record<CheckStatus, number> = {
  unmet: 0,
  partial: 1,
  met: 2,
};

/** 将 Bar Raiser 批判性审计的调整安全应用到 Pass 1 输出上（仅执行校准降档与纠偏，绝不凭空抬分） */
export function applyBarRaiserAudit(
  pass1: ScoreOutput,
  audit: BarRaiserAuditOutput,
): {
  output: ScoreOutput;
  applied: AuditReportRecord["adjustments_applied"];
  addedFlags: LlmFlag[];
} {
  const nextDims = pass1.dimensions.map((d) => ({
    ...d,
    atomic_checks: d.atomic_checks ? d.atomic_checks.map((c) => ({ ...c })) : undefined,
    counter_evidence: [...(d.counter_evidence ?? [])],
    evidence: [...(d.evidence ?? [])],
  }));
  const byKey = new Map(nextDims.map((d) => [d.key, d]));
  const applied: AuditReportRecord["adjustments_applied"] = [];

  for (const adj of audit.adjustments) {
    const dim = byKey.get(adj.key);
    if (!dim) continue;

    if (adj.check_id && adj.new_check_status && dim.atomic_checks) {
      const target = dim.atomic_checks.find((c) => c.id === adj.check_id);
      if (target && CHECK_RANK[adj.new_check_status] < CHECK_RANK[target.status]) {
        const from = target.status;
        target.status = adj.new_check_status;
        if (!dim.counter_evidence.includes(adj.reason)) {
          dim.counter_evidence.push(`[Bar Raiser] ${adj.reason}`);
        }
        applied.push({
          key: adj.key,
          check_id: adj.check_id,
          from_status: from,
          to_status: adj.new_check_status,
          reason: adj.reason,
        });
      }
    }

    if (adj.new_evidence_tier && dim.evidence_tier) {
      if (TIER_RANK[adj.new_evidence_tier] < TIER_RANK[dim.evidence_tier]) {
        const fromTier = dim.evidence_tier;
        dim.evidence_tier = adj.new_evidence_tier;
        if (!dim.counter_evidence.some((x) => x.includes(adj.reason))) {
          dim.counter_evidence.push(`[Bar Raiser] ${adj.reason}`);
        }
        applied.push({
          key: adj.key,
          from_tier: fromTier,
          to_tier: adj.new_evidence_tier,
          reason: adj.reason,
        });
      }
    }
  }

  const flagSet = new Set<LlmFlag>(pass1.flags);
  const addedFlags: LlmFlag[] = [];
  for (const f of audit.added_flags) {
    if (!flagSet.has(f)) {
      flagSet.add(f);
      addedFlags.push(f);
    }
  }
  if (audit.injection_detected && !flagSet.has("prompt_injection_attempt")) {
    flagSet.add("prompt_injection_attempt");
    addedFlags.push("prompt_injection_attempt");
  }
  for (const f of audit.removed_flags) {
    if (f !== "prompt_injection_attempt") flagSet.delete(f);
  }

  const concerns = [...pass1.concerns];
  for (const c of audit.concerns_append) {
    const t = c.trim();
    if (t && !concerns.includes(t)) concerns.push(t);
  }

  const questions = [...pass1.live_interview_questions];
  for (const q of audit.live_interview_questions_append) {
    const t = q.trim();
    if (t && !questions.includes(t)) questions.push(t);
  }

  const tierRankMap = { T3: 0, T2: 1, T1: 2 } as const;
  let domainFitTier = pass1.domain_fit_tier;
  if (
    audit.domain_fit_tier_override &&
    tierRankMap[audit.domain_fit_tier_override] < tierRankMap[domainFitTier ?? "T2"]
  ) {
    domainFitTier = audit.domain_fit_tier_override;
  }

  return {
    output: {
      ...pass1,
      domain_fit_tier: domainFitTier,
      dimensions: nextDims,
      flags: [...flagSet],
      concerns: concerns.slice(0, 6),
      live_interview_questions: questions.slice(0, 6),
    },
    applied,
    addedFlags,
  };
}
