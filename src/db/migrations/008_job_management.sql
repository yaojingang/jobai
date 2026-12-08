-- 008: 岗位管理与独立前台页面 / AI 提示词配置
ALTER TABLE jobs
  ADD COLUMN IF NOT EXISTS code_prefix      text NOT NULL DEFAULT 'GEO',
  ADD COLUMN IF NOT EXISTS status           text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS is_default       boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS department       text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS location         text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS employment_type  text NOT NULL DEFAULT '全职',
  ADD COLUMN IF NOT EXISTS summary          text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS jd_markdown      text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS requirements     text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS bonus_note       text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS host_name        text NOT NULL DEFAULT '招聘负责人',
  ADD COLUMN IF NOT EXISTS host_title       text NOT NULL DEFAULT 'JobAI 招聘团队负责人',
  ADD COLUMN IF NOT EXISTS brief_markdown   text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS brief_version    text NOT NULL DEFAULT '2026-12-07.3',
  ADD COLUMN IF NOT EXISTS scoring_prompt   text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS page_mode        text NOT NULL DEFAULT 'template',
  ADD COLUMN IF NOT EXISTS page_config      jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS custom_page_html text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS generated_by_ai  boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS updated_by       text,
  ADD COLUMN IF NOT EXISTS updated_at       timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'jobs_status_check') THEN
    ALTER TABLE jobs
      ADD CONSTRAINT jobs_status_check CHECK (status IN ('active', 'draft', 'archived'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'jobs_page_mode_check') THEN
    ALTER TABLE jobs
      ADD CONSTRAINT jobs_page_mode_check CHECK (page_mode IN ('template', 'custom_html'));
  END IF;
END $$;

-- 初始化默认岗位 geo-ops 的元信息
UPDATE jobs
SET
  is_default = true,
  code_prefix = CASE WHEN COALESCE(code_prefix, '') = '' THEN 'GEO' ELSE code_prefix END,
  department = CASE WHEN COALESCE(department, '') = '' THEN 'GEO 增长与交付' ELSE department END,
  location = CASE WHEN COALESCE(location, '') = '' THEN '北京 / 远程可议' ELSE location END,
  employment_type = CASE WHEN COALESCE(employment_type, '') = '' THEN '全职' ELSE employment_type END,
  summary = CASE WHEN COALESCE(summary, '') = '' THEN '帮助客户提升品牌和内容在 AI 搜索、AI 问答中的可见度，用真实 AI 工作流驱动内容、增长与项目交付。' ELSE summary END
WHERE id = 'geo-ops';

-- 扩展 ai_call_logs 的 scene 约束，支持 job_generate 场景记录
DO $$
DECLARE
  con_name text;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'ai_call_logs') THEN
    FOR con_name IN
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      WHERE t.relname = 'ai_call_logs'
        AND c.contype = 'c'
        AND pg_get_constraintdef(c.oid) LIKE '%scene%'
    LOOP
      EXECUTE format('ALTER TABLE ai_call_logs DROP CONSTRAINT %I', con_name);
    END LOOP;
    ALTER TABLE ai_call_logs
      ADD CONSTRAINT ai_call_logs_scene_check
      CHECK (scene IN ('scoring', 'resume_parse', 'job_generate', 'test'));
  END IF;
END $$;
