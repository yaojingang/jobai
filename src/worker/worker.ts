import type { Db } from "../db/pool.js";
import type { Config } from "../config.js";
import { buildCard, sendWebhook } from "../services/feishu.js";
import { notifyScoreToBots, runDueDailyReports } from "../services/bot-runner.js";
import { generateAndSaveCandidateReport } from "../services/candidate-report.js";
import { analyzeSessionResume, updateSessionResumeRetryMeta } from "../services/resume-intake.js";
import { createResumeParser } from "../services/resume-parser.js";
import { executeSmsNotification, syncSmsReceipt } from "../services/sms-scheduler.js";
import { claimTask, completeTask, enqueue, failTask } from "./queue.js";
import { scoreSession, type Notifier, type ScoreDeps } from "./score-session.js";

export function webhookNotifier(config: Config, db?: Db): Notifier {
  return {
    async notifyScored(card) {
      if (db) {
        await notifyScoreToBots(db, config, card);
      } else if (config.FEISHU_WEBHOOK_URL) {
        await sendWebhook(config.FEISHU_WEBHOOK_URL, config.FEISHU_WEBHOOK_SECRET, buildCard(card));
      }
    },
  };
}

/** 执行一个任务；没有待执行任务时返回 false */
export async function runOnce(deps: ScoreDeps): Promise<boolean> {
  const task = await claimTask(deps.db);
  if (!task) return false;
  try {
    if (task.kind === "score") {
      await scoreSession(deps, Number(task.payload.session_id), {
        silentNotify: Boolean(task.payload.silent_notify),
      });
    } else if (task.kind === "analyze_resume") {
      const sessionId = Number(task.payload.session_id);
      const attachmentId = task.payload.attachment_id != null ? Number(task.payload.attachment_id) : null;
      const isRetryFromFallback = Boolean(task.payload.retry_from_fallback);
      const isRetryTask = isRetryFromFallback || task.attempts > 1;
      if (isRetryFromFallback) {
        const existingRes = await deps.db.query<{
          resume_parse_status: string;
          analysis_method: string | null;
        }>(
          `SELECT resume_parse_status, resume_analysis->>'method' AS analysis_method
           FROM sessions WHERE id = $1 LIMIT 1`,
          [sessionId],
        );
        const existing = existingRes.rows[0];
        if (existing && existing.resume_parse_status === "parsed" && existing.analysis_method === "ai") {
          await completeTask(deps.db, task.id);
          return true;
        }
      }
      const parser = deps.resumeParser ?? createResumeParser(deps.config, undefined, deps.db);
      const analyzed = await analyzeSessionResume(deps.db, deps.config, parser, {
        sessionId,
        attachmentId,
        backfillEmptyOnly: true,
        allowPhoneBackfill: Boolean(task.payload.allow_phone_backfill),
        forceOverwriteAnalysis: Boolean(task.payload.force_overwrite),
      });
      if (analyzed?.ai_retryable) {
        throw new Error(analyzed.ai_error || "AI 简历识别超时或暂不可用");
      }
      if (analyzed && analyzed.method === "ai" && isRetryTask) {
        await updateSessionResumeRetryMeta(deps.db, sessionId, {
          status: "succeeded",
          attempts: task.attempts,
          max_attempts: task.max_attempts,
          finished_at: new Date().toISOString(),
        }).catch(() => {});
      }
      if (task.payload.rescore_if_scored) {
        const { rows } = await deps.db.query<{ status: string; pending_score_tasks: number }>(
          `SELECT s.status,
                  (SELECT count(*) FROM tasks t
                   WHERE t.kind = 'score' AND t.done_at IS NULL AND (t.payload->>'session_id')::bigint = s.id)::int AS pending_score_tasks
           FROM sessions s
           WHERE s.id = $1
           LIMIT 1`,
          [sessionId],
        );
        const sess = rows[0];
        if (sess && (sess.status === "scored" || sess.status === "scoring") && Number(sess.pending_score_tasks) === 0) {
          await enqueue(deps.db, "score", { session_id: sessionId, silent_notify: true });
        }
      }
    } else if (task.kind === "generate_candidate_report") {
      const sessionId = Number(task.payload.session_id);
      const force = Boolean(task.payload.force);
      const stRes = await deps.db.query<{ status: string }>("SELECT status FROM sessions WHERE id = $1 LIMIT 1", [sessionId]);
      const st = stRes.rows[0]?.status;
      if (st === "submitted" || st === "scoring") {
        // 仍在评分中：延后 60 秒重新生成，避免阻塞队列
        if (task.attempts < task.max_attempts) {
          await enqueue(deps.db, "generate_candidate_report", { session_id: sessionId, force }, { delaySeconds: 60, maxAttempts: 4 });
        }
      } else if (st === "scored") {
        await generateAndSaveCandidateReport(deps.db, deps.config, sessionId, { force });
      }
    } else if (task.kind === "send_pass_sms") {
      const notificationId = Number(task.payload.notification_id);
      const canRetry = task.attempts < task.max_attempts;
      const outcome = await executeSmsNotification(deps.db, deps.config, notificationId, { canRetry });
      if (outcome.requeueDelaySeconds && outcome.requeueDelaySeconds > 0) {
        await enqueue(
          deps.db,
          "send_pass_sms",
          { notification_id: notificationId, session_id: task.payload.session_id },
          { delaySeconds: outcome.requeueDelaySeconds, maxAttempts: 4 },
        );
      }
    } else if (task.kind === "query_sms_receipt") {
      const notificationId = Number(task.payload.notification_id);
      await syncSmsReceipt(deps.db, deps.config, notificationId).catch((err) => {
        deps.log?.("阿里云短信回执查询异常（已隔离）", { notificationId, error: String(err) });
      });
    } else {
      throw new Error(`未知任务类型 ${task.kind}`);
    }
    await completeTask(deps.db, task.id);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    deps.log?.("任务失败", { id: task.id, kind: task.kind, attempt: task.attempts, error: message });
    const exhausted = await failTask(deps.db, task, message);
    if (exhausted && task.kind === "score") {
      await deps.db.query("UPDATE sessions SET status = 'score_failed' WHERE id = $1", [task.payload.session_id]);
    } else if (task.kind === "score") {
      await deps.db.query("UPDATE sessions SET status = 'submitted' WHERE id = $1 AND status = 'scoring'", [
        task.payload.session_id,
      ]);
    } else if (task.kind === "analyze_resume") {
      const sessionId = Number(task.payload.session_id);
      const delaySeconds = 30 * 4 ** (task.attempts - 1);
      await updateSessionResumeRetryMeta(deps.db, sessionId, {
        status: exhausted ? "exhausted" : "retrying",
        attempts: task.attempts,
        max_attempts: task.max_attempts,
        last_error: message.slice(0, 300),
        ...(exhausted
          ? { finished_at: new Date().toISOString() }
          : { next_retry_at: new Date(Date.now() + delaySeconds * 1000).toISOString() }),
      }).catch(() => {});
      if (exhausted) {
        await deps.db.query(
          "UPDATE sessions SET resume_parse_status = 'failed' WHERE id = $1 AND resume_parse_status = 'pending'",
          [sessionId],
        );
      }
    }
  }
  return true;
}

