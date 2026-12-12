import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KVNamespace } from "@cloudflare/workers-types";
import { forgetCorsDecisions, ORIGIN_CACHE_MAX_STALE_MS, resolveOrigin } from "./cors";

const APP_ORIGIN = "https://app.example.com";
const AUTH = { AUTH_URL: "https://auth.example.com" };

function fakes() {
  const registered = new Set<string>([APP_ORIGIN]);
  const kvStore = new Map<string, string>();
  const io = { kvGet: 0, kvPut: 0, d1: 0 };
  const kv = {
    get: async (key: string) => { io.kvGet++; return kvStore.get(key) ?? null; },
    put: async (key: string, value: string) => { io.kvPut++; kvStore.set(key, value); },
  } as unknown as KVNamespace;
  const db = {
    prepare: () => ({
      bind: (origin: string) => ({
        first: async () => { io.d1++; return registered.has(origin) ? { id: "app_1" } : null; },
      }),
    }),
  } as unknown as D1Database;
  return { registered, kvStore, io, kv, db };
}

const preflight = (origin: string) => new Request("https://auth.example.com/api/auth/get-session", { headers: { Origin: origin } });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("CORS origin decision cache", () => {
  beforeEach(() => {
    forgetCorsDecisions();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => vi.useRealTimers());

  it("answers first-party origins with no I/O", async () => {
    const f = fakes();
    expect(await resolveOrigin(preflight(AUTH.AUTH_URL), f.db, f.kv, AUTH)).toBe(AUTH.AUTH_URL);
    expect(f.io).toEqual({ kvGet: 0, kvPut: 0, d1: 0 });
  });

  it("serves a stale decision while it refreshes in the background, then picks up the change", async () => {
    const f = fakes();
    expect(await resolveOrigin(preflight(APP_ORIGIN), f.db, f.kv, AUTH)).toBe(APP_ORIGIN);
    expect(f.io).toEqual({ kvGet: 1, kvPut: 1, d1: 1 });
    expect(await resolveOrigin(preflight(APP_ORIGIN), f.db, f.kv, AUTH)).toBe(APP_ORIGIN);
    expect(f.io.kvGet).toBe(1);

    // The app drops the origin and the KV copy expires.
    f.registered.clear();
    f.kvStore.clear();
    vi.setSystemTime(1_000_000 + 61_000);
    expect(await resolveOrigin(preflight(APP_ORIGIN), f.db, f.kv, AUTH)).toBe(APP_ORIGIN); // stale, not blocked
    await settle();
    expect(f.io).toEqual({ kvGet: 2, kvPut: 2, d1: 2 }); // one background refresh
    expect(await resolveOrigin(preflight(APP_ORIGIN), f.db, f.kv, AUTH)).toBe("");
  });

  it("waits for a fresh decision once the copy is past the hard staleness limit", async () => {
    const f = fakes();
    expect(await resolveOrigin(preflight(APP_ORIGIN), f.db, f.kv, AUTH)).toBe(APP_ORIGIN);
    f.registered.clear();
    f.kvStore.clear();
    vi.setSystemTime(1_000_000 + ORIGIN_CACHE_MAX_STALE_MS);
    expect(await resolveOrigin(preflight(APP_ORIGIN), f.db, f.kv, AUTH)).toBe("");
  });

  it("starts one refresh at a time per key", async () => {
    const f = fakes();
    await resolveOrigin(preflight(APP_ORIGIN), f.db, f.kv, AUTH);
    f.kvStore.clear();
    vi.setSystemTime(1_000_000 + 61_000);
    await Promise.all([1, 2, 3].map(() => resolveOrigin(preflight(APP_ORIGIN), f.db, f.kv, AUTH)));
    await settle();
    expect(f.io.d1).toBe(2);
  });
});
