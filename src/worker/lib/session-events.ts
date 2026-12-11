/**
 * Tells apps that sessions ended, so they can stop honouring the app JWTs
 * minted for them (lib/app-jwt) before those expire.
 *
 * Every path that deletes session rows calls this with the rows it deleted:
 * Better Auth's session.delete hook (sign-out, revoke-session(s), admin,
 * delete-user) and Kova's raw deletes (app sign-out, the user's session
 * pages, "This wasn't me", admin revoke, ban and lock).
 *
 * Webhook `session.revoked`, one per user per call:
 *   { userId, reason, sessions: [{ sid, appId }] }
 * `appId` is null for a Kova (platform) session; apps match their own id.
 * Delivery runs in the background and never fails the caller.
 */
import { deliverEvent } from "../webhook";
import { inBackground } from "./background";
import { forgetCachedSessions } from "./session-read";

export type EndedSession = { id: string; userId: string; appId?: string | null; token?: string | null };

export async function notifySessionsEnded(db: D1Database, sessions: EndedSession[], reason: string): Promise<void> {
  if (!sessions.length) return;
  const byUser = new Map<string, EndedSession[]>();
  for (const session of sessions) {
    if (session.token) forgetCachedSessions(db, { token: session.token });
    const list = byUser.get(session.userId) ?? [];
    list.push(session);
    byUser.set(session.userId, list);
  }
  for (const [userId, ended] of byUser) {
    await inBackground(
      deliverEvent(db, "session.revoked", {
        userId,
        reason,
        sessions: ended.map((session) => ({ sid: session.id, appId: session.appId || null })),
      }),
      "session.revoked webhook",
    );
  }
}

/** The rows a raw `DELETE FROM session WHERE <where>` is about to remove. */
export async function sessionsMatching(db: D1Database, where: string, ...binds: unknown[]): Promise<EndedSession[]> {
  const result = await db
    .prepare(`SELECT id, userId, app_id AS appId, token FROM session WHERE ${where}`)
    .bind(...binds)
    .all<EndedSession>()
    .catch(() => ({ results: [] as EndedSession[] }));
  return result.results ?? [];
}
