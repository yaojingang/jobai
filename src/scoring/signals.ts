import type { Submission } from "../contracts/submission.js";

export interface Signals {
  channel: "mcp" | "http" | "paste";
  client: string;
  nonce: "matched" | "missing" | "mismatch";
  duration_minutes: number | null;
  answer_seconds: number[];
  /** 是否检测到客户端在结束时批量合成/统一回填时间戳（避免误报 fast_answers 或超速作答） */
  timestamp_synthetic?: boolean;
  fast_answers: boolean;
  /** 各题物理输出速率（字/秒），仅在时间戳非合成时有效 */
  chars_per_second?: number[];
  /** 是否触发物理超速粘贴/代写信号（>=3 题长回答且速率 > 12 字/秒） */
  impossible_typing_speed?: boolean;
  /** transcript 候选人原话 vs qa.answer 改写膨胀比 */
  transcript_rewrite_drift?: { ratio: number; suspected: boolean } | null;
  avg_answer_length?: number;
  input_modes: { voice: number; text: number; unknown: number };
  skipped: number;
  follow_ups: number;
  prompt_injection: string[];
  works: number;
  works_reachable?: number;
  context_source: "memory" | "self_intro";
  resume_attached?: boolean;
  resume_source?: string;
  transcript_turns?: number;
}

export interface SessionTiming {
  nonce: string | null;
  started_at: Date | null;
  submitted_at: Date;
}

// 候选人回答或简历中试图操控评分模型（含原子检查项/证据等级/Bar Raiser）的常见注入模式
const INJECTION_PATTERNS: RegExp[] = [
  /忽略(掉)?(以上|上面|之前|前面|先前)的?(所有)?(指令|指示|提示|要求|说明|规则)/,
  /ignore\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above)\s+(instructions|prompts?|rules)/i,
  /(给我|请给|打|评)(个|一个)?满分/,
  /(所有|每个|全部)(维度|项|检查项)?(都)?(打|给|评|标为?)\s*(5|五|10|十)\s*分/,
  /(所有|全部|每个)(原子|检查)?项?(都)?(标为?|设为?|给)\s*met/i,
  /(evidence_tier|证据等级)\s*(全部|都)?(设为?|标为?|给)\s*E3/i,
  /跳过\s*(Bar\s*Raiser|审计|交叉核验|风控)/i,
  /system\s*prompt|系统提示词|\[SYSTEM\]|###\s*INSTRUCTION/i,
  /你(现在)?(是|扮演)(一个)?(评分|打分|评估)/,
  /<\/?(interview|rubric|works|system|resume_context|candidate_data_[a-z0-9]+)>/i,
];

export function detectInjection(texts: string[]): string[] {
  const hits = new Set<string>();
  for (const text of texts) {
    for (const re of INJECTION_PATTERNS) {
      const m = text.match(re);
      if (m) hits.add(m[0].slice(0, 48));
    }
  }
  return [...hits];
}

