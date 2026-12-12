/**
 * The get-session read path for an app's own bearer token, which is what Yap
 * and every other SDK backend call on each authenticated request.
 *
 * One D1 round trip: the session, its user and the user's wallpaper in one
 * JOIN (they used to be three sequential reads). A hit is then kept in isolate
 * memory for APP_SESSION_CACHE_TTL_MS, so a burst of calls for one token (an
 * app booting, a page of API calls) costs no D1 read at all.
 *
 * The cache can vouch for a session revoked elsewhere for up to its TTL. That
 * is well inside what Kova already allows: the dashboard's encrypted cookie
 * cache vouches for 5 minutes, and app JWTs (lib/app-jwt) live for 5 minutes.
 * Revocations that pass through this isolate drop their entries at once
 * (forgetCachedSessions).
 */
import { parseEffect } from "../routes/user-wallpaper";
import { isSessionUnexpired } from "./app-session";

export const APP_SESSION_CACHE_TTL_MS = 30_000;
const MAX_ENTRIES = 2_000;

export type AppSessionBody = {
  session: Record<string, unknown>;
  user: Record<string, unknown>;
};

type Entry = { body: AppSessionBody; userId: string; token: string; cachedUntil: number };

const caches = new WeakMap<D1Database, Map<string, Entry>>();

function cacheFor(db: D1Database): Map<string, Entry> {
  let cache = caches.get(db);
  if (!cache) {
    cache = new Map();
    caches.set(db, cache);
  }
  return cache;
}

/** D1 returns SQLite integers where Better Auth's own session response has booleans. */
export function sqliteBool(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true";
}

const SESSION_COLUMNS = ["id", "userId", "token", "expiresAt", "createdAt", "updatedAt", "ipAddress", "userAgent", "activeOrganizationId", "app_id"] as const;
const USER_COLUMNS = ["id", "name", "email", "emailVerified", "image", "role", "banned", "createdAt", "updatedAt", "username", "twoFactorEnabled"] as const;

const APP_SESSION_SQL = `SELECT ${SESSION_COLUMNS.map((c) => `s.${c} AS "s_${c}"`).join(", ")},
       ${USER_COLUMNS.map((c) => `u.${c} AS "u_${c}"`).join(", ")},
       w.wallpaper_url AS w_url, w.effect AS w_effect
  FROM session s
  JOIN "user" u ON u.id = s.userId
  LEFT JOIN user_wallpapers w ON w.user_id = u.id
 WHERE s.token = ? AND s.app_id = ?
 LIMIT 1`;

/**
 * The app session `token` belongs to, as get-session returns it, or null when
 * the token is not this app's, has expired, or its user is banned. `fresh`
 * says whether the answer came from D1 (the caller slides the expiry then).
 * `bypassCache` always reads D1, for answers that outlive the cache (an app
 * JWT).
 */
export async function readAppBearerSession(
  db: D1Database,
  token: string,
  appId: string,
  options: { now?: number; bypassCache?: boolean } = {},
): Promise<{ body: AppSessionBody; fresh: boolean } | null> {
  const now = options.now ?? Date.now();
  const cache = cacheFor(db);
  const key = `${appId}\u0000${token}`;
  const cached = cache.get(key);
  if (!options.bypassCache && cached && cached.cachedUntil > now && isSessionUnexpired(cached.body.session["expiresAt"], now)) {
    return { body: cached.body, fresh: false };
  }
  if (cached) cache.delete(key);

  const row = await db.prepare(APP_SESSION_SQL).bind(token, appId).first<Record<string, unknown>>().catch(() => null);
  if (!row?.["s_userId"] || !row["u_id"] || !isSessionUnexpired(row["s_expiresAt"], now)) return null;
  if (sqliteBool(row["u_banned"])) return null;

  const session: Record<string, unknown> = {};
  for (const column of SESSION_COLUMNS) session[column] = row[`s_${column}`];
  const user: Record<string, unknown> = {};
  for (const column of USER_COLUMNS) user[column] = row[`u_${column}`];
  user["emailVerified"] = sqliteBool(user["emailVerified"]);
  user["banned"] = false;
  user["twoFactorEnabled"] = sqliteBool(user["twoFactorEnabled"]);
  if (row["w_url"]) user["wallpaper"] = { url: row["w_url"], effect: parseEffect(row["w_effect"]) ?? "none" };

  const body = { session, user };
  if (cache.size >= MAX_ENTRIES) {
    // Oldest first: a Map iterates in insertion order.
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { body, userId: String(session["userId"]), token, cachedUntil: now + APP_SESSION_CACHE_TTL_MS });
  return { body, fresh: true };
}

/** Records a slid expiry on the cached copy so the next hit reports it. */
export function noteSlidSession(db: D1Database, token: string, appId: string, values: { expiresAt: unknown; updatedAt: unknown }): void {
  const entry = cacheFor(db).get(`${appId}\u0000${token}`);
  if (!entry) return;
  entry.body.session["expiresAt"] = values.expiresAt;
  entry.body.session["updatedAt"] = values.updatedAt;
}

/**
 * Drops cached sessions in this isolate: by token, or every session of a
 * user (sign-out everywhere, ban, account deletion, profile change).
 */
export function forgetCachedSessions(db: D1Database, match: { token?: string; userId?: string }): void {
  const cache = caches.get(db);
  if (!cache) return;
  for (const [key, entry] of cache) {
    if ((match.token !== undefined && entry.token === match.token) || (match.userId !== undefined && entry.userId === match.userId)) {
      cache.delete(key);
    }
  }
}

/**
 * True when the request carries something get-session could authenticate:
 * a bearer token or a Better Auth session cookie. Without one the answer is
 * null and no auth instance or D1 read is needed.
 */
export function hasSessionCredential(headers: Headers): boolean {
  if (/^Bearer\s+\S/i.test(headers.get("Authorization") ?? "")) return true;
  const cookie = headers.get("Cookie");
  return !!cookie && /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/.test(cookie);
}
