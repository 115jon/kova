/**
 * An app turns a visitor's Kova session into its own only with the user's
 * consent (lib/app-consent), given once on Kova's /consent page or by signing
 * in to the app on purpose. First-party apps skip it. Through the real worker.
 */
import { hashPassword } from "better-auth/crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { isConsentReturnAllowed } from "../lib/app-consent";
import { getApplicationById } from "../applications";
import { createHarness, type Harness, TEST_AUTH_URL, TEST_SECRET } from "../test-support/auth-harness";
import { encodeOAuthCtx } from "./oauth-bounce";

const WEB = "https://notes.example";
const PASSWORD = "Correct-Horse-9-Battery";

describe("app consent", () => {
  let h: Harness;
  let app: ReturnType<Harness["createApp"]>;
  let user: { id: string };
  let browser: { id: string; token: string; cookie: string };

  beforeEach(async () => {
    h = createHarness();
    app = h.createApp({ name: "Notes", allowedOrigins: [WEB], redirectUris: [`${WEB}/callback`], firstParty: false });
    user = h.createUser({ email: "ada@example.com" });
    browser = await h.createSession(user.id);
  });

  const appSessions = () =>
    (h.sqlite.prepare("SELECT COUNT(*) AS n FROM session WHERE app_id = ?").get(app.id) as { n: number }).n;
  const consented = () =>
    !!h.sqlite.prepare("SELECT 1 FROM app_consent WHERE user_id = ? AND app_id = ?").get(user.id, app.id);
  const keyedGetSession = () =>
    h.fetch("/api/auth/get-session", { headers: { cookie: browser.cookie, origin: WEB, "x-publishable-key": app.publishableKey } });
  const mint = () =>
    h.fetch(`/api/pub/apps/${app.publishableKey}/session-token`, { method: "POST", headers: { cookie: browser.cookie, origin: WEB } });
  const consentPage = (method: "GET" | "POST", origin: string | null, body?: unknown, query = "") =>
    h.fetch(`/api/consent/${app.publishableKey}${query}`, {
      method,
      headers: {
        cookie: browser.cookie,
        ...(origin ? { origin } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  describe("without consent", () => {
    it("get-session answers signed out and points at the consent page", async () => {
      const response = await keyedGetSession();
      expect(await response.json()).toBeNull();
      const consentUrl = response.headers.get("kova-consent-required");
      expect(consentUrl).toBe(`${TEST_AUTH_URL}/consent?pk=${app.publishableKey}`);
      expect(response.headers.get("access-control-expose-headers")).toContain("Kova-Consent-Required");
      expect(appSessions()).toBe(0);
    });

    it("session-token refuses with consent_required and the consent page", async () => {
      const response = await mint();
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({
        error: "consent_required",
        consentUrl: `${TEST_AUTH_URL}/consent?pk=${app.publishableKey}`,
      });
      expect(appSessions()).toBe(0);
    });

    const bounceUrl = (extra = "") =>
      `${TEST_AUTH_URL}/api/hosted/oauth-complete?mode=sdk&pk=${app.publishableKey}&redirect_uri=${encodeURIComponent(`${WEB}/callback`)}${extra}`;

    it.each([
      ["already signed in", 10 * 60_000],
      ["just signed in", 0],
    ])("the SDK bounce sends a browser %s to the consent page and back", async (_label, age) => {
      h.sqlite.prepare("UPDATE session SET createdAt = ? WHERE id = ?").run(new Date(Date.now() - age).toISOString(), browser.id);
      const response = await h.fetch(bounceUrl(), { headers: { cookie: browser.cookie }, redirect: "manual" });
      expect(response.status).toBe(302);
      const location = new URL(response.headers.get("location")!);
      expect(location.origin + location.pathname).toBe(`${TEST_AUTH_URL}/consent`);
      expect(location.searchParams.get("pk")).toBe(app.publishableKey);
      expect(location.searchParams.get("return_to")).toBe(bounceUrl());
      expect(appSessions()).toBe(0);
      expect(consented()).toBe(false);
    });

    it("the SDK bounce reports a declined consent to the app instead of asking again", async () => {
      const response = await h.fetch(bounceUrl("&state=s1&kova_consent=denied"), { headers: { cookie: browser.cookie }, redirect: "manual" });
      expect(response.status).toBe(302);
      const location = new URL(response.headers.get("location")!);
      expect(location.origin + location.pathname).toBe(`${WEB}/callback`);
      expect(location.searchParams.get("kova_auth_error")).toBe("CONSENT_DENIED");
      expect(location.searchParams.get("state")).toBe("s1");
      expect(appSessions()).toBe(0);
    });

    it("the SDK bounce hands over the session once the user allowed the app", async () => {
      h.sqlite.prepare("INSERT INTO app_consent (user_id, app_id, created_at) VALUES (?, ?, ?)").run(user.id, app.id, Date.now());
      const response = await h.fetch(bounceUrl(), { headers: { cookie: browser.cookie }, redirect: "manual" });
      expect(response.status).toBe(302);
      const location = new URL(response.headers.get("location")!);
      expect(location.origin + location.pathname).toBe(`${WEB}/callback`);
      expect(location.searchParams.get("kova_auth_code")).toMatch(/^xfr_/);
      expect(appSessions()).toBe(1);
    });

    it("the hosted bounce asks too, and granting nothing on the way", async () => {
      const oauthCtx = await encodeOAuthCtx({ slug: app.authSlug!, appId: app.id, redirect_uri: "", state: "" }, TEST_SECRET);
      const bounce = `${TEST_AUTH_URL}/api/hosted/oauth-complete?ctx=${encodeURIComponent(oauthCtx)}`;
      const response = await h.fetch(bounce, { headers: { cookie: browser.cookie }, redirect: "manual" });
      expect(response.status).toBe(302);
      const location = new URL(response.headers.get("location")!);
      expect(location.origin + location.pathname).toBe(`${TEST_AUTH_URL}/consent`);
      expect(location.searchParams.get("return_to")).toBe(bounce);
      expect(consented()).toBe(false);
      expect(appSessions()).toBe(0);

      const declined = await h.fetch(`${bounce}&kova_consent=denied`, { headers: { cookie: browser.cookie }, redirect: "manual" });
      expect(declined.status).toBe(403);
      expect(consented()).toBe(false);
    });

    it("/me does not tell the app who the visitor is", async () => {
      const response = await h.fetch(`/api/pub/apps/${app.publishableKey}/me`, { method: "POST", headers: { cookie: browser.cookie, origin: WEB } });
      expect(await response.json()).toMatchObject({ ok: false, reason: "consent_required" });
      expect(h.sqlite.prepare("SELECT 1 FROM app_user WHERE app_id = ? AND user_id = ?").get(app.id, user.id)).toBeUndefined();
    });
  });

  describe("the consent page", () => {
    it("shows the app and the signed-in user", async () => {
      const response = await consentPage("GET", TEST_AUTH_URL, undefined, `?return_to=${encodeURIComponent(`${WEB}/notes`)}`);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        app: { name: "Notes" },
        user: { email: "ada@example.com" },
        consented: false,
      });
    });

    it("refuses to send the browser anywhere the app does not own", async () => {
      const get = await consentPage("GET", TEST_AUTH_URL, undefined, `?return_to=${encodeURIComponent("https://evil.example/x")}`);
      expect(get.status).toBe(400);
      const post = await consentPage("POST", TEST_AUTH_URL, { return_to: "https://evil.example/x" });
      expect(post.status).toBe(400);
      expect(consented()).toBe(false);
    });

    it("records consent from Kova's own page, after which the app gets its session", async () => {
      const response = await consentPage("POST", TEST_AUTH_URL, { return_to: `${WEB}/notes` });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true, redirect: `${WEB}/notes` });
      expect(consented()).toBe(true);
      const audit = h.sqlite.prepare("SELECT action, appId FROM audit_log WHERE action = 'app.consentGranted'").get() as { appId: string } | undefined;
      expect(audit?.appId).toBe(app.id);

      const session = (await (await keyedGetSession()).json()) as { session: { app_id: string } };
      expect(session.session.app_id).toBe(app.id);
      expect((await mint()).status).toBe(200);
    });

    it("cannot be given by the app itself", async () => {
      const response = await consentPage("POST", WEB, {});
      expect(response.status).toBe(403);
      expect(consented()).toBe(false);
      expect((await consentPage("POST", null, {})).status).toBe(403);
      expect(consented()).toBe(false);
    });

    it("cannot be given with an app session", async () => {
      const appSession = await h.createSession(user.id, { appId: app.id });
      const response = await h.fetch(`/api/consent/${app.publishableKey}`, {
        method: "POST",
        headers: { authorization: `Bearer ${appSession.token}`, origin: TEST_AUTH_URL, "content-type": "application/json" },
        body: "{}",
      });
      expect(response.status).toBe(403);
      expect(consented()).toBe(false);
    });
  });

  it("an explicit sign-in through the app's own form is consent", async () => {
    const now = new Date().toISOString();
    h.sqlite.prepare("INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt) VALUES (?, ?, 'credential', ?, ?, ?, ?)")
      .run(`acc_${user.id}`, user.id, user.id, await hashPassword(PASSWORD), now, now);
    const response = await h.fetch("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: WEB, "x-publishable-key": app.publishableKey },
      body: JSON.stringify({ email: "ada@example.com", password: PASSWORD }),
    });
    expect(response.status).toBe(200);
    expect(consented()).toBe(true);
  });

  it("first-party apps need no consent", async () => {
    const yap = h.createApp({ name: "Yap", allowedOrigins: ["https://yap.example"] });
    const response = await h.fetch(`/api/pub/apps/${yap.publishableKey}/session-token`, {
      method: "POST",
      headers: { cookie: browser.cookie, origin: "https://yap.example" },
    });
    expect(response.status).toBe(200);
    expect((await getApplicationById(h.db, yap.id))?.first_party).toBe(true);
  });

  it("only a platform admin can mark an app first-party", async () => {
    const member = await h.createSession(user.id);
    const refused = await h.fetch(`/api/admin/apps/${app.id}`, {
      method: "PATCH",
      headers: { cookie: member.cookie, origin: TEST_AUTH_URL, "content-type": "application/json" },
      body: JSON.stringify({ first_party: true }),
    });
    expect(refused.status).toBe(403);
    expect((await getApplicationById(h.db, app.id))?.first_party).toBe(false);

    const admin = h.createUser({ email: "root@example.com", role: "admin" });
    const adminBrowser = await h.createSession(admin.id);
    const allowed = await h.fetch(`/api/admin/apps/${app.id}`, {
      method: "PATCH",
      headers: { cookie: adminBrowser.cookie, origin: TEST_AUTH_URL, "content-type": "application/json" },
      body: JSON.stringify({ first_party: true }),
    });
    expect(allowed.status).toBe(200);
    expect((await getApplicationById(h.db, app.id))?.first_party).toBe(true);
  });
});

