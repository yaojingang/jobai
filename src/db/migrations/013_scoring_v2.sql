-- 013: 评分模型 v2.1（原子核查 + Bar Raiser 审计 + 声明级交叉核验 + 融合综合指数 + 多岗位动态 Rubric）
ALTER TABLE scores
  ADD COLUMN IF NOT EXISTS scoring_version text NOT NULL DEFAULT 'v1',
  ADD COLUMN IF NOT EXISTS composite_score smallint,
  ADD COLUMN IF NOT EXISTS credibility_penalty numeric(5, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS confidence_level text,
  ADD COLUMN IF NOT EXISTS cross_verification jsonb,
  ADD COLUMN IF NOT EXISTS audit_report jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'scores_composite_score_check'
  ) THEN
    ALTER TABLE scores
      ADD CONSTRAINT scores_composite_score_check
      CHECK (composite_score IS NULL OR (composite_score >= 0 AND composite_score <= 100));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS scores_composite_score_idx
  ON scores (composite_score DESC NULLS LAST);

ALTER TABLE jobs
  ADD COLUMN IF NOT EXISTS rubric_config jsonb;
