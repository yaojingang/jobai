import type { Db } from "../db/pool.js";
import type { Config } from "../config.js";
import { buildCard, sendWebhook } from "../services/feishu.js";
import { notifyScoreToBots, runDueDailyReports } from "../services/bot-runner.js";
import { claimTask, completeTask, failTask } from "./queue.js";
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
      await scoreSession(deps, Number(task.payload.session_id));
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
    }
  }
  return true;
}

/** 过期未提交的面试码；删除超过保存期限、未录用的候选人记录 */
export async function maintenance(db: Db, retentionDays: number): Promise<{ expired: number; deleted: number }> {
  const expired = await db.query(
    "UPDATE sessions SET status = 'expired' WHERE status IN ('issued', 'started') AND expires_at < now()",
  );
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