describe("removing a member", () => {
  it("withdraws their consent for the app", async () => {
    const h = createHarness();
    const app = h.createApp({ allowedOrigins: [WEB], firstParty: false });
    const user = h.createUser();
    h.sqlite.prepare("INSERT INTO app_consent (user_id, app_id, created_at) VALUES (?, ?, ?)").run(user.id, app.id, Date.now());
    const admin = h.createUser({ email: "root@example.com", role: "admin" });
    const adminBrowser = await h.createSession(admin.id);
    const response = await h.fetch(`/api/admin/apps/${app.id}/users/${user.id}`, {
      method: "DELETE",
      headers: { cookie: adminBrowser.cookie, origin: TEST_AUTH_URL },
    });
    expect(response.status).toBe(200);
    expect(h.sqlite.prepare("SELECT 1 FROM app_consent WHERE user_id = ?").get(user.id)).toBeUndefined();
  });
});

describe("consent backfill (migration 0033)", () => {
  it("keeps users who already hold an app session from being asked", async () => {
    const h = createHarness({
      beforeMigration: {
        "0033_app_consent.sql": (sqlite) => {
          const now = new Date().toISOString();
          sqlite.prepare(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u_old', 'Old', 'old@example.com', 1, ?, ?)`).run(now, now);
          sqlite.prepare(`INSERT INTO application (id, name, publishable_key, secret_key_hash) VALUES ('app_old', 'Old', 'pk_dev_old', 'x')`).run();
          sqlite.prepare(`INSERT INTO session (id, userId, token, expiresAt, createdAt, updatedAt, app_id) VALUES ('s_old', 'u_old', 't_old', ?, ?, ?, 'app_old')`).run(now, now, now);
        },
      },
    });
    expect(h.sqlite.prepare("SELECT user_id, app_id FROM app_consent").all()).toEqual([{ user_id: "u_old", app_id: "app_old" }]);
    expect(h.sqlite.prepare("SELECT first_party FROM application WHERE id = 'app_old'").get()).toEqual({ first_party: 0 });
  });
});

describe("isConsentReturnAllowed", () => {
  const h = createHarness();
  const created = h.createApp({ allowedOrigins: [WEB], redirectUris: ["notes://auth"], firstParty: false });

  it("allows the app's own pages, its redirect URIs and the SDK bounce for its key", async () => {
    const app = (await getApplicationById(h.db, created.id))!;
    expect(isConsentReturnAllowed(app, `${WEB}/any/page?x=1`, TEST_AUTH_URL)).toBe(true);
    expect(isConsentReturnAllowed(app, "notes://auth", TEST_AUTH_URL)).toBe(true);
    expect(isConsentReturnAllowed(app, `${TEST_AUTH_URL}/api/hosted/oauth-complete?mode=sdk&pk=${app.publishable_key}&redirect_uri=x`, TEST_AUTH_URL)).toBe(true);
    expect(isConsentReturnAllowed(app, `${TEST_AUTH_URL}/api/hosted/oauth-complete?ctx=signed`, TEST_AUTH_URL)).toBe(true);

    expect(isConsentReturnAllowed(app, `${TEST_AUTH_URL}/api/hosted/oauth-complete?mode=sdk&pk=pk_other`, TEST_AUTH_URL)).toBe(false);
    expect(isConsentReturnAllowed(app, `${TEST_AUTH_URL}/settings`, TEST_AUTH_URL)).toBe(false);
    expect(isConsentReturnAllowed(app, "https://evil.example/", TEST_AUTH_URL)).toBe(false);
    expect(isConsentReturnAllowed(app, "javascript:alert(1)", TEST_AUTH_URL)).toBe(false);
    expect(isConsentReturnAllowed(app, "not a url", TEST_AUTH_URL)).toBe(false);
  });
});
