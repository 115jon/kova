/**
 * POST /:pk/revoke-superseded: the new token (Bearer) asks Kova to end the
 * token it replaced. Runs the real route and SQL against the session schema.
 */
import { describe, expect, it, vi } from "vitest";
import type { Application } from "../../applications";
import { memoryD1, migrationSql } from "../../test-support/d1";

const HOUR = 60 * 60 * 1000;

vi.mock("../../auth", () => ({ createAuth: () => ({ api: { getSession: async () => null } }), sessionReader: () => ({ api: { getSession: async () => null } }) }));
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

function seeded() {
  const now = Date.now();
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
  /** An app session row, as a sign-in to `appId` would leave it. */
  const session = (token: string, userId: string, { appId = "app_1", expiresAt = now + 24 * HOUR } = {}) => {
    sqlite
      .prepare("INSERT INTO session (id, userId, token, expiresAt, createdAt, updatedAt, app_id) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(`s_${token}`, userId, token, expiresAt, now, now, appId);
    return token;
  };
  const exists = (token: string) => sqlite.prepare("SELECT 1 FROM session WHERE token = ?").get(token) !== undefined;
  return { env: { AUTH_URL: "https://auth.example", DB: db, KV: {} } as unknown as Env, session, exists };
}

async function supersede(env: Env, bearer: string | null, body: unknown) {
  const { pubAppsRouter } = await import("./apps");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (bearer) headers["Authorization"] = `Bearer ${bearer}`;
  const response = await pubAppsRouter.request("/pk_test/revoke-superseded", { method: "POST", headers, body: JSON.stringify(body) }, env);
  return { status: response.status, body: await response.json() as { result?: string; error?: string } };
}

describe("POST /:pk/revoke-superseded", () => {
  // The first test pays for importing the routes.
  it("revokes the previous token when it belongs to another user", { timeout: 20_000 }, async () => {
    const db = seeded();
    const a = db.session("tok_a", "user_1");
    const b = db.session("tok_b", "user_2");

    const res = await supersede(db.env, b, { previous: a });

    expect(res).toEqual({ status: 200, body: { ok: true, result: "revoked" } });
    expect(db.exists(a)).toBe(false);
    expect(db.exists(b)).toBe(true);
  });

  it("keeps the previous token when the same user signed in again", async () => {
    const db = seeded();
    const a = db.session("tok_a", "user_1");
    const b = db.session("tok_b", "user_1");

    const res = await supersede(db.env, b, { previous: a });

    expect(res.body.result).toBe("same_user");
    expect(db.exists(a)).toBe(true);
  });

  it("ignores a forged previous token", async () => {
    const db = seeded();
    const b = db.session("tok_b", "user_2");

    const res = await supersede(db.env, b, { previous: "tok_forged" });

    expect(res).toEqual({ status: 200, body: { ok: true, result: "not_found" } });
  });

  it("ignores another app's session", async () => {
    const db = seeded();
    const other = db.session("tok_other", "user_1", { appId: "app_2" });
    const b = db.session("tok_b", "user_2");

    const res = await supersede(db.env, b, { previous: other });

    expect(res.body.result).toBe("not_found");
    expect(db.exists(other)).toBe(true);
  });

  it("ignores an expired previous session", async () => {
    const db = seeded();
    const a = db.session("tok_a", "user_1", { expiresAt: Date.now() - HOUR });
    const b = db.session("tok_b", "user_2");

    const res = await supersede(db.env, b, { previous: a });

    expect(res.body.result).toBe("not_found");
    expect(db.exists(a)).toBe(true);
  });

  it("never revokes the new token itself", async () => {
    const db = seeded();
    const b = db.session("tok_b", "user_2");

    const res = await supersede(db.env, b, { previous: b });

    expect(res.body.result).toBe("same_token");
    expect(db.exists(b)).toBe(true);
  });

  it("needs a live session of this app as the Bearer", async () => {
    const db = seeded();
    const a = db.session("tok_a", "user_1");
    const foreign = db.session("tok_foreign", "user_2", { appId: "app_2" });

    for (const bearer of [null, "tok_unknown", foreign]) {
      const res = await supersede(db.env, bearer, { previous: a });
      expect(res.status).toBe(401);
    }
    expect(db.exists(a)).toBe(true);
  });

  it("rejects a body without previous", async () => {
    const db = seeded();
    const b = db.session("tok_b", "user_2");

    expect((await supersede(db.env, b, {})).status).toBe(400);
  });
});
