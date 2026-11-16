/**
 * /api/pub/apps/:pk/sessions end to end through the worker: an app's token
 * lists and revokes only the same user's sessions of the same app.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "../../test-support/auth-harness";
import { insertAppScopedSession } from "../../lib/app-session";
import type { AppSessionView } from "./app-sessions";

const WEB = "https://meet.example";
const NATIVE_UA = "YapNative/0.13.1";

describe("app sessions API", () => {
  let h: Harness;
  let app: ReturnType<Harness["createApp"]>;
  let otherApp: ReturnType<Harness["createApp"]>;
  let user: { id: string };
  let other: { id: string };

  beforeEach(() => {
    h = createHarness();
    app = h.createApp({ name: "Yap", allowedOrigins: [WEB] });
    otherApp = h.createApp({ name: "Other", allowedOrigins: ["https://other.example"] });
    user = h.createUser({ email: "ada@example.com" });
    other = h.createUser({ email: "grace@example.com" });
  });

  const call = (path: string, token: string, init: RequestInit & { pk?: string } = {}) =>
    h.fetch(`/api/pub/apps/${init.pk ?? app.publishableKey}/sessions${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...init.headers },
    });
  const revoke = (token: string, body: unknown, init: RequestInit = {}) =>
    call("/revoke", token, { ...init, method: "POST", body: JSON.stringify(body) });

  const sessionIds = (userId: string) =>
    (h.sqlite.prepare("SELECT id FROM session WHERE userId = ? ORDER BY id").all(userId) as { id: string }[]).map((row) => row.id);

  it("lists the caller's live sessions of this app only, current first, without tokens or IPs", async () => {
    const current = await h.createSession(user.id, { appId: app.id });
    const phone = await h.createSession(user.id, { appId: app.id });
    const desktop = await h.createSession(user.id, { appId: app.id });
    const platform = await h.createSession(user.id);
    const elsewhere = await h.createSession(user.id, { appId: otherApp.id });
    const someoneElse = await h.createSession(other.id, { appId: app.id });
    const day = 24 * 3600 * 1000;
    const created = new Date(Date.now() - 3 * day).toISOString();
    const refreshed = new Date(Date.now() - day).toISOString();
    h.sqlite.prepare("UPDATE session SET ipAddress = '203.0.113.7', userAgent = ?, country = 'US', city = 'Austin', createdAt = ?, updatedAt = ? WHERE id = ?")
      .run(NATIVE_UA, created, refreshed, desktop.id);
    // Never refreshed, and written by Better Auth (epoch ms) rather than ISO text.
    const phoneCreated = Date.now() - 2 * day;
    h.sqlite.prepare("UPDATE session SET createdAt = ?, updatedAt = ? WHERE id = ?")
      .run(phoneCreated, phoneCreated, phone.id);
    h.sqlite.prepare("INSERT INTO session (id, userId, token, expiresAt, createdAt, updatedAt, app_id) VALUES ('expired', ?, 'tok_expired', ?, ?, ?, ?)")
      .run(user.id, new Date(Date.now() - 1000).toISOString(), created, created, app.id);

    const response = await call("", current.token, { headers: { origin: WEB } });

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const text = await response.text();
    expect(text).not.toContain("tok_");
    expect(text).not.toContain("203.0.113.7");
    const { sessions } = JSON.parse(text) as { sessions: AppSessionView[] };
    expect(sessions.map((s) => s.id)).toEqual([current.id, desktop.id, phone.id]);
    for (const id of [platform.id, elsewhere.id, someoneElse.id]) expect(text).not.toContain(id);
    expect(sessions[0]).toMatchObject({ current: true });
    expect(sessions[1]).toEqual({
      id: desktop.id,
      current: false,
      createdAt: created,
      lastActiveAt: refreshed,
      expiresAt: expect.any(String),
      userAgent: NATIVE_UA,
      city: "Austin",
      country: "US",
    });
    expect(sessions[2]).toMatchObject({ current: false, lastActiveAt: null, createdAt: new Date(phoneCreated).toISOString() });
  });

  it("refuses a platform session, another app's token, an unknown token and a foreign origin", async () => {
    const platform = await h.createSession(user.id);
    const foreign = await h.createSession(user.id, { appId: otherApp.id });
    const own = await h.createSession(user.id, { appId: app.id });

    expect((await call("", "not-a-token")).status).toBe(401);
    expect((await call("", platform.token)).status).toBe(401);
    expect((await call("", foreign.token)).status).toBe(401);
    // The other app's token under its own key sees only its own sessions.
    const theirs = (await (await call("", foreign.token, { pk: otherApp.publishableKey })).json()) as { sessions: AppSessionView[] };
    expect(theirs.sessions.map((s) => s.id)).toEqual([foreign.id]);
    expect((await call("", own.token, { headers: { origin: "https://evil.example" } })).status).toBe(403);
    expect((await revoke(foreign.token, { allOthers: true })).status).toBe(401);
    expect(sessionIds(user.id)).toHaveLength(3);
  });

  it("answers 400 for an unknown app: a 404 means a Kova without these routes", async () => {
    const own = await h.createSession(user.id, { appId: app.id });
    const response = await call("", own.token, { pk: "pk_missing" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "unknown_application" });
  });

  it("keeps a signed-out browser from minting a replacement until it signs in again", async () => {
    const browser = await h.createSession(user.id);
    const mint = () => h.fetch(`/api/pub/apps/${app.publishableKey}/session-token`, {
      method: "POST",
      headers: { cookie: browser.cookie, origin: WEB },
    });
    const first = (await (await mint()).json()) as { sessionToken: string };
    const minted = h.sqlite.prepare("SELECT id FROM session WHERE token = ?").get(first.sessionToken) as { id: string };
    const phone = await h.createSession(user.id, { appId: app.id });

    expect(await (await revoke(phone.token, { sessionId: minted.id })).json()).toEqual({ revoked: 1 });

    const refused = await mint();
    expect(refused.status).toBe(401);
    // A terminal answer the app shows as signed out from another device.
    expect(await refused.json()).toMatchObject({ error: "app_session_revoked" });
    // Another app in the same browser is untouched (sign-out is per app).
    const elsewhere = await h.fetch(`/api/pub/apps/${otherApp.publishableKey}/session-token`, {
      method: "POST",
      headers: { cookie: browser.cookie, origin: "https://other.example" },
    });
    expect(elsewhere.status).toBe(200);

    // Signing in to the app again from this browser (the SDK bounce) lifts it.
    await insertAppScopedSession(h.db, {
      sessionId: "sess_again", userId: user.id, token: "tok_again", appId: app.id,
      parentSessionId: browser.id, ipAddress: null, userAgent: null, kv: h.kv,
    });
    expect((await mint()).status).toBe(200);
  });

  it("does not mark the caller's own browser when signing out all others", async () => {
    const browser = await h.createSession(user.id);
    const token = ((await (await h.fetch(`/api/pub/apps/${app.publishableKey}/session-token`, {
      method: "POST",
      headers: { cookie: browser.cookie, origin: WEB },
    })).json()) as { sessionToken: string }).sessionToken;
    // An older app session of the same browser, left from before.
    h.sqlite.prepare("UPDATE session SET parent_session_id = ? WHERE id = ?")
      .run(browser.id, (await h.createSession(user.id, { appId: app.id })).id);

    expect(await (await revoke(token, { allOthers: true })).json()).toEqual({ revoked: 1 });
    const again = await h.fetch(`/api/pub/apps/${app.publishableKey}/session-token`, {
      method: "POST",
      headers: { cookie: browser.cookie, origin: WEB },
    });
    expect(((await again.json()) as { sessionToken: string }).sessionToken).toBe(token);
  });

  it("rate-limits revokes per session, so another token cannot use up the owner's", async () => {
    const owner = await h.createSession(user.id, { appId: app.id });
    const thief = await h.createSession(user.id, { appId: app.id });

    for (let i = 0; i < 10; i++) await revoke(thief.token, { sessionId: `sess_none_${i}` });
    expect((await revoke(thief.token, { sessionId: "sess_none" })).status).toBe(429);
    // Junk bodies never count.
    expect((await revoke(owner.token, {})).status).toBe(400);
    expect(await (await revoke(owner.token, { sessionId: thief.id })).json()).toEqual({ revoked: 1 });
  });

  it("drops approved device codes not yet redeemed when signing out all others", async () => {
    const current = await h.createSession(user.id, { appId: app.id });
    const insert = h.sqlite.prepare(
      `INSERT INTO "deviceCode" (id, "deviceCode", "userCode", "userId", "expiresAt", status, "appId") VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const later = new Date(Date.now() + 600_000).toISOString();
    insert.run("dc1", "code-approved", "AAAA", user.id, later, "approved", app.id);
    insert.run("dc2", "code-pending", "BBBB", user.id, later, "pending", app.id);
    insert.run("dc3", "code-other-app", "CCCC", user.id, later, "approved", otherApp.id);

    await revoke(current.token, { allOthers: true });

    expect((h.sqlite.prepare(`SELECT id FROM "deviceCode" ORDER BY id`).all() as { id: string }[]).map((r) => r.id))
      .toEqual(["dc2", "dc3"]);
  });

  it("revokes one of the caller's other sessions of this app and its KV mirror", async () => {
    const current = await h.createSession(user.id, { appId: app.id });
    const phone = await h.createSession(user.id, { appId: app.id });
    await h.kv.put(phone.token, "{}");

    const response = await revoke(current.token, { sessionId: phone.id });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ revoked: 1 });
    expect(sessionIds(user.id)).toEqual([current.id]);
    expect(await h.kv.get(phone.token)).toBeNull();
    const row = h.sqlite.prepare("SELECT actor, appId, targetId, metadata FROM audit_log WHERE action = 'session.revoked'").get() as {
      actor: string; appId: string; targetId: string; metadata: string;
    };
    expect(row).toMatchObject({ actor: user.id, appId: app.id, targetId: phone.id });
    expect(JSON.parse(row.metadata)).toMatchObject({ by: "user", via: "app_sessions" });
  });

  it("revokes nothing for another app's session, another user's session or an unknown id", async () => {
    const current = await h.createSession(user.id, { appId: app.id });
    const platform = await h.createSession(user.id);
    const elsewhere = await h.createSession(user.id, { appId: otherApp.id });
    const victim = await h.createSession(other.id, { appId: app.id });

    for (const sessionId of [platform.id, elsewhere.id, victim.id, "sess_unknown"]) {
      const response = await revoke(current.token, { sessionId });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ revoked: 0 });
    }
    expect(sessionIds(user.id)).toHaveLength(3);
    expect(sessionIds(other.id)).toEqual([victim.id]);
    expect(h.sqlite.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'session.revoked'").get()).toEqual({ n: 0 });
  });

  it("signs out every other session of this app and keeps the caller's, other apps' and platform sessions", async () => {
    const current = await h.createSession(user.id, { appId: app.id });
    await h.createSession(user.id, { appId: app.id });
    await h.createSession(user.id, { appId: app.id });
    const platform = await h.createSession(user.id);
    const elsewhere = await h.createSession(user.id, { appId: otherApp.id });
    const bystander = await h.createSession(other.id, { appId: app.id });

    const response = await revoke(current.token, { allOthers: true });

    expect(await response.json()).toEqual({ revoked: 2 });
    expect(sessionIds(user.id)).toEqual([current.id, platform.id, elsewhere.id].sort());
    expect(sessionIds(other.id)).toEqual([bystander.id]);
    const row = h.sqlite.prepare("SELECT appId, metadata FROM audit_log WHERE action = 'session.revokeAll'").get() as { appId: string; metadata: string };
    expect(row.appId).toBe(app.id);
    expect(JSON.parse(row.metadata)).toMatchObject({ revoked: 2, keptSessionId: current.id, sessionIds: expect.any(Array) });
  });

  it("refuses the caller's own session and a malformed body", async () => {
    const current = await h.createSession(user.id, { appId: app.id });

    const own = await revoke(current.token, { sessionId: current.id });
    expect(own.status).toBe(400);
    expect(await own.json()).toMatchObject({ error: "current_session" });
    for (const body of [{}, { sessionId: "x", allOthers: true }, { allOthers: "yes" }, { sessionId: 5 }]) {
      expect((await revoke(current.token, body)).status).toBe(400);
    }
    expect(sessionIds(user.id)).toEqual([current.id]);
  });

  it("a revoked token can no longer list or revoke", async () => {
    const current = await h.createSession(user.id, { appId: app.id });
    const phone = await h.createSession(user.id, { appId: app.id });

    await revoke(current.token, { sessionId: phone.id });

    expect((await call("", phone.token)).status).toBe(401);
    expect((await revoke(phone.token, { allOthers: true })).status).toBe(401);
    expect(sessionIds(user.id)).toEqual([current.id]);
  });
});
