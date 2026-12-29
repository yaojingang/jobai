-- 015: 个人 AI 面试成长报告、阿里云延迟短信通知、未来合作意向池与 AI 场景约束扩展

-- 1. 扩展 ai_call_logs.scene 约束，纳入 candidate_report 场景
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
      CHECK (scene IN ('scoring', 'resume_parse', 'job_generate', 'candidate_report', 'test'));
  END IF;
END $$;

-- 2. jobs 表增加可选短信简称，避免超长岗位名称导致阿里云参数超长或拆条计费
ALTER TABLE jobs
  ADD COLUMN IF NOT EXISTS sms_short_title text NOT NULL DEFAULT '';

-- 3. 候选人专属 AI 面试成长报告（双轨隔离：与内部评分卡严格分离，仅存脱敏温和内容）
CREATE TABLE IF NOT EXISTS candidate_reports (
  session_id        bigint PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  share_token       text NOT NULL UNIQUE,
  status            text NOT NULL DEFAULT 'generating'
                    CHECK (status IN ('generating', 'ready', 'failed')),
  version           integer NOT NULL DEFAULT 1,
  model             text NOT NULL DEFAULT '',
  payload           jsonb NOT NULL DEFAULT '{}'::jsonb,
  error             text,
  view_count        integer NOT NULL DEFAULT 0,
  first_viewed_at   timestamptz,
  last_viewed_at    timestamptz,
  coop_interest     boolean NOT NULL DEFAULT false,
  coop_tags         text[] NOT NULL DEFAULT '{}',
  coop_note         text NOT NULL DEFAULT '',
  coop_submitted_at timestamptz,
  feedback_rating   text CHECK (feedback_rating IS NULL OR feedback_rating IN ('helpful', 'warm', 'neutral')),
  feedback_note     text NOT NULL DEFAULT '',
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS candidate_reports_coop_idx
  ON candidate_reports (coop_submitted_at DESC)
  WHERE coop_interest = true;

-- 4. 阿里云短信调度、防重发与真实送达回执流水表
CREATE TABLE IF NOT EXISTS sms_notifications (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id          bigint NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  trigger_stage       text NOT NULL DEFAULT 'agent_done',
  phone_mask          text NOT NULL DEFAULT '',
  status              text NOT NULL
                      CHECK (status IN (
                        'scheduled',
                        'sending',
                        'sent',
                        'delivered',
                        'failed',
                        'cancelled',
                        'skipped_no_phone',
                        'skipped_not_scored',
                        'blocked_injection',
                        'dry_run'
                      )),
  template_mode       text NOT NULL DEFAULT 'link' CHECK (template_mode IN ('link', 'nolink')),
  template_code       text NOT NULL DEFAULT '',
  template_params     jsonb NOT NULL DEFAULT '{}'::jsonb,
  rendered_preview    text NOT NULL DEFAULT '',
  scheduled_at        timestamptz,
  sent_at             timestamptz,
  delivered_at        timestamptz,
  cancelled_at        timestamptz,
  cancel_reason       text,
  provider_request_id text,
  provider_biz_id     text,
  provider_code       text,
  provider_message    text,
  receipt_status      smallint,
  receipt_err_code    text,
  receipt_checked_at  timestamptz,
  triggered_by        text NOT NULL DEFAULT '系统',
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- 同一候选人同一时刻最多只有 1 条待发/发送中的短信，防并发重复排期
CREATE UNIQUE INDEX IF NOT EXISTS sms_notifications_active_session_uidx
  ON sms_notifications (session_id)
  WHERE status IN ('scheduled', 'sending');

CREATE INDEX IF NOT EXISTS sms_notifications_session_idx
  ON sms_notifications (session_id, id DESC);

CREATE INDEX IF NOT EXISTS sms_notifications_status_created_idx
  ON sms_notifications (status, created_at DESC);

CREATE INDEX IF NOT EXISTS sms_notifications_created_idx
  ON sms_notifications (created_at DESC, id DESC);

-- 5. 默认短信与候选人报告全局配置写入 system_settings（默认演练模式 Dry Run，阿里云配置后一键开启）
INSERT INTO system_settings (key, value, updated_by)
VALUES (
  'sms_report_config',
  '{
    "enabled": false,
    "dry_run": true,
    "access_key_id": "",
    "access_key_secret_enc": "",
    "sign_name": "JobAI",
    "template_code": "",
    "template_mode": "link",
    "endpoint": "dysmsapi.aliyuncs.com",
    "report_domain": "",
    "delay_minutes": 45,
    "quiet_hours_enabled": true,
    "quiet_start": "21:00",
    "quiet_end": "09:00",
    "quiet_resume": "09:30",
    "trigger_stages": ["agent_done"],
    "daily_limit": 200,
    "receipt_check_minutes": 15,
    "show_percentage": true,
    "lookup_require_last4_on_name": false,
    "allow_report_on_agent_done": false
  }'::jsonb,
  '系统'
)
ON CONFLICT (key) DO NOTHING;
