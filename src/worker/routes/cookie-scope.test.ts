/**
 * The auth-domain session cookie is SameSite=None, so browsers send it on every
 * cross-site fetch. Through the real worker: only Kova's own pages use it
 * freely; an app's origin uses it only with its key and only to reach its own
 * session; nothing else does, and no listing hands out session tokens.
 */
import { hashPassword } from "better-auth/crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { scopeSessionCookies } from "../lib/cookie-scope";
import { firstPartyOrigins } from "../middleware/cors";
import { createHarness, type Harness, TEST_AUTH_URL } from "../test-support/auth-harness";

const WEB = "https://meet.example";
const OTHER = "https://other-app.example";
const PASSWORD = "Correct-Horse-9-Battery";

describe("session cookie scope", () => {
  let h: Harness;
  let app: ReturnType<Harness["createApp"]>;
  let other: ReturnType<Harness["createApp"]>;
  let user: { id: string };
  let browser: { id: string; token: string; cookie: string };

  beforeEach(async () => {
    h = createHarness();
    app = h.createApp({ name: "Ralph Meet", allowedOrigins: [WEB] });
    other = h.createApp({ name: "Other", allowedOrigins: [OTHER] });
    user = h.createUser({ email: "ada@example.com", role: "admin" });
    browser = await h.createSession(user.id);
  });

  const getSession = (headers: Record<string, string>) =>
    h.fetch("/api/auth/get-session", { headers: { cookie: browser.cookie, ...headers } });
  const sessionCount = () =>
    (h.sqlite.prepare("SELECT COUNT(*) AS n FROM session WHERE id = ?").get(browser.id) as { n: number }).n;

  describe("get-session", () => {
    it("gives an app origin without its key nothing, and no credentialed CORS", async () => {
      const response = await getSession({ origin: WEB });
      expect(await response.json()).toBeNull();
      expect(response.headers.get("access-control-allow-credentials")).toBe("false");
    });

    it("gives an app origin with its key only its own app session", async () => {
      const response = await getSession({ origin: WEB, "x-publishable-key": app.publishableKey });
      const body = (await response.json()) as { session: { id: string; token: string; app_id: string }; user: { id: string } };
      expect(response.headers.get("access-control-allow-credentials")).toBe("true");
      expect(body.user.id).toBe(user.id);
      expect(body.session.app_id).toBe(app.id);
      expect(body.session.id).not.toBe(browser.id);
      expect(body.session.token).not.toBe(browser.token);
    });

    it("refuses another app's key from an app origin", async () => {
      const response = await getSession({ origin: WEB, "x-publishable-key": other.publishableKey });
      expect(await response.json()).toBeNull();
      expect(response.headers.get("access-control-allow-credentials")).toBe("false");
    });

    it("gives a trusted but not first-party origin nothing", async () => {
      const response = await getSession({ origin: "https://git.115jon.com" });
      expect(await response.json()).toBeNull();
      expect(response.headers.get("access-control-allow-credentials")).toBe("false");
    });

    it("still gives Kova's own pages the platform session", async () => {
      const sameOrigin = (await (await getSession({ origin: TEST_AUTH_URL })).json()) as { session: { id: string } };
      const noOrigin = (await (await getSession({})).json()) as { session: { id: string } };
      expect(sameOrigin.session.id).toBe(browser.id);
      expect(noOrigin.session.id).toBe(browser.id);
    });

    it("never answers an app origin with the platform session over a bearer", async () => {
      const response = await h.fetch("/api/auth/get-session", {
        headers: { authorization: `Bearer ${browser.token}`, origin: WEB },
      });
      expect(await response.json()).toBeNull();
    });
  });

  describe("preflight", () => {
    it("lets an app origin preflight a credentialed request", async () => {
      const response = await h.fetch("/api/auth/get-session", {
        method: "OPTIONS",
        headers: { origin: WEB, "access-control-request-method": "GET", "access-control-request-headers": "x-publishable-key" },
      });
      expect(response.headers.get("access-control-allow-origin")).toBe(WEB);
      expect(response.headers.get("access-control-allow-credentials")).toBe("true");
    });

    it("refuses a hosted sign-in host's cookie to other origins", async () => {
      const slug = h.createApp({ allowedOrigins: [WEB], authSlug: "meet" });
      const response = await h.fetch(new Request("https://meet.auth.115jon.com/api/auth/get-session", {
        headers: { origin: WEB, cookie: browser.cookie, "x-publishable-key": slug.publishableKey },
      }));
      expect(response.headers.get("access-control-allow-credentials")).toBe("false");
    });
  });

  describe("account endpoints from an app origin", () => {
    const jsonPost = (path: string, body: unknown, headers: Record<string, string>) =>
      h.fetch(path, {
        method: "POST",
        headers: { cookie: browser.cookie, "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      });

    it.each([
      ["without", {}],
      ["with", { withKey: true }],
    ])("cannot list sessions %s its key", async (_label, { withKey }: { withKey?: boolean }) => {
      const response = await h.fetch("/api/auth/list-sessions", {
        headers: { cookie: browser.cookie, origin: WEB, ...(withKey ? { "x-publishable-key": app.publishableKey } : {}) },
      });
      expect(response.status).toBe(401);
      expect(await response.text()).not.toContain(browser.token);
    });

    it("cannot list this browser's device sessions", async () => {
      const response = await h.fetch("/api/auth/multi-session/list-device-sessions", {
        headers: { cookie: browser.cookie, origin: WEB, "x-publishable-key": app.publishableKey },
      });
      expect(await response.text()).not.toContain(browser.token);
    });

    it("cannot update the user", async () => {
      const response = await jsonPost("/api/auth/update-user", { name: "Mallory" }, { origin: WEB, "x-publishable-key": app.publishableKey });
      expect(response.status).toBe(401);
      const row = h.sqlite.prepare('SELECT name FROM "user" WHERE id = ?').get(user.id) as { name: string };
      expect(row.name).toBe("Ada Lovelace");
    });

    it("cannot reach the admin API with an admin's cookie", async () => {
      const response = await h.fetch("/api/admin/sessions", {
        headers: { cookie: browser.cookie, origin: WEB, "x-publishable-key": app.publishableKey },
      });
      expect(response.status).toBe(401);
    });

    it("signs the browser out of the app only, never out of Kova, with its key", async () => {
      const response = await jsonPost("/api/auth/sign-out", {}, { origin: WEB, "x-publishable-key": app.publishableKey });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ success: true });
      expect(sessionCount()).toBe(1);
    });

    it("cannot sign the browser out without its key", async () => {
      await jsonPost("/api/auth/sign-out", {}, { origin: WEB });
      expect(sessionCount()).toBe(1);
    });

    it("can still mint its own app session from the cookie", async () => {
      const response = await h.fetch(`/api/pub/apps/${app.publishableKey}/session-token`, {
        method: "POST",
        headers: { cookie: browser.cookie, origin: WEB },
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("access-control-allow-credentials")).toBe("true");
      const { sessionToken } = (await response.json()) as { sessionToken: string };
      expect(sessionToken).not.toBe(browser.token);
      const row = h.sqlite.prepare("SELECT app_id FROM session WHERE token = ?").get(sessionToken) as { app_id: string };
      expect(row.app_id).toBe(app.id);
    });
  });

  describe("platform tokens and app origins", () => {
    it("answers an app's keyed sign-in with its own app session token", async () => {
      const now = new Date().toISOString();
      h.sqlite.prepare("INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt) VALUES (?, ?, 'credential', ?, ?, ?, ?)")
        .run(`acc_${user.id}`, user.id, user.id, await hashPassword(PASSWORD), now, now);
      const response = await h.fetch("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: WEB, "x-publishable-key": app.publishableKey },
        body: JSON.stringify({ email: "ada@example.com", password: PASSWORD }),
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("set-auth-token")).toBeNull();
      const { token } = (await response.json()) as { token: string };
      const row = h.sqlite.prepare("SELECT app_id, parent_session_id FROM session WHERE token = ?").get(token) as { app_id: string; parent_session_id: string };
      expect(row.app_id).toBe(app.id);
      const parent = h.sqlite.prepare("SELECT app_id FROM session WHERE id = ?").get(row.parent_session_id) as { app_id: string | null };
      expect(parent.app_id).toBeNull();
    });

    it("ignores a platform session bearer from an app origin", async () => {
      const response = await h.fetch("/api/auth/update-user", {
        method: "POST",
        headers: { authorization: `Bearer ${browser.token}`, origin: WEB, "x-publishable-key": app.publishableKey, "content-type": "application/json" },
        body: JSON.stringify({ name: "Mallory" }),
      });
      expect(response.status).toBe(401);
    });

    it("still takes the app's own bearer from its origin", async () => {
      const appSession = await h.createSession(user.id, { appId: app.id });
      const response = await h.fetch("/api/auth/get-session", {
        headers: { authorization: `Bearer ${appSession.token}`, origin: WEB, "x-publishable-key": app.publishableKey },
      });
      expect(((await response.json()) as { session: { id: string } }).session.id).toBe(appSession.id);
    });

    it("drops the cookie for Origin: null", async () => {
      const response = await getSession({ origin: "null" });
      expect(await response.json()).toBeNull();
    });

    it("drops the cookie for an app's own routes elsewhere in Kova", async () => {
      const response = await h.fetch("/api/user/fields", { headers: { cookie: browser.cookie, origin: WEB } });
      expect(response.status).toBe(401);
    });

    it("keeps the browser signed in when another app's key asks to sign it out", async () => {
      await h.fetch("/api/auth/sign-out", {
        method: "POST",
        headers: { cookie: browser.cookie, origin: WEB, "x-publishable-key": other.publishableKey, "content-type": "application/json" },
        body: "{}",
      });
      expect(sessionCount()).toBe(1);
    });
  });

  describe("scopeSessionCookies", () => {
    const scoped = (url: string, origin: string) =>
      scopeSessionCookies(new Request(url, { headers: { origin, cookie: `${browser.cookie}; better-auth.two_factor=x` } }), h.env);

    it("keeps the cookie for identity provider callbacks", async () => {
      const request = await scoped(`${TEST_AUTH_URL}/api/auth/callback/apple`, "https://appleid.apple.com");
      expect(request.headers.get("cookie")).toContain(browser.cookie);
    });

    it("keeps a hosted host's cookie for its own page only", async () => {
      const own = await scoped("https://meet.auth.115jon.com/api/auth/get-session", "https://meet.auth.115jon.com");
      const cross = await scoped("https://meet.auth.115jon.com/api/auth/get-session", WEB);
      expect(own.headers.get("cookie")).toContain(browser.cookie);
      expect(cross.headers.get("cookie")).toBe("better-auth.two_factor=x");
    });
  });

  describe("list-sessions", () => {
    it("lists Kova's own page's sessions without their tokens", async () => {
      await h.createSession(user.id);
      await h.createSession(user.id, { appId: app.id });
      const response = await h.fetch("/api/auth/list-sessions", { headers: { cookie: browser.cookie, origin: TEST_AUTH_URL } });
      expect(response.status).toBe(200);
      const sessions = (await response.json()) as Array<Record<string, unknown>>;
      expect(sessions.length).toBeGreaterThanOrEqual(2);
      for (const session of sessions) {
        expect(session).not.toHaveProperty("token");
        expect(typeof session["id"]).toBe("string");
      }
    });

    it("lists a hosted page's sessions without their tokens", async () => {
      h.createApp({ allowedOrigins: [WEB], authSlug: "meet" });
      const response = await h.fetch(new Request("https://meet.auth.115jon.com/api/auth/list-sessions", {
        headers: { cookie: browser.cookie, origin: "https://meet.auth.115jon.com" },
      }));
      expect(response.status).toBe(200);
      const sessions = (await response.json()) as Array<Record<string, unknown>>;
      expect(sessions.length).toBeGreaterThanOrEqual(1);
      for (const session of sessions) expect(session).not.toHaveProperty("token");
    });

    it("lists a user's sessions to an admin without their tokens", async () => {
      const response = await h.fetch("/api/auth/admin/list-user-sessions", {
        method: "POST",
        headers: { cookie: browser.cookie, origin: TEST_AUTH_URL, "content-type": "application/json" },
        body: JSON.stringify({ userId: user.id }),
      });
      expect(response.status).toBe(200);
      const body = (await response.json()) as { sessions: Array<Record<string, unknown>> };
      expect(body.sessions.length).toBeGreaterThanOrEqual(1);
      for (const session of body.sessions) expect(session).not.toHaveProperty("token");
    });
  });
});

describe("firstPartyOrigins", () => {
  it("is the auth and dashboard hosts", () => {
    const origins = firstPartyOrigins({
      AUTH_URL: "https://auth.115jon.com",
      DASHBOARD_URL: "https://auth.115jon.com/",
      AUTH_ALT_URLS: "https://auth.old-host.test",
    });
    expect([...origins].sort()).toEqual(["https://auth.115jon.com", "https://auth.old-host.test"]);
  });

  it("adds local dev servers only when Kova runs locally", () => {
    expect(firstPartyOrigins({ AUTH_URL: "https://auth.lvh.me" }).has("http://localhost:5174")).toBe(true);
    expect(firstPartyOrigins({ AUTH_URL: "https://auth.115jon.com" }).has("http://localhost:5174")).toBe(false);
  });
});
