-- ── Migration 0034: App-scoped webhook endpoints ─────────────────────────────
--
-- session.revoked names users and sessions, so it goes only where it belongs:
-- an endpoint with app_id set receives the slice of each session.revoked event
-- for that app's sessions. An endpoint without app_id (platform-wide) receives
-- session.revoked only when it lists the event explicitly; "*" does not cover it.
-- Other events are delivered as before.

ALTER TABLE webhook_endpoint ADD COLUMN app_id TEXT REFERENCES application(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_webhook_endpoint_app_id ON webhook_endpoint(app_id);
