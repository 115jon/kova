import { describe, expect, it, vi } from "vitest";
import type { Application } from "../applications";

// The first dynamic import in a test can take seconds while the full suite
// runs in parallel; the default 5s timeout made these flaky under load.
vi.setConfig({ testTimeout: 20_000 });

const session = {
  user: { id: "user_1" },
  session: { id: "sess_cookie", token: "cookie_tok" },
};

const getSession = vi.fn(async () => session);
const insertAppScopedSession = vi.fn(async (_db: unknown, _input: unknown) => undefined);
const sessionMayActForApp = vi.fn(async (_db: unknown, _sessionId: unknown, _appId: unknown) => true);
const createAuthTicket = vi.fn(async (_kv: unknown, _payload: unknown) => "ticket_https");
const createSessionTransferCode = vi.fn(async (
  _kv: unknown,
  _token: unknown,
  _pk: unknown,
  _origin: unknown,
) => "xfr_native");

vi.mock("../auth", () => ({
  createAuth: () => ({ api: { getSession }, handler: async () => new Response("proxied") }),
}));

vi.mock("../lib/app-session", () => ({
  APP_SESSION_TTL_MS: 1,
  insertAppScopedSession: (db: unknown, input: unknown) => insertAppScopedSession(db, input),
  sessionMayActForApp: (db: unknown, sessionId: unknown, appId: unknown) => sessionMayActForApp(db, sessionId, appId),
}));

vi.mock("../lib/auth-ticket", () => ({
  createAuthTicket: (kv: unknown, payload: unknown) => createAuthTicket(kv, payload),
  createSessionTransferCode: (
    kv: unknown,
    token: unknown,
    pk: unknown,
    origin: unknown,
  ) => createSessionTransferCode(kv, token, pk, origin),
  exchangeAuthTicket: vi.fn(),
}));

vi.mock("better-auth", () => ({
  generateId: (size?: number) => (size === 32 ? "app_session_token" : "app_session_id"),
}));

function app(redirectUris: string[]): Application {
  return {
    id: "app_mira",
    name: "Mira",
    environment: "production",
    publishable_key: "pk_live_mira",
    allowed_origins: [],
    redirect_uris: redirectUris,
    createdBy: "user_1",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    display_name: null,
    logo_url: null,
    favicon_url: null,
    primary_color: "#3b82f6",
    background_color: "#0f172a",
    theme: "dark",
    home_url: null,
    terms_url: null,
    privacy_url: null,
    hide_branding: false,
    from_name: null,
    from_email: null,
    support_email: null,
    smtp_host: null,
    smtp_port: 587,
    smtp_user: null,
    smtp_secure: false,
    stripe_customer_id: null,
    stripe_subscription_id: null,
    plan: "free",
    plan_expires_at: null,
    suspended_at: null,
    auth_slug: "mira",
    custom_domain: null,
    legacy_publishable_key: null,
    device_verification_uri: null, sign_in_alerts: true, first_party: false,
  };
}

function request(redirectUri: string, state: string, origin?: string): Request {
  return new Request("https://mira.auth.115jon.com/api/hosted/create-ticket", {
    method: "POST",
    headers: {
      host: "mira.auth.115jon.com",
      "content-type": "application/json",
      ...(origin ? { origin } : {}),
    },
    body: JSON.stringify({ redirect_uri: redirectUri, state }),
  });
}

async function postTicket(redirectUri: string, origin?: string) {
  const { hostedAuthRouter } = await import("./hosted-auth");
  const env = {
    __hostedApp: { app: app([redirectUri]) },
    DB: {},
    KV: {},
    BETTER_AUTH_SECRET: "test-secret",
    AUTH_URL: "https://auth.115jon.com",
  };
  return hostedAuthRouter.request(
    request(redirectUri, "app-nonce", origin),
    {},
    env as never,
  );
}

