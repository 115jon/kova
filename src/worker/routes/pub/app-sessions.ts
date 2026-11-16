/**
 * The caller's sessions for one app, for an app's own "devices" list.
 *
 *   GET  /api/pub/apps/:pk/sessions
 *     200 { sessions: AppSessionView[] }   the caller's own first, then by last use
 *   POST /api/pub/apps/:pk/sessions/revoke   { sessionId } | { allOthers: true }
 *     200 { revoked: number }               0 when that session is already gone
 *     400 { error: "invalid_request" | "current_session" }
 *
 * Better Auth's list-sessions, revoke-sessions and revoke-other-sessions cover
 * every session of the user, platform ones and their tokens included, so they
 * are platform-only (lib/platform-session.ts). These are their app-scoped
 * twins: the caller must hold a session of this app (`session.app_id`), and
 * they only ever see or delete that user's sessions of that same app. Another
 * app's token is a 401 here, and another app's session id revokes nothing.
 * The caller's own session is signed out with POST /:pk/revoke-session.
 *
 * Rows carry what the session already stores: no token, no IP address.
 * `lastActiveAt` is the session's last sliding refresh, so it is only good to
 * a day (SESSION_UPDATE_AGE_SECONDS), and null while the row was never
 * refreshed. Revoking deletes the row (and its KV mirror), so the device's
 * next request with that token fails; nothing is pushed to it.
 */
import type { Context } from "hono";
import { getApplicationByPublishableKey, type Application } from "../../applications";
import { logAudit } from "../../audit";
import { createAuth } from "../../auth";
import { rejectDisallowedOrigin } from "../../lib/app-origin";
import { sessionExpiresAtMs, sessionExpiryMs } from "../../lib/app-session";
import { describeClient, geoFromCf, requestMeta } from "../../lib/audit-context";
import { withoutCookiesForBearer } from "../../lib/bearer-headers";
import { consumeRateLimit } from "../../lib/rate-limit";
import { revokeUserSessions } from "../../lib/session-revoke";

type AppContext = Context<{ Bindings: Env }>;

export interface AppSessionView {
  id: string;
  /** The session making the request. */
  current: boolean;
  /** ISO 8601. */
  createdAt: string | null;
  /** When the token was last used, to within a day, or null if never refreshed. */
  lastActiveAt: string | null;
  expiresAt: string | null;
  /** The User-Agent the session signed in with. */
  userAgent: string | null;
  /** Cloudflare's geo for the sign-in, when it was recorded. */
  city: string | null;
  country: string | null;
}

interface AppCaller {
  app: Application;
  userId: string;
  sessionId: string;
}

const WRITE_LIMIT = { windowSeconds: 60, max: 10 };

function iso(value: unknown): string | null {
  const ms = sessionExpiryMs(value);
  return ms === null ? null : new Date(ms).toISOString();
}

function noStore(response: Response): Response {
  response.headers.set("Cache-Control", "no-store");
  return response;
}

/**
 * The caller, or the Response to send: the app is live, the Origin is the
 * app's, and the session presented is this app's own session. A platform
 * session and another app's session are both a 401.
 */
async function authenticate(c: AppContext): Promise<AppCaller | Response> {
  const app = await getApplicationByPublishableKey(c.env.DB, c.req.param("pk") ?? "").catch(() => null);
  if (!app) return Response.json({ error: "Application not found" }, { status: 404 });
  if (app.suspended_at) return Response.json({ error: "Application suspended" }, { status: 403 });
  const disallowed = rejectDisallowedOrigin(c.env, app, c.req.header("Origin"));
  if (disallowed) return disallowed;

  const unauthenticated = () => Response.json({ error: "Not authenticated" }, { status: 401 });
  const auth = createAuth(c.env, c.req.raw.cf as IncomingRequestCfProperties | undefined);
  const sessionData = await auth.api.getSession({ headers: withoutCookiesForBearer(c.req.raw.headers) }).catch(() => null);
  const userId = sessionData?.user?.id;
  const sessionId = sessionData?.session?.id;
  if (!userId || !sessionId) return unauthenticated();

  // From D1, not the session object: a revoked session can outlive its row in
  // a cache, and the app scope is only on the row.
  const row = await c.env.DB
    .prepare("SELECT app_id FROM session WHERE id = ? AND userId = ? LIMIT 1")
    .bind(sessionId, userId)
    .first<{ app_id: string | null }>()
    .catch(() => null);
  if (!row || row.app_id !== app.id) return unauthenticated();
  return { app, userId, sessionId };
}

