import type { Config } from "../config.js";
import { TRACKS, type JobRubricConfig, type OpsTrack } from "../contracts/rubric.js";
import type { Submission } from "../contracts/submission.js";
import type { Db } from "../db/pool.js";
import type { Scorer } from "../llm/scorer.js";
import { computeCompositeScore, computeScore } from "../scoring/compute.js";
import { computeSignals, detectInjection, REVIEW_FLAGS, signalFlags, type Signals } from "../scoring/signals.js";
import type { ScoreCard } from "../services/feishu.js";
import { analyzeSessionResume, buildScoringResumeContext } from "../services/resume-intake.js";
import { createResumeParser, type ResumeAnalysisReport, type ResumeParser } from "../services/resume-parser.js";
import { fetchWorkSnapshots, type WorkSnapshot } from "../services/works-fetcher.js";

export interface Notifier {
  notifyScored(card: ScoreCard): Promise<void>;
}

export interface ScoreDeps {
  db: Db;
  config: Config;
  scorer: Scorer;
  notifier: Notifier;
  resumeParser?: ResumeParser;
  workFetcher?: (works: { url: string; note?: string }[] | undefined) => Promise<WorkSnapshot[]>;
  log?: (msg: string, extra?: unknown) => void;
}

interface Row {
  id: number;
  job_id: string;
  job_title: string;
  job_summary: string;
  job_jd_markdown: string;
  job_scoring_prompt: string;
  job_rubric_config: JobRubricConfig | null;
  name: string;
  education: string;
  school: string;
  work_years: string;
  resume_parse_status: string;
  resume_score: number | null;
  resume_analysis: ResumeAnalysisReport | null;
  nonce: string | null;
  started_at: Date | null;
  submitted_at: Date;
  channel: Signals["channel"];
  raw: Submission;
  attachment_count: number;
  primary_attachment_source: string | null;
}

