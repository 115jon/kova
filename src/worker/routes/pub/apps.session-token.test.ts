/**
 * App sessions are per browser. Runs the real routes and SQL against the real
 * session schema: each "browser" is an auth-domain cookie session row, and
 * getSession resolves whichever one the request's cookie names.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Application } from "../../applications";
import { memoryD1, migrationSql } from "../../test-support/d1";

const HOUR = 60 * 60 * 1000;

const getSession = vi.fn(async (input: { headers: Headers }) => {
  const id = /better-auth.session_token=([\w-]+)/.exec(input.headers.get("cookie") ?? "")?.[1];
  const row = id ? sessions.get(id) : undefined;
  return row ? { user: { id: row.userId }, session: { id, token: `cookie_${id}` } } : null;
});
vi.mock("../../auth", () => ({ createAuth: () => ({ api: { getSession } }), sessionReader: () => ({ api: { getSession } }) }));
vi.mock("../../applications", async (original) => ({
  ...await original<typeof import("../../applications")>(),
  getApplicationByPublishableKey: async (_db: unknown, pk: string) => (pk === "pk_test" ? application : null),
  getApplicationByPublishableKeyCached: async (_db: unknown, pk: string) => (pk === "pk_test" ? application : null),
}));

const application: Application = {
  id: "app_1", name: "Ralph Meet", environment: "production", publishable_key: "pk_test",
  allowed_origins: ["https://meet.example"], redirect_uris: ["https://meet.example/callback"],
  createdBy: "user_1", createdAt: 1, updatedAt: 1, display_name: null, logo_url: null,
  favicon_url: null, primary_color: "#3b82f6", background_color: "#0f172a", theme: "dark",
  home_url: null, terms_url: null, privacy_url: null, hide_branding: false,
  from_name: null, from_email: null, support_email: null, smtp_host: null, smtp_port: 587,
  smtp_user: null, smtp_secure: false, stripe_customer_id: null, stripe_subscription_id: null,
  plan: "free", plan_expires_at: null, suspended_at: null, auth_slug: "meet", custom_domain: null,
  legacy_publishable_key: null, device_verification_uri: null, sign_in_alerts: true, first_party: true,
};

/** The cookie sessions getSession will accept, as its cookie cache would. */
let sessions: Map<string, { userId: string }>;

function seeded() {
  const now = Date.now();
  sessions = new Map();
  const { sqlite, db } = memoryD1((sqlite) => {
    sqlite.exec("CREATE TABLE application (id TEXT PRIMARY KEY)");
    for (const name of ["0000_init.sql", "0003_add_two_factor.sql", "0005_add_organizations.sql", "0007_add_plugins.sql", "0016_session_app_tracking.sql", "0022_user_wallpapers.sql", "0030_session_parent.sql", "0036_session_transfer_code.sql"]) {
      sqlite.exec(migrationSql(name));
    }
    sqlite.exec("INSERT INTO application (id) VALUES ('app_1'), ('app_2')");
    const user = sqlite.prepare("INSERT INTO user (id, name, email, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)");
    user.run("user_1", "Jon", "jon@example.com", now, now);
    user.run("user_2", "Grace", "grace@example.com", now, now);
  });
  /** A browser signed in to the auth domain: Better Auth's integer-ms row. */
  const browser = (id: string, userId = "user_1") => {
    sqlite
      .prepare("INSERT INTO session (id, userId, token, expiresAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, userId, `cookie_${id}`, now + 24 * HOUR, now, now);
    sessions.set(id, { userId });
    return id;
  };
  return { sqlite, env: { AUTH_URL: "https://auth.example", DB: db, KV: {} } as unknown as Env, browser };
}

type Env0 = ReturnType<typeof seeded>;

async function sessionToken({ env }: Env0, browserId: string) {
  const { pubAppsRouter } = await import("./apps");
  return pubAppsRouter.request("/pk_test/session-token", {
    method: "POST",
    headers: { cookie: `better-auth.session_token=${browserId}`, Origin: "https://meet.example" },
  }, env);
}

async function tokenFor(db: Env0, browserId: string): Promise<string> {
  const response = await sessionToken(db, browserId);
  expect(response.status).toBe(200);
  const { sessionToken: token } = (await response.json()) as { sessionToken: string };
  expect(token).toEqual(expect.any(String));
  return token;
}

async function revoke({ env }: Env0, token: string) {
  const { pubAppsRouter } = await import("./apps");
  const response = await pubAppsRouter.request("/pk_test/revoke-session", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  }, env);
  expect(response.status).toBe(200);
}

