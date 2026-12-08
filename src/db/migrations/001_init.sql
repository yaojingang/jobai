CREATE TABLE jobs (
  id          text PRIMARY KEY,
  title       text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

INSERT INTO jobs (id, title) VALUES ('geo-ops', 'GEO 运营');

CREATE TABLE sessions (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code           text NOT NULL UNIQUE,
  job_id         text NOT NULL REFERENCES jobs(id),
  name           text NOT NULL,
  contact_enc    text NOT NULL,
  status         text NOT NULL DEFAULT 'issued'
                 CHECK (status IN ('issued', 'started', 'submitted', 'scoring', 'scored', 'score_failed', 'expired')),
  nonce          text,
  client_product text,
  client_model   text,
  ip_hash        text,
  issued_at      timestamptz NOT NULL DEFAULT now(),
  started_at     timestamptz,
  submitted_at   timestamptz,
  expires_at     timestamptz NOT NULL
);
CREATE INDEX sessions_status_idx ON sessions (status);
CREATE INDEX sessions_issued_at_idx ON sessions (issued_at);

CREATE TABLE submissions (
  session_id     bigint PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  channel        text NOT NULL CHECK (channel IN ('mcp', 'http', 'paste')),
  raw            jsonb NOT NULL,
  brief_version  text,
  received_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE scores (
  session_id      bigint PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  model           text NOT NULL,
  llm_output      jsonb NOT NULL,
  dimensions      jsonb NOT NULL,
  ai_points       numeric(5, 2) NOT NULL,
  ops_points      numeric(5, 2) NOT NULL,
  thinking_points numeric(5, 2) NOT NULL,
  base            numeric(5, 2) NOT NULL,
  bonus           integer NOT NULL,
  total           integer NOT NULL,
  recommendation  text NOT NULL,
  flags           text[] NOT NULL DEFAULT '{}',
  needs_review    boolean NOT NULL DEFAULT false,
  signals         jsonb NOT NULL,
  scored_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reviews (
  session_id  bigint PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  status      text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'invite', 'hold', 'reject', 'hired')),
  notes       text NOT NULL DEFAULT '',
  reviewer    text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tasks (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind          text NOT NULL,
  payload       jsonb NOT NULL,
  run_at        timestamptz NOT NULL DEFAULT now(),
  attempts      integer NOT NULL DEFAULT 0,
  max_attempts  integer NOT NULL DEFAULT 3,
  locked_at     timestamptz,
  done_at       timestamptz,
  last_error    text
);
CREATE INDEX tasks_pending_idx ON tasks (run_at) WHERE done_at IS NULL;

CREATE TABLE audit_logs (
  id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor   text NOT NULL,
  action  text NOT NULL,
  target  text NOT NULL,
  detail  jsonb NOT NULL DEFAULT '{}',
  at      timestamptz NOT NULL DEFAULT now()
);
