/**
 * Fixed-window counters for Kova's own routes, kept in the same D1
 * `rateLimit` table Better Auth uses (it needs atomic increments, which KV
 * cannot do). Keys are prefixed `kova:` so they never meet Better Auth's.
 *
 * One upsert per call: the check and the increment are a single statement,
 * so concurrent requests cannot all slip past a stale read.
 *
 * Better Auth's own counters go through betterAuthRateLimitStorage below, so
 * Better Auth no longer prunes the table; the daily cron does
 * (pruneRateLimitRows), keeping rows MAX_WINDOW_SECONDS. A longer window
 * would be reset early by that, so windows are capped there.
 */

/** Longest window in use (the device plugin's /device rule); rows are kept this long. */
export const MAX_WINDOW_SECONDS = 600;

/**
 * Better Auth's rate-limit storage in one D1 statement instead of its default
 * read-then-write (two round trips per rate-limited request). Same rule as
 * Better Auth's database storage: the window runs from the last allowed
 * request; once `max` requests are in it, further ones are refused until it
 * has elapsed. A refused request still bumps the count past `max`, which is
 * how this statement tells it was refused; it does not move the window.
 */
export function betterAuthRateLimitStorage(db: D1Database) {
  return {
    async consume(key: string, rule: { window: number; max: number }): Promise<{ allowed: boolean; retryAfter: number | null }> {
      const now = Date.now();
      const windowMs = rule.window * 1000;
      const row = await db
        .prepare(
          `INSERT INTO "rateLimit" ("id", "key", "count", "lastRequest") VALUES (?1, ?2, 1, ?3)
           ON CONFLICT("key") DO UPDATE SET
             "count" = CASE WHEN ?3 - "lastRequest" >= ?4 THEN 1 ELSE "count" + 1 END,
             "lastRequest" = CASE WHEN ?3 - "lastRequest" >= ?4 OR "count" < ?5 THEN ?3 ELSE "lastRequest" END
           RETURNING "count", "lastRequest"`,
        )
        .bind(crypto.randomUUID(), key, now, windowMs, rule.max)
        .first<{ count: number; lastRequest: number }>();
      if (!row || Number(row.count) <= rule.max) return { allowed: true, retryAfter: null };
      return { allowed: false, retryAfter: Math.max(1, Math.ceil((Number(row.lastRequest) + windowMs - now) / 1000)) };
    },
  };
}

/** Daily cron: drops counters older than the longest window. */
export async function pruneRateLimitRows(db: D1Database, now = Date.now()): Promise<void> {
  await db.prepare('DELETE FROM "rateLimit" WHERE "lastRequest" < ?').bind(now - MAX_WINDOW_SECONDS * 1000).run();
}

export type RateLimitRule = { windowSeconds: number; max: number };
export type RateLimitResult = { allowed: boolean; retryAfterSeconds: number };

export async function consumeRateLimit(
  db: D1Database,
  key: string,
  rule: RateLimitRule,
  now = Date.now(),
): Promise<RateLimitResult> {
  if (rule.windowSeconds > MAX_WINDOW_SECONDS) {
    throw new Error(`rate-limit window ${rule.windowSeconds}s exceeds ${MAX_WINDOW_SECONDS}s; Better Auth would prune it early`);
  }
  const windowMs = rule.windowSeconds * 1000;
  const fullKey = `kova:${key}`;
  const row = await db
    .prepare(
      `INSERT INTO "rateLimit" ("id", "key", "count", "lastRequest") VALUES (?1, ?2, 1, ?3)
       ON CONFLICT("key") DO UPDATE SET
         "count" = CASE WHEN ?3 - "lastRequest" >= ?4 THEN 1 ELSE "count" + 1 END,
         "lastRequest" = CASE WHEN ?3 - "lastRequest" >= ?4 THEN ?3 ELSE "lastRequest" END
       RETURNING "count", "lastRequest"`,
    )
    .bind(crypto.randomUUID(), fullKey, now, windowMs)
    .first<{ count: number; lastRequest: number }>();
  if (!row) return { allowed: true, retryAfterSeconds: 0 };
  const allowed = Number(row.count) <= rule.max;
  const retryAfterSeconds = allowed ? 0 : Math.max(1, Math.ceil((Number(row.lastRequest) + windowMs - now) / 1000));
  return { allowed, retryAfterSeconds };
}

/** The client IP Cloudflare saw, for rate-limit keys and display. */
export function requestIp(request: Request): string | null {
  return request.headers.get("CF-Connecting-IP") ?? request.headers.get("X-Real-IP") ?? null;
}
