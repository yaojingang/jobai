-- AI 模型与 API Token 管理表（支持多模型优先级配置、AES-256-GCM 加密存储与故障冷却）
CREATE TABLE IF NOT EXISTS ai_tokens (
  id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name                 text NOT NULL,
  provider             text NOT NULL CHECK (provider IN ('deepseek', 'openai_compat', 'anthropic')),
  base_url             text NOT NULL,
  api_key_enc          text NOT NULL,
  api_key_mask         text NOT NULL DEFAULT '',
  model                text NOT NULL,
  thinking_enabled     boolean NOT NULL DEFAULT false,
  reasoning_effort     text NOT NULL DEFAULT 'high' CHECK (reasoning_effort IN ('low', 'high', 'max')),
  scenes               text[] NOT NULL DEFAULT ARRAY['scoring', 'resume_parse'],
  priority             integer NOT NULL DEFAULT 100,
  enabled              boolean NOT NULL DEFAULT true,
  timeout_seconds      integer NOT NULL DEFAULT 120 CHECK (timeout_seconds BETWEEN 10 AND 600),
  consecutive_failures integer NOT NULL DEFAULT 0,
  cooldown_until       timestamptz,
  last_status          text NOT NULL DEFAULT 'idle' CHECK (last_status IN ('idle', 'ok', 'failed')),
  last_latency_ms      integer,
  last_error           text,
  last_used_at         timestamptz,
  last_tested_at       timestamptz,
  total_calls          integer NOT NULL DEFAULT 0,
  total_failures       integer NOT NULL DEFAULT 0,
  created_by           text NOT NULL DEFAULT '系统',
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_tokens_route_idx
  ON ai_tokens (enabled, priority ASC, id ASC);

-- AI 调用与故障自动切换审计日志表
CREATE TABLE IF NOT EXISTS ai_call_logs (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token_id      bigint REFERENCES ai_tokens(id) ON DELETE SET NULL,
  token_name    text NOT NULL,
  provider      text NOT NULL,
  model         text NOT NULL,
  scene         text NOT NULL CHECK (scene IN ('scoring', 'resume_parse', 'test')),
  status        text NOT NULL CHECK (status IN ('ok', 'failed')),
  is_fallback   boolean NOT NULL DEFAULT false,
  attempt_index integer NOT NULL DEFAULT 1,
  latency_ms    integer,
  error         text,
  target_ref    text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_call_logs_created_idx
  ON ai_call_logs (created_at DESC, id DESC);

-- 默认智能切换路由策略写入 system_settings
INSERT INTO system_settings (key, value, updated_by)
VALUES (
  'ai_routing',
  '{"failover_enabled":true,"cooldown_seconds":180,"env_fallback_enabled":true}'::jsonb,
  '系统'
)
ON CONFLICT (key) DO NOTHING;
