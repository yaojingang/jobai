import type { Db } from "../db/pool.js";

export type InterviewMode = "open" | "resume_first";

export interface SystemSettings {
  interview_mode: InterviewMode;
  updated_by: string | null;
  updated_at: string | null;
}

const VALID_MODES = new Set<InterviewMode>(["open", "resume_first"]);

function parseMode(val: unknown): InterviewMode {
  if (typeof val === "string" && VALID_MODES.has(val as InterviewMode)) {
    return val as InterviewMode;
  }
  return "open";
}

export async function getSystemSettings(db: Db): Promise<SystemSettings> {
  const { rows } = await db.query<{ value: unknown; updated_by: string | null; updated_at: Date | null }>(
    "SELECT value, updated_by, updated_at FROM system_settings WHERE key = 'interview_mode' LIMIT 1",
  );
  const row = rows[0];
  return {
    interview_mode: parseMode(row?.value),
    updated_by: row?.updated_by ?? null,
    updated_at: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
  };
}

export async function updateSystemSettings(
  db: Db,
  patch: { interview_mode: InterviewMode },
  actor: string,
): Promise<SystemSettings> {
  const { rows } = await db.query<{ value: unknown; updated_by: string | null; updated_at: Date | null }>(
    `INSERT INTO system_settings (key, value, updated_by, updated_at)
     VALUES ('interview_mode', $1::jsonb, $2, now())
     ON CONFLICT (key) DO UPDATE SET
       value = EXCLUDED.value,
       updated_by = EXCLUDED.updated_by,
       updated_at = now()
     RETURNING value, updated_by, updated_at`,
    [JSON.stringify(patch.interview_mode), actor],
  );
  const row = rows[0];
  return {
    interview_mode: parseMode(row?.value),
    updated_by: row?.updated_by ?? actor,
    updated_at: row?.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}