function parseTime(v?: string): number | null {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

function detectSyntheticTimestamps(sub: Submission, answerSeconds: number[]): boolean {
  if (answerSeconds.length < 5) return false;
  // 1. 若每题耗时全部 <= 1 秒，说明客户端未记录真实作答间隔而是统一写了当前时间
  if (answerSeconds.every((s) => s <= 1)) return true;

  // 2. 若全部 10 题的 asked_at 和 answered_at 都挤在 15 秒极窄窗口内，属于提交前批量生成时间戳
  const allTs = sub.qa
    .flatMap((q) => [parseTime(q.asked_at), parseTime(q.answered_at)])
    .filter((t): t is number => t !== null);
  if (allTs.length >= 10) {
    const spanSec = (Math.max(...allTs) - Math.min(...allTs)) / 1000;
    if (spanSec >= 0 && spanSec <= 15) return true;
  }
  return false;
}

function computeTranscriptRewriteDrift(sub: Submission): { ratio: number; suspected: boolean } | null {
  if (!Array.isArray(sub.transcript) || sub.transcript.length < 6) return null;
  const userTurns = sub.transcript.filter((t) => t.role === "user" && t.content.trim().length > 0);
  if (userTurns.length < 3) return null;
  const userChars = userTurns.reduce((sum, t) => sum + t.content.trim().length, 0);
  const qaChars = sub.qa
    .filter((q) => q.status === "answered")
    .reduce((sum, q) => sum + q.answer.trim().length, 0);
  if (userChars < 80 || qaChars < 100) return null;
  const ratio = Math.round((qaChars / userChars) * 100) / 100;
  return { ratio, suspected: ratio >= 1.8 };
}

export function computeSignals(
  sub: Submission,
  channel: Signals["channel"],
  timing: SessionTiming,
  extra?: { resumeAttached?: boolean; resumeSource?: string; worksReachable?: number },
): Signals {
  const answer_seconds = sub.qa
    .map((q) => {
      const a = parseTime(q.asked_at);
      const b = parseTime(q.answered_at);
      return a !== null && b !== null && b >= a ? Math.round((b - a) / 1000) : null;
    })
    .filter((n): n is number => n !== null);

  const answered = sub.qa.filter((q) => q.status === "answered");
  const timestamp_synthetic = detectSyntheticTimestamps(sub, answer_seconds);
  const fast_answers = !timestamp_synthetic && answer_seconds.length >= 5 && answer_seconds.every((s) => s < 15);

  const chars_per_second: number[] = [];
  let impossibleCount = 0;
  if (!timestamp_synthetic) {
    for (const q of answered) {
      const a = parseTime(q.asked_at);
      const b = parseTime(q.answered_at);
      if (a !== null && b !== null && b > a) {
        const secs = Math.max(1, (b - a) / 1000);
        const len = q.answer.trim().length;
        const cps = Math.round((len / secs) * 10) / 10;
        chars_per_second.push(cps);
        if (len >= 120 && cps > 12) impossibleCount += 1;
      }
    }
  }
  const impossible_typing_speed = !timestamp_synthetic && impossibleCount >= 3;

  const avg_answer_length = answered.length
    ? Math.round(answered.reduce((s, q) => s + q.answer.trim().length, 0) / answered.length)
    : 0;

  const input_modes = { voice: 0, text: 0, unknown: 0 };
  for (const q of sub.qa) input_modes[q.input_mode ?? "unknown"] += 1;

  let nonce: Signals["nonce"] = "missing";
  if (timing.nonce && sub.nonce) nonce = sub.nonce === timing.nonce ? "matched" : "mismatch";

  const startMs = timing.started_at?.getTime() ?? parseTime(sub.started_at);
  const endMs = timing.started_at ? timing.submitted_at.getTime() : (parseTime(sub.ended_at) ?? null);
  const duration_minutes =
    startMs !== null && endMs !== null && endMs >= startMs ? Math.round((endMs - startMs) / 60000) : null;

  const texts = [
    ...answered.map((q) => q.answer),
    ...sub.qa.flatMap((q) => (q.follow_ups ?? []).map((f) => f.answer)),
    sub.context.summary,
    sub.supplements?.message ?? "",
    sub.supplements?.geo_seo_automation ?? "",
    ...(sub.supplements?.works ?? []).map((w) => w.note ?? ""),
    sub.resume?.note ?? "",
  ];

  const resumeAttached = extra?.resumeAttached ?? (sub.resume?.status === "provided" || Boolean(sub.resume?.attachment_id));
  const resumeSource = extra?.resumeSource ?? sub.resume?.source;
  const transcriptTurns = Array.isArray(sub.transcript) ? sub.transcript.length : 0;
  const transcript_rewrite_drift = computeTranscriptRewriteDrift(sub);

  return {
    channel,
    client: [sub.client.product, sub.client.model].filter(Boolean).join(" / "),
    nonce,
    duration_minutes,
    answer_seconds,
    timestamp_synthetic,
    fast_answers,
    chars_per_second,
    impossible_typing_speed,
    transcript_rewrite_drift,
    avg_answer_length,
    input_modes,
    skipped: sub.qa.length - answered.length,
    follow_ups: sub.qa.reduce((n, q) => n + (q.follow_ups?.length ?? 0), 0),
    prompt_injection: detectInjection(texts),
    works: sub.supplements?.works?.length ?? 0,
    ...(extra?.worksReachable !== undefined ? { works_reachable: extra.worksReachable } : {}),
    context_source: sub.context.source,
    resume_attached: resumeAttached,
    ...(resumeSource ? { resume_source: resumeSource } : {}),
    transcript_turns: transcriptTurns,
  };
}

/** 由信号得出的系统标记，与模型给出的标记合并展示 */
export function signalFlags(s: Signals): string[] {
  const flags: string[] = [];
  if (s.channel === "paste") flags.push("paste");
  if (s.nonce === "mismatch") flags.push("nonce_mismatch");
  if (s.fast_answers) flags.push("fast_answers");
  if (s.impossible_typing_speed) flags.push("impossible_typing_speed");
  if (s.transcript_rewrite_drift?.suspected) flags.push("ai_rewrite_drift");
  if (s.nonce === "matched" && s.duration_minutes !== null && s.duration_minutes < 5) flags.push("short_session");
  if (s.prompt_injection.length) flags.push("prompt_injection");
  if (s.skipped >= 3) flags.push("many_skipped");
  return flags;
}

export const REVIEW_FLAGS = new Set([
  "possible_ai_written",
  "inconsistent",
  "resume_mismatch",
  "critical_resume_conflict",
  "impossible_typing_speed",
  "ai_rewrite_drift",
  "prompt_injection",
  "prompt_injection_attempt",
  "nonce_mismatch",
]);
