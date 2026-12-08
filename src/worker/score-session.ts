import type { Config } from "../config.js";
import { TRACKS, type OpsTrack } from "../contracts/rubric.js";
import type { Submission } from "../contracts/submission.js";
import type { Db } from "../db/pool.js";
import type { Scorer } from "../llm/scorer.js";
import { computeScore } from "../scoring/compute.js";
import { computeSignals, REVIEW_FLAGS, signalFlags, type Signals } from "../scoring/signals.js";
import type { ScoreCard } from "../services/feishu.js";

export interface Notifier {
  notifyScored(card: ScoreCard): Promise<void>;
}

export interface ScoreDeps {
  db: Db;
  config: Config;
  scorer: Scorer;
  notifier: Notifier;
  log?: (msg: string, extra?: unknown) => void;
}

interface Row {
  id: number;
  job_id: string;
  job_title: string;
  job_summary: string;
  job_jd_markdown: string;
  job_scoring_prompt: string;
  name: string;
  nonce: string | null;
  started_at: Date | null;
  submitted_at: Date;
  channel: Signals["channel"];
  raw: Submission;
}

export async function scoreSession(deps: ScoreDeps, sessionId: number): Promise<void> {
  const { db } = deps;
  const { rows } = await db.query<Row>(
    `SELECT s.id, s.job_id,
            COALESCE(j.title, 'GEO 运营') AS job_title,
            COALESCE(j.summary, '') AS job_summary,
            COALESCE(j.jd_markdown, '') AS job_jd_markdown,
            COALESCE(j.scoring_prompt, '') AS job_scoring_prompt,
            s.name, s.nonce, s.started_at, s.submitted_at, sub.channel, sub.raw
     FROM sessions s
     JOIN submissions sub ON sub.session_id = s.id
     LEFT JOIN jobs j ON j.id = s.job_id
     WHERE s.id = $1`,
    [sessionId],
  );
  const row = rows[0];
  if (!row) throw new Error(`会话 ${sessionId} 没有提交记录`);

  await db.query("UPDATE sessions SET status = 'scoring' WHERE id = $1", [sessionId]);

  const signals = computeSignals(row.raw, row.channel, {
    nonce: row.nonce,
    started_at: row.started_at,
    submitted_at: row.submitted_at,
  });

  const declared: OpsTrack = row.raw.ops_track;
  const { output, model } = await deps.scorer.score({
    submission: row.raw,
    track: declared,
    injectionHits: signals.prompt_injection,
    jobContext: {
      id: row.job_id,
      title: row.job_title,
      summary: row.job_summary,
      jdMarkdown: row.job_jd_markdown,
      scoringPrompt: row.job_scoring_prompt,
    },
  });
  const track = output.ops_track_confirmed;
  const computed = computeScore(output, track);

  const flags = [...new Set([...output.flags, ...signalFlags(signals)])];
  if (track !== declared) flags.push("track_changed");
  const needsReview = flags.some((f) => REVIEW_FLAGS.has(f));

  await db.query(
    `INSERT INTO scores (session_id, model, llm_output, dimensions, ai_points, ops_points, thinking_points,
       base, bonus, total, recommendation, flags, needs_review, signals, scored_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, now())
     ON CONFLICT (session_id) DO UPDATE SET
       model = EXCLUDED.model, llm_output = EXCLUDED.llm_output, dimensions = EXCLUDED.dimensions,
       ai_points = EXCLUDED.ai_points, ops_points = EXCLUDED.ops_points, thinking_points = EXCLUDED.thinking_points,
       base = EXCLUDED.base, bonus = EXCLUDED.bonus, total = EXCLUDED.total,
       recommendation = EXCLUDED.recommendation, flags = EXCLUDED.flags,
       needs_review = EXCLUDED.needs_review, signals = EXCLUDED.signals, scored_at = now()`,
    [
      sessionId,
      model,
      { ...output, ops_track_declared: declared },
      JSON.stringify(computed.dimensions),
      computed.ai_points,
      computed.ops_points,
      computed.thinking_points,
      computed.base,
      computed.bonus,
      computed.total,
      computed.recommendation,
      flags,
      needsReview,
      { ...signals, bonus_tags: computed.bonus_tags },
    ],
  );
  await db.query("UPDATE sessions SET status = 'scored' WHERE id = $1", [sessionId]);

  try {
    await deps.notifier.notifyScored({
      name: row.name,
      total: computed.total,
      recommendation: computed.recommendation,
      track: TRACKS[track].label,
      summary: output.summary,
      highlights: output.highlights,
      flags,
      url: `${deps.config.publicBaseUrl}/admin#c=${sessionId}`,
    });
  } catch (err) {
    deps.log?.("飞书通知失败", { sessionId, error: String(err) });
  }
}
