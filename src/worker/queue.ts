import type { Db, Tx } from "../db/pool.js";

export interface Task {
  id: number;
  kind: string;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
}

export interface EnqueueOptions {
  maxAttempts?: number;
  delaySeconds?: number;
}

export async function enqueue(
  q: Db | Tx,
  kind: string,
  payload: Record<string, unknown>,
  opts?: EnqueueOptions,
): Promise<void> {
  const maxAttempts = opts?.maxAttempts != null ? Math.max(1, Math.min(10, Math.round(opts.maxAttempts))) : 3;
  const delaySeconds = opts?.delaySeconds != null ? Math.max(0, Math.round(opts.delaySeconds)) : 0;
  if (delaySeconds > 0) {
    await q.query(
      "INSERT INTO tasks (kind, payload, max_attempts, run_at) VALUES ($1, $2, $3, now() + make_interval(secs => $4))",
      [kind, payload, maxAttempts, delaySeconds],
    );
    return;
  }
  await q.query("INSERT INTO tasks (kind, payload, max_attempts) VALUES ($1, $2, $3)", [kind, payload, maxAttempts]);
}

/** 领取一个待执行任务。锁超过 10 分钟视为执行者已退出，可重新领取。 */
export async function claimTask(db: Db): Promise<Task | null> {
  const { rows } = await db.query<Task>(
    `UPDATE tasks SET locked_at = now(), attempts = attempts + 1
     WHERE id = (
       SELECT id FROM tasks
       WHERE done_at IS NULL AND run_at <= now() AND attempts < max_attempts
         AND (locked_at IS NULL OR locked_at < now() - interval '10 minutes')
       ORDER BY id
       FOR UPDATE SKIP LOCKED
       LIMIT 1
     )
     RETURNING id, kind, payload, attempts, max_attempts`,
  );
  return rows[0] ?? null;
}

export async function completeTask(db: Db, id: number): Promise<void> {
  await db.query("UPDATE tasks SET done_at = now(), locked_at = NULL, last_error = NULL WHERE id = $1", [id]);
}

/** 失败后按 30 秒、2 分钟、8 分钟退避重试；返回 true 表示已无重试机会 */
export async function failTask(db: Db, task: Task, error: string): Promise<boolean> {
  const exhausted = task.attempts >= task.max_attempts;
  const delaySeconds = 30 * 4 ** (task.attempts - 1);
  await db.query(
    `UPDATE tasks SET locked_at = NULL, last_error = $2,
       run_at = now() + make_interval(secs => $3)
     WHERE id = $1`,
    [task.id, error.slice(0, 2000), delaySeconds],
  );
  return exhausted;
}