/** The user's live sessions of this app, the caller's own first. */
export async function listAppSessions(db: D1Database, caller: AppCaller, now = Date.now()): Promise<AppSessionView[]> {
  const rows = await db
    .prepare(
      `SELECT id, createdAt, updatedAt, expiresAt, userAgent, city, country
       FROM session
       WHERE userId = ? AND app_id = ? AND ${sessionExpiresAtMs("expiresAt")} > ?`,
    )
    .bind(caller.userId, caller.app.id, now)
    .all<{ id: string; createdAt: unknown; updatedAt: unknown; expiresAt: unknown; userAgent: string | null; city: string | null; country: string | null }>()
    .then((result) => result.results ?? []);

  const views = rows.map((row): AppSessionView & { sortKey: number } => {
    const created = sessionExpiryMs(row.createdAt);
    const updated = sessionExpiryMs(row.updatedAt);
    // An app session's row is written once at sign-in; only a refresh moves it.
    const lastActive = updated !== null && created !== null && updated > created ? updated : null;
    return {
      id: row.id,
      current: row.id === caller.sessionId,
      createdAt: iso(row.createdAt),
      lastActiveAt: lastActive === null ? null : new Date(lastActive).toISOString(),
      expiresAt: iso(row.expiresAt),
      userAgent: row.userAgent ?? null,
      city: row.city ?? null,
      country: row.country ?? null,
      sortKey: lastActive ?? created ?? 0,
    };
  });
  return views
    .sort((a, b) => Number(b.current) - Number(a.current) || b.sortKey - a.sortKey)
    .map(({ sortKey: _sortKey, ...view }) => view);
}

async function logRevoke(
  db: D1Database,
  request: Request,
  caller: AppCaller,
  entry: { action: "session.revoked" | "session.revokeAll"; targetId?: string; metadata: Record<string, unknown> },
): Promise<void> {
  try {
    const user = await db
      .prepare('SELECT name, email FROM "user" WHERE id = ? LIMIT 1')
      .bind(caller.userId)
      .first<{ name: string | null; email: string | null }>();
    const { ipAddress, userAgent } = requestMeta(request);
    const geo = geoFromCf(request.cf as IncomingRequestCfProperties | undefined);
    await logAudit(db, {
      userId: caller.userId,
      actor: caller.userId,
      actorName: user?.name ?? null,
      actorEmail: user?.email ?? null,
      action: entry.action,
      appId: caller.app.id,
      targetType: "session",
      targetId: entry.targetId ?? null,
      ipAddress,
      userAgent,
      country: geo.country ?? null,
      city: geo.city ?? null,
      metadata: { ...entry.metadata, by: "user", via: "app_sessions", client: describeClient(userAgent) },
    });
  } catch {
    // Audit is best-effort; the sessions are already revoked.
  }
}

export async function handleListAppSessions(c: AppContext): Promise<Response> {
  const caller = await authenticate(c);
  if (caller instanceof Response) return noStore(caller);
  return noStore(Response.json({ sessions: await listAppSessions(c.env.DB, caller) }));
}

export async function handleRevokeAppSessions(c: AppContext): Promise<Response> {
  const caller = await authenticate(c);
  if (caller instanceof Response) return noStore(caller);

  // Fails open: refusing a user who is locking an attacker out is worse.
  const limit = await consumeRateLimit(c.env.DB, `app-sessions-write:${caller.userId}`, WRITE_LIMIT).catch(() => null);
  if (limit && !limit.allowed) {
    return noStore(Response.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    ));
  }

  const body = (await c.req.json().catch(() => null)) as { sessionId?: unknown; allOthers?: unknown } | null;
  const sessionId = typeof body?.sessionId === "string" ? body.sessionId.trim() : "";
  const allOthers = body?.allOthers === true;
  if (allOthers === Boolean(sessionId)) {
    return noStore(Response.json({ error: "invalid_request", message: "Send either sessionId or allOthers: true" }, { status: 400 }));
  }
  if (sessionId === caller.sessionId) {
    return noStore(Response.json(
      { error: "current_session", message: "Sign this session out with /revoke-session" },
      { status: 400 },
    ));
  }

  if (allOthers) {
    const revoked = await revokeUserSessions(c.env, caller.userId, { appId: caller.app.id, except: caller.sessionId });
    await logRevoke(c.env.DB, c.req.raw, caller, {
      action: "session.revokeAll",
      metadata: { revoked, keptSessionId: caller.sessionId },
    });
    return noStore(Response.json({ revoked }));
  }

  // Someone else's, another app's and an unknown id all revoke nothing, alike.
  const revoked = await revokeUserSessions(c.env, caller.userId, { appId: caller.app.id, only: sessionId });
  if (revoked) {
    await logRevoke(c.env.DB, c.req.raw, caller, {
      action: "session.revoked",
      targetId: sessionId,
      metadata: { sessionId },
    });
  }
  return noStore(Response.json({ revoked }));
}
