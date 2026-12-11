/**
 * App access JWTs (lib/app-jwt, docs/app-jwt.md): the exchange, the claims an
 * app verifies locally against /api/auth/jwks, and the session.revoked webhook
 * that names the session so the app can deny-list its JWTs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_JWT_TTL_SECONDS } from "../../lib/app-jwt";
import { createHarness, TEST_AUTH_URL, verifyRs256, type Harness } from "../../test-support/auth-harness";

const ORIGIN = "https://meet.example";
const HOOK_URL = "https://hooks.example/kova";

let h: Harness;
let user: { id: string };
let app: { id: string; publishableKey: string };
let hooks: Array<{ event: string; data: Record<string, unknown> }>;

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
    if (url !== HOOK_URL) return realFetch(input, init);
    hooks.push(JSON.parse(String(init?.body)) as { event: string; data: Record<string, unknown> });
    return new Response("ok");
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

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
      data: expect.objectContaining({ userId: user.id, sessions: [{ sid: session.id, appId: app.id }] }),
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
      data: expect.objectContaining({ userId: user.id, reason: "signed_out", sessions: [{ sid: session.id, appId: null }] }),
    }));
  });
});
