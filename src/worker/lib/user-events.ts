/**
 * `user.updated`: a snapshot of the profile fields apps mirror, sent whenever
 * a user row changes. Better Auth's user.update hook calls it, and so does
 * every raw-SQL profile write (avatar upload and removal), so no path can
 * forget it. The snapshot is always complete: `image: null` means no avatar.
 *
 * Data: { userId, name, username, image, emailVerified }.
 * It also fires on writes that touch no profile field (a role change); the
 * snapshot is idempotent, so receivers upsert it.
 */
import { deliverEvent } from "../webhook";
import { inBackground } from "./background";
import { forgetCachedSessions, sqliteBool } from "./session-read";

/** Drops this isolate's cached session reads for the user and sends user.updated. */
export function userProfileChanged(db: D1Database, userId: string): Promise<void> {
  forgetCachedSessions(db, { userId });
  return inBackground(deliverUserUpdated(db, userId), "user.updated webhook");
}

async function deliverUserUpdated(db: D1Database, userId: string): Promise<void> {
  const row = await db
    .prepare('SELECT id, name, username, image, emailVerified FROM "user" WHERE id = ? LIMIT 1')
    .bind(userId)
    .first<{ id: string; name: string | null; username: string | null; image: string | null; emailVerified: unknown }>();
  if (!row) return;
  await deliverEvent(db, "user.updated", {
    userId: row.id,
    name: row.name ?? null,
    username: row.username ?? null,
    image: row.image ?? null,
    emailVerified: sqliteBool(row.emailVerified),
  });
}
