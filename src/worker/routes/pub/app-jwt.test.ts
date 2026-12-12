/**
 * App access JWTs (lib/app-jwt, docs/app-jwt.md): the exchange, the claims an
 * app verifies locally against /api/auth/jwks, and the session.revoked webhook
 * that names the session so the app can deny-list its JWTs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_JWT_TTL_SECONDS } from "../../lib/app-jwt";
import { joinApp, noteUserBeingDeleted, userDeleted, userEvent, userSignedUp } from "../../lib/user-events";
import { createHarness, TEST_AUTH_URL, verifyRs256, type Harness } from "../../test-support/auth-harness";

const ORIGIN = "https://meet.example";
const HOOK_URL = "https://hooks.example/kova";
const APP_HOOK_URL = "https://hooks.example/app";
const STAR_HOOK_URL = "https://hooks.example/star";

type Delivery = { url: string; event: string; data: { reason?: string; sessions?: Array<{ sid: string; userId: string; appId: string | null }> } & Record<string, unknown> };

let h: Harness;
let user: { id: string };
let app: { id: string; publishableKey: string };
let hooks: Delivery[];

beforeEach(() => {
  h = createHarness();
  user = h.createUser({ name: "Ada Lovelace", email: "ada@example.com", image: "https://cdn.example/ada.png" });
  app = h.createApp({ allowedOrigins: [ORIGIN] });
  h.sqlite.prepare(
    "INSERT INTO webhook_endpoint (id, userId, orgId, url, secret, events, enabled, createdAt) VALUES ('wh_1', ?, NULL, ?, 'whsec', ?, 1, ?)",
  ).run(user.id, HOOK_URL, JSON.stringify(["session.revoked", "user.deleted"]), Date.now());
  hooks = [];
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith("https://hooks.example/")) return realFetch(input, init);
    hooks.push({ url, ...(JSON.parse(String(init?.body)) as Omit<Delivery, "url">) });
    return new Response("ok");
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function addEndpoint(id: string, url: string, events: string[], appId: string | null) {
  h.sqlite.prepare(
    "INSERT INTO webhook_endpoint (id, userId, orgId, app_id, url, secret, events, enabled, createdAt) VALUES (?, ?, NULL, ?, ?, 'whsec', ?, 1, ?)",
  ).run(id, user.id, appId, url, JSON.stringify(events), Date.now());
}

const revokedAt = (url: string) => hooks.filter((hook) => hook.url === url && hook.event === "session.revoked");
const sids = (hook: Delivery | undefined) => (hook?.data.sessions ?? []).map((session) => session.sid).sort();

function exchange(token: string | null, init: { origin?: string; pk?: string } = {}) {
  const headers: Record<string, string> = {};
  if (token) headers["authorization"] = `Bearer ${token}`;
  if (init.origin) headers["origin"] = init.origin;
  return h.fetch(`/api/pub/apps/${init.pk ?? app.publishableKey}/token`, { method: "POST", headers });
}

async function jwks() {
  return (await (await h.fetch("/api/auth/jwks")).json()) as { keys: Array<JsonWebKey & { kid?: string }> };
}

describe("POST /api/pub/apps/:pk/token", () => {
  it("trades an app session token for a JWT the app verifies with Kova's JWKS", async () => {
    const session = await h.createSession(user.id, { appId: app.id });
    const response = await exchange(session.token);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as { token: string; token_type: string; expires_in: number; expires_at: number };
    expect(body).toMatchObject({ token_type: "Bearer", expires_in: APP_JWT_TTL_SECONDS });

    const { header, payload } = await verifyRs256(body.token, await jwks());
    expect(header.alg).toBe("RS256");
    expect(payload).toMatchObject({
      iss: `${TEST_AUTH_URL}/api/auth`,
      sub: user.id,
      sid: session.id,
      aud: [app.id, app.publishableKey],
      client_id: app.id,
      token_use: "app_access",
      name: "Ada Lovelace",
      email: "ada@example.com",
      email_verified: true,
      picture: "https://cdn.example/ada.png",
    });
    expect(Number(payload.exp) - Number(payload.iat)).toBe(APP_JWT_TTL_SECONDS);
    expect(body.expires_at).toBe(payload.exp);
  });

  it.each([
    ["no token", async () => null],
    ["a Kova session token", async () => (await h.createSession(user.id)).token],
    ["another app's session token", async () => (await h.createSession(user.id, { appId: h.createApp().id })).token],
  ])("refuses %s", async (_label, token) => {
    const response = await exchange(await token());
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: "invalid_token" });
  });

  it("refuses an origin the app does not list", async () => {
    const session = await h.createSession(user.id, { appId: app.id });
    expect((await exchange(session.token, { origin: "https://evil.example" })).status).toBe(403);
    expect((await exchange(session.token, { origin: ORIGIN })).status).toBe(200);
  });

  it("refuses a suspended app", async () => {
    const suspended = h.createApp({ suspended: true });
    const session = await h.createSession(user.id, { appId: suspended.id });
    expect((await exchange(session.token, { pk: suspended.publishableKey })).status).toBe(403);
  });

  it("stops minting the moment the session is gone, whatever get-session cached", async () => {
    const session = await h.createSession(user.id, { appId: app.id });
    const headers = { authorization: `Bearer ${session.token}`, "x-publishable-key": app.publishableKey };
    expect(await (await h.fetch("/api/auth/get-session", { headers })).json()).not.toBeNull();
    // Deleted behind Kova's back (another isolate's revoke).
    h.sqlite.prepare("DELETE FROM session WHERE id = ?").run(session.id);
    expect((await exchange(session.token)).status).toBe(401);
  });

  it("slides the session's expiry like get-session, for apps that only exchange", async () => {
    const session = await h.createSession(user.id, { appId: app.id });
    const stale = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();
    const soon = new Date(Date.now() + 3600 * 1000).toISOString();
    h.sqlite.prepare("UPDATE session SET updatedAt = ?, expiresAt = ? WHERE id = ?").run(stale, soon, session.id);
    expect((await exchange(session.token)).status).toBe(200);
    await h.settle();
    const row = h.sqlite.prepare("SELECT expiresAt FROM session WHERE id = ?").get(session.id) as { expiresAt: string };
    expect(Date.parse(row.expiresAt)).toBeGreaterThan(Date.parse(soon));
  });

  it("rate-limits one session's exchanges", async () => {
    const session = await h.createSession(user.id, { appId: app.id });
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) statuses.push((await exchange(session.token)).status);
    expect(statuses.slice(0, 30).every((status) => status === 200)).toBe(true);
    const limited = await exchange(session.token);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();
  });
});

describe("session.revoked webhook", () => {
  it("names the app session when the app signs it out", async () => {
    const session = await h.createSession(user.id, { appId: app.id });
    const response = await h.fetch("/api/auth/sign-out", {
      method: "POST",
      headers: { authorization: `Bearer ${session.token}`, "x-publishable-key": app.publishableKey, origin: ORIGIN, "content-type": "application/json" },
      body: "{}",
    });
    expect(response.status).toBe(200);
    await h.settle();
    expect(hooks).toContainEqual(expect.objectContaining({
      event: "session.revoked",
      data: expect.objectContaining({ reason: "signed_out", sessions: [{ sid: session.id, userId: user.id, appId: app.id }] }),
    }));
  });

  it("names a Kova session ended through Better Auth", async () => {
    const session = await h.createSession(user.id);
    const response = await h.fetch("/api/auth/sign-out", {
      method: "POST",
      headers: { cookie: session.cookie, origin: TEST_AUTH_URL, "content-type": "application/json" },
      body: "{}",
    });
    expect(response.status).toBe(200);
    await h.settle();
    expect(hooks).toContainEqual(expect.objectContaining({
      event: "session.revoked",
      data: expect.objectContaining({ reason: "signed_out", sessions: [{ sid: session.id, userId: user.id, appId: null }] }),
    }));
  });

  it("sends each app only its own sessions, and a bulk revoke as one delivery", async () => {
    addEndpoint("wh_app", APP_HOOK_URL, ["*"], app.id);
    addEndpoint("wh_star", STAR_HOOK_URL, ["*"], null);
    const kova = await h.createSession(user.id);
    const mine = await h.createSession(user.id, { appId: app.id });
    const theirs = await h.createSession(user.id, { appId: h.createApp().id });

    const response = await h.fetch("/api/auth/revoke-sessions", {
      method: "POST",
      headers: { cookie: kova.cookie, origin: TEST_AUTH_URL, "content-type": "application/json" },
      body: "{}",
    });
    expect(response.status).toBe(200);
    await h.settle();

    // Platform endpoint that names the event: every session, in one delivery.
    expect(revokedAt(HOOK_URL)).toHaveLength(1);
    expect(sids(revokedAt(HOOK_URL)[0])).toEqual([kova.id, mine.id, theirs.id].sort());
    // The app's endpoint: its own session only.
    expect(revokedAt(APP_HOOK_URL)).toHaveLength(1);
    expect(revokedAt(APP_HOOK_URL)[0]!.data.sessions).toEqual([{ sid: mine.id, userId: user.id, appId: app.id }]);
    // "*" on a platform endpoint does not cover session.revoked.
    expect(revokedAt(STAR_HOOK_URL)).toEqual([]);
  });

  it("fires for Better Auth's revoke-other-sessions and drops get-session's cached read", async () => {
    const kova = await h.createSession(user.id);
    const appSession = await h.createSession(user.id, { appId: app.id });
    const bearer = { authorization: `Bearer ${appSession.token}`, "x-publishable-key": app.publishableKey };
    expect(await (await h.fetch("/api/auth/get-session", { headers: bearer })).json()).not.toBeNull();

    const response = await h.fetch("/api/auth/revoke-other-sessions", {
      method: "POST",
      headers: { cookie: kova.cookie, origin: TEST_AUTH_URL, "content-type": "application/json" },
      body: "{}",
    });
    expect(response.status).toBe(200);
    await h.settle();

    expect(h.sqlite.prepare("SELECT id FROM session WHERE id = ?").get(appSession.id)).toBeUndefined();
    expect(revokedAt(HOOK_URL)).toHaveLength(1);
    expect(revokedAt(HOOK_URL)[0]!.data).toMatchObject({ reason: "revoked", sessions: [{ sid: appSession.id, userId: user.id, appId: app.id }] });
    // Same isolate: the 30 s cache must not vouch for the deleted session.
    expect(await (await h.fetch("/api/auth/get-session", { headers: bearer })).json()).toBeNull();
  });
});

describe("user.updated webhook", () => {
  const PROFILE_HOOK_URL = "https://hooks.example/profile";
  const updatesAt = () => hooks.filter((hook) => hook.url === PROFILE_HOOK_URL && hook.event === "user.updated");

  it("sends the profile snapshot when Better Auth updates the user", async () => {
    addEndpoint("wh_profile", PROFILE_HOOK_URL, ["user.updated"], app.id);
    await h.createSession(user.id, { appId: app.id }); // the user belongs to the app
    const session = await h.createSession(user.id);
    const response = await h.fetch("/api/auth/update-user", {
      method: "POST",
      headers: { cookie: session.cookie, origin: TEST_AUTH_URL, "content-type": "application/json" },
      body: JSON.stringify({ name: "Ada King" }),
    });
    expect(response.status).toBe(200);
    await h.settle();
    const data = updatesAt().at(-1)?.data;
    expect(data).toMatchObject({ userId: user.id, name: "Ada King", image: "https://cdn.example/ada.png", emailVerified: true });
    expect(Object.keys(data ?? {}).sort()).toEqual(["emailVerified", "image", "name", "userId", "username"]);
  });

  it("sends image: null when the avatar is removed", async () => {
    addEndpoint("wh_profile", PROFILE_HOOK_URL, ["user.updated"], app.id);
    await h.createSession(user.id, { appId: app.id });
    const session = await h.createSession(user.id);
    const response = await h.fetch("/api/user/avatar", { method: "DELETE", headers: { cookie: session.cookie, origin: TEST_AUTH_URL } });
    expect(response.status).toBe(200);
    await h.settle();
    const data = updatesAt().at(-1)?.data;
    expect(data).toMatchObject({ userId: user.id, name: "Ada Lovelace" });
    expect(data).toHaveProperty("image", null);
  });
  it("reaches only the apps the user belongs to, and platform endpoints that name it", async () => {
    const STAR_URL = "https://hooks.example/profile-star";
    const NAMED_URL = "https://hooks.example/profile-named";
    addEndpoint("wh_profile", PROFILE_HOOK_URL, ["*"], app.id);
    addEndpoint("wh_star", STAR_URL, ["*"], null);
    addEndpoint("wh_named", NAMED_URL, ["user.updated"], null);
    const session = await h.createSession(user.id); // a Kova session only: not in the app
    const response = await h.fetch("/api/user/avatar", { method: "DELETE", headers: { cookie: session.cookie, origin: TEST_AUTH_URL } });
    expect(response.status).toBe(200);
    await h.settle();
    expect(hooks.filter((hook) => hook.url === PROFILE_HOOK_URL)).toEqual([]);
    expect(hooks.filter((hook) => hook.url === STAR_URL)).toEqual([]);
    expect(hooks.filter((hook) => hook.url === NAMED_URL && hook.event === "user.updated")).toHaveLength(1);
  });

  it("sends user.avatarUpdated to the user's apps too", async () => {
    addEndpoint("wh_profile", PROFILE_HOOK_URL, ["user.avatarUpdated"], app.id);
    await h.createSession(user.id, { appId: app.id });
    const session = await h.createSession(user.id);
    const response = await h.fetch("/api/user/avatar", { method: "DELETE", headers: { cookie: session.cookie, origin: TEST_AUTH_URL } });
    expect(response.status).toBe(200);
    await h.settle();
    const sent = hooks.filter((hook) => hook.url === PROFILE_HOOK_URL);
    expect(sent.map((hook) => hook.event)).toEqual(["user.avatarUpdated"]);
    expect(sent[0]?.data).toMatchObject({ userId: user.id, removed: true });
  });

  it("sends user.deleted to the apps the user belonged to before the delete", async () => {
    addEndpoint("wh_profile", PROFILE_HOOK_URL, ["user.deleted"], app.id);
    const other = h.createApp();
    const OTHER_URL = "https://hooks.example/other-app";
    addEndpoint("wh_other", OTHER_URL, ["*"], other.id);
    await h.createSession(user.id, { appId: app.id });
    await noteUserBeingDeleted(h.db, user.id);
    h.sqlite.prepare("DELETE FROM session WHERE userId = ?").run(user.id);
    h.sqlite.prepare('DELETE FROM "user" WHERE id = ?').run(user.id);
    await userDeleted(h.db, user.id);
    await h.settle();
    expect(hooks.filter((hook) => hook.url === PROFILE_HOOK_URL && hook.event === "user.deleted").map((hook) => hook.data)).toEqual([{ userId: user.id }]);
    expect(hooks.filter((hook) => hook.url === OTHER_URL)).toEqual([]);
  });
});

describe("user.signUp webhook", () => {
  const OTHER_URL = "https://hooks.example/other-app";
  const NAMED_URL = "https://hooks.example/signup-named";
  const signUpsAt = (url: string) => hooks.filter((hook) => hook.url === url && hook.event === "user.signUp");

  beforeEach(() => {
    addEndpoint("wh_app", APP_HOOK_URL, ["*"], app.id);
    addEndpoint("wh_other", OTHER_URL, ["user.signUp"], h.createApp().id);
    addEndpoint("wh_star", STAR_HOOK_URL, ["*"], null);
    addEndpoint("wh_named", NAMED_URL, ["user.signUp"], null);
  });

  it("tells an app once, when the user first joins it", async () => {
    expect(await joinApp(h.db, app.id, user.id)).toBe(true);
    expect(await joinApp(h.db, app.id, user.id)).toBe(false);
    await h.settle();
    expect(signUpsAt(APP_HOOK_URL).map((hook) => hook.data)).toEqual([
      { userId: user.id, actorName: "Ada Lovelace", actorEmail: "ada@example.com" },
    ]);
    expect(hooks.filter((hook) => hook.url !== APP_HOOK_URL)).toEqual([]);
  });

  it("sends other per-user events only to the user's apps and to platform endpoints that name them", async () => {
    addEndpoint("wh_named_in", "https://hooks.example/signin-named", ["user.signIn"], null);
    await userEvent(h.db, "user.signIn", user.id, { actorName: "Ada Lovelace" }); // not in any app yet
    await joinApp(h.db, app.id, user.id);
    await userEvent(h.db, "user.passwordSet", user.id, {});
    await h.settle();
    expect(hooks.filter((hook) => hook.event !== "user.signUp").map((hook) => [hook.url, hook.event, hook.data.userId])).toEqual([
      ["https://hooks.example/signin-named", "user.signIn", user.id],
      [APP_HOOK_URL, "user.passwordSet", user.id],
    ]);
  });

  it("tells platform endpoints that name it when the account is created, not '*' or apps", async () => {
    await userSignedUp(h.db, user.id);
    await h.settle();
    expect(signUpsAt(NAMED_URL).map((hook) => hook.data)).toEqual([
      { userId: user.id, actorName: "Ada Lovelace", actorEmail: "ada@example.com" },
    ]);
    expect(hooks.filter((hook) => hook.url !== NAMED_URL)).toEqual([]);
  });
});
