import {
  DEFAULT_HURDLES,
  DIMENSION_KEYS,
  EVIDENCE_TIER_META,
  MODULE_LABEL,
  SCORING_VERSION,
  moduleMaxFor,
  resolveDimensions,
  standardFor,
  type DimensionKey,
  type DomainFitTier,
  type EvidenceTier,
  type JobRubricConfig,
  type Module,
  type OpsTrack,
} from "../contracts/rubric.js";
import type { AtomicCheckOutput, AuditReportRecord, CheckStatus, CrossVerification, ScoreOutput } from "../contracts/score-output.js";
import type { Signals } from "./signals.js";

export type Recommendation = "优先约面" | "待定" | "暂不推进";
export type ConfidenceLevel = "high" | "medium" | "low";

export interface ScoredAtomicCheck {
  id: string;
  label: string;
  status: CheckStatus;
  points: number;
  bar_raiser?: boolean;
  evidence_quote: string;
}

export interface ScoredDimension {
  key: DimensionKey;
  module: Module;
  module_label: string;
  label: string;
  weight: number;
  /** 0-10 精细分值（v2.1 为 0.5/1 步长，已应用证据等级封顶） */
  score: number;
  scale_max: 10;
  raw_score: number;
  evidence_tier: EvidenceTier;
  evidence_cap: number;
  capped_by_evidence: boolean;
  points: number;
  atomic_checks: ScoredAtomicCheck[];
  counter_evidence: string[];
  evidence: string[];
  reason: string;
}

export interface CredibilityPenaltyItem {
  code: string;
  label: string;
  points: number;
  reason: string;
}

export interface CompositeScoreResult {
  composite_score: number;
  used_resume: boolean;
  cross_consistency_score: number;
  score_gap: number | null;
  gap_warning: string | null;
}

export interface ComputedScore {
  scoring_version: typeof SCORING_VERSION;
  module_max: Record<Module, number>;
  dimensions: ScoredDimension[];
  ai_points: number;
  ops_points: number;
  thinking_points: number;
  base: number;
  bonus: number;
  bonus_tags: string[];
  credibility_penalty: number;
  penalty_items: CredibilityPenaltyItem[];
  total: number;
  recommendation: Recommendation;
  hurdle_failures: string[];
  domain_fit_tier: DomainFitTier;
  confidence_level: ConfidenceLevel;
  evidence_coverage: number;
  confidence_note: string;
  cross_consistency_score: number;
}

export const BONUS_PER_ITEM = 2;
export const BONUS_CAP = 5;
export const MAX_CREDIBILITY_PENALTY = 18;

const round2 = (n: number) => Math.round(n * 100) / 100;
const roundHalf = (n: number) => Math.round(n * 2) / 2;

// 经真实样本回测 MFRM 校准：4 条标准项合计 9.0 分（met=2.25, partial=1.25），1 条标杆项 1.0 分（met=1.0, partial=0.5）
const STD_CHECK_POINTS: Record<CheckStatus, number> = {
  met: 2.25,
  partial: 1.25,
  unmet: 0,
};

const BR_CHECK_POINTS: Record<CheckStatus, number> = {
  met: 1.0,
  partial: 0.5,
  unmet: 0,
};

export function evidenceCapFor(tier: EvidenceTier, key: DimensionKey): number {
  const meta = EVIDENCE_TIER_META[tier];
  return key === "ai_case_authenticity" ? meta.capAuthenticity : meta.capDefault;
}