describe("hosted password create-ticket", () => {
  it("mints an xfr_ code for a custom-scheme redirect and keeps the app state", async () => {
    createSessionTransferCode.mockClear();
    createAuthTicket.mockClear();
    insertAppScopedSession.mockClear();

    const response = await postTicket("mira://auth");
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      code: "xfr_native",
      kova_auth_code: "xfr_native",
      state: "app-nonce",
    });
    expect(createAuthTicket).not.toHaveBeenCalled();
    expect(insertAppScopedSession).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        userId: "user_1",
        token: "app_session_token",
        appId: "app_mira",
        // The native client holds the token, not the hosted page's browser.
        parentSessionId: null,
      }),
    );
    expect(createSessionTransferCode).toHaveBeenCalledWith(
      {},
      "app_session_token",
      "pk_live_mira",
      "null",
    );
  });

  it("refuses a session minted for another app", async () => {
    createAuthTicket.mockClear();
    insertAppScopedSession.mockClear();
    sessionMayActForApp.mockResolvedValueOnce(false);

    const response = await postTicket("https://app.example.com/callback");
    expect(response.status).toBe(401);
    expect(sessionMayActForApp).toHaveBeenLastCalledWith({}, "sess_cookie", "app_mira");
    expect(insertAppScopedSession).not.toHaveBeenCalled();
    expect(createAuthTicket).not.toHaveBeenCalled();
  });

  it("keeps an https redirect on the hosted ticket hop", async () => {
    createSessionTransferCode.mockClear();
    createAuthTicket.mockClear();

    const response = await postTicket("https://app.example.com/callback");
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      code: "ticket_https",
      state: "app-nonce",
    });
    expect(createSessionTransferCode).not.toHaveBeenCalled();
    expect(createAuthTicket).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        userId: "user_1",
        sessionId: "sess_cookie",
        appId: "app_mira",
        redirectUri: "https://app.example.com/callback",
      }),
    );
  });
});

describe("hosted create-ticket origin", () => {
  const redirect = "https://app.example.com/callback";

  it.each([
    "https://mira.auth.115jon.com",
    "https://auth.115jon.com",
  ])("accepts the hosted page itself and the auth server (%s)", async (origin) => {
    expect((await postTicket(redirect, origin)).status).toBe(200);
  });

  it("refuses another app's origin before reading any session", async () => {
    getSession.mockClear();
    createAuthTicket.mockClear();

    const response = await postTicket(redirect, "https://other-app.example");
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ error: "origin_not_allowed" });
    expect(getSession).not.toHaveBeenCalled();
    expect(createAuthTicket).not.toHaveBeenCalled();
  });
});

describe("hosted Better Auth proxy", () => {
  // Every session on this host is app-scoped, so platform endpoints stay shut.
  async function proxy(path: string) {
    const { hostedAuthRouter } = await import("./hosted-auth");
    const db = { prepare: () => ({ bind: () => ({ first: async () => ({ scoped: 1 }) }) }) };
    const env = {
      __hostedApp: { app: app(["mira://auth"]) },
      DB: db,
      KV: {},
      BETTER_AUTH_SECRET: "test-secret",
      AUTH_URL: "https://auth.115jon.com",
    };
    return hostedAuthRouter.request(
      new Request(`https://mira.auth.115jon.com${path}`, {
        headers: { host: "mira.auth.115jon.com", cookie: "__Secure-better-auth.session_token=app-token.sig" },
      }),
      {},
      env as never,
    );
  }

  it("refuses platform endpoints for the app session cookie", async () => {
    const response = await proxy("/api/auth/admin/list-users");
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ error: "platform_session_required" });
  });

  it("still proxies what the hosted pages use", async () => {
    expect(await (await proxy("/api/auth/get-session")).text()).toBe("proxied");
    expect(await (await proxy("/api/auth/sign-out")).text()).toBe("proxied");
  });
});

describe("hosted per-app sign-in alias", () => {
  async function get(path: string) {
    const { hostedAuthRouter } = await import("./hosted-auth");
    const env = {
      __hostedApp: { app: app(["mira://auth", "https://app.example.com/callback"]) },
      DB: {},
      KV: {},
      BETTER_AUTH_SECRET: "test-secret",
      AUTH_URL: "https://auth.115jon.com",
    };
    return hostedAuthRouter.request(
      new Request(`https://mira.auth.115jon.com${path}`, { headers: { host: "mira.auth.115jon.com" } }),
      {},
      env as never,
    );
  }

  it("forwards to the app's branded sign-in page with the redirect and state", async () => {
    const res = await get(`/sign-in?redirect_uri=${encodeURIComponent("mira://auth")}&state=app-nonce`);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(
      "https://auth.115jon.com/sign-in?pk=pk_live_mira&redirect_url=mira%3A%2F%2Fauth&state=app-nonce",
    );
  });

  it("accepts redirect_url, and sends /sign-up to the sign-up page", async () => {
    const res = await get(`/?redirect_url=${encodeURIComponent("https://app.example.com/callback")}`);
    expect(res.headers.get("location")).toBe(
      "https://auth.115jon.com/sign-in?pk=pk_live_mira&redirect_url=https%3A%2F%2Fapp.example.com%2Fcallback",
    );
    expect((await get("/sign-up")).headers.get("location")).toBe(
      "https://auth.115jon.com/sign-up?pk=pk_live_mira",
    );
  });

  it("refuses unregistered redirects before leaving the alias", async () => {
    expect((await get(`/sign-in?redirect_uri=${encodeURIComponent("mira://evil")}`)).status).toBe(403);
    expect((await get(`/sign-in?redirect_url=${encodeURIComponent("https://evil.example/auth")}`)).status).toBe(403);
  });
});