const appRows = ({ sqlite }: Env0) =>
  sqlite.prepare("SELECT id, token, parent_session_id AS parent FROM session WHERE app_id IS NOT NULL ORDER BY id").all() as {
    id: string; token: string; parent: string | null;
  }[];
const tokenExists = ({ sqlite }: Env0, token: string) =>
  sqlite.prepare("SELECT 1 FROM session WHERE token = ?").get(token) !== undefined;

beforeEach(() => {
  getSession.mockClear();
});

describe("POST /:pk/session-token is per browser", () => {
  // The first test pays for importing the routes, seconds under a full parallel run.
  it("gives two browsers of the same user different app tokens", { timeout: 20_000 }, async () => {
    const db = seeded();
    const chromeA = db.browser("chrome_machine_a");
    const chromeB = db.browser("chrome_machine_b");

    const a = await tokenFor(db, chromeA);
    const b = await tokenFor(db, chromeB);

    expect(a).not.toBe(b);
    expect(appRows(db).map((row) => row.parent).sort()).toEqual([chromeA, chromeB]);
  });

  it("gives the same browser the same token on every call, minting once", async () => {
    const db = seeded();
    const tab = db.browser("chrome_machine_a");

    const first = await tokenFor(db, tab);
    expect(await tokenFor(db, tab)).toBe(first);
    expect(await tokenFor(db, tab)).toBe(first);
    expect(appRows(db)).toHaveLength(1);
  });

  it("revoking one browser's token leaves the other browser signed in", async () => {
    const db = seeded();
    const chromeA = db.browser("chrome_machine_a");
    const chromeB = db.browser("chrome_machine_b");
    const a = await tokenFor(db, chromeA);
    const b = await tokenFor(db, chromeB);

    await revoke(db, a);

    expect(tokenExists(db, a)).toBe(false);
    expect(tokenExists(db, b)).toBe(true);
    // Machine B keeps its token, and is not handed a replacement.
    expect(await tokenFor(db, chromeB)).toBe(b);
    // Machine A, still signed in to the auth domain, gets a fresh one.
    const again = await tokenFor(db, chromeA);
    expect(again).not.toBe(a);
    expect(again).not.toBe(b);
  });

  it("never hands a pre-migration shared token (no parent) to a browser", async () => {
    const db = seeded();
    const now = Date.now();
    db.sqlite
      .prepare("INSERT INTO session (id, userId, token, expiresAt, createdAt, updatedAt, app_id) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("legacy", "user_1", "legacy_shared_token", new Date(now + 24 * HOUR).toISOString(), new Date(now + 1000).toISOString(), new Date(now).toISOString(), "app_1");
    const browser = db.browser("chrome_machine_a");

    const token = await tokenFor(db, browser);

    expect(token).not.toBe("legacy_shared_token");
    // Whoever already holds the legacy token keeps it.
    expect(tokenExists(db, "legacy_shared_token")).toBe(true);
  });

  it("does not reuse another user's, another app's, or an expired session for this browser", async () => {
    const db = seeded();
    const browser = db.browser("chrome_machine_a");
    const now = Date.now();
    const child = db.sqlite.prepare(
      "INSERT INTO session (id, userId, token, expiresAt, createdAt, updatedAt, app_id, parent_session_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    );
    child.run("other_app", "user_1", "other_app_token", new Date(now + HOUR).toISOString(), new Date(now).toISOString(), new Date(now).toISOString(), "app_2", browser);
    child.run("expired", "user_1", "expired_token", new Date(now - HOUR).toISOString(), new Date(now).toISOString(), new Date(now).toISOString(), "app_1", browser);
    child.run("other_user", "user_2", "other_user_token", new Date(now + HOUR).toISOString(), new Date(now).toISOString(), new Date(now).toISOString(), "app_1", browser);

    const token = await tokenFor(db, browser);

    expect(["other_app_token", "expired_token", "other_user_token"]).not.toContain(token);
  });

  it("hands a caller already holding this app's session that same session", async () => {
    const db = seeded();
    const now = Date.now();
    db.sqlite
      .prepare("INSERT INTO session (id, userId, token, expiresAt, createdAt, updatedAt, app_id) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("app_bearer", "user_1", "held_token", new Date(now + HOUR).toISOString(), new Date(now).toISOString(), new Date(now).toISOString(), "app_1");
    sessions.set("app_bearer", { userId: "user_1" });

    expect(await tokenFor(db, "app_bearer")).toBe("held_token");
    expect(appRows(db)).toHaveLength(1);
  });

  it("mints nothing for a browser session that was revoked but is still in a cookie cache", async () => {
    const db = seeded();
    const browser = db.browser("chrome_machine_a");
    db.sqlite.prepare("DELETE FROM session WHERE id = ?").run(browser);

    const response = await sessionToken(db, browser);

    expect(response.status).toBe(401);
    expect(appRows(db)).toHaveLength(0);
  });
});

describe("signing a browser out of the auth domain", () => {
  /** The SDK's Bearer check: routes/auth.ts get-session, app-scoped branch. */
  async function bearerSession({ env }: Env0, token: string) {
    const { authRouter } = await import("../auth");
    const response = await authRouter.request("https://auth.example/api/auth/get-session", {
      headers: { Authorization: `Bearer ${token}`, "X-Publishable-Key": "pk_test" },
    }, env);
    expect(response.status).toBe(200);
    return (await response.json()) as { user: { id: string } } | null;
  }

  it("leaves that browser's app tokens signed in: sign-out is per app", async () => {
    const db = seeded();
    const chromeA = db.browser("chrome_machine_a");
    const a = await tokenFor(db, chromeA);
    expect((await bearerSession(db, a))?.user.id).toBe("user_1");

    // Better Auth's sign-out deletes the cookie row by token.
    db.sqlite.prepare("DELETE FROM session WHERE token = ?").run(`cookie_${chromeA}`);
    sessions.delete(chromeA);

    expect(tokenExists(db, a)).toBe(true);
    expect((await bearerSession(db, a))?.user.id).toBe("user_1");
  });
});

describe("GET /api/auth/get-session with a publishable key and a cookie", () => {
  async function getAppSession({ env }: Env0, browserId: string) {
    const { authRouter } = await import("../auth");
    const response = await authRouter.request("https://auth.example/api/auth/get-session", {
      headers: { cookie: `better-auth.session_token=${browserId}`, "X-Publishable-Key": "pk_test" },
    }, env);
    expect(response.status).toBe(200);
    return (await response.json()) as { session: { token: string; parent_session_id?: unknown } } | null;
  }

  it("mints per browser too, and does not expose the parent session", async () => {
    const db = seeded();
    const chromeA = db.browser("chrome_machine_a");
    const chromeB = db.browser("chrome_machine_b");

    const a = await getAppSession(db, chromeA);
    const b = await getAppSession(db, chromeB);
    const aAgain = await getAppSession(db, chromeA);

    expect(a?.session.token).toEqual(expect.any(String));
    expect(a?.session.token).not.toBe(b?.session.token);
    expect(aAgain?.session.token).toBe(a?.session.token);
    expect(a?.session).not.toHaveProperty("parent_session_id");
    // session-token and get-session agree on this browser's token.
    expect(await tokenFor(db, chromeA)).toBe(a?.session.token);
  });
});

describe("the mint endpoints say whose session it is and when it expires", () => {
  const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
  type Minted = { sessionToken: string; userId: string; expiresAt: string };

  function memoryKv() {
    const store = new Map<string, string>();
    return {
      get: async (key: string) => store.get(key) ?? null,
      put: async (key: string, value: string) => void store.set(key, value),
      delete: async (key: string) => void store.delete(key),
    };
  }

  async function exchange(env: Env, code: string) {
    const { pubAppsRouter } = await import("./apps");
    return pubAppsRouter.request("/pk_test/exchange-code", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://meet.example" },
      body: JSON.stringify({ code }),
    }, env);
  }

  async function codeFor(env: Env, token: string) {
    const { createSessionTransferCode } = await import("../../lib/auth-ticket");
    return createSessionTransferCode(env.DB, { appId: "app_1", sessionToken: token, expectedOrigin: "https://meet.example" });
  }

  it("POST /session-token returns the user id and the app session's expiry, minted or reused", async () => {
    const db = seeded();
    const tab = db.browser("chrome_machine_a");

    const before = Date.now();
    const first = (await (await sessionToken(db, tab)).json()) as Minted;
    expect(first).toEqual({ sessionToken: expect.any(String), userId: "user_1", expiresAt: expect.stringMatching(ISO) });
    const expires = Date.parse(first.expiresAt);
    expect(expires).toBeGreaterThan(before + 24 * HOUR);

    const stored = db.sqlite.prepare("SELECT expiresAt FROM session WHERE token = ?").get(first.sessionToken) as { expiresAt: string };
    const again = (await (await sessionToken(db, tab)).json()) as Minted;
    expect(again).toEqual({ sessionToken: first.sessionToken, userId: "user_1", expiresAt: new Date(stored.expiresAt).toISOString() });
  });

  it("POST /session-token still answers 401, with no fields, for no session", async () => {
    const db = seeded();
    const response = await sessionToken(db, "no_such_browser");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Not authenticated" });
  });

  it("POST /exchange-code returns the user id and expiry of the session the code carries", async () => {
    const db = seeded();
    const env = { ...db.env, KV: memoryKv() } as unknown as Env;
    const token = await tokenFor(db, db.browser("chrome_machine_a", "user_2"));
    const stored = db.sqlite.prepare("SELECT expiresAt FROM session WHERE token = ?").get(token) as { expiresAt: string };

    const response = await exchange(env, await codeFor(env, token));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sessionToken: token, userId: "user_2", expiresAt: new Date(stored.expiresAt).toISOString() });
  });

  it("POST /exchange-code answers 401 for an unknown or reused code", async () => {
    const db = seeded();
    const env = { ...db.env, KV: memoryKv() } as unknown as Env;
    const code = await codeFor(env, await tokenFor(db, db.browser("chrome_machine_a")));

    expect((await exchange(env, "xfr_unknown")).status).toBe(401);
    expect((await exchange(env, code)).status).toBe(200);
    const reused = await exchange(env, code);
    expect(reused.status).toBe(401);
    expect(await reused.json()).toMatchObject({ error: "invalid_code" });
  });

  it("POST /exchange-code gives a code to exactly one of two concurrent requests", async () => {
    const db = seeded();
    const env = { ...db.env, KV: memoryKv() } as unknown as Env;
    const code = await codeFor(env, await tokenFor(db, db.browser("chrome_machine_a")));

    const statuses = (await Promise.all([exchange(env, code), exchange(env, code)])).map((r) => r.status).sort();
    expect(statuses).toEqual([200, 401]);
  });

  it("POST /exchange-code answers 401 when the session ended within the code's life", async () => {
    const db = seeded();
    const env = { ...db.env, KV: memoryKv() } as unknown as Env;
    const token = await tokenFor(db, db.browser("chrome_machine_a"));
    const code = await codeFor(env, token);
    await revoke(db, token);

    const response = await exchange(env, code);
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: "invalid_code" });
  });
});