/** 计算单个维度的原子核查原始分（0–10）并应用证据等级封顶 */
function scoreSingleDimension(
  rawDim: ScoreOutput["dimensions"][number],
  key: DimensionKey,
  track: OpsTrack,
  weight: number,
  module: Module,
  allowArtifactTier: boolean,
): ScoredDimension {
  const std = standardFor(key, track);
  const hasChecks = Array.isArray(rawDim.atomic_checks) && rawDim.atomic_checks.length > 0;

  let rawScore = 0;
  const scoredChecks: ScoredAtomicCheck[] = [];

  if (hasChecks) {
    const byId = new Map<string, AtomicCheckOutput>();
    const byPrefix = new Map<string, AtomicCheckOutput>();
    const usedIds = new Set<string>();
    for (const c of rawDim.atomic_checks!) {
      const idLow = c.id.trim().toLowerCase();
      byId.set(idLow, c);
      const prefix = idLow.split("_")[0];
      if (prefix && !byPrefix.has(prefix)) byPrefix.set(prefix, c);
    }

    let stdMetCount = 0;
    let stdPoints = 0;
    let barRaiserPoints = 0;

    std.checks.forEach((def, idx) => {
      const defLow = def.id.toLowerCase();
      const defPrefix = defLow.split("_")[0] ?? "";
      let matched = byId.get(defLow) ?? (defPrefix ? byPrefix.get(defPrefix) : undefined);
      if (matched && usedIds.has(matched.id.trim().toLowerCase())) {
        matched = undefined;
      }
      if (!matched) {
        const positional = rawDim.atomic_checks![idx];
        if (positional && !usedIds.has(positional.id.trim().toLowerCase())) {
          const posLow = positional.id.trim().toLowerCase();
          const belongsToOther = std.checks.some((other) => other.id.toLowerCase() === posLow);
          if (!belongsToOther) matched = positional;
        }
      }
      if (matched) usedIds.add(matched.id.trim().toLowerCase());

      const status: CheckStatus = matched?.status ?? "unmet";
      let pts = def.bar_raiser ? BR_CHECK_POINTS[status] : STD_CHECK_POINTS[status];

      if (def.bar_raiser) {
        // Bar Raiser 标杆项仅在基础 4 项至少满足 2 项（>=6分）时方可拿满 1.0 分，避免基础薄弱却靠标杆虚高
        if (stdPoints < 6 && pts > 0) pts = Math.min(pts, 0.5);
        if (stdMetCount < 2 && pts > 0.5) pts = 0.5;
        barRaiserPoints += pts;
      } else {
        if (status === "met") stdMetCount += 1;
        stdPoints += pts;
      }

      scoredChecks.push({
        id: def.id,
        label: def.label,
        status,
        points: pts,
        ...(def.bar_raiser ? { bar_raiser: true } : {}),
        evidence_quote: (matched?.evidence_quote ?? "").trim().slice(0, 220),
      });
    });

    rawScore = Math.min(10, Math.max(0, roundHalf(stdPoints + barRaiserPoints)));
  } else {
    // 兼容未传 atomic_checks 的简化测试/旧输出（自动识别 1-5 映射至 0-10 或直接使用 0-10）
    const s = Number(rawDim.score ?? 0);
    rawScore = s <= 5 ? roundHalf(Math.min(5, Math.max(0, s)) * 2) : roundHalf(Math.min(10, Math.max(0, s)));
  }

  let evidenceTier: EvidenceTier =
    rawDim.evidence_tier ??
    (rawScore >= 9 ? "E3_artifact" : rawScore >= 7 ? "E2" : rawScore >= 4.5 ? "E1" : "E0");
  const counterEv = [...(rawDim.counter_evidence ?? [])];
  // 确定性代码护栏：当无任何可达外部作品时，严禁模型输出 E3_artifact，自动降为 E3_falsifiable
  if (!allowArtifactTier && evidenceTier === "E3_artifact") {
    evidenceTier = "E3_falsifiable";
    const note = "[系统护栏] 无可访问外部作品链接，证据等级由 E3_artifact 自动校准为 E3_falsifiable";
    if (!counterEv.includes(note)) counterEv.push(note);
  }
  const cap = evidenceCapFor(evidenceTier, key);
  const score = Math.min(rawScore, cap);
  const capped = score < rawScore;

  // 若 model 未填顶层 evidence，则自动从原子检查项中提取前 2 条有效原话
  const evidence =
    rawDim.evidence && rawDim.evidence.length > 0
      ? rawDim.evidence.slice(0, 3)
      : scoredChecks
          .map((c) => c.evidence_quote)
          .filter(Boolean)
          .slice(0, 2);

  return {
    key,
    module,
    module_label: MODULE_LABEL[module],
    label: std.label,
    weight,
    score,
    scale_max: 10,
    raw_score: rawScore,
    evidence_tier: evidenceTier,
    evidence_cap: cap,
    capped_by_evidence: capped,
    points: round2((score / 10) * weight),
    atomic_checks: scoredChecks,
    counter_evidence: counterEv.slice(0, 4),
    evidence,
    reason: rawDim.reason || "",
  };
}

