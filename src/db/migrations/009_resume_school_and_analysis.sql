-- 009: 候选人毕业院校字段 + 基于简历的 AI 多维数据分析与打分
ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS school text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS resume_score smallint,
  ADD COLUMN IF NOT EXISTS resume_analysis jsonb,
  ADD COLUMN IF NOT EXISTS resume_analyzed_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sessions_resume_score_check'
  ) THEN
    ALTER TABLE sessions
      ADD CONSTRAINT sessions_resume_score_check
      CHECK (resume_score IS NULL OR (resume_score >= 0 AND resume_score <= 100));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS sessions_resume_score_idx
  ON sessions (resume_score DESC NULLS LAST);
