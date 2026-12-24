-- 012: 候选人年龄字段（岁）
ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS age smallint;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sessions_age_check'
  ) THEN
    ALTER TABLE sessions
      ADD CONSTRAINT sessions_age_check
      CHECK (age IS NULL OR (age >= 15 AND age <= 80));
  END IF;
END $$;
