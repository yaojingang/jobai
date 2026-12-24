-- 011: 招聘漏斗阶段状态重构与任意环节 Pass 归因
-- 漏斗阶段：pending_agent(待Agent面) -> agent_done(已Agent面) -> first_pending(待初试) -> first_done(已初试) -> second_round(复试中) -> hired(已录用)
-- 负向终态：rejected(暂不推进)，并通过 rejected_stage 记录淘汰环节：resume / agent_done / first_pending / first_done / second_round

DO $$
DECLARE
  con_name text;
BEGIN
  FOR con_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'reviews'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) LIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE reviews DROP CONSTRAINT %I', con_name);
  END LOOP;
END $$;

ALTER TABLE reviews
  ADD COLUMN IF NOT EXISTS rejected_stage text;

-- 1. 为历史已淘汰记录自动回填淘汰环节 rejected_stage
UPDATE reviews r
SET rejected_stage = CASE
  WHEN NOT EXISTS (SELECT 1 FROM submissions sub WHERE sub.session_id = r.session_id) THEN 'resume'
  WHEN EXISTS (
    SELECT 1 FROM interview_schedules isch
    WHERE isch.session_id = r.session_id AND isch.end_at <= now()
  ) THEN 'first_done'
  WHEN EXISTS (
    SELECT 1 FROM interview_schedules isch
    WHERE isch.session_id = r.session_id
  ) THEN 'first_pending'
  ELSE 'agent_done'
END
WHERE r.status IN ('reject', 'rejected')
  AND r.rejected_stage IS NULL;

-- 2. 将历史状态平滑迁移至新漏斗状态（原 hold 归入 agent_done，若原备注为空则保留说明）
UPDATE reviews
SET notes = CASE
      WHEN status = 'hold' AND COALESCE(trim(notes), '') = '' THEN '原状态：待定'
      ELSE notes
    END,
    status = CASE status
      WHEN 'new' THEN 'agent_done'
      WHEN 'hold' THEN 'agent_done'
      WHEN 'invite' THEN 'first_pending'
      WHEN 'reject' THEN 'rejected'
      ELSE status
    END
WHERE status IN ('new', 'hold', 'invite', 'reject');

-- 清理非 rejected 记录上可能残留的 rejected_stage
UPDATE reviews
SET rejected_stage = NULL
WHERE status <> 'rejected' AND rejected_stage IS NOT NULL;

-- 3. 调整默认值并加上新状态约束
ALTER TABLE reviews
  ALTER COLUMN status SET DEFAULT 'agent_done';

ALTER TABLE reviews
  ADD CONSTRAINT reviews_status_check
  CHECK (status IN ('pending_agent', 'agent_done', 'first_pending', 'first_done', 'second_round', 'hired', 'rejected'));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'reviews_rejected_stage_check'
  ) THEN
    ALTER TABLE reviews
      ADD CONSTRAINT reviews_rejected_stage_check
      CHECK (
        rejected_stage IS NULL
        OR rejected_stage IN ('resume', 'agent_done', 'first_pending', 'first_done', 'second_round')
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS reviews_status_idx ON reviews (status);
CREATE INDEX IF NOT EXISTS reviews_rejected_stage_idx ON reviews (rejected_stage) WHERE status = 'rejected';
