CREATE TABLE cli_devices (
  id                      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  device_code             text NOT NULL UNIQUE,
  poll_secret_hash        text NOT NULL,
  name                    text NOT NULL,
  hostname                text NOT NULL DEFAULT '',
  platform                text NOT NULL DEFAULT '',
  status                  text NOT NULL DEFAULT 'pending'
                          CHECK (status IN ('pending', 'active', 'rejected', 'revoked')),
  token_hash              text UNIQUE,
  token_prefix            text,
  pending_claim_token_enc text,
  role                    text NOT NULL DEFAULT 'super_admin'
                          CHECK (role IN ('super_admin', 'hr')),
  approved_by             text,
  approved_at             timestamptz,
  revoked_by              text,
  revoked_at              timestamptz,
  pair_expires_at         timestamptz NOT NULL,
  expires_at              timestamptz,
  last_used_at            timestamptz,
  last_ip                 text,
  created_at              timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX cli_devices_status_idx ON cli_devices (status, created_at DESC);

CREATE TABLE web_releases (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  release_no    text NOT NULL UNIQUE,
  note          text NOT NULL DEFAULT '',
  manifest      jsonb NOT NULL,
  files         jsonb NOT NULL,
  file_count    integer NOT NULL,
  total_bytes   integer NOT NULL,
  bundle_sha256 text NOT NULL,
  is_active     boolean NOT NULL DEFAULT false,
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX web_releases_active_idx ON web_releases (is_active) WHERE is_active = true;

CREATE TABLE code_releases (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  release_no    text NOT NULL UNIQUE,
  kind          text NOT NULL CHECK (kind IN ('brief', 'workspace_build')),
  note          text NOT NULL DEFAULT '',
  version       text NOT NULL DEFAULT '',
  git_commit    text NOT NULL DEFAULT '',
  git_branch    text NOT NULL DEFAULT '',
  checksum      text NOT NULL DEFAULT '',
  check_summary jsonb NOT NULL DEFAULT '{}',
  payload       text,
  is_active     boolean NOT NULL DEFAULT false,
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX code_releases_kind_active_idx ON code_releases (kind, is_active) WHERE is_active = true;
