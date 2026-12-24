-- 010: 开放模式简历/个人介绍自动提交、异步解析状态与附件来源追踪

-- 1. 扩展 sessions.resume_parse_status，增加 pending（已提交附件，Worker 正在异步解析分析）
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
      AND pg_get_constraintdef(c.oid) LIKE '%resume_parse_status%'
  LOOP
    EXECUTE format('ALTER TABLE sessions DROP CONSTRAINT %I', con_name);
  END LOOP;
END $$;

ALTER TABLE sessions
  ADD CONSTRAINT sessions_resume_parse_status_check
  CHECK (resume_parse_status IN ('none', 'pending', 'parsed', 'fallback', 'failed'));

-- 2. 为 candidate_attachments 增加 source 字段，区分 HR 上传与开放模式候选人 AI/提交页提交
ALTER TABLE candidate_attachments
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'admin_upload';

DO $$
DECLARE
  con_name text;
BEGIN
  FOR con_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'candidate_attachments'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) LIKE '%source%'
  LOOP
    EXECUTE format('ALTER TABLE candidate_attachments DROP CONSTRAINT %I', con_name);
  END LOOP;
END $$;

ALTER TABLE candidate_attachments
  ADD CONSTRAINT candidate_attachments_source_check
  CHECK (source IN ('admin_upload', 'candidate_ai_file', 'candidate_ai_text', 'candidate_submit_page', 'candidate_post_upload'));

CREATE INDEX IF NOT EXISTS candidate_attachments_source_idx
  ON candidate_attachments (source);
