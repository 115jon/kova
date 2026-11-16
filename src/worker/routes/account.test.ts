/**
 * The end-user account API on both mounts, end to end through the worker:
 * a user sees and revokes only their own sessions, and never tokens or IPs.
 * An app's token sees and ends only that app's sessions; the whole account is
 * for a Kova session on the hosted page.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "../test-support/auth-harness";
import { parentRevoked } from "../lib/app-session";
import type { AccountEvent, AccountSession } from "./account";

const WEB = "https://meet.example";

describe("account API", () => {
  let h: Harness;
  let app: ReturnType<Harness["createApp"]>;
  let user: { id: string };
  let other: { id: string };
  let otherApp: ReturnType<Harness["createApp"]>;

  beforeEach(() => {
    h = createHarness();
    app = h.createApp({ name: "Ralph Meet", allowedOrigins: [WEB] });
    otherApp = h.createApp({ name: "Other", allowedOrigins: ["https://other.example"] });
    user = h.createUser({ email: "ada@example.com" });
    other = h.createUser({ email: "grace@example.com" });
  });

  const pub = (path: string, token: string, init: RequestInit = {}) =>
    h.fetch(`/api/pub/apps/${app.publishableKey}/account${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}`, origin: WEB, "content-type": "application/json", ...init.headers },
    });

  const sessionIds = (userId: string) =>
    (h.sqlite.prepare("SELECT id FROM session WHERE userId = ? ORDER BY id").all(userId) as { id: string }[]).map((row) => row.id);

  function audit(userId: string, action: string, createdAt: number, extra: { ip?: string; appId?: string } = {}) {
    h.sqlite.prepare(
      "INSERT INTO audit_log (id, userId, actor, action, ipAddress, userAgent, metadata, appId, country, city, createdAt) VALUES (?, ?, ?, ?, ?, 'UA', ?, ?, 'US', 'Austin', ?)",
    ).run(
      `${createdAt}_${crypto.randomUUID()}`, userId, userId, action, extra.ip ?? "203.0.113.7",
      JSON.stringify({ client: { browser: "Safari", os: "iOS", platform: "mobile", inApp: null, browserVersion: "18" }, geo: { colo: "DFW" } }),
      extra.appId ?? null, createdAt,
    );
  }

  it("lists only the caller's own unexpired sessions of this app, without tokens or IPs, marking the current one", async () => {
    const appSession = await h.createSession(user.id, { appId: app.id });
    const phone = await h.createSession(user.id, { appId: app.id });
    await h.createSession(user.id);
    await h.createSession(user.id, { appId: otherApp.id });
    await h.createSession(other.id, { appId: app.id });
    h.sqlite.prepare("UPDATE session SET ipAddress = '203.0.113.7', userAgent = ?, country = 'US', city = 'Austin' WHERE id = ?")
      .run("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15", phone.id);
    h.sqlite.prepare("INSERT INTO session (id, userId, token, expiresAt, createdAt, updatedAt, app_id) VALUES ('expired', ?, 'tok_expired', ?, ?, ?, ?)")
      .run(user.id, new Date(Date.now() - 1000).toISOString(), new Date().toISOString(), new Date().toISOString(), app.id);

    const response = await pub("/sessions", appSession.token);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const text = await response.text();
    expect(text).not.toContain("tok_");
    expect(text).not.toContain("203.0.113.7");
    const { sessions } = JSON.parse(text) as { sessions: AccountSession[] };
    expect(sessions.map((s) => s.id).sort()).toEqual([appSession.id, phone.id].sort());
    expect(sessions.find((s) => s.id === appSession.id)).toMatchObject({ current: true, appName: "Ralph Meet" });
    expect(sessions.find((s) => s.id === phone.id)).toMatchObject({
      current: false, appName: "Ralph Meet", country: "US", city: "Austin", client: { browser: "Safari", os: "macOS" },
    });
  });

  it("returns the caller's own security activity in this app only, paged, without IPs or extra metadata", async () => {
    const appSession = await h.createSession(user.id, { appId: app.id });
    const t = Date.now() - 10_000;
    audit(user.id, "user.signIn", t, { appId: app.id });
    audit(user.id, "apiKey.created", t + 1, { appId: app.id });
    audit(user.id, "session.revoked", t + 2, { appId: app.id });
    audit(user.id, "security.signInAlertSent", t + 2, { appId: app.id });
    audit(other.id, "user.signIn", t + 3, { appId: app.id });
    audit(user.id, "user.signIn", t + 4, { appId: otherApp.id });
    audit(user.id, "user.passwordChanged", t + 5);

    const first = await pub("/activity?limit=2", appSession.token);
    const page1 = (await first.json()) as { events: AccountEvent[]; nextCursor: string | null };
    expect(page1.events.map((e) => e.action).sort()).toEqual(["security.signInAlertSent", "session.revoked"]);
    expect(page1.nextCursor).toEqual(expect.any(String));

    const second = await pub(`/activity?limit=2&before=${encodeURIComponent(page1.nextCursor!)}`, appSession.token);
    const page2 = (await second.json()) as { events: AccountEvent[]; nextCursor: string | null };
    expect(page2.events).toHaveLength(1);
    expect(page2.nextCursor).toBeNull();
    expect(page2.events[0]).toEqual({
      id: expect.any(String),
      action: "user.signIn",
      createdAt: t,
      appName: "Ralph Meet",
      country: "US",
      city: "Austin",
      client: { browser: "Safari", os: "iOS", platform: "mobile", inApp: null },
    });
    expect(JSON.stringify(page2)).not.toContain("203.0.113.7");
  });

  it("leaves out sign-ins still waiting on the second factor", async () => {
    const appSession = await h.createSession(user.id, { appId: app.id });
    const t = Date.now() - 10_000;
    audit(user.id, "user.signIn", t, { appId: app.id });
    h.sqlite.prepare("INSERT INTO audit_log (id, userId, actor, action, metadata, appId, createdAt) VALUES (?, ?, ?, 'user.signIn', ?, ?, ?)")
      .run(`${t + 1}_pending`, user.id, user.id, JSON.stringify({ method: "password", twoFactorPending: true }), app.id, t + 1);

    const { events } = (await (await pub("/activity", appSession.token)).json()) as { events: AccountEvent[] };

    expect(events.map((e) => e.createdAt)).toEqual([t]);
  });

  it("cannot revoke another user's session", async () => {
    const appSession = await h.createSession(user.id, { appId: app.id });
    const victim = await h.createSession(other.id);

    const response = await pub("/sessions/revoke", appSession.token, { method: "POST", body: JSON.stringify({ sessionId: victim.id }) });

    expect(response.status).toBe(404);
    expect(sessionIds(other.id)).toEqual([victim.id]);
  });

  it("revokes another of the caller's sessions of this app and logs session.revoked by the user", async () => {
    const appSession = await h.createSession(user.id, { appId: app.id });
    const phone = await h.createSession(user.id, { appId: app.id });
    const browser = await h.createSession(user.id);
    h.sqlite.prepare("UPDATE session SET parent_session_id = ? WHERE id = ?").run(browser.id, phone.id);
    await h.kv.put(phone.token, "{}");

    const response = await pub("/sessions/revoke", appSession.token, { method: "POST", body: JSON.stringify({ sessionId: phone.id }) });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(sessionIds(user.id)).toEqual([appSession.id, browser.id].sort());
    expect(await h.kv.get(phone.token)).toBeNull();
    // That browser's Kova cookie cannot quietly mint the phone a new app session.
    expect(await parentRevoked(h.kv, browser.id, app.id)).toBe(true);
    const row = h.sqlite.prepare("SELECT actor, targetId, appId, metadata FROM audit_log WHERE action = 'session.revoked'").get() as { actor: string; targetId: string; appId: string; metadata: string };
    expect(row).toMatchObject({ actor: user.id, targetId: phone.id, appId: app.id });
    expect(JSON.parse(row.metadata)).toMatchObject({ by: "user" });
  });

  it("does not sign out the caller's own session; that is /revoke-session", async () => {
    const appSession = await h.createSession(user.id, { appId: app.id });

    const response = await pub("/sessions/revoke", appSession.token, { method: "POST", body: JSON.stringify({ sessionId: appSession.id }) });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "current_session" });
    expect(sessionIds(user.id)).toEqual([appSession.id]);
  });

  it("keeps an app's revoke limit apart from the user's own on Kova", async () => {
    const appSession = await h.createSession(user.id, { appId: app.id });
    const platform = await h.createSession(user.id);
    for (let i = 0; i < 10; i += 1) {
      await pub("/sessions/revoke", appSession.token, { method: "POST", body: JSON.stringify({ sessionId: `sess_junk_${i}` }) });
    }
    expect((await pub("/sessions/revoke", appSession.token, { method: "POST", body: JSON.stringify({ sessionId: "sess_junk" }) })).status).toBe(429);

    const fromKova = await h.fetch(`https://${app.authSlug}.auth.115jon.site/api/account/sessions/revoke`, {
      method: "POST",
      headers: { cookie: platform.cookie, "content-type": "application/json" },
      body: JSON.stringify({ sessionId: appSession.id }),
    });
    expect(fromKova.status).toBe(200);
    expect(sessionIds(user.id)).toEqual([platform.id]);
  });

  it("cannot revoke the caller's Kova session or a session of another app, and answers as for an unknown id", async () => {
    const appSession = await h.createSession(user.id, { appId: app.id });
    const platform = await h.createSession(user.id);
    const foreign = await h.createSession(user.id, { appId: otherApp.id });
    await h.kv.put(platform.token, "{}");
    await h.kv.put(foreign.token, "{}");
    const before = sessionIds(user.id);

    for (const sessionId of [platform.id, foreign.id, "sess_unknown"]) {
      const response = await pub("/sessions/revoke", appSession.token, { method: "POST", body: JSON.stringify({ sessionId }) });
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "not_found" });
    }

    expect(sessionIds(user.id)).toEqual(before);
    expect(await h.kv.get(platform.token)).toBe("{}");
    expect(await h.kv.get(foreign.token)).toBe("{}");
    expect(h.sqlite.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'session.revoked'").get()).toEqual({ n: 0 });
  });

  it("revokes every other session of the caller in this app only, and keeps the current one", async () => {
    const appSession = await h.createSession(user.id, { appId: app.id });
    await h.createSession(user.id, { appId: app.id });
    await h.createSession(user.id, { appId: app.id });
    const platform = await h.createSession(user.id);
    const foreign = await h.createSession(user.id, { appId: otherApp.id });
    const bystander = await h.createSession(other.id, { appId: app.id });

    const response = await pub("/sessions/revoke-others", appSession.token, { method: "POST" });

    expect(await response.json()).toEqual({ ok: true, revoked: 2 });
    expect(sessionIds(user.id)).toEqual([appSession.id, platform.id, foreign.id].sort());
    expect(sessionIds(other.id)).toEqual([bystander.id]);
    const row = h.sqlite.prepare("SELECT appId FROM audit_log WHERE action = 'session.revokeAll'").all();
    expect(row).toEqual([{ appId: app.id }]);
  });

  it("refuses unauthenticated callers, other apps' tokens, Kova sessions, unknown apps and foreign origins", async () => {
    const foreignToken = await h.createSession(user.id, { appId: otherApp.id });
    const platform = await h.createSession(user.id);
    const appSession = await h.createSession(user.id, { appId: app.id });
    const routes: Array<[string, RequestInit]> = [
      ["/sessions", {}],
      ["/activity", {}],
      ["/sessions/revoke", { method: "POST", body: JSON.stringify({ sessionId: appSession.id }) }],
      ["/sessions/revoke-others", { method: "POST" }],
    ];

    for (const [path, init] of routes) {
      expect((await pub(path, "not-a-token", init)).status).toBe(401);
      expect((await pub(path, foreignToken.token, init)).status).toBe(401);
      expect((await pub(path, platform.token, init)).status).toBe(401);
      // The browser's Kova cookie, sent along by a credentialed fetch from the app.
      const cookied = await h.fetch(`/api/pub/apps/${app.publishableKey}/account${path}`, {
        ...init,
        headers: { cookie: platform.cookie, origin: WEB, "content-type": "application/json" },
      });
      expect(cookied.status).toBe(401);
      expect((await pub(path, appSession.token, { ...init, headers: { origin: "https://evil.example" } })).status).toBe(403);
      const unknown = await h.fetch(`/api/pub/apps/pk_unknown/account${path}`, {
        ...init,
        headers: { authorization: `Bearer ${appSession.token}`, origin: WEB, "content-type": "application/json" },
      });
      expect(unknown.status).toBe(404);
    }
    expect(sessionIds(user.id)).toEqual([foreignToken.id, platform.id, appSession.id].sort());
  });

  it("passes CORS preflight for the SDK's bearer + publishable-key POST from the app's origin", async () => {
    const response = await h.fetch(`/api/pub/apps/${app.publishableKey}/account/sessions/revoke`, {
      method: "OPTIONS",
      headers: {
        origin: WEB,
        "access-control-request-method": "POST",
        "access-control-request-headers": "authorization, content-type, x-publishable-key",
      },
    });

    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(WEB);
    expect(response.headers.get("access-control-allow-methods")).toContain("POST");
    const allowed = response.headers.get("access-control-allow-headers")!.toLowerCase();
    for (const header of ["authorization", "content-type", "x-publishable-key"]) expect(allowed).toContain(header);
  });

  it("answers an omit-credentials bearer request from the app's origin with CORS headers", async () => {
    const appSession = await h.createSession(user.id, { appId: app.id });
    const response = await pub("/sessions", appSession.token, { headers: { "x-publishable-key": app.publishableKey } });

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe(WEB);
  });

  describe("hosted mount", () => {
    const hosted = (path: string, init: RequestInit = {}) =>
      h.fetch(`https://${app.authSlug}.auth.115jon.site${path}`, init);

    it("serves the whole account to the subdomain's Kova session cookie", async () => {
      const session = await h.createSession(user.id);
      const appSession = await h.createSession(user.id, { appId: app.id });
      const foreign = await h.createSession(user.id, { appId: otherApp.id });
      await h.createSession(other.id);

      const response = await hosted("/api/account/sessions", { headers: { cookie: session.cookie } });

      expect(response.status).toBe(200);
      const { sessions } = (await response.json()) as { sessions: AccountSession[] };
      expect(sessions.map((s) => s.id).sort()).toEqual([session.id, appSession.id, foreign.id].sort());
      expect(sessions.find((s) => s.id === session.id)).toMatchObject({ current: true, appName: null });
      expect((await hosted("/api/account/sessions")).status).toBe(401);

      const revoked = await hosted("/api/account/sessions/revoke", {
        method: "POST",
        headers: { cookie: session.cookie, "content-type": "application/json" },
        body: JSON.stringify({ sessionId: foreign.id }),
      });
      expect(revoked.status).toBe(200);
      expect(sessionIds(user.id)).toEqual([session.id, appSession.id].sort());
    });

    it("scopes this app's session (the cookie /oauth-complete mints, or its token) to this app's sessions", async () => {
      const platform = await h.createSession(user.id);
      const appSession = await h.createSession(user.id, { appId: app.id });
      const phone = await h.createSession(user.id, { appId: app.id });
      const foreign = await h.createSession(user.id, { appId: otherApp.id });
      const json = { "content-type": "application/json" };
      const asApp = [
        { cookie: appSession.cookie, ...json },
        { authorization: `Bearer ${appSession.token}`, ...json },
        // Better Auth reads the first copy, the cookie parser the last.
        { cookie: `${appSession.cookie}; ${platform.cookie}`, ...json },
      ];

      for (const headers of asApp) {
        const listed = await hosted("/api/account/sessions", { headers });
        expect(listed.status).toBe(200);
        const { sessions } = (await listed.json()) as { sessions: AccountSession[] };
        expect(sessions.map((s) => s.id).sort()).toEqual([appSession.id, phone.id].sort());
        for (const sessionId of [platform.id, foreign.id]) {
          const revoke = await hosted("/api/account/sessions/revoke", { method: "POST", headers, body: JSON.stringify({ sessionId }) });
          expect(revoke.status).toBe(404);
        }
      }
      expect(sessionIds(user.id)).toEqual([platform.id, appSession.id, phone.id, foreign.id].sort());

      const others = await hosted("/api/account/sessions/revoke-others", { method: "POST", headers: asApp[0] });
      expect(await others.json()).toEqual({ ok: true, revoked: 1 });
      expect(sessionIds(user.id)).toEqual([platform.id, appSession.id, foreign.id].sort());
    });

    it("refuses another app's token and any cross-site origin, the app's own included", async () => {
      const platform = await h.createSession(user.id);
      const foreign = await h.createSession(user.id, { appId: otherApp.id });
      const before = sessionIds(user.id);

      expect((await hosted("/api/account/sessions", { headers: { authorization: `Bearer ${foreign.token}` } })).status).toBe(401);
      expect((await hosted("/api/account/sessions/revoke-others", { method: "POST", headers: { authorization: `Bearer ${foreign.token}` } })).status).toBe(401);
      for (const origin of [WEB, "https://evil.example"]) {
        const headers = { cookie: platform.cookie, origin, "content-type": "application/json" };
        expect((await hosted("/api/account/sessions", { headers })).status).toBe(403);
        expect((await hosted("/api/account/activity", { headers })).status).toBe(403);
        expect((await hosted("/api/account/sessions/revoke-others", { method: "POST", headers })).status).toBe(403);
      }
      const sameOrigin = await hosted("/api/account/sessions", {
        headers: { cookie: platform.cookie, origin: `https://${app.authSlug}.auth.115jon.site` },
      });
      expect(sameOrigin.status).toBe(200);
      expect(sessionIds(user.id)).toEqual(before);
    });

    it("/account sends a signed-out visitor to sign in and back", async () => {
      const response = await hosted("/account", { redirect: "manual" });

      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe("/sign-in?device_return=%2Faccount");
      const signIn = await hosted("/sign-in?device_return=%2Faccount");
      expect(signIn.status).toBe(200);
      expect(await signIn.text()).toContain('"returnPath":"/account"');
    });

    it("/account renders the hosted shell in account mode with the user", async () => {
      h.sqlite.prepare("UPDATE application SET home_url = 'https://meet.example/home' WHERE id = ?").run(app.id);
      const session = await h.createSession(user.id);

      const response = await hosted("/account", { headers: { cookie: session.cookie } });

      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).toContain('"page":"account"');
      expect(html).toContain("<title>Account — Ralph Meet</title>");
      expect(html).toContain("load your account");
      expect(html).toContain('"accountApiBase":"/api/account"');
      expect(html).toContain('"email":"ada@example.com"');
      expect(html).toContain('"homeUrl":"https://meet.example/home"');
      expect(html).not.toContain('"homeUrl":"/account"');
    });
  });
});
