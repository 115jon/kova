-- Session transfer codes (src/worker/lib/auth-ticket.ts). Exchange is one
-- atomic DELETE ... RETURNING, so a code works exactly once. Only the code's
-- SHA-256 is stored. Expired rows are swept on each insert.
CREATE TABLE IF NOT EXISTS session_transfer_code (
  code_hash TEXT PRIMARY KEY,
  app_id TEXT NOT NULL,
  session_token TEXT NOT NULL,
  expected_origin TEXT NOT NULL,   -- http(s) origin, or the raw opaque/custom-scheme value
  any_origin INTEGER NOT NULL DEFAULT 0, -- 1: opaque or custom-scheme redirect, any exchange origin
  expires_at INTEGER NOT NULL      -- ms
);
CREATE INDEX IF NOT EXISTS idx_session_transfer_code_expires ON session_transfer_code (expires_at);
