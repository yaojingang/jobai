CREATE TABLE admin_users (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username       text NOT NULL UNIQUE,
  name           text NOT NULL,
  role           text NOT NULL DEFAULT 'hr' CHECK (role IN ('super_admin', 'hr')),
  title          text NOT NULL DEFAULT 'HR 招聘专员',
  email          text,
  feishu_open_id text,
  password_hash  text NOT NULL,
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  last_login_at  timestamptz,
  created_by     text NOT NULL DEFAULT '系统',
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX admin_users_role_status_idx ON admin_users (role, status);

CREATE TABLE feishu_bots (
  id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name                   text NOT NULL,
  webhook_url            text NOT NULL,
  webhook_secret_enc     text,
  app_id                 text,
  app_secret_enc         text,
  calendar_id            text,
  enabled                boolean NOT NULL DEFAULT true,
  notify_on_score        boolean NOT NULL DEFAULT true,
  daily_report_enabled   boolean NOT NULL DEFAULT true,
  daily_report_time      text NOT NULL DEFAULT '18:00',
  last_daily_report_date text,
  last_daily_report_at   timestamptz,
  calendar_sync_enabled  boolean NOT NULL DEFAULT false,
  last_test_status       text,
  last_test_at           timestamptz,
  last_error             text,
  created_by             text NOT NULL DEFAULT '管理员',
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE interview_schedules (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id          bigint NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  bot_id              bigint REFERENCES feishu_bots(id) ON DELETE SET NULL,
  title               text NOT NULL,
  start_at            timestamptz NOT NULL,
  end_at              timestamptz NOT NULL,
  interviewer_name    text NOT NULL DEFAULT '',
  interviewer_open_id text,
  location            text NOT NULL DEFAULT '飞书视频会议',
  notes               text NOT NULL DEFAULT '',
  sync_status         text NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('pending', 'synced', 'failed', 'local_only')),
  feishu_event_id     text,
  feishu_calendar_id  text,
  sync_error          text,
  synced_at           timestamptz,
  created_by          text NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX interview_schedules_session_idx ON interview_schedules (session_id, start_at DESC);
CREATE INDEX interview_schedules_start_idx ON interview_schedules (start_at DESC);

CREATE TABLE bot_push_logs (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  bot_id     bigint REFERENCES feishu_bots(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('test', 'daily_report', 'score_card', 'calendar_sync')),
  status     text NOT NULL CHECK (status IN ('ok', 'failed')),
  summary    text NOT NULL DEFAULT '',
  error      text,
  created_by text NOT NULL DEFAULT '系统',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX bot_push_logs_bot_idx ON bot_push_logs (bot_id, created_at DESC);
