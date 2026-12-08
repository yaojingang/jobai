-- 系统设置表（面试入场模式等全局配置）
CREATE TABLE IF NOT EXISTS system_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO system_settings (key, value, updated_by)
VALUES ('interview_mode', '"open"'::jsonb, '系统')
ON CONFLICT (key) DO NOTHING;

-- 扩展 sessions 表以支持「先上传简历 -> AI 识别建档 -> 候选人姓名+手机号验证领码」与「开放式领码」双模式
DO $$
DECLARE
  con_name text;
BEGIN
  FOR con_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'sessions'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) LIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE sessions DROP CONSTRAINT %I', con_name);
  END LOOP;
END $$;

ALTER TABLE sessions
  ADD CONSTRAINT sessions_status_check
  CHECK (status IN ('pending_claim', 'issued', 'started', 'submitted', 'scoring', 'scored', 'score_failed', 'expired'));

ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'self_claim';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sessions_source_check'
  ) THEN
    ALTER TABLE sessions
      ADD CONSTRAINT sessions_source_check
      CHECK (source IN ('self_claim', 'resume_upload'));
  END IF;
END $$;

ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS phone_hash text,
  ADD COLUMN IF NOT EXISTS work_years text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS resume_parse_status text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS resume_parsed_data jsonb,
  ADD COLUMN IF NOT EXISTS claimed_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sessions_resume_parse_status_check'
  ) THEN
    ALTER TABLE sessions
      ADD CONSTRAINT sessions_resume_parse_status_check
      CHECK (resume_parse_status IN ('none', 'parsed', 'fallback', 'failed'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS sessions_phone_hash_idx
  ON sessions (job_id, phone_hash)
  WHERE phone_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS sessions_source_idx
  ON sessions (source);
