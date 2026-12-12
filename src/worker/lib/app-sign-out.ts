/**
 * POST /api/auth/sign-out from an SDK app's own origin, with its key.
 *
 * Better Auth's sign-out ends the session it finds, which for a cross-origin
 * app means the browser's Kova session (the auth-domain cookie): the user was
 * signed out of Kova, the dashboard and every other app at once. An app may
 * only end its own sessions, so this answers instead of Better Auth:
 *
 * - the app's own bearer token, when the request carries one;
 * - every session of this app minted for this browser's Kova session
 *   (session.parent_session_id), and a mark on that Kova session so its cookie
 *   cannot silently mint a new one (markParentsRevoked). Signing in to the app
 *   again lifts the mark.
 *
 * The Kova session itself, and other apps' sessions, are left alone. The
 * response has Better Auth's shape: `{ success: true }`.
 */
import type { Application } from "../applications";
import { logAudit } from "../audit";
import { createAuth } from "../auth";
import { describeClient, geoFromCf, requestMeta } from "./audit-context";
import { markParentsRevoked } from "./app-session";
import { revokeUserSessions } from "./session-revoke";

export function isAppSignOutPath(path: string): boolean {
  return /\/api\/auth\/sign-out\/?$/i.test(path);
}

async function sessionByToken(db: D1Database, token: string) {
  return db
    .prepare("SELECT id, userId, app_id FROM session WHERE token = ? LIMIT 1")
    .bind(token)
    .first<{ id: string; userId: string; app_id: string | null }>();
}

export async function signOutOfApp(env: Env, request: Request, app: Application): Promise<Response> {
  const ended: Array<{ userId: string; count: number; via: "bearer" | "browser" }> = [];

  const bearer = request.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (bearer) {
    const row = await sessionByToken(env.DB, bearer).catch(() => null);
    if (row && row.app_id === app.id) {
      const count = await revokeUserSessions(env, row.userId, { only: row.id, appId: app.id }, "signed_out").catch(() => 0);
      if (count) ended.push({ userId: row.userId, count, via: "bearer" });
    }
  }

  // The browser's Kova session, from its cookie only (cookie-scope let it
  // through for this keyed sign-out).
  const cookieHeaders = new Headers(request.headers);
  cookieHeaders.delete("Authorization");
  if (cookieHeaders.get("Cookie")) {
    const auth = createAuth(env, request.cf as IncomingRequestCfProperties | undefined);
    const browser = await auth.api
      .getSession({ headers: cookieHeaders, query: { disableCookieCache: true } })
      .catch(() => null);
    const sessionId = browser?.session?.id;
    const userId = browser?.user?.id;
    if (sessionId && userId) {
      const row = await env.DB
        .prepare("SELECT app_id FROM session WHERE id = ? LIMIT 1")
        .bind(sessionId)
        .first<{ app_id: string | null }>()
        .catch(() => null);
      if (row && !row.app_id) {
        // Mark first: from here on the cookie cannot mint the app a session.
        // Without the mark, say so rather than report a sign-out that the
        // next mint would undo.
        if (!(await markParentsRevoked(env, [sessionId], app.id))) {
          return Response.json({ error: "temporarily_unavailable", message: "Sign-out could not be completed. Try again." }, { status: 503 });
        }
        const count = await revokeUserSessions(env, userId, { appId: app.id, parentSessionId: sessionId }, "signed_out").catch(() => 0);
        if (count) ended.push({ userId, count, via: "browser" });
      } else if (row?.app_id === app.id) {
        const count = await revokeUserSessions(env, userId, { only: sessionId, appId: app.id }, "signed_out").catch(() => 0);
        if (count) ended.push({ userId, count, via: "browser" });
      }
    }
  }

  for (const entry of ended) await logAppSignOut(env.DB, request, app, entry);
  return Response.json({ success: true });
}

async function logAppSignOut(
  db: D1Database,
  request: Request,
  app: Application,
  entry: { userId: string; count: number; via: "bearer" | "browser" },
): Promise<void> {
  try {
    const user = await db
      .prepare('SELECT name, email FROM "user" WHERE id = ? LIMIT 1')
      .bind(entry.userId)
      .first<{ name: string | null; email: string | null }>();
    const { ipAddress, userAgent } = requestMeta(request);
    const geo = geoFromCf(request.cf as IncomingRequestCfProperties | undefined);
    await logAudit(db, {
      userId: entry.userId,
      actor: entry.userId,
      actorName: user?.name ?? null,
      actorEmail: user?.email ?? null,
      action: "app.signOut",
      appId: app.id,
      targetType: "session",
      ipAddress,
      userAgent,
      country: geo.country ?? null,
      city: geo.city ?? null,
      metadata: { via: "sign_out", scope: entry.via, revoked: entry.count, client: describeClient(userAgent) },
    });
  } catch {
    // Audit is best-effort; the sessions are already ended.
  }
}
