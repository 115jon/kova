import { afterEach, describe, expect, it, vi } from "vitest";
import { createWorker } from "../index";
import { createHarness, TEST_AUTH_URL } from "../test-support/auth-harness";
import { migratedD1, memoryKV } from "../test-support/d1";
import { recordD1Usage } from "./d1-usage";
import { instrumentEnv, logRoute, newTimings, routeOf, serverTimingHeader, withTimings } from "./timing";

afterEach(() => {
  vi.restoreAllMocks();
});

function testEnv() {
  const { db, sqlite } = migratedD1();
  const { kv } = memoryKV();
  return { env: { AUTH_URL: "https://auth.lvh.me", DB: db, KV: kv } as unknown as Env, sqlite };
}

describe("instrumentEnv", () => {
  it("keeps one wrapped env per env, so caches keyed on DB or env still hit", () => {
    const { env } = testEnv();
    const wrapped = instrumentEnv(env);
    expect(instrumentEnv(env)).toBe(wrapped);
    expect(wrapped.DB).toBe(instrumentEnv(env).DB);
    expect(wrapped.DB).not.toBe(env.DB);
  });

  it("charges D1 and KV calls to the request running them, and nothing outside one", async () => {
    const { env } = testEnv();
    const wrapped = instrumentEnv(env);
    const timings = newTimings();
    await withTimings(timings, async () => {
      expect(await wrapped.DB.prepare("SELECT ?1 AS n").bind(7).first("n")).toBe(7);
      expect(await wrapped.DB.prepare("SELECT 1 AS n WHERE 0").first()).toBeNull();
      await wrapped.DB.batch([wrapped.DB.prepare("SELECT 1"), wrapped.DB.prepare("SELECT 2")]);
      await wrapped.KV.put("k", "v");
      expect(await wrapped.KV.get("k")).toBe("v");
    });
    expect(timings.d1.count).toBe(3);
    expect(timings.kv.count).toBe(2);
    await wrapped.DB.prepare("SELECT 1").run(); // no request: not recorded
    expect(timings.d1.count).toBe(3);
  });

  it("keeps D1's error for a missing first() column", async () => {
    const { env } = testEnv();
    const wrapped = instrumentEnv(env);
    await expect(withTimings(newTimings(), () => wrapped.DB.prepare("SELECT 1 AS n").first("missing"))).rejects.toThrow(/D1_COLUMN_NOTFOUND/);
  });
});

describe("Server-Timing", () => {
  it("names d1, kv, do when used, and always total", () => {
    const timings = newTimings();
    timings.start = 0;
    Object.assign(timings.d1, { ms: 12.34, count: 2, rowsRead: 5, rowsWritten: 1 });
    expect(serverTimingHeader(timings, 20)).toBe('d1;dur=12.3;desc="2 q, 5 read, 1 written", total;dur=20.0');
  });

  it("goes only to callers that send the timing secret, and never on dashboard assets", async () => {
    const { env } = testEnv();
    const secretEnv = { ...env, TIMING_SECRET: "timing-secret" } as Env;
    const worker = createWorker(async () => new Response("page"), async () => new Response("api"), async () => new Response("asset"));
    const ctx = { waitUntil: () => undefined } as unknown as ExecutionContext;
    const get = (path: string, e: Env, header?: string) =>
      worker.fetch(new Request(`https://auth.lvh.me${path}`, { headers: header ? { "x-kova-timing": header } : {} }), e, ctx);

    expect((await get("/api/auth/get-session", secretEnv)).headers.get("server-timing")).toBeNull();
    expect((await get("/api/auth/get-session", secretEnv, "wrong-secret!")).headers.get("server-timing")).toBeNull();
    expect((await get("/api/auth/get-session", env, "")).headers.get("server-timing")).toBeNull(); // no secret set: never
    expect((await get("/api/auth/get-session", secretEnv, "timing-secret")).headers.get("server-timing")).toMatch(/total;dur=/);
    expect((await get("/settings", secretEnv, "timing-secret")).headers.get("server-timing")).toMatch(/total;dur=/);
    expect((await get("/assets/app.js", secretEnv, "timing-secret")).headers.get("server-timing")).toBeNull();
  });

  it("does not tell an anonymous caller whether an email has an account", async () => {
    const h = createHarness({ env: { TIMING_SECRET: "timing-secret" } });
    h.createUser({ email: "ada@example.com" });
    const signIn = (email: string) =>
      h.fetch("/api/auth/sign-in/email", {
        method: "POST",
        headers: { origin: TEST_AUTH_URL, "content-type": "application/json" },
        body: JSON.stringify({ email, password: "not-the-password" }),
      });
    const existing = await signIn("ada@example.com");
    const missing = await signIn("nobody@example.com");
    expect(existing.status).toBe(missing.status);
    expect(existing.headers.get("server-timing")).toBeNull();
    expect(missing.headers.get("server-timing")).toBeNull();
  });
});

