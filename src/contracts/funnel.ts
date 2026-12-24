export const FUNNEL_STATUSES = [
  "pending_agent",
  "agent_done",
  "first_pending",
  "first_done",
  "second_round",
  "hired",
  "rejected",
] as const;

export type FunnelStatus = (typeof FUNNEL_STATUSES)[number];

export const REJECT_STAGES = [
  "resume",
  "agent_done",
  "first_pending",
  "first_done",
  "second_round",
] as const;

export type RejectStage = (typeof REJECT_STAGES)[number];

export const IN_INTERVIEW_STATUSES: readonly FunnelStatus[] = [
  "first_pending",
  "first_done",
  "second_round",
];

export const LEGACY_STATUS_ALIASES: Record<string, FunnelStatus> = {
  pending_interview: "pending_agent",
  new: "agent_done",
  hold: "agent_done",
  invite: "first_pending",
  reject: "rejected",
};

export const FUNNEL_STATUS_LABELS: Record<FunnelStatus, string> = {
  pending_agent: "待Agent面",
  agent_done: "已Agent面",
  first_pending: "待初试",
  first_done: "已初试",
  second_round: "复试中",
  hired: "已录用",
  rejected: "暂不推进",
};

export const REJECT_STAGE_LABELS: Record<RejectStage, string> = {
  resume: "简历Pass",
  agent_done: "Agent面Pass",
  first_pending: "初试前Pass",
  first_done: "初试Pass",
  second_round: "复试Pass",
};

export function normalizeFunnelStatus(raw: string | null | undefined): FunnelStatus | null {
  if (!raw) return null;
  const key = raw.trim();
  if ((FUNNEL_STATUSES as readonly string[]).includes(key)) {
    return key as FunnelStatus;
  }
  return LEGACY_STATUS_ALIASES[key] ?? null;
}

export function normalizeRejectStage(raw: string | null | undefined): RejectStage | null {
  if (!raw) return null;
  const key = raw.trim();
  if ((REJECT_STAGES as readonly string[]).includes(key)) {
    return key as RejectStage;
  }
  if (key === "pending_agent" || key === "pending_interview") return "resume";
  if (key === "new" || key === "hold") return "agent_done";
  if (key === "invite") return "first_pending";
  return null;
}

export function toRejectStageFromStatus(effectiveStage: FunnelStatus): RejectStage {
  switch (effectiveStage) {
    case "pending_agent":
      return "resume";
    case "agent_done":
      return "agent_done";
    case "first_pending":
      return "first_pending";
    case "first_done":
      return "first_done";
    case "second_round":
      return "second_round";
    default:
      return "agent_done";
  }
}

export function restoreStageFromReject(
  rejectedStage: string | null | undefined,
  hasSubmission: boolean,
): FunnelStatus {
  const norm = normalizeRejectStage(rejectedStage);
  if (!norm || norm === "resume") {
    return hasSubmission ? "agent_done" : "pending_agent";
  }
  return norm;
}

export function formatFunnelStatusLabel(
  status: string | null | undefined,
  rejectedStage?: string | null,
): string {
  const norm = normalizeFunnelStatus(status);
  if (!norm) return "待处理";
  if (norm === "rejected") {
    const rStage = normalizeRejectStage(rejectedStage);
    return rStage ? REJECT_STAGE_LABELS[rStage] : FUNNEL_STATUS_LABELS.rejected;
  }
  return FUNNEL_STATUS_LABELS[norm];
}

/**
 * 统一的候选人当前漏斗阶段 SQL 表达式（依赖别名 r = reviews, sub = submissions）
 * 保证 7 个业务阶段严格互斥且求和恒等于总候选人数。
 */
export const EFFECTIVE_STAGE_SQL = `CASE
  WHEN r.status = 'rejected' THEN 'rejected'
  WHEN r.status IN ('first_pending', 'first_done', 'second_round', 'hired') THEN r.status
  WHEN sub.session_id IS NOT NULL THEN 'agent_done'
  ELSE 'pending_agent'
END`;
