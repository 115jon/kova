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
 * next request with that token fails; nothing is pushed to it. A browser's
 * session also leaves a mark on its parent (markParentsRevoked), so that
 * browser's Kova cookie cannot silently mint a replacement; signing in to
 * the app again lifts it. "All others" also drops approved device codes not
 * yet redeemed, which would otherwise mint a fresh session.
 *
 * A missing application is a 400, not a 404: callers read 404 as "this Kova
 * has no such endpoint".
 */
import type { Context } from "hono";
import { getApplicationByPublishableKey, type Application } from "../../applications";
import { logAudit } from "../../audit";
import { createAuth } from "../../auth";
import { rejectDisallowedOrigin } from "../../lib/app-origin";
import { markParentsRevoked, sessionExpiresAtMs, sessionExpiryMs } from "../../lib/app-session";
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

export interface AppCaller {
  app: Application;
  userId: string;
  sessionId: string;
  /** The browser session the caller's own app session was minted for. */
  parentSessionId: string | null;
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
 * app's, and the session presented is this app's own session.
 */
async function authenticate(c: AppContext): Promise<AppCaller | Response> {
  let app: Application | null;
  try {
    app = await getApplicationByPublishableKey(c.env.DB, c.req.param("pk") ?? "");
  } catch {
    return Response.json({ error: "temporarily_unavailable" }, { status: 503 });
  }
  if (!app) return Response.json({ error: "unknown_application" }, { status: 400 });
  if (app.suspended_at) return Response.json({ error: "Application suspended" }, { status: 403 });
  const disallowed = rejectDisallowedOrigin(c.env, app, c.req.header("Origin"));
  if (disallowed) return disallowed;
  return appSessionCaller(c, app);
}

/**
 * The caller of a live, origin-checked `app`, or the Response to send: the
 * session presented must be this app's own session. A platform session and
 * another app's session are both a 401. Shared with /:pk/account (../account.ts).
 */
export async function appSessionCaller(c: AppContext, app: Application): Promise<AppCaller | Response> {
  const unauthenticated = () => Response.json({ error: "Not authenticated" }, { status: 401 });
  const auth = createAuth(c.env, c.req.raw.cf as IncomingRequestCfProperties | undefined);
  const sessionData = await auth.api.getSession({ headers: withoutCookiesForBearer(c.req.raw.headers) }).catch(() => null);
  const userId = sessionData?.user?.id;
  const sessionId = sessionData?.session?.id;
  if (!userId || !sessionId) return unauthenticated();

  // From D1, not the session object: a revoked session can outlive its row in
  // a cache, and the app scope is only on the row.
  let row: { app_id: string | null; parent_session_id: string | null } | null;
  try {
    row = await c.env.DB
      .prepare("SELECT app_id, parent_session_id FROM session WHERE id = ? AND userId = ? LIMIT 1")
      .bind(sessionId, userId)
      .first<{ app_id: string | null; parent_session_id: string | null }>();
  } catch {
    return Response.json({ error: "temporarily_unavailable" }, { status: 503 });
  }
  if (!row || row.app_id !== app.id) return unauthenticated();
  return { app, userId, sessionId, parentSessionId: row.parent_session_id };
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

/**
 * Ends the caller's sessions of the caller's app only: one by id, or all but
 * the caller's own. Another app's or a platform session id matches nothing.
 * Marks the ended sessions' browsers so their Kova cookie cannot mint a
 * replacement, and for "all others" drops approved, unredeemed device codes.
 */
export async function revokeAppSessions(
  env: Pick<Env, "DB" | "KV">,
  caller: AppCaller,
  target: { only: string } | { except: string },
): Promise<{ revoked: number; ended: Array<{ id: string; parent_session_id: string | null }> }> {
  const ended = await revokeTargets(env.DB, caller, target);
  const revoked = ended.length
    ? await revokeUserSessions(env, caller.userId, { appId: caller.app.id, ...target })
    : 0;
  // The caller's own browser keeps minting: only the others' parents are marked.
  await markParentsRevoked(
    env.KV,
    ended.flatMap((row) => row.parent_session_id && row.parent_session_id !== caller.parentSessionId ? [row.parent_session_id] : []),
    caller.app.id,
  );
  if ("except" in target) {
    await env.DB
      .prepare(`DELETE FROM "deviceCode" WHERE "userId" = ? AND "appId" = ? AND "status" = 'approved'`)
      .bind(caller.userId, caller.app.id)
      .run()
      .catch(() => { /* best effort: such a code lives 10 minutes */ });
  }
  return { revoked, ended };
}

/** The rows a revoke will end: their ids and the browser sessions they belong to. */
async function revokeTargets(
  db: D1Database,
  caller: AppCaller,
  target: { only: string } | { except: string },
): Promise<Array<{ id: string; parent_session_id: string | null }>> {
  return db
    .prepare(
      `SELECT id, parent_session_id FROM session
       WHERE userId = ? AND app_id = ? AND ${"only" in target ? "id = ?" : "id != ?"}`,
    )
    .bind(caller.userId, caller.app.id, "only" in target ? target.only : target.except)
    .all<{ id: string; parent_session_id: string | null }>()
    .then((result) => result.results ?? []);
}

export async function handleRevokeAppSessions(c: AppContext): Promise<Response> {
  const caller = await authenticate(c);
  if (caller instanceof Response) return noStore(caller);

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

  // Per session of this app: one leaked token of the user (or another app's)
  // cannot use up the owner's revokes. Fails open: refusing a user who is
  // locking an attacker out is worse.
  const limit = await consumeRateLimit(c.env.DB, `app-sessions-write:${caller.app.id}:${caller.sessionId}`, WRITE_LIMIT)
    .catch(() => null);
  if (limit && !limit.allowed) {
    return noStore(Response.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    ));
  }

  // Someone else's, another app's and an unknown id all revoke nothing, alike.
  const target = allOthers ? { except: caller.sessionId } : { only: sessionId };
  const { revoked, ended } = await revokeAppSessions(c.env, caller, target);

  if (revoked) {
    await logRevoke(c.env.DB, c.req.raw, caller, allOthers
      ? { action: "session.revokeAll", metadata: { revoked, sessionIds: ended.map((row) => row.id), keptSessionId: caller.sessionId } }
      : { action: "session.revoked", targetId: sessionId, metadata: { sessionId } });
  }
  return noStore(Response.json({ revoked }));
}