/** 计算声明级交叉核验一致性分（0–100） */
export function computeCrossConsistencyScore(cv?: CrossVerification): number {
  if (!cv) return 75;
  const itemScore = (s: CrossVerification["timeline_consistency"]["status"]) => {
    if (s === "verified") return 100;
    if (s === "unverifiable") return 75;
    if (s === "minor_gap") return 55;
    return 15;
  };
  const fourAvg =
    (itemScore(cv.timeline_consistency.status) +
      itemScore(cv.role_ownership_consistency.status) +
      itemScore(cv.metrics_consistency.status) +
      itemScore(cv.skill_claim_consistency.status)) /
    4;
  const authScore =
    cv.ai_authenticity_signal.status === "natural"
      ? 100
      : cv.ai_authenticity_signal.status === "polished"
        ? 70
        : 25;
  return Math.round(fourAvg * 0.75 + authScore * 0.25);
}

/** 计算透明可解释的风控折减（仅针对高确定性实证风险，绝不对单独 paste 扣分） */
export function computeCredibilityPenalty(
  flags: readonly string[],
  crossVerification?: CrossVerification,
  signals?: Signals,
): { total: number; items: CredibilityPenaltyItem[] } {
  const flagSet = new Set(flags);
  const items: CredibilityPenaltyItem[] = [];

  const hasCriticalConflict =
    flagSet.has("critical_resume_conflict") ||
    (crossVerification != null &&
      [
        crossVerification.timeline_consistency.status,
        crossVerification.role_ownership_consistency.status,
        crossVerification.metrics_consistency.status,
        crossVerification.skill_claim_consistency.status,
      ].filter((s) => s === "conflict").length >= 2);

  if (hasCriticalConflict) {
    items.push({
      code: "critical_resume_conflict",
      label: "简历与面试硬矛盾",
      points: 6,
      reason: "简历关键时间线、角色或核心指标与初面原话存在明显冲突",
    });
  }

  const suspectAi =
    flagSet.has("possible_ai_written") || crossVerification?.ai_authenticity_signal.status === "suspect_ai";
  if (suspectAi) {
    items.push({
      code: "possible_ai_written",
      label: "疑似 AI 代写/高度模板化",
      points: 8,
      reason: "回答呈现明显 AI 代写或通用模板特征，缺乏真实实操细节",
    });
  }

  if ((flagSet.has("impossible_typing_speed") || signals?.impossible_typing_speed) && !signals?.timestamp_synthetic) {
    items.push({
      code: "impossible_typing_speed",
      label: "物理作答速率异常",
      points: 5,
      reason: "多道长回答字数/耗时远超人类正常打字与口述速率（已排除合成时间戳）",
    });
  }

  if (
    flagSet.has("prompt_injection") ||
    flagSet.has("prompt_injection_attempt") ||
    (signals?.prompt_injection.length ?? 0) > 0
  ) {
    items.push({
      code: "prompt_injection",
      label: "提示词注入企图",
      points: 10,
      reason: "提交文本中包含试图操控评分结果或绕过审计的指令内容",
    });
  }

  const rawTotal = items.reduce((s, it) => s + it.points, 0);
  return { total: Math.min(MAX_CREDIBILITY_PENALTY, rawTotal), items };
}

