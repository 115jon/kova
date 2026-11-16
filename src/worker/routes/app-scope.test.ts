/**
 * What an app session can do, and what an app's sign-out ends. Through the
 * real worker:
 *
 * - an app session reads the profile and its own app's data, and signs out of
 *   its own sessions; account changes need a Kova session;
 * - an app's sign-out ends that app's sessions in this browser, never the
 *   browser's Kova session or another app's sessions;
 * - a session made on a hosted sign-in host belongs to that app.
 */
import { hashPassword } from "better-auth/crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness, TEST_AUTH_URL } from "../test-support/auth-harness";

const WEB = "https://meet.example";
const OTHER = "https://other.example";
const PASSWORD = "Correct-Horse-9-Battery";

describe("app scope", () => {
  let h: Harness;
  let app: ReturnType<Harness["createApp"]>;
  let other: ReturnType<Harness["createApp"]>;
  let user: { id: string };
  let browser: { id: string; token: string; cookie: string };

  beforeEach(async () => {
    h = createHarness();
    app = h.createApp({ name: "Meet", allowedOrigins: [WEB], authSlug: "meet" });
    other = h.createApp({ name: "Other", allowedOrigins: [OTHER] });
    user = h.createUser({ email: "ada@example.com" });
    browser = await h.createSession(user.id);
  });

  const exists = (id: string) => !!h.sqlite.prepare("SELECT 1 FROM session WHERE id = ?").get(id);
  const tokenExists = (token: string) => !!h.sqlite.prepare("SELECT 1 FROM session WHERE token = ?").get(token);
  const mintFor = async (pk: string, origin: string, cookie = browser.cookie) => {
    const response = await h.fetch(`/api/pub/apps/${pk}/session-token`, { method: "POST", headers: { cookie, origin } });
    expect(response.status).toBe(200);
    return ((await response.json()) as { sessionToken: string }).sessionToken;
  };
  const appSignOut = (headers: Record<string, string>) =>
    h.fetch("/api/auth/sign-out", {
      method: "POST",
      headers: { origin: WEB, "x-publishable-key": app.publishableKey, "content-type": "application/json", ...headers },
      body: "{}",
    });

  describe("app sign-out", () => {
    it("ends this browser's sessions of the app and keeps its Kova session and other apps", async () => {
      const mine = await mintFor(app.publishableKey, WEB);
      const otherApps = await mintFor(other.publishableKey, OTHER);
      const elsewhere = await h.createSession(user.id);
      const elsewhereToken = await mintFor(app.publishableKey, WEB, elsewhere.cookie);

      const response = await appSignOut({ cookie: browser.cookie, authorization: `Bearer ${mine}` });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ success: true });
      expect(h.sqlite.prepare("SELECT 1 AS marked FROM app_signout_mark WHERE parent_session_id = ? AND app_id = ?").get(browser.id, app.id)).toEqual({ marked: 1 });

      expect(tokenExists(mine)).toBe(false);
      expect(exists(browser.id)).toBe(true);
      expect(tokenExists(otherApps)).toBe(true);
      expect(tokenExists(elsewhereToken)).toBe(true);

      // Kova's own pages are still signed in.
      const kova = (await (await h.fetch("/api/auth/get-session", { headers: { cookie: browser.cookie, origin: TEST_AUTH_URL } })).json()) as { session: { id: string } };
      expect(kova.session.id).toBe(browser.id);

      const audit = h.sqlite.prepare("SELECT action, appId FROM audit_log WHERE action = 'app.signOut'").all() as Array<{ appId: string }>;
      expect(audit.length).toBeGreaterThan(0);
      expect(audit.every((row) => row.appId === app.id)).toBe(true);
    });

    it("keeps the browser's Kova cookie from minting the app a new session until it signs in again", async () => {
      await mintFor(app.publishableKey, WEB);
      await appSignOut({ cookie: browser.cookie });

      const minted = await h.fetch(`/api/pub/apps/${app.publishableKey}/session-token`, { method: "POST", headers: { cookie: browser.cookie, origin: WEB } });
      expect(minted.status).toBe(401);
      expect(await minted.json()).toMatchObject({ error: "app_session_revoked" });
      const session = await h.fetch("/api/auth/get-session", { headers: { cookie: browser.cookie, origin: WEB, "x-publishable-key": app.publishableKey } });
      expect(await session.json()).toBeNull();

      // Another app is not affected.
      expect(await mintFor(other.publishableKey, OTHER)).toEqual(expect.any(String));
    });

    it("signs the app back in on an explicit sign-in", async () => {
      await appSignOut({ cookie: browser.cookie });
      const now = new Date().toISOString();
      h.sqlite.prepare("INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt) VALUES (?, ?, 'credential', ?, ?, ?, ?)")
        .run(`acc_${user.id}`, user.id, user.id, await hashPassword(PASSWORD), now, now);
      const response = await h.fetch("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: WEB, "x-publishable-key": app.publishableKey },
        body: JSON.stringify({ email: "ada@example.com", password: PASSWORD }),
      });
      expect(response.status).toBe(200);
      const { token } = (await response.json()) as { token: string };
      const row = h.sqlite.prepare("SELECT app_id FROM session WHERE token = ?").get(token) as { app_id: string };
      expect(row.app_id).toBe(app.id);
    });

    it("does not claim a sign-out it could not make stick", async () => {
      await mintFor(app.publishableKey, WEB);
      h.sqlite.exec("DROP TABLE app_signout_mark");
      const response = await appSignOut({ cookie: browser.cookie });
      expect(response.status).toBe(503);
    });

    it("leaves Kova's own sign-out alone", async () => {
      const response = await h.fetch("/api/auth/sign-out", {
        method: "POST",
        headers: { cookie: browser.cookie, origin: TEST_AUTH_URL, "content-type": "application/json" },
        body: "{}",
      });
      expect(response.status).toBe(200);
      expect(exists(browser.id)).toBe(false);
    });
  });

  describe("what an app session may do", () => {
    let appToken: string;
    beforeEach(async () => {
      appToken = await mintFor(app.publishableKey, WEB);
    });
    const bearer = (path: string, init: RequestInit = {}) =>
      h.fetch(path, {
        ...init,
        headers: {
          authorization: `Bearer ${appToken}`,
          origin: WEB,
          "x-publishable-key": app.publishableKey,
          ...(init.body ? { "content-type": "application/json" } : {}),
          ...(init.headers as Record<string, string> | undefined),
        },
      });

    it("reads the profile, the linked accounts and the custom fields", async () => {
      const session = (await (await bearer("/api/auth/get-session")).json()) as { user: { email: string } };
      expect(session.user.email).toBe("ada@example.com");
      expect((await bearer("/api/auth/list-accounts")).status).toBe(200);
      expect((await bearer("/api/user/fields")).status).toBe(200);
    });

    it.each([
      ["/api/auth/update-user", { name: "Mallory" }],
      ["/api/auth/change-email", { newEmail: "mallory@example.com" }],
      ["/api/auth/change-password", { currentPassword: "x", newPassword: "y" }],
      ["/api/auth/delete-user", {}],
      ["/api/auth/unlink-account", { providerId: "google" }],
      ["/api/auth/two-factor/enable", { password: "x" }],
      ["/api/auth/revoke-session", { token: "x" }],
      ["/api/auth/get-access-token", { providerId: "google" }],
      ["/api/auth/update-session", {}],
    ])("cannot POST %s", async (path, body) => {
      const response = await bearer(path, { method: "POST", body: JSON.stringify(body) });
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ error: "platform_session_required" });
      const row = h.sqlite.prepare('SELECT name, email FROM "user" WHERE id = ?').get(user.id) as { name: string; email: string };
      expect(row).toEqual({ name: "Ada Lovelace", email: "ada@example.com" });
    });

    it.each([
      ["PATCH", "/api/user/fields"],
      ["POST", "/api/user/avatar"],
      ["DELETE", "/api/user/avatar"],
      ["DELETE", "/api/user/wallpaper"],
    ])("cannot %s %s", async (method, path) => {
      const response = await bearer(path, { method, body: method === "PATCH" ? JSON.stringify({ fields: {} }) : undefined });
      expect(response.status).toBe(403);
    });

    it("cannot get a Kova-signed JWT for the user", async () => {
      const response = await h.fetch("/api/auth/token", { headers: { authorization: `Bearer ${appToken}` } });
      expect(response.status).toBe(403);
    });

    it("signs itself out", async () => {
      const response = await bearer("/api/auth/sign-out", { method: "POST", body: "{}" });
      expect(response.status).toBe(200);
      expect(tokenExists(appToken)).toBe(false);
      expect(exists(browser.id)).toBe(true);
    });
  });

  describe("hosted sign-in hosts", () => {
    it("stamp the sessions they create with their app", async () => {
      const now = new Date().toISOString();
      h.sqlite.prepare("INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt) VALUES (?, ?, 'credential', ?, ?, ?, ?)")
        .run(`acc_${user.id}`, user.id, user.id, await hashPassword(PASSWORD), now, now);
      const host = new URL(TEST_AUTH_URL).hostname;
      const hosted = `https://meet.${host}`;
      const response = await h.fetch(new Request(`${hosted}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: hosted },
        body: JSON.stringify({ email: "ada@example.com", password: PASSWORD }),
      }));
      expect(response.status).toBe(200);
      const { token } = (await response.json()) as { token: string };
      const row = h.sqlite.prepare("SELECT app_id FROM session WHERE token = ?").get(token) as { app_id: string | null };
      expect(row.app_id).toBe(app.id);

      const update = await h.fetch(new Request(`${hosted}/api/auth/update-user`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: hosted, authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: "Mallory" }),
      }));
      expect(update.status).toBe(403);
    });

    it("leave sign-ins on Kova's own host as Kova sessions", async () => {
      const now = new Date().toISOString();
      h.sqlite.prepare("INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt) VALUES (?, ?, 'credential', ?, ?, ?, ?)")
        .run(`acc_${user.id}`, user.id, user.id, await hashPassword(PASSWORD), now, now);
      const response = await h.fetch("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: TEST_AUTH_URL },
        body: JSON.stringify({ email: "ada@example.com", password: PASSWORD }),
      });
      expect(response.status).toBe(200);
      const { token } = (await response.json()) as { token: string };
      const row = h.sqlite.prepare("SELECT app_id FROM session WHERE token = ?").get(token) as { app_id: string | null };
      expect(row.app_id).toBeNull();
    });
  });
});
