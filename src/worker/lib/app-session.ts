/**
 * App-scoped sessions vs the auth-domain SSO cookie.
 *
 * The HttpOnly cookie on the auth host is the identity-platform session.
 * SDK apps mint a sibling row with `app_id` set and use that token as Bearer.
 * Never stamp `app_id` onto the cookie session — that locks the dashboard out
 * (`get-session` without a publishable key rejects any scoped cookie).
 */

import { logAudit } from "../audit";
import { describeClient, geoFromCf } from "./audit-context";
import { SESSION_EXPIRES_IN_SECONDS, SESSION_UPDATE_AGE_SECONDS } from "./session-lifetime";

/** Same lifetime as Better Auth's sessions (lib/session-lifetime.ts). */
export const APP_SESSION_TTL_MS = SESSION_EXPIRES_IN_SECONDS * 1000;

export function sessionExpiryMs(expiresAt: unknown): number | null {
  if (expiresAt instanceof Date) {
    const ms = expiresAt.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  if (typeof expiresAt === "number" && Number.isFinite(expiresAt)) {
    return expiresAt;
  }
  if (typeof expiresAt === "string") {
    const trimmed = expiresAt.trim();
    if (!trimmed) return null;
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
      const numeric = Number(trimmed);
      return Number.isFinite(numeric) ? numeric : null;
    }
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

/**
 * `session.expiresAt` as epoch milliseconds, for SQL that compares it to a
 * number. Better Auth writes integers, but insertAppScopedSession writes ISO
 * text, and SQLite sorts every TEXT value above every INTEGER, so a bare
 * `expiresAt > ?` counts expired app sessions as live forever. The SQL twin of
 * sessionExpiryMs.
 */
export function sessionExpiresAtMs(column = "expiresAt"): string {
  return `(CASE WHEN typeof(${column}) = 'text' THEN CAST(strftime('%s', ${column}) AS INTEGER) * 1000 ELSE ${column} END)`;
}

export function isSessionUnexpired(expiresAt: unknown, now = Date.now()): boolean {
  const ms = sessionExpiryMs(expiresAt);
  return ms !== null && ms > now;
}

export function dashboardCanUseCookieSession(
  sessionAppId: string | null | undefined,
): boolean {
  return sessionAppId == null || sessionAppId === "";
}

export function sdkCookieProvesIdentity(
  _sessionAppId: string | null | undefined,
): boolean {
  return true;
}

export function appSessionTimestampValues(now = Date.now()): {
  now: number;
  expiresAt: number;
  expiresAtIso: string;
  createdAtIso: string;
} {
  const expiresAt = now + APP_SESSION_TTL_MS;
  return {
    now,
    expiresAt,
    expiresAtIso: new Date(expiresAt).toISOString(),
    createdAtIso: new Date(now).toISOString(),
  };
}

/**
 * Sliding refresh for a session read with raw SQL (Better Auth refreshes the
 * rows it reads itself). Returns the new expiresAt/updatedAt when the session
 * was last refreshed at least SESSION_UPDATE_AGE_SECONDS ago, else null. The
 * values keep the row's existing format: ISO text for rows written by
 * insertAppScopedSession, epoch ms for rows Better Auth wrote.
 */
export function slidingRefreshValues(
  row: { expiresAt: unknown; updatedAt: unknown },
  now = Date.now(),
): { expiresAt: string | number; updatedAt: string | number } | null {
  const updatedAt = sessionExpiryMs(row.updatedAt);
  if (updatedAt !== null && now - updatedAt < SESSION_UPDATE_AGE_SECONDS * 1000) return null;
  const expiresAt = now + APP_SESSION_TTL_MS;
  return typeof row.expiresAt === "number"
    ? { expiresAt, updatedAt: now }
    : { expiresAt: new Date(expiresAt).toISOString(), updatedAt: new Date(now).toISOString() };
}

export async function slideSessionExpiry(
  db: D1Database,
  sessionId: string,
  values: { expiresAt: string | number; updatedAt: string | number },
): Promise<void> {
  await db
    .prepare("UPDATE session SET expiresAt = ?, updatedAt = ? WHERE id = ?")
    .bind(values.expiresAt, values.updatedAt, sessionId)
    .run();
}

/**
 * A browser whose app session was signed out (from another device, or by the
 * app's own sign-out) keeps its auth-domain cookie (sign-out is per app), and
 * that cookie would silently mint a new app session on the next
 * /session-token or get-session. A mark on (parent session, app) stops that
 * until the browser signs in to the app again (insertAppScopedSession with
 * that parent clears it). It holds two ids, nothing else.
 *
 * The mark lives in D1 (app_signout_mark, migration 0033), read and written
 * with the session rows themselves, so it holds the moment sign-out answers.
 * Marks written to KV before that are still honoured until they lapse.
 */
function revokedParentKey(parentSessionId: string, appId: string): string {
  return `app-session-revoked:${appId}:${parentSessionId}`;
}


/** Marks the parents. False when the D1 write failed, so the caller can say so. */
export async function markParentsRevoked(
  store: { DB: D1Database },
  parentSessionIds: Iterable<string>,
  appId: string,
): Promise<boolean> {
  const parents = [...new Set(parentSessionIds)];
  if (parents.length === 0) return true;
  try {
    const now = Date.now();
    await store.DB.batch(parents.map((parent) =>
      store.DB
        .prepare("INSERT OR REPLACE INTO app_signout_mark (parent_session_id, app_id, created_at) VALUES (?, ?, ?)")
        .bind(parent, appId, now)));
    return true;
  } catch {
    return false;
  }
}

/** True while `parentSessionId`'s session for the app stays signed out (markParentsRevoked). */
export async function parentRevoked(store: { DB: D1Database; KV?: Pick<Env["KV"], "get"> }, parentSessionId: string, appId: string): Promise<boolean> {
  try {
    const row = await store.DB
      .prepare("SELECT 1 AS marked FROM app_signout_mark WHERE parent_session_id = ? AND app_id = ? LIMIT 1")
      .bind(parentSessionId, appId)
      .first();
    if (row) return true;
  } catch {
    // Fails open: an outage must not sign every browser out of every app.
  }
  if (!store.KV) return false;
  try {
    return (await store.KV.get(revokedParentKey(parentSessionId, appId))) !== null;
  } catch {
    return false;
  }
}

/** Lifts the mark: the browser signed in to the app again. Best effort. */
export async function clearParentRevoked(store: { DB: D1Database; KV?: Pick<Env["KV"], "delete"> }, parentSessionId: string, appId: string): Promise<void> {
  await store.DB
    .prepare("DELETE FROM app_signout_mark WHERE parent_session_id = ? AND app_id = ?")
    .bind(parentSessionId, appId)
    .run()
    .catch(() => undefined);
  await store.KV?.delete(revokedParentKey(parentSessionId, appId)).catch(() => undefined);
}

export type AppSessionRow = {
  id: string;
  userId: string;
  token: string;
  expiresAt: unknown;
  createdAt: unknown;
  updatedAt: unknown;
  ipAddress: string | null;
  userAgent: string | null;
  activeOrganizationId: string | null;
  app_id: string;
};

export function pickActiveAppSession<T extends { expiresAt: unknown }>(
  rows: T[],
  now = Date.now(),
): T | null {
  return rows.find((row) => isSessionUnexpired(row.expiresAt, now)) ?? null;
}

const APP_SESSION_COLUMNS =
  "id, userId, token, expiresAt, createdAt, updatedAt, ipAddress, userAgent, activeOrganizationId, app_id";

/**
 * The app session for this browser. `parentSessionId` is the caller's own
 * session (normally the auth-domain cookie). Only a session minted for that
 * parent is reused, so two browsers signed in as the same user get different
 * tokens, and revoking one leaves the other alone. Rows with no parent (minted
 * before parent tracking, or standalone device and native tokens) are never
 * handed to a caller. A caller already holding this app's session gets it back.
 *
 * Returns null when the caller's session is gone from the database (a revoked
 * session can still pass getSession for the life of its cookie cache), belongs
 * to someone else, or has expired. Fails closed on a database error.
 */
export async function resolveAppScopedSession(
  db: D1Database,
  input: {
    userId: string;
    appId: string;
    parentSessionId: string;
    ipAddress: string | null;
    userAgent: string | null;
    cf?: IncomingRequestCfProperties;
    /** Which flow is asking. Defaults to "session_token". */
    via?: AppSignInVia;
    /** Where sign-outs from another device were marked before D1 (markParentsRevoked). */
    kv?: Pick<Env["KV"], "get">;
  },
): Promise<AppSessionRow | null> {
  const caller = await db
    .prepare(`SELECT ${APP_SESSION_COLUMNS} FROM session WHERE id = ? LIMIT 1`)
    .bind(input.parentSessionId)
    .first<Omit<AppSessionRow, "app_id"> & { app_id: string | null }>()
    .catch(() => null);
  if (!caller || caller.userId !== input.userId || !isSessionUnexpired(caller.expiresAt)) {
    return null;
  }
  if (caller.app_id === input.appId) return caller as AppSessionRow;
  // This browser's session for the app was signed out from another device:
  // no silent replacement, the browser signs in to the app again.
  if (await parentRevoked({ DB: db, KV: input.kv }, input.parentSessionId, input.appId)) return null;

  const existing = await db
    .prepare(
      `SELECT ${APP_SESSION_COLUMNS}
       FROM session
       WHERE parent_session_id = ? AND userId = ? AND app_id = ?
       ORDER BY createdAt DESC
       LIMIT 20`,
    )
    .bind(input.parentSessionId, input.userId, input.appId)
    .all<AppSessionRow>()
    .then((r) => r.results)
    .catch(() => [] as AppSessionRow[]);

  const active = pickActiveAppSession(existing);
  if (active?.token) return active;

  const { generateId } = await import("better-auth");
  const sessionId = generateId();
  const token = generateId(32);
  await insertAppScopedSession(db, {
    sessionId,
    userId: input.userId,
    token,
    appId: input.appId,
    parentSessionId: input.parentSessionId,
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
    cf: input.cf,
    audit: { via: input.via ?? "session_token" },
  });
  const stamps = appSessionTimestampValues();
  return {
    id: sessionId,
    userId: input.userId,
    token,
    expiresAt: stamps.expiresAtIso,
    createdAt: stamps.createdAtIso,
    updatedAt: stamps.createdAtIso,
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
    activeOrganizationId: null,
    app_id: input.appId,
  };
}

/** The flow that minted an app session; recorded on the `app.signIn` audit row. */
export type AppSignInVia = "sdk_bounce" | "session_token" | "device" | "native" | "hosted";

/**
 * `parentSessionId` is the browser session the token is for, so that browser
 * can reuse it. Leave it null for a token that leaves the browser (device-code
 * approval, native-app handoff): it is then standalone and never reused.
 * Signing the parent out does not revoke its app sessions: sign-out is per app
 * (POST /:pk/revoke-session deletes exactly the token presented).
 *
 * This is raw SQL, so Better Auth's session hooks never see the row. Pass
 * `audit` to record the `app.signIn` event they would have produced, and `cf`
 * to fill the session's geo columns. The audit write never fails the sign-in.
 */
export async function insertAppScopedSession(
  db: D1Database,
  input: {
    sessionId: string;
    userId: string;
    token: string;
    appId: string;
    parentSessionId?: string | null;
    ipAddress: string | null;
    userAgent: string | null;
    now?: number;
    cf?: IncomingRequestCfProperties;
    audit?: { via: AppSignInVia; actorName?: string | null; actorEmail?: string | null };
    /** With a parent: also clears a signed-out mark left in KV before D1 held them. */
    kv?: Pick<Env["KV"], "delete">;
  },
): Promise<void> {
  const stamps = appSessionTimestampValues(input.now);
  const geo = geoFromCf(input.cf);
  // Geo columns only when there is geo, so a plain insert is unchanged.
  const geoColumns = [
    ["timezone", geo.timezone], ["city", geo.city], ["country", geo.country], ["region", geo.region],
    ["regionCode", geo.regionCode], ["colo", geo.colo], ["latitude", geo.latitude], ["longitude", geo.longitude],
  ] as const;
  const geoPresent = geoColumns.filter(([, value]) => value !== undefined);
  await db
    .prepare(
      `INSERT INTO session (id, userId, token, expiresAt, createdAt, updatedAt, ipAddress, userAgent, app_id, parent_session_id${geoPresent.map(([name]) => `, ${name}`).join("")})
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?${", ?".repeat(geoPresent.length)})`,
    )
    .bind(
      input.sessionId,
      input.userId,
      input.token,
      stamps.expiresAtIso,
      stamps.createdAtIso,
      stamps.createdAtIso,
      input.ipAddress,
      input.userAgent,
      input.appId,
      input.parentSessionId ?? null,
      ...geoPresent.map(([, value]) => value),
    )
    .run();
  if (input.parentSessionId) {
    await clearParentRevoked({ DB: db, KV: input.kv }, input.parentSessionId, input.appId);
  }

  if (!input.audit) return;
  try {
    let { actorName, actorEmail } = input.audit;
    if (actorName === undefined && actorEmail === undefined) {
      const user = await db
        .prepare('SELECT name, email FROM "user" WHERE id = ? LIMIT 1')
        .bind(input.userId)
        .first<{ name: string; email: string }>();
      actorName = user?.name ?? null;
      actorEmail = user?.email ?? null;
    }
    await logAudit(db, {
      userId: input.userId,
      actor: input.userId,
      actorName: actorName ?? null,
      actorEmail: actorEmail ?? null,
      action: "app.signIn",
      appId: input.appId,
      targetType: "session",
      targetId: input.sessionId,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      country: geo.country ?? null,
      city: geo.city ?? null,
      metadata: {
        via: input.audit.via,
        parentSessionId: input.parentSessionId ?? null,
        client: describeClient(input.userAgent),
        geo: { region: geo.region, colo: geo.colo, timezone: geo.timezone },
      },
    });
  } catch {
    // Audit is best-effort; the session is already minted.
  }
}

/**
 * Better Auth's bearer plugin accepts any session token, including one minted
 * for another app. Only a platform session (no app_id) or this app's own session
 * may act for `appId`. Fails closed.
 */
export async function sessionMayActForApp(
  db: D1Database,
  sessionId: string,
  appId: string,
): Promise<boolean> {
  try {
    const row = await db
      .prepare("SELECT app_id FROM session WHERE id = ? LIMIT 1")
      .bind(sessionId)
      .first<{ app_id: string | null }>();
    return row ? !row.app_id || row.app_id === appId : false;
  } catch {
    return false;
  }
}