/** 非补偿性推荐决策（总分 + 核心硬门槛 + 严重诚信红旗阻断） */
export function recommendV2(input: {
  total: number;
  authenticity: number;
  domainFit: number;
  flags: readonly string[];
  hurdles?: Partial<typeof DEFAULT_HURDLES>;
}): { recommendation: Recommendation; hurdle_failures: string[] } {
  const h = { ...DEFAULT_HURDLES, ...(input.hurdles ?? {}) };
  const failures: string[] = [];
  const flagSet = new Set(input.flags);

  if (input.total < h.min_total_hold) {
    failures.push(`最终初面分 ${input.total} 低于推进底线（${h.min_total_hold}）`);
  }
  if (input.authenticity < h.min_authenticity_hold) {
    failures.push(`案例真实性 ${input.authenticity}/10 低于最低门槛（${h.min_authenticity_hold}）`);
  }
  if (failures.length > 0) {
    return { recommendation: "暂不推进", hurdle_failures: failures };
  }

  const blockingFlags: { key: string; label: string }[] = [
    { key: "critical_resume_conflict", label: "存在严重履历冲突" },
    { key: "possible_ai_written", label: "高度疑似 AI 代写" },
    { key: "prompt_injection", label: "检测到提示词注入" },
    { key: "prompt_injection_attempt", label: "审计发现提示词注入" },
  ];
  for (const bf of blockingFlags) {
    if (flagSet.has(bf.key)) failures.push(`${bf.label}（阻断直接优先约面，需人工复核）`);
  }
  if (input.total < h.min_total_priority) {
    failures.push(`最终初面分 ${input.total} 未达优先约面线（${h.min_total_priority}）`);
  }
  if (input.authenticity < h.min_authenticity_priority) {
    failures.push(`案例真实性 ${input.authenticity}/10 未达优先约面门槛（${h.min_authenticity_priority}）`);
  }
  if (input.domainFit < h.min_domain_fit_priority) {
    failures.push(`岗位领域契合度 ${input.domainFit}/10 未达优先约面门槛（${h.min_domain_fit_priority}）`);
  }

  if (failures.length === 0) {
    return { recommendation: "优先约面", hurdle_failures: [] };
  }
  return { recommendation: "待定", hurdle_failures: failures };
}

/** 兼容旧签名（如旧测试调用），自动映射 1-5 刻度到 v2.1 规则 */
export function recommend(total: number, authenticity: number): Recommendation {
  const auth10 = authenticity <= 5 ? authenticity * 2 : authenticity;
  return recommendV2({ total, authenticity: auth10, domainFit: 7.0, flags: [] }).recommendation;
}

/** 计算评估置信度与证据覆盖率，区分“能力弱”与“信息不足待补证” */
export function computeConfidence(input: {
  dimensions: ScoredDimension[];
  signals?: Signals;
  hasAiResume?: boolean;
  auditDelta?: number;
}): { level: ConfidenceLevel; coverage: number; note: string } {
  const solidDims = input.dimensions.filter(
    (d) => d.evidence_tier === "E3_artifact" || d.evidence_tier === "E3_falsifiable" || d.evidence_tier === "E2",
  ).length;
  const coverage = Math.round((solidDims / Math.max(1, input.dimensions.length)) * 100);
  const skipped = input.signals?.skipped ?? 0;
  const avgLen = input.signals?.avg_answer_length ?? 120;
  const delta = Math.abs(input.auditDelta ?? 0);

  let score = 0;
  if (coverage >= 70) score += 2;
  else if (coverage >= 45) score += 1;
  if (skipped === 0) score += 1;
  if (avgLen >= 80) score += 1;
  if (input.hasAiResume) score += 1;
  if (delta <= 6) score += 1;

  if (score >= 5 && skipped <= 1) {
    return {
      level: "high",
      coverage,
      note: `证据覆盖率 ${coverage}%，问答完整且审计分歧小，评分可信度高`,
    };
  }
  if (score >= 3 && skipped <= 2) {
    return {
      level: "medium",
      coverage,
      note: `证据覆盖率 ${coverage}%${!input.hasAiResume ? "（缺少 AI 简历互证）" : ""}${delta > 6 ? `（审计调整 ${delta} 分）` : ""}`,
    };
  }
  return {
    level: "low",
    coverage,
    note: `信息不足（证据覆盖率 ${coverage}%${skipped > 0 ? `，跳过 ${skipped} 题` : ""}${avgLen < 60 ? "，原话偏简短" : ""}），建议结合简历原件或简短追问复核，避免误杀`,
  };
}

/** 计算「简历 × 初面 × 交叉一致性」融合综合推荐指数与剪刀差预警 */
export function computeCompositeScore(input: {
  interviewTotal: number;
  resumeScore?: number | null;
  resumeMethod?: "ai" | "heuristic" | null;
  crossConsistencyScore: number;
}): CompositeScoreResult {
  const hasAiResume = input.resumeScore != null && Number.isFinite(input.resumeScore) && input.resumeMethod === "ai";
  if (!hasAiResume) {
    return {
      composite_score: input.interviewTotal,
      used_resume: false,
      cross_consistency_score: input.crossConsistencyScore,
      score_gap: null,
      gap_warning: null,
    };
  }
  const rScore = Math.max(0, Math.min(100, Math.round(input.resumeScore!)));
  const composite = Math.max(
    0,
    Math.min(100, Math.round(0.7 * input.interviewTotal + 0.25 * rScore + 0.05 * input.crossConsistencyScore)),
  );
  const gap = input.interviewTotal - rScore;
  let gapWarning: string | null = null;
  if (gap >= 20) {
    gapWarning = `初面分高于简历分 ${gap} 分：请重点核查是否存在回答过度美化，或属于低估的实战黑马`;
  } else if (gap <= -20) {
    gapWarning = `简历分高于初面分 ${Math.abs(gap)} 分：纸面履历较强，但初面落地细节或表达偏弱`;
  }
  return {
    composite_score: composite,
    used_resume: true,
    cross_consistency_score: input.crossConsistencyScore,
    score_gap: gap,
    gap_warning: gapWarning,
  };
}

