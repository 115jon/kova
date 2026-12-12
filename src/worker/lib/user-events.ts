/**
 * Per-user webhooks for apps that mirror Kova users.
 *
 * `user.updated`: a snapshot of the profile fields apps mirror, sent whenever
 * a user row changes. Better Auth's user.update hook calls it, and so does
 * every raw-SQL profile write (avatar upload and removal), so no path can
 * forget it. The snapshot is always complete: `image: null` means no avatar.
 * Data: { userId, name, username, image, emailVerified }. It also fires on
 * writes that touch no profile field (a role change); receivers upsert it.
 *
 * `user.deleted`: { userId }.
 *
 * Both go only to the apps the user belongs to (app_user, or an app session)
 * and to platform endpoints that name the event: see deliverUserEvent.
 */
import { deliverUserEvent } from "../webhook";
import { inBackground } from "./background";
import { forgetCachedSessions, sqliteBool } from "./session-read";

/** Apps the user belongs to: a membership row or an app session. */
async function appsOfUser(db: D1Database, userId: string): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT app_id FROM app_user WHERE user_id = ?1 UNION SELECT app_id FROM session WHERE userId = ?1 AND app_id IS NOT NULL")
    .bind(userId)
    .all<{ app_id: string }>();
  return (results ?? []).map((row) => row.app_id);
}

/** Drops this isolate's cached session reads for the user and sends user.updated. */
export function userProfileChanged(db: D1Database, userId: string): Promise<void> {
  forgetCachedSessions(db, { userId });
  return inBackground(deliverUserUpdated(db, userId), "user.updated webhook");
}

async function deliverUserUpdated(db: D1Database, userId: string): Promise<void> {
  const [row, appIds] = await Promise.all([
    db
      .prepare('SELECT id, name, username, image, emailVerified FROM "user" WHERE id = ? LIMIT 1')
      .bind(userId)
      .first<{ id: string; name: string | null; username: string | null; image: string | null; emailVerified: unknown }>(),
    appsOfUser(db, userId),
  ]);
  if (!row) return;
  await deliverUserEvent(db, "user.updated", {
    userId: row.id,
    name: row.name ?? null,
    username: row.username ?? null,
    image: row.image ?? null,
    emailVerified: sqliteBool(row.emailVerified),
  }, appIds);
}

/**
 * The user's apps, read before the row goes: deleting the user cascades its
 * app_user rows and sessions, so userDeleted could no longer find them.
 */
const appsOfDeletingUsers = new Map<string, string[]>();

export async function noteUserBeingDeleted(db: D1Database, userId: string): Promise<void> {
  appsOfDeletingUsers.set(userId, await appsOfUser(db, userId).catch(() => []));
}

/** Drops cached session reads and sends user.deleted to the apps noted before the delete. */
export function userDeleted(db: D1Database, userId: string): Promise<void> {
  forgetCachedSessions(db, { userId });
  const appIds = appsOfDeletingUsers.get(userId) ?? [];
  appsOfDeletingUsers.delete(userId);
  return inBackground(deliverUserEvent(db, "user.deleted", { userId }, appIds), "user.deleted webhook");
}
