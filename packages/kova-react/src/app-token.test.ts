import { afterEach, describe, expect, it, vi } from "vitest";
import { ATTEMPT_REFUSED, acceptMintedToken, credentialSignInFetch, exchangeTransferCode, outboundEmailLinkCallback, requestSessionToken, revokeSessionToken, revokeSupersededSession } from "./app-token";
import { MINT_DEADLINE_MS, deadlineSignal, isCredentialSignInUrl, readMintedSessionToken } from "./session-token";
import type { KovaTokenSource } from "./types";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** A fetch that never answers, but rejects when its signal aborts, as fetch does. */
const hangingFetch = vi.fn((_input: unknown, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  }),
);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  hangingFetch.mockClear();
});

describe("readMintedSessionToken", () => {
  it("reads the token, user id and expiry", () => {
    expect(readMintedSessionToken({ sessionToken: "t", userId: "u", expiresAt: "2026-12-23T00:00:00.000Z" }))
      .toEqual({ sessionToken: "t", userId: "u", expiresAt: "2026-12-23T00:00:00.000Z" });
  });

  it("accepts an older server's token-only answer", () => {
    expect(readMintedSessionToken({ sessionToken: "t" })).toEqual({ sessionToken: "t" });
  });

  it("rejects answers without a token, and drops fields of the wrong type", () => {
    expect(readMintedSessionToken({ error: "consent_required" })).toBeNull();
    expect(readMintedSessionToken({ sessionToken: "" })).toBeNull();
    expect(readMintedSessionToken(null)).toBeNull();
    expect(readMintedSessionToken({ sessionToken: "t", userId: 1, expiresAt: null })).toEqual({ sessionToken: "t" });
  });
});