describe("route logs", () => {
  it("folds ids, keys and tokens out of the path", () => {
    expect(routeOf("/api/pub/apps/pk_live_abc123/token")).toBe("/api/pub/apps/:id/token");
    expect(routeOf("/api/admin/users/user_8f3kd02la/sessions")).toBe("/api/admin/users/:id/sessions");
    expect(routeOf("/api/webhooks/endpoints/1797077086438_ce059cfe-33b2")).toBe("/api/webhooks/endpoints/:id");
    expect(routeOf("/api/auth/get-session")).toBe("/api/auth/get-session");
  });

  it("logs a sampled share, every 5xx and every slow request, with no user data", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const request = new Request("https://auth.lvh.me/api/auth/get-session?token=secret");
    const timings = newTimings();
    timings.start = 0;
    logRoute(request, 200, timings, undefined, 5, () => 0.5);
    expect(log).not.toHaveBeenCalled();
    logRoute(request, 200, timings, "1", 5, () => 0.5);
    logRoute(request, 503, timings, "0", 5, () => 0.5);
    logRoute(request, 200, timings, "0", 1500, () => 0.5);
    expect(log).toHaveBeenCalledTimes(3);
    const line = JSON.parse(String(log.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(line).toMatchObject({ kind: "route", method: "GET", route: "/api/auth/get-session", status: 200, ms: 5 });
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret");
  });
});

describe("recordD1Usage", () => {
  it("does nothing until configured", async () => {
    const { env } = testEnv();
    const fetcher = vi.fn<typeof fetch>();
    expect(await recordD1Usage(env, Date.now(), fetcher)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("upserts each day the analytics API returns", async () => {
    const { env, sqlite } = testEnv();
    const configured = { ...env, CF_ANALYTICS_TOKEN: "t", CF_ACCOUNT_ID: "a", D1_DATABASE_ID: "d" };
    const day = (date: string, rowsRead: number) => ({
      dimensions: { date },
      sum: { readQueries: 10, writeQueries: 2, rowsRead, rowsWritten: 3 },
      quantiles: { queryBatchTimeMsP50: 0.4, queryBatchTimeMsP90: 1.2 },
    });
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ data: { viewer: { accounts: [{ d1AnalyticsAdaptiveGroups: [day("2026-12-10", 100), day("2026-12-11", 200)] }] } } }));
    const now = Date.parse("2026-12-12T03:17:00Z");
    expect(await recordD1Usage(configured, now, fetcher)).toEqual(["2026-12-10", "2026-12-11"]);
    const sent = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body)) as { variables: Record<string, string> };
    expect(sent.variables).toMatchObject({ since: "2026-12-09", until: "2026-12-11", database: "d", account: "a" });
    await recordD1Usage(configured, now, fetcher); // a rerun replaces, not duplicates
    const rows = sqlite.prepare("SELECT date, rows_read, batch_ms_p90 FROM d1_usage_daily ORDER BY date").all();
    expect(rows).toEqual([
      { date: "2026-12-10", rows_read: 100, batch_ms_p90: 1.2 },
      { date: "2026-12-11", rows_read: 200, batch_ms_p90: 1.2 },
    ]);
  });

  it("throws on an analytics error so the cron logs it", async () => {
    const { env } = testEnv();
    const configured = { ...env, CF_ANALYTICS_TOKEN: "t", CF_ACCOUNT_ID: "a", D1_DATABASE_ID: "d" };
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ data: null, errors: [{ message: "not authorized" }] }));
    await expect(recordD1Usage(configured, Date.now(), fetcher)).rejects.toThrow(/not authorized/);
  });
});
