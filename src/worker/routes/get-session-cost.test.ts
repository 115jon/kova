/**
 * get-session is on every authenticated request of every SDK backend (Yap
 * calls it per API request), and each D1 query is a 35-45 ms round trip from
 * the edge. These budgets keep it that way: a new query on this path fails
 * here, not in a latency graph.
 */
import { describe, expect, it } from "vitest";
import { createHarness } from "../test-support/auth-harness";

function countD1(h: ReturnType<typeof createHarness>) {
  const queries: string[] = [];
  const db = h.env.DB as unknown as Record<string, unknown> & { prepare: (sql: string) => unknown };
  const prepare = db.prepare.bind(db);
  // Same object, so the isolate caches keyed on it still see one database.
  db.prepare = (sql: string) => {
    queries.push(sql.replace(/\s+/g, " ").trim());
    return prepare(sql);
  };
  return queries;
}

describe("get-session D1 budget", () => {
  it("answers a request with no credential without touching D1", async () => {
    const h = createHarness();
    const queries = countD1(h);
    const response = await h.fetch("/api/auth/get-session");
    expect(await response.json()).toBeNull();
    expect(queries).toEqual([]);
  });

  it("reads an app bearer session in one query, then from isolate memory", async () => {
    const h = createHarness();
    const user = h.createUser();
    const app = h.createApp();
    const { token } = await h.createSession(user.id, { appId: app.id });
    const queries = countD1(h);
    const headers = { authorization: `Bearer ${token}`, "x-publishable-key": app.publishableKey };

    const first = await h.fetch("/api/auth/get-session", { headers });
    expect(((await first.json()) as { user: { id: string } }).user.id).toBe(user.id);
    // The app row (cached from here on) and one JOIN for session, user and wallpaper.
    expect(queries).toHaveLength(2);

    queries.length = 0;
    const second = await h.fetch("/api/auth/get-session", { headers });
    expect(((await second.json()) as { user: { id: string } }).user.id).toBe(user.id);
    expect(queries).toEqual([]);
  });

  it("stops vouching for an app session once it is revoked through Kova", async () => {
    const h = createHarness();
    const user = h.createUser();
    const app = h.createApp({ allowedOrigins: ["https://meet.example"] });
    const { token } = await h.createSession(user.id, { appId: app.id });
    const headers = { authorization: `Bearer ${token}`, "x-publishable-key": app.publishableKey };
    expect(await (await h.fetch("/api/auth/get-session", { headers })).json()).not.toBeNull();

    const signOut = await h.fetch("/api/auth/sign-out", {
      method: "POST",
      headers: { ...headers, origin: "https://meet.example", "content-type": "application/json" },
      body: "{}",
    });
    expect(signOut.status).toBe(200);
    expect(await (await h.fetch("/api/auth/get-session", { headers })).json()).toBeNull();
  });

  it("never runs Better Auth's schema introspection for a cookie session", async () => {
    const h = createHarness();
    const user = h.createUser();
    const { cookie } = await h.createSession(user.id);
    const queries = countD1(h);
    const response = await h.fetch("/api/auth/get-session", { headers: { cookie } });
    expect(((await response.json()) as { user: { id: string } }).user.id).toBe(user.id);
    expect(queries.filter((sql) => /sqlite_master|pragma_table_info/i.test(sql))).toEqual([]);
    // Better Auth's own session and user reads plus Kova's app_id and
    // wallpaper reads; it was ~45 while the schema check ran per request.
    expect(queries.length).toBeLessThanOrEqual(5);
  });
});
