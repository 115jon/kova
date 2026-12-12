/**
 * Tells apps that sessions ended, so they can stop honouring the app JWTs
 * minted for them (lib/app-jwt) before those expire.
 *
 * Every path that deletes session rows ends up here: Better Auth's
 * session.delete hook (sign-out, revoke-session(s), admin, delete-user) and
 * Kova's raw deletes through endSessions (app sign-out, admin revoke, ban,
 * lock) or revokeUserSessions (the user's session pages, "This wasn't me").
 *
 * Webhook `session.revoked`: { reason, sessions: [{ sid, userId, appId }] }.
 * Ends from one isolate within COALESCE_MS go out as one delivery per reason
 * (a bulk delete fires Better Auth's hook once per row). Who receives which
 * sessions is webhook.ts deliverSessionsRevoked. Delivery runs in the
 * background and never fails the caller.
 */
import { deliverSessionsRevoked, type RevokedSession } from "../webhook";
import { sessionExpiresAtMs } from "./app-session";
import { inBackground } from "./background";
import { forgetCachedSessions } from "./session-read";

export type EndedSession = { id: string; userId: string; appId?: string | null; token?: string | null };

/** How long a session end waits for more ends before its webhook goes out. */
const COALESCE_MS = 50;
/** Rows per DELETE when ending every session but one. */
const END_ALL_CHUNK = 500;

const pending = new WeakMap<D1Database, Map<string, RevokedSession[]>>();

/** Forgets the sessions' cached reads now and queues their session.revoked. */
export function notifySessionsEnded(db: D1Database, sessions: EndedSession[], reason: string): Promise<void> {
  if (!sessions.length) return Promise.resolve();
  for (const session of sessions) {
    if (session.token) forgetCachedSessions(db, { token: session.token });
  }
  let byReason = pending.get(db);
  const scheduled = byReason !== undefined;
  if (!byReason) {
    byReason = new Map();
    pending.set(db, byReason);
  }
  const queued = byReason.get(reason) ?? [];
  for (const session of sessions) queued.push({ sid: session.id, userId: session.userId, appId: session.appId || null });
  byReason.set(reason, queued);
  if (scheduled) return Promise.resolve();
  return inBackground(flushAfter(db, COALESCE_MS), "session.revoked webhook");
}

async function flushAfter(db: D1Database, ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
  const byReason = pending.get(db);
  pending.delete(db);
  if (!byReason) return;
  await Promise.all([...byReason].map(([reason, sessions]) => deliverSessionsRevoked(db, sessions, reason)));
}

/** Which session rows endSessions deletes. */
export type SessionFilter =
  | { id: string }
  | { userId: string }
  | { token: string; appId: string }
  /** Every unexpired session except one, in chunks of END_ALL_CHUNK. */
  | { allLiveExcept: string; now: number };

const RETURNING = "RETURNING id, userId, app_id AS appId, token";

/**
 * Deletes the matching session rows in one statement each (DELETE ...
 * RETURNING), then notifies for exactly the rows it deleted. A failed delete
 * throws and notifies nothing. Returns the deleted rows.
 */
export async function endSessions(db: D1Database, filter: SessionFilter, reason: string): Promise<EndedSession[]> {
  if ("allLiveExcept" in filter) {
    const ended: EndedSession[] = [];
    for (;;) {
      const { results } = await db
        .prepare(
          `DELETE FROM session WHERE id IN (SELECT id FROM session WHERE id != ? AND ${sessionExpiresAtMs()} > ? LIMIT ${END_ALL_CHUNK}) ${RETURNING}`,
        )
        .bind(filter.allLiveExcept, filter.now)
        .all<EndedSession>();
      const chunk = results ?? [];
      await notifySessionsEnded(db, chunk, reason);
      ended.push(...chunk);
      if (chunk.length < END_ALL_CHUNK) return ended;
    }
  }
  const [where, binds] =
    "id" in filter ? ["id = ?", [filter.id]]
    : "token" in filter ? ["token = ? AND app_id = ?", [filter.token, filter.appId]]
    : ["userId = ?", [filter.userId]];
  const { results } = await db.prepare(`DELETE FROM session WHERE ${where} ${RETURNING}`).bind(...binds).all<EndedSession>();
  const ended = results ?? [];
  await notifySessionsEnded(db, ended, reason);
  return ended;
}