describe("deadlineSignal", () => {
  it("aborts after the deadline without AbortSignal.timeout or AbortSignal.any", () => {
    vi.useFakeTimers();
    const statics = AbortSignal as unknown as Record<string, unknown>;
    const saved = { timeout: statics["timeout"], any: statics["any"] };
    statics["timeout"] = undefined;
    statics["any"] = undefined;
    let deadline: ReturnType<typeof deadlineSignal>;
    try {
      deadline = deadlineSignal(1_000);
    } finally {
      Object.assign(statics, saved);
    }
    const { signal, done } = deadline;
    vi.advanceTimersByTime(999);
    expect(signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(signal.aborted).toBe(true);
    done();
  });

  it("aborts with any outer signal, including one already aborted", () => {
    const outer = new AbortController();
    const live = deadlineSignal(60_000, undefined, outer.signal);
    outer.abort();
    expect(live.signal.aborted).toBe(true);
    live.done();

    expect(deadlineSignal(60_000, outer.signal).signal.aborted).toBe(true);
  });

  it("stops listening once done", () => {
    vi.useFakeTimers();
    const outer = new AbortController();
    const { signal, done } = deadlineSignal(1_000, outer.signal);
    done();
    outer.abort();
    vi.advanceTimersByTime(5_000);
    expect(signal.aborted).toBe(false);
  });
});

describe("requestSessionToken", () => {
  it("gives up on a request that never answers after MINT_DEADLINE_MS", async () => {
    vi.useFakeTimers();
    const pending = requestSessionToken("https://auth.example", "pk_test", [], hangingFetch);
    const outcome = expect(pending).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(MINT_DEADLINE_MS);
    await outcome;
  });

  it("stops when the attempt is superseded", async () => {
    const owner = new AbortController();
    const pending = requestSessionToken("https://auth.example", "pk_test", [owner.signal], hangingFetch);
    owner.abort();
    await expect(pending).rejects.toThrow();
  });

  it("sends the Kova cookie and the key, and returns 200 and 403 bodies", async () => {
    const fetchImpl = vi.fn(async () => json({ sessionToken: "t", userId: "u" }));
    expect(await requestSessionToken("https://auth.example", "pk_test", [], fetchImpl)).toEqual({ sessionToken: "t", userId: "u" });
    expect(fetchImpl).toHaveBeenCalledWith("https://auth.example/api/pub/apps/pk_test/session-token", expect.objectContaining({
      method: "POST", credentials: "include", headers: { "X-Publishable-Key": "pk_test" },
    }));

    const consent = { error: "consent_required", consentUrl: "https://auth.example/consent" };
    expect(await requestSessionToken("https://auth.example", "pk_test", [], async () => json(consent, 403))).toEqual(consent);
    expect(await requestSessionToken("https://auth.example", "pk_test", [], async () => json({ error: "Not authenticated" }, 401))).toBeNull();
  });
});

describe("acceptMintedToken", () => {
  const minted = { sessionToken: "t", userId: "u", expiresAt: "2026-12-23T00:00:00.000Z" };

  it("adopts without persist, passing what the server said", async () => {
    const adopt = vi.fn();
    expect(await acceptMintedToken(minted, "mint", undefined, undefined, adopt)).toBe(true);
    expect(adopt).toHaveBeenCalledWith("t", { kind: "mint", userId: "u", expiresAt: minted.expiresAt });
  });

  it("persists first, with the attempt's signal, then adopts", async () => {
    const order: string[] = [];
    const signal = new AbortController().signal;
    const persist = vi.fn(async (_token: string, _source: KovaTokenSource) => (order.push("persist"), true));
    const adopt = vi.fn(() => void order.push("adopt"));
    expect(await acceptMintedToken(minted, "exchange", signal, persist, adopt)).toBe(true);
    expect(persist).toHaveBeenCalledWith("t", { kind: "exchange", signal, userId: "u", expiresAt: minted.expiresAt });
    expect(order).toEqual(["persist", "adopt"]);
  });

  it("does not adopt a token persist refused, an empty answer, or a superseded attempt", async () => {
    const adopt = vi.fn();
    expect(await acceptMintedToken(minted, "mint", undefined, async () => false, adopt)).toBe(false);
    expect(await acceptMintedToken({ error: "x" }, "mint", undefined, async () => true, adopt)).toBe(false);
    const superseded = new AbortController();
    superseded.abort();
    const persist = vi.fn(async () => true);
    expect(await acceptMintedToken(minted, "mint", superseded.signal, persist, adopt)).toBe(false);
    expect(persist).not.toHaveBeenCalled();
    expect(adopt).not.toHaveBeenCalled();
  });
});

describe("credentialSignInFetch", () => {
  it("matches the credentials sign-in paths only", () => {
    for (const path of ["sign-in/email", "sign-in/username", "sign-in/phone-number", "sign-up/email", "two-factor/verify-totp", "passkey/verify-authentication"]) {
      expect(isCredentialSignInUrl(`https://auth.example/api/auth/${path}`)).toBe(true);
      expect(isCredentialSignInUrl(`https://auth.example/api/auth/${path}?x=1`)).toBe(true);
    }
    for (const path of ["get-session", "sign-in/social", "sign-in/magic-link", "sign-in/email-otp", "sign-out"]) {
      expect(isCredentialSignInUrl(`https://auth.example/api/auth/${path}`)).toBe(false);
    }
  });

  it("passes other requests through without an attempt", async () => {
    const startAttempt = vi.fn(async () => undefined);
    const mint = vi.fn(async () => true);
    const fetchImpl = vi.fn(async () => json({ ok: true }));
    await credentialSignInFetch(startAttempt, mint, fetchImpl)("https://auth.example/api/auth/get-session");
    expect(startAttempt).not.toHaveBeenCalled();
    expect(mint).not.toHaveBeenCalled();
  });

  it("mints under the attempt's signal before the sign-in resolves", async () => {
    const owner = new AbortController().signal;
    const order: string[] = [];
    const startAttempt = vi.fn(async () => owner);
    const mint = vi.fn(async () => (order.push("mint"), true));
    const signIn = credentialSignInFetch(startAttempt, mint, async () => json({ user: { id: "u" } }));
    await signIn(new URL("https://auth.example/api/auth/sign-in/email"), { method: "POST" });
    order.push("resolved");
    expect(startAttempt).toHaveBeenCalledWith("credentials");
    expect(mint).toHaveBeenCalledWith("credentials", owner);
    expect(order).toEqual(["mint", "resolved"]);
  });

  it("waits for the second factor, and skips failed sign-ins", async () => {
    const mint = vi.fn(async () => true);
    const start = async () => undefined;
    await credentialSignInFetch(start, mint, async () => json({ twoFactorRedirect: true }))("https://auth.example/api/auth/sign-in/email");
    await credentialSignInFetch(start, mint, async () => json({ code: "INVALID" }, 401))("https://auth.example/api/auth/sign-in/email");
    expect(mint).not.toHaveBeenCalled();
  });

  it("refuses to sign in when the app refuses the attempt", async () => {
    const fetchImpl = vi.fn(async () => json({}));
    const signIn = credentialSignInFetch(async () => false, async () => true, fetchImpl);
    await expect(signIn("https://auth.example/api/auth/sign-in/email")).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("returns the sign-in even when the mint fails", async () => {
    const response = await credentialSignInFetch(async () => undefined, async () => { throw new Error("down"); }, async () => json({ user: {} }))(
      "https://auth.example/api/auth/sign-in/email",
    );
    expect(response.status).toBe(200);
  });
});

describe("exchangeTransferCode", () => {
  const accept = vi.fn(async (data: unknown) => readMintedSessionToken(data) !== null);
  const run = (fetchImpl: Parameters<typeof exchangeTransferCode>[5], owner?: AbortSignal) =>
    exchangeTransferCode("https://auth.example", "pk_test", "xfr_1", owner, accept, fetchImpl);

  it("finishes with a token", async () => {
    expect(await run(async () => json({ sessionToken: "t", userId: "u" }))).toBe("ok");
    expect(accept).toHaveBeenCalledWith({ sessionToken: "t", userId: "u" });
  });

  it("reports a refused code as INVALID_CODE", async () => {
    expect(await run(async () => json({ error: "invalid_code" }, 401))).toBe("INVALID_CODE");
  });

  it("reports a request that never answers as EXCHANGE_FAILED after the deadline", async () => {
    vi.useFakeTimers();
    const pending = run(hangingFetch);
    await vi.advanceTimersByTimeAsync(MINT_DEADLINE_MS);
    expect(await pending).toBe("EXCHANGE_FAILED");
  });

  it("reports a network error or a server error as EXCHANGE_FAILED", async () => {
    expect(await run(async () => { throw new TypeError("Failed to fetch"); })).toBe("EXCHANGE_FAILED");
    expect(await run(async () => json({ error: "boom" }, 503))).toBe("EXCHANGE_FAILED");
  });

  it("reports nothing for a superseded attempt", async () => {
    const owner = new AbortController();
    const pending = run(hangingFetch, owner.signal);
    owner.abort();
    expect(await pending).toBe("superseded");

    const late = new AbortController();
    expect(await run(async () => (late.abort(), json({ sessionToken: "t" })), late.signal)).toBe("superseded");
  });
});

describe("outboundEmailLinkCallback", () => {
  function memoryStorage(): Storage {
    const map = new Map<string, string>();
    return {
      get length() { return map.size; },
      clear: () => map.clear(),
      getItem: (k) => map.get(k) ?? null,
      key: (i) => [...map.keys()][i] ?? null,
      removeItem: (k) => void map.delete(k),
      setItem: (k, v) => void map.set(k, v),
    };
  }

  it("announces the outbound attempt with the state the link carries (sign-up verification, magic link)", async () => {
    const startAttempt = vi.fn(async (_kind: string, _state?: string) => undefined);
    const url = new URL(await outboundEmailLinkCallback("https://auth.example", "pk_test", "https://app.example/done", startAttempt, memoryStorage()));
    expect(startAttempt).toHaveBeenCalledWith("outbound", expect.any(String));
    const state = startAttempt.mock.calls[0]![1];
    expect(url.searchParams.get("state")).toBe(state);
  });

  it("refuses when the app refuses, and passes through without a key", async () => {
    await expect(outboundEmailLinkCallback("https://auth.example", "pk_test", "https://app.example/done", async () => false, memoryStorage()))
      .rejects.toThrow(ATTEMPT_REFUSED);
    const startAttempt = vi.fn(async () => undefined);
    expect(await outboundEmailLinkCallback("https://auth.example", undefined, "https://app.example/done", startAttempt, null)).toBe("https://app.example/done");
    expect(startAttempt).not.toHaveBeenCalled();
  });
});

describe("revokeSessionToken", () => {
  it("ends the session by presenting its own token to this app's revoke-session", async () => {
    const fetchImpl = vi.fn(async () => json({ ok: true }));
    await expect(revokeSessionToken({ publishableKey: "pk_test", token: "tok_A", authUrl: "https://auth.example/", fetchImpl }))
      .resolves.toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith("https://auth.example/api/pub/apps/pk_test/revoke-session", {
      method: "POST",
      headers: { Authorization: "Bearer tok_A" },
      keepalive: true,
    });
  });

  it("resolves false instead of throwing when the request fails", async () => {
    const failing = vi.fn(async () => { throw new TypeError("offline"); });
    await expect(revokeSessionToken({ publishableKey: "pk_test", token: "t", authUrl: "https://a", fetchImpl: failing })).resolves.toBe(false);
    const refused = vi.fn(async () => json({ error: "nope" }, 500));
    await expect(revokeSessionToken({ publishableKey: "pk_test", token: "t", authUrl: "https://a", fetchImpl: refused })).resolves.toBe(false);
  });
});

describe("revokeSupersededSession", () => {
  it("asks Kova, as the new token, to end the token it replaced", async () => {
    const fetchImpl = vi.fn(async () => json({ ok: true, result: "revoked" }));
    await expect(revokeSupersededSession({ publishableKey: "pk_test", token: "tok_B", previous: "tok_A", authUrl: "https://auth.example/", fetchImpl }))
      .resolves.toBe("revoked");
    expect(fetchImpl).toHaveBeenCalledWith("https://auth.example/api/pub/apps/pk_test/revoke-superseded", {
      method: "POST",
      headers: { Authorization: "Bearer tok_B", "Content-Type": "application/json" },
      body: JSON.stringify({ previous: "tok_A" }),
      keepalive: true,
    });
  });

  it("sends nothing when the token did not change", async () => {
    const fetchImpl = vi.fn(async () => json({ ok: true }));
    await expect(revokeSupersededSession({ publishableKey: "pk_test", token: "tok_A", previous: "tok_A", authUrl: "https://a", fetchImpl }))
      .resolves.toBe("same_token");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("resolves null instead of throwing when the request fails", async () => {
    const o = { publishableKey: "pk_test", token: "tok_B", previous: "tok_A", authUrl: "https://a" };
    await expect(revokeSupersededSession({ ...o, fetchImpl: vi.fn(async () => { throw new TypeError("offline"); }) })).resolves.toBeNull();
    await expect(revokeSupersededSession({ ...o, fetchImpl: vi.fn(async () => json({ error: "nope" }, 500)) })).resolves.toBeNull();
    await expect(revokeSupersededSession({ ...o, fetchImpl: vi.fn(async () => new Response("not json")) })).resolves.toBeNull();
  });
});