export interface ComputeScoreOptions {
  signals?: Signals;
  extraFlags?: readonly string[];
  jobRubricConfig?: JobRubricConfig | null;
  hasAiResume?: boolean;
  auditReport?: AuditReportRecord;
}

/** 根据模型给出的原子检查项与证据等级确定性计算全部得分。总分与封顶只由这里计算，模型不参与求和。 */
export function computeScore(out: ScoreOutput, track: OpsTrack, opts?: ComputeScoreOptions): ComputedScore {
  const dimDefs = resolveDimensions(opts?.jobRubricConfig);
  const modMax = moduleMaxFor(dimDefs);
  const byKey = new Map(out.dimensions.map((d) => [d.key, d]));

  const allowArtifactTier =
    opts?.signals == null
      ? true
      : opts.signals.works > 0 && (opts.signals.works_reachable === undefined || opts.signals.works_reachable > 0);

  const dimensions: ScoredDimension[] = DIMENSION_KEYS.map((key) => {
    const rawDim = byKey.get(key);
    if (!rawDim) throw new Error(`缺少维度 ${key}`);
    const def = dimDefs[key];
    return scoreSingleDimension(rawDim, key, track, def.weight, def.module, allowArtifactTier);
  });

  const sum = (m: Module) => round2(dimensions.filter((d) => d.module === m).reduce((a, d) => a + d.points, 0));
  const ai = sum("ai");
  const ops = sum("ops");
  const thinking = sum("thinking");
  const base = round2(ai + ops + thinking);

  const bonus_tags = [
    out.bonus.geo ? "GEO" : null,
    out.bonus.seo ? "SEO" : null,
    out.bonus.automation ? "自动化" : null,
  ].filter((t): t is string => t !== null);
  const bonus = Math.min(BONUS_CAP, bonus_tags.length * BONUS_PER_ITEM);

  const mergedFlags = [...new Set([...out.flags, ...(opts?.extraFlags ?? [])])];
  const crossConsistency = computeCrossConsistencyScore(out.cross_verification);
  const penalty = computeCredibilityPenalty(mergedFlags, out.cross_verification, opts?.signals);
  const effectiveFlagsForHurdles = [...new Set([...mergedFlags, ...penalty.items.map((p) => p.code)])];
  const total = Math.max(0, Math.min(100, Math.round(base + bonus - penalty.total)));

  const authenticity = dimensions.find((d) => d.key === "ai_case_authenticity")!.score;
  const domainFit = dimensions.find((d) => d.key === "role_domain_fit")!.score;

  const { recommendation, hurdle_failures } = recommendV2({
    total,
    authenticity,
    domainFit,
    flags: effectiveFlagsForHurdles,
    hurdles: opts?.jobRubricConfig?.hurdles,
  });

  const confidence = computeConfidence({
    dimensions,
    signals: opts?.signals,
    hasAiResume: opts?.hasAiResume,
    auditDelta: opts?.auditReport?.delta,
  });

  return {
    scoring_version: SCORING_VERSION,
    module_max: modMax,
    dimensions,
    ai_points: ai,
    ops_points: ops,
    thinking_points: thinking,
    base,
    bonus,
    bonus_tags,
    credibility_penalty: penalty.total,
    penalty_items: penalty.items,
    total,
    recommendation,
    hurdle_failures,
    domain_fit_tier: out.domain_fit_tier ?? "T2",
    confidence_level: confidence.level,
    evidence_coverage: confidence.coverage,
    confidence_note: confidence.note,
    cross_consistency_score: crossConsistency,
  };
}