/** 过期未提交的面试码；删除超过保存期限、未录用的候选人记录；清理过期未提交的孤儿预传附件 */
export async function maintenance(db: Db, retentionDays: number): Promise<{ expired: number; deleted: number }> {
  const expired = await db.query(
    "UPDATE sessions SET status = 'expired' WHERE status IN ('issued', 'started') AND expires_at < now()",
  );
  // 清理过期超过 30 天且从未提交面试的开放模式孤儿预传附件，控制存储增长
  await db
    .query(
      `DELETE FROM candidate_attachments ca
       USING sessions s
       WHERE ca.session_id = s.id
         AND s.source = 'self_claim'
         AND s.status = 'expired'
         AND s.expires_at < now() - interval '30 days'
         AND NOT EXISTS (SELECT 1 FROM submissions sub WHERE sub.session_id = s.id)`,
    )
    .catch(() => {});
  const deleted = await db.query(
    `DELETE FROM sessions s
     WHERE s.issued_at < now() - make_interval(days => $1)
       AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.session_id = s.id AND r.status = 'hired')`,
    [retentionDays],
  );
  await db.query("DELETE FROM tasks WHERE done_at < now() - interval '30 days'");
  await db.query("DELETE FROM ai_call_logs WHERE created_at < now() - interval '30 days'").catch(() => {});
  return { expired: expired.rowCount ?? 0, deleted: deleted.rowCount ?? 0 };
}

export function startWorker(deps: ScoreDeps, opts = { pollMs: 2000, maintenanceMs: 3600_000, dailyCheckMs: 60_000 }) {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;

  const loop = async () => {
    if (stopped) return;
    try {
      while (!stopped && (await runOnce(deps))) {
        /* 连续处理积压任务 */
      }
    } catch (err) {
      deps.log?.("任务循环异常", String(err));
    }
    if (!stopped) timer = setTimeout(loop, opts.pollMs);
  };

  const runMaintenance = async () => {
    try {
      const r = await maintenance(deps.db, deps.config.RETENTION_DAYS);
      if (r.expired || r.deleted) deps.log?.("定期清理", r);
    } catch (err) {
      deps.log?.("定期清理失败", String(err));
    }
  };

  const runDailyCheck = async () => {
    try {
      const sent = await runDueDailyReports(deps.db, deps.config);
      if (sent > 0) deps.log?.("已自动推送招聘日报", { sent });
    } catch (err) {
      deps.log?.("日报定时检查异常", String(err));
    }
  };

  const maintTimer = setInterval(runMaintenance, opts.maintenanceMs);
  const dailyTimer = setInterval(runDailyCheck, opts.dailyCheckMs ?? 60_000);
  void runMaintenance();
  void runDailyCheck();
  void loop();

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    clearInterval(maintTimer);
    clearInterval(dailyTimer);
  };
}
