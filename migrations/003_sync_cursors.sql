CREATE TABLE IF NOT EXISTS sync_cursors (
  mailbox text PRIMARY KEY,
  uid_validity bigint NOT NULL,
  last_uid bigint NOT NULL
);

INSERT INTO sync_cursors (mailbox, uid_validity, last_uid)
SELECT 'inbox', uid_validity, last_uid FROM sync_state
ON CONFLICT (mailbox) DO NOTHING;
