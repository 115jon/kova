/**
 * The auth-domain session cookie is SameSite=None, so browsers send it on every
 * cross-site fetch. Through the real worker: only Kova's own pages use it
 * freely; an app's origin uses it only with its key and only to reach its own
 * session; nothing else does, and no listing hands out session tokens.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { firstPartyOrigins } from "../middleware/cors";
import { createHarness, type Harness, TEST_AUTH_URL } from "../test-support/auth-harness";

const WEB = "https://meet.example";
const OTHER = "https://other-app.example";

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
      const response = await h.fetch(new Request("https://meet.auth.115jon.site/api/auth/get-session", {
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

    it("can sign the browser out with its key", async () => {
      const response = await jsonPost("/api/auth/sign-out", {}, { origin: WEB, "x-publishable-key": app.publishableKey });
      expect(response.status).toBe(200);
      expect(sessionCount()).toBe(0);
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
  });
});

describe("firstPartyOrigins", () => {
  it("is the auth and dashboard hosts", () => {
    const origins = firstPartyOrigins({
      AUTH_URL: "https://auth.115jon.site",
      DASHBOARD_URL: "https://auth.115jon.site/",
      AUTH_ALT_URLS: "https://auth.115jon.com",
    });
    expect([...origins].sort()).toEqual(["https://auth.115jon.com", "https://auth.115jon.site"]);
  });

  it("adds local dev servers only when Kova runs locally", () => {
    expect(firstPartyOrigins({ AUTH_URL: "https://auth.lvh.me" }).has("http://localhost:5174")).toBe(true);
    expect(firstPartyOrigins({ AUTH_URL: "https://auth.115jon.com" }).has("http://localhost:5174")).toBe(false);
  });
});
