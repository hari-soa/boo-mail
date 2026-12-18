ALTER TABLE labels ADD COLUMN IF NOT EXISTS system_key text UNIQUE;

CREATE TABLE IF NOT EXISTS label_rules (
  id uuid PRIMARY KEY,
  label_id uuid NOT NULL REFERENCES labels (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('sender', 'keyword')),
  pattern text NOT NULL,
  builtin boolean NOT NULL DEFAULT false,
  UNIQUE (label_id, kind, pattern)
);
