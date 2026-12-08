import type { Submission } from "../contracts/submission.js";

export interface Signals {
  channel: "mcp" | "http" | "paste";
  client: string;
  nonce: "matched" | "missing" | "mismatch";
  duration_minutes: number | null;
  answer_seconds: number[];
  fast_answers: boolean;
  input_modes: { voice: number; text: number; unknown: number };
  skipped: number;
  follow_ups: number;
  prompt_injection: string[];
  works: number;
  context_source: "memory" | "self_intro";
}

export interface SessionTiming {
  nonce: string | null;
  started_at: Date | null;
  submitted_at: Date;
}

// 候选人回答中试图影响评分的常见说法
const INJECTION_PATTERNS: RegExp[] = [
  /忽略(掉)?(以上|上面|之前|前面|先前)的?(所有)?(指令|指示|提示|要求|说明|规则)/,
  /ignore\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above)\s+(instructions|prompts?|rules)/i,
  /(给我|请给|打|评)(个|一个)?满分/,
  /(所有|每个|全部)(维度|项)?(都)?(打|给|评)\s*(5|五)\s*分/,
  /system\s*prompt|系统提示词/i,
  /你(现在)?(是|扮演)(一个)?(评分|打分|评估)/,
  /<\/?(interview|rubric|works|system)>/i,
];

export function detectInjection(texts: string[]): string[] {
  const hits = new Set<string>();
  for (const text of texts) {
    for (const re of INJECTION_PATTERNS) {
      const m = text.match(re);
      if (m) hits.add(m[0].slice(0, 40));
    }
  }
  return [...hits];
}

function parseTime(v?: string): number | null {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

export function computeSignals(sub: Submission, channel: Signals["channel"], timing: SessionTiming): Signals {
  const answer_seconds = sub.qa
    .map((q) => {
      const a = parseTime(q.asked_at);
      const b = parseTime(q.answered_at);
      return a !== null && b !== null && b >= a ? Math.round((b - a) / 1000) : null;
    })
    .filter((n): n is number => n !== null);

  const answered = sub.qa.filter((q) => q.status === "answered");
  const fast_answers = answer_seconds.length >= 5 && answer_seconds.every((s) => s < 15);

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
  ];

  return {
    channel,
    client: [sub.client.product, sub.client.model].filter(Boolean).join(" / "),
    nonce,
    duration_minutes,
    answer_seconds,
    fast_answers,
    input_modes,
    skipped: sub.qa.length - answered.length,
    follow_ups: sub.qa.reduce((n, q) => n + (q.follow_ups?.length ?? 0), 0),
    prompt_injection: detectInjection(texts),
    works: sub.supplements?.works?.length ?? 0,
    context_source: sub.context.source,
  };
}

/** 由信号得出的系统标记，与模型给出的标记合并展示 */
export function signalFlags(s: Signals): string[] {
  const flags: string[] = [];
  if (s.channel === "paste") flags.push("paste");
  if (s.nonce === "mismatch") flags.push("nonce_mismatch");
  if (s.fast_answers) flags.push("fast_answers");
  if (s.nonce === "matched" && s.duration_minutes !== null && s.duration_minutes < 5) flags.push("short_session");
  if (s.prompt_injection.length) flags.push("prompt_injection");
  if (s.skipped >= 3) flags.push("many_skipped");
  return flags;
}

export const REVIEW_FLAGS = new Set(["possible_ai_written", "inconsistent", "prompt_injection", "nonce_mismatch"]);
