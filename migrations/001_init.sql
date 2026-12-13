CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  csrf_token text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS login_attempts (
  id bigserial PRIMARY KEY,
  ip text NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS login_attempts_time_idx ON login_attempts (attempted_at);

CREATE TABLE IF NOT EXISTS totp_uses (
  step bigint PRIMARY KEY
);

CREATE TABLE IF NOT EXISTS messages (
  id uuid PRIMARY KEY,
  folder text NOT NULL CHECK (folder IN ('inbox', 'sent', 'drafts', 'archive', 'spam', 'trash')),
  payload bytea NOT NULL,
  is_read boolean NOT NULL DEFAULT false,
  is_starred boolean NOT NULL DEFAULT false,
  external_id text UNIQUE,
  date timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS messages_folder_date_idx ON messages (folder, date DESC);

CREATE TABLE IF NOT EXISTS labels (
  id uuid PRIMARY KEY,
  name text NOT NULL UNIQUE,
  color text NOT NULL
);

CREATE TABLE IF NOT EXISTS message_labels (
  message_id uuid NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
  label_id uuid NOT NULL REFERENCES labels (id) ON DELETE CASCADE,
  PRIMARY KEY (message_id, label_id)
);

CREATE TABLE IF NOT EXISTS sync_state (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  uid_validity bigint NOT NULL,
  last_uid bigint NOT NULL
);
