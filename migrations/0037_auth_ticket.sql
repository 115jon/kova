-- Hosted-flow auth tickets (src/worker/lib/auth-ticket.ts). Exchange is one
-- atomic DELETE ... RETURNING, so a ticket works exactly once. Only the
-- ticket's SHA-256 is stored. Expired rows are swept on each insert.
CREATE TABLE IF NOT EXISTS auth_ticket (
  code_hash TEXT PRIMARY KEY,
  app_id TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  user_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL      -- ms
);
CREATE INDEX IF NOT EXISTS idx_auth_ticket_expires ON auth_ticket (expires_at);
