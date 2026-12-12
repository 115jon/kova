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
 * `user.signUp`: { userId, actorName, actorEmail }. An app hears it when the
 * user first joins the app (joinApp), a platform endpoint when the account is
 * created (userSignedUp).
 *
 * `user.avatarUpdated` (kept for older receivers; user.updated covers it) and
 * the other per-user events go out through userEvent.
 *
 * All go only to the apps the user belongs to (app_user, or an app session)
 * and to platform endpoints that name the event: see deliverUserEvent.
 */
import { deliverUserEvent, type UserEvent } from "../webhook";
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

/**
 * Makes the user a member of the app (app_user) if they were not already, and
 * then sends user.signUp to that app's endpoints. Returns whether this call
 * added the membership. Never throws.
 */
export async function joinApp(db: D1Database, appId: string, userId: string): Promise<boolean> {
  const inserted = await db
    .prepare("INSERT OR IGNORE INTO app_user (id, app_id, user_id, role) VALUES (?, ?, ?, 'member')")
    .bind(`apu_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`, appId, userId)
    .run()
    .then((result) => Number(result.meta?.changes ?? 0) > 0)
    .catch(() => false);
  if (inserted) await inBackground(deliverSignUp(db, userId, [appId], false), "user.signUp webhook");
  return inserted;
}

/** user.signUp for a new account, to platform endpoints that name it. Apps hear it from joinApp. */
export function userSignedUp(db: D1Database, userId: string): Promise<void> {
  return inBackground(deliverSignUp(db, userId, [], true), "user.signUp webhook");
}

async function deliverSignUp(db: D1Database, userId: string, appIds: string[], platform: boolean): Promise<void> {
  const row = await db
    .prepare('SELECT name, email FROM "user" WHERE id = ? LIMIT 1')
    .bind(userId)
    .first<{ name: string | null; email: string | null }>();
  if (!row) return;
  await deliverUserEvent(db, "user.signUp", { userId, actorName: row.name ?? null, actorEmail: row.email ?? null }, appIds, { platform });
}

/**
 * Any other event about one user (user.signIn, user.signOut, user.passwordSet,
 * user.avatarUpdated, user.wallpaperUpdated, session.revokeAll): to the user's
 * apps and to platform endpoints that name it. Never rejects.
 */
export function userEvent(db: D1Database, event: UserEvent, userId: string, data: Record<string, unknown>): Promise<void> {
  return inBackground(
    // If the membership read fails, only named platform endpoints hear it.
    appsOfUser(db, userId)
      .catch((): string[] => [])
      .then((appIds) => deliverUserEvent(db, event, { userId, ...data }, appIds)),
    `${event} webhook`,
  );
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
