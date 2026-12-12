/**
 * Step-4 round-trip cuts: Better Auth's rate limit in one statement, the
 * failed sign-in audit off the response path, and unknown publishable keys
 * remembered per isolate.
 */
import { describe, expect, it, vi } from "vitest";
import { forgetCachedApplications, getApplicationByPublishableKeyCached, UNKNOWN_KEY_CACHE_TTL_MS } from "../applications";
import { createHarness, TEST_AUTH_URL } from "../test-support/auth-harness";
import { migratedD1 } from "../test-support/d1";
import { betterAuthRateLimitStorage, MAX_WINDOW_SECONDS, pruneRateLimitRows } from "./rate-limit";

describe("betterAuthRateLimitStorage", () => {
  it("allows max requests per window from the last allowed one, then refuses with retryAfter", async () => {
    const { db } = migratedD1();
    const storage = betterAuthRateLimitStorage(db);
    const rule = { window: 60, max: 3 };
    const now = vi.spyOn(Date, "now");
    now.mockReturnValue(1_000_000);
    for (let i = 0; i < 3; i++) expect(await storage.consume("ip|/sign-in/email", rule)).toEqual({ allowed: true, retryAfter: null });
    now.mockReturnValue(1_010_000);
    expect(await storage.consume("ip|/sign-in/email", rule)).toEqual({ allowed: false, retryAfter: 50 });
    // A refused request does not move the window.
    now.mockReturnValue(1_059_000);
    expect(await storage.consume("ip|/sign-in/email", rule)).toMatchObject({ allowed: false, retryAfter: 1 });
    now.mockReturnValue(1_060_000);
    expect(await storage.consume("ip|/sign-in/email", rule)).toEqual({ allowed: true, retryAfter: null });
    expect(await storage.consume("other|/sign-in/email", rule)).toEqual({ allowed: true, retryAfter: null });
    now.mockRestore();
  });

  it("is one D1 statement per request", async () => {
    const { db } = migratedD1();
    const prepare = vi.spyOn(db, "prepare");
    await betterAuthRateLimitStorage(db).consume("k", { window: 60, max: 5 });
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it("the daily cron prunes rows older than the longest window", async () => {
    const { db, sqlite } = migratedD1();
    const now = Date.now();
    sqlite.prepare('INSERT INTO "rateLimit" (id, key, count, lastRequest) VALUES (?, ?, 1, ?), (?, ?, 1, ?)')
      .run("a", "old", now - MAX_WINDOW_SECONDS * 1000 - 1, "b", "fresh", now);
    await pruneRateLimitRows(db, now);
    expect(sqlite.prepare('SELECT key FROM "rateLimit"').all()).toEqual([{ key: "fresh" }]);
  });
});

describe("Better Auth sign-in through the new storage", () => {
  const signIn = (h: ReturnType<typeof createHarness>, email: string) =>
    h.fetch("/api/auth/sign-in/email", {
      method: "POST",
      headers: { origin: TEST_AUTH_URL, "content-type": "application/json", "cf-connecting-ip": "203.0.113.9" },
      body: JSON.stringify({ email, password: "not-the-password" }),
    });

  it("answers a known and an unknown email alike, still audits the known one, and limits to 5 a minute", async () => {
    const h = createHarness();
    const user = h.createUser({ email: "ada@example.com" });
    const known = await signIn(h, "ada@example.com");
    const unknown = await signIn(h, "nobody@example.com");
    expect(known.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(await known.json()).toEqual(await unknown.json());
    await h.settle();
    const audited = h.sqlite.prepare("SELECT userId, action FROM audit_log WHERE action = 'user.signInFailed'").all();
    expect(audited).toEqual([{ userId: user.id, action: "user.signInFailed" }]);

    for (let i = 0; i < 3; i++) expect((await signIn(h, "nobody@example.com")).status).toBe(401);
    const limited = await signIn(h, "nobody@example.com");
    expect(limited.status).toBe(429);
    expect(limited.headers.get("x-retry-after")).toMatch(/^\d+$/);
    expect(await limited.json()).toEqual({ message: "Too many requests. Please try again later." });
  });
});

describe("unknown publishable keys", () => {
  it("are remembered for a short while, and forgotten on an application write", async () => {
    const { db } = migratedD1();
    const prepare = vi.spyOn(db, "prepare");
    const t0 = Date.now();
    expect(await getApplicationByPublishableKeyCached(db, "pk_live_nope", t0)).toBeNull();
    expect(await getApplicationByPublishableKeyCached(db, "pk_live_nope", t0 + 1_000)).toBeNull();
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(await getApplicationByPublishableKeyCached(db, "pk_live_nope", t0 + UNKNOWN_KEY_CACHE_TTL_MS + 1)).toBeNull();
    expect(prepare).toHaveBeenCalledTimes(2);
    forgetCachedApplications(db);
    vi.useFakeTimers({ now: Date.now() + 10_000 }); // past the write window
    expect(await getApplicationByPublishableKeyCached(db, "pk_live_nope")).toBeNull();
    vi.useRealTimers();
    expect(prepare).toHaveBeenCalledTimes(3);
  });
});
