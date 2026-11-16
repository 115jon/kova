-- ── Migration 0033: Per-user app consent ──────────────────────────────────────
--
-- An SDK app can turn a visitor's Kova session (the auth-domain cookie) into an
-- app session with its publishable key (GET /api/auth/get-session, POST
-- /api/pub/apps/:pk/session-token). That now needs the user's one-time consent
-- for the app, given on Kova's own /consent page, or an explicit sign-in to the
-- app (which records it too).
--
-- application.first_party: apps the platform runs itself skip consent. Only a
-- platform admin can set it (PATCH /api/admin/apps/:id). Yap's apps (prod,
-- admin, dev) are first-party, so nothing changes for Yap users.
--
-- Users who already hold a session for an app keep using it without a prompt:
-- their consent is backfilled from the existing app-scoped sessions.
--
-- app_signout_mark: when an app's session for a browser is signed out (by the
-- app's own sign-out, or from another device), its Kova session (the parent)
-- must not mint the app a new one until the user signs in to the app again.
-- The mark used to live in KV only; D1 makes it hold the moment sign-out
-- answers. No REFERENCES: the parent may be deleted first. The daily cron
-- drops marks older than the session lifetime.
ALTER TABLE application ADD COLUMN first_party INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS app_signout_mark (
  parent_session_id TEXT NOT NULL,
  app_id            TEXT NOT NULL,
  created_at        INTEGER NOT NULL,
  PRIMARY KEY (parent_session_id, app_id)
);

CREATE INDEX IF NOT EXISTS idx_app_signout_mark_created ON app_signout_mark (created_at);

CREATE TABLE IF NOT EXISTS app_consent (
  user_id    TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  app_id     TEXT NOT NULL REFERENCES application(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  PRIMARY KEY (user_id, app_id)
);

CREATE INDEX IF NOT EXISTS idx_app_consent_app ON app_consent (app_id);

UPDATE application SET first_party = 1
WHERE id IN ('app_2db95e2369dd', 'app_c64f19c09a7a', 'app_05dda12b6492');

INSERT OR IGNORE INTO app_consent (user_id, app_id)
SELECT DISTINCT s.userId, s.app_id
FROM session s
JOIN application a ON a.id = s.app_id
JOIN "user" u ON u.id = s.userId
WHERE s.app_id IS NOT NULL AND s.app_id != '';