export async function scoreSession(
  deps: ScoreDeps,
  sessionId: number,
  opts?: { silentNotify?: boolean },
): Promise<void> {
  const { db } = deps;
  const { rows } = await db.query<Row>(
    `SELECT s.id, s.job_id,
            COALESCE(j.title, 'GEO 运营') AS job_title,
            COALESCE(j.summary, '') AS job_summary,
            COALESCE(j.jd_markdown, '') AS job_jd_markdown,
            COALESCE(j.scoring_prompt, '') AS job_scoring_prompt,
            j.rubric_config AS job_rubric_config,
            s.name, s.education, s.school, s.work_years,
            s.resume_parse_status, s.resume_score, s.resume_analysis,
            s.nonce, s.started_at, s.submitted_at, sub.channel, sub.raw,
            (SELECT count(*) FROM candidate_attachments ca WHERE ca.session_id = s.id)::int AS attachment_count,
            (SELECT ca.source FROM candidate_attachments ca WHERE ca.session_id = s.id
               ORDER BY CASE WHEN ca.source = 'candidate_ai_text' THEN 1 ELSE 0 END ASC, ca.created_at DESC, ca.id DESC LIMIT 1) AS primary_attachment_source
     FROM sessions s
     JOIN submissions sub ON sub.session_id = s.id
     LEFT JOIN jobs j ON j.id = s.job_id
     WHERE s.id = $1`,
    [sessionId],
  );
  const row = rows[0];
  if (!row) throw new Error(`会话 ${sessionId} 没有提交记录`);

  await db.query("UPDATE sessions SET status = 'scoring' WHERE id = $1", [sessionId]);

  // 阶段 A：自动完成简历核心档案补全与 5 维解析分析（故障隔离，绝不阻塞初面主评分）
  let education = row.education || "";
  let school = row.school || "";
  let workYears = row.work_years || "";
  let resumeScore: number | null = row.resume_score != null ? Number(row.resume_score) : null;
  let resumeAnalysis: ResumeAnalysisReport | null = row.resume_analysis ?? null;

  if (Number(row.attachment_count) > 0 && (!resumeAnalysis || row.resume_parse_status === "pending")) {
    try {
      const parser = deps.resumeParser ?? createResumeParser(deps.config, undefined, db);
      const analyzed = await analyzeSessionResume(db, deps.config, parser, {
        sessionId,
        backfillEmptyOnly: true,
        allowPhoneBackfill: false,
        forceOverwriteAnalysis: false,
      });
      if (analyzed) {
        if (!education && analyzed.fields.education) education = analyzed.fields.education;
        if (!school && analyzed.fields.school) school = analyzed.fields.school;
        if (!workYears && analyzed.fields.work_years) workYears = analyzed.fields.work_years;
        if (analyzed.analysis) {
          resumeAnalysis = analyzed.analysis;
          resumeScore = analyzed.analysis.overall_score ?? resumeScore;
        }
      }
    } catch (err) {
      deps.log?.("自动简历解析失败（已隔离，不影响初面评分）", { sessionId, error: String(err) });
      await db
        .query("UPDATE sessions SET resume_parse_status = 'failed' WHERE id = $1 AND resume_parse_status IN ('none', 'pending')", [sessionId])
        .catch(() => {});
    }
  }

  // 阶段 B0：安全抓取候选人作品快照（mock 模式下跳过外部网络请求，保持单元测试离线确定性）
  let workSnapshots: WorkSnapshot[] = [];
  if (row.raw.supplements?.works?.length) {
    try {
      workSnapshots = deps.workFetcher
        ? await deps.workFetcher(row.raw.supplements.works)
        : await fetchWorkSnapshots(row.raw.supplements.works, { enabled: deps.config.SCORER !== "mock" });
    } catch (err) {
      deps.log?.("作品抓取异常（已隔离）", { sessionId, error: String(err) });
    }
  }
  const worksReachable = workSnapshots.filter((w) => w.status === "reachable" || w.status === "auth_required").length;

  // 阶段 B1：计算行为与物理诚信信号
  const signals = computeSignals(
    row.raw,
    row.channel,
    {
      nonce: row.nonce,
      started_at: row.started_at,
      submitted_at: row.submitted_at,
    },
    {
      resumeAttached: Number(row.attachment_count) > 0,
      resumeSource: row.primary_attachment_source ?? row.raw.resume?.source,
      worksReachable,
    },
  );

  const resumeContext = buildScoringResumeContext({
    candidateName: row.name,
    education,
    workYears,
    resumeScore,
    resumeAnalysis,
  });

  // 同步对即将注入评分 Prompt 的 <resume_context> 与 <works> 做提示词注入检测
  const extraInjectTexts: string[] = [];
  if (resumeContext) {
    extraInjectTexts.push(
      resumeContext.summary,
      ...resumeContext.skill_tags,
      ...resumeContext.risks,
      ...resumeContext.resume_facts,
      resumeContext.raw_excerpt ?? "",
      ...resumeContext.career_highlights.flatMap((h) => [h.org, h.role, h.impact]),
    );
  }
  for (const ws of workSnapshots) {
    extraInjectTexts.push(ws.title ?? "", ws.snippet ?? "");
  }
  const extraHits = detectInjection(extraInjectTexts);
  if (extraHits.length) {
    signals.prompt_injection = [...new Set([...signals.prompt_injection, ...extraHits])];
  }

  // 阶段 B2：Pass 1 原子结构化评分 + Pass 2 Bar Raiser 批判性审计
  const declared: OpsTrack = row.raw.ops_track;
  const { output, model, auditReport } = await deps.scorer.score({
    submission: row.raw,
    track: declared,
    injectionHits: signals.prompt_injection,
    jobContext: {
      id: row.job_id,
      title: row.job_title,
      summary: row.job_summary,
      jdMarkdown: row.job_jd_markdown,
      scoringPrompt: row.job_scoring_prompt,
      rubricConfig: row.job_rubric_config,
    },
    resumeContext,
    workSnapshots,
    signals,
  });

  const track = output.ops_track_confirmed;
  const sysFlags = signalFlags(signals);
  const computed = computeScore(output, track, {
    signals,
    extraFlags: sysFlags,
    jobRubricConfig: row.job_rubric_config,
    hasAiResume: resumeAnalysis?.method === "ai",
    auditReport,
  });

  const composite = computeCompositeScore({
    interviewTotal: computed.total,
    resumeScore,
    resumeMethod: resumeAnalysis?.method ?? null,
    crossConsistencyScore: computed.cross_consistency_score,
  });

  const flags = [...new Set([...output.flags, ...sysFlags])];
  if (track !== declared) flags.push("track_changed");
  if (auditReport?.status === "skipped") flags.push("audit_skipped");
  const needsReview = flags.some((f) => REVIEW_FLAGS.has(f)) || computed.credibility_penalty > 0 || Math.abs(auditReport?.delta ?? 0) >= 10;

  const storedAudit = auditReport
    ? {
        ...auditReport,
        final_total: computed.total,
        delta: computed.total - auditReport.pass1_total,
      }
    : null;

  await db.query(
    `INSERT INTO scores (
       session_id, model, llm_output, dimensions, ai_points, ops_points, thinking_points,
       base, bonus, total, recommendation, flags, needs_review, signals,
       scoring_version, composite_score, credibility_penalty, confidence_level, cross_verification, audit_report,
       scored_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, now())
     ON CONFLICT (session_id) DO UPDATE SET
       model = EXCLUDED.model, llm_output = EXCLUDED.llm_output, dimensions = EXCLUDED.dimensions,
       ai_points = EXCLUDED.ai_points, ops_points = EXCLUDED.ops_points, thinking_points = EXCLUDED.thinking_points,
       base = EXCLUDED.base, bonus = EXCLUDED.bonus, total = EXCLUDED.total,
       recommendation = EXCLUDED.recommendation, flags = EXCLUDED.flags,
       needs_review = EXCLUDED.needs_review, signals = EXCLUDED.signals,
       scoring_version = EXCLUDED.scoring_version, composite_score = EXCLUDED.composite_score,
       credibility_penalty = EXCLUDED.credibility_penalty, confidence_level = EXCLUDED.confidence_level,
       cross_verification = EXCLUDED.cross_verification, audit_report = EXCLUDED.audit_report,
       scored_at = now()`,
    [
      sessionId,
      model,
      {
        ...output,
        ops_track_declared: declared,
        scoring_version: computed.scoring_version,
        module_max: computed.module_max,
        penalty_items: computed.penalty_items,
        hurdle_failures: computed.hurdle_failures,
        evidence_coverage: computed.evidence_coverage,
        confidence_note: computed.confidence_note,
        cross_consistency_score: computed.cross_consistency_score,
        score_gap: composite.score_gap,
        gap_warning: composite.gap_warning,
      },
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
      {
        ...signals,
        bonus_tags: computed.bonus_tags,
        works_snapshots: workSnapshots.map((w) => ({
          url: w.url,
          status: w.status,
          title: w.title ?? "",
          http_status: w.http_status ?? null,
        })),
      },
      computed.scoring_version,
      composite.composite_score,
      computed.credibility_penalty,
      computed.confidence_level,
      output.cross_verification ? JSON.stringify(output.cross_verification) : null,
      storedAudit ? JSON.stringify(storedAudit) : null,
    ],
  );

  // 重新评分后若仍存在人工复核标记，重置历史人工复核确认状态以便 HR 重新核查
  if (needsReview) {
    await db.query(
      `UPDATE reviews
          SET manual_review_cleared_at = NULL,
              manual_review_cleared_by = NULL
        WHERE session_id = $1 AND manual_review_cleared_at IS NOT NULL`,
      [sessionId],
    );
  }
  await db.query("UPDATE sessions SET status = 'scored' WHERE id = $1", [sessionId]);

  if (opts?.silentNotify) return;

  // 阶段 C：飞书卡片通知（汇总初面分 + 简历分 + 融合综合指数 + 置信度与风控提示）
  const profileBrief = [education, school, workYears].filter(Boolean).join(" · ") || null;
  try {
    await deps.notifier.notifyScored({
      name: row.name,
      total: computed.total,
      compositeScore: composite.used_resume ? composite.composite_score : null,
      confidenceLevel: computed.confidence_level,
      credibilityPenalty: computed.credibility_penalty,
      domainFitTier: computed.domain_fit_tier,
      gapWarning: composite.gap_warning,
      recommendation: computed.recommendation,
      track: TRACKS[track].label,
      summary: output.summary,
      highlights: output.highlights,
      flags,
      url: `${deps.config.publicBaseUrl}/admin#c=${sessionId}`,
      resumeScore,
      resumeMatchLevel: resumeAnalysis?.match_level ?? null,
      profileBrief,
    });
  } catch (err) {
    deps.log?.("飞书通知失败", { sessionId, error: String(err) });
  }
}
