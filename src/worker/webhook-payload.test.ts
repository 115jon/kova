/**
 * Receivers reject replays from the signed body alone: they check `timestamp`
 * (ms) against a window, dedupe on `id`, and match `X-Webhook-Delivery` to
 * `id`. So every delivery path must keep both fields inside the bytes that
 * `X-Webhook-Signature` covers. Removing either one breaks consumers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHarness, type Harness } from "./test-support/auth-harness";
import { deliverEvent, deliverSessionsRevoked, deliverUserEvent, signPayload } from "./webhook";

const HOOK_URL = "https://hooks.example/signed";
const SECRET = "whsec_signed_body_test";

type Sent = { body: string; headers: Headers };

let h: Harness;
let user: { id: string };
let sent: Sent[];

beforeEach(() => {
  h = createHarness();
  user = h.createUser({ name: "Ada Lovelace", email: "ada@example.com" });
  h.sqlite.prepare(
    "INSERT INTO webhook_endpoint (id, userId, orgId, url, secret, events, enabled, createdAt) VALUES ('wh_signed', ?, NULL, ?, ?, ?, 1, ?)",
  ).run(user.id, HOOK_URL, SECRET, JSON.stringify(["*", "user.updated", "session.revoked"]), Date.now());
  sent = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url === HOOK_URL) sent.push({ body: String(init?.body), headers: new Headers(init?.headers) });
    return new Response("ok");
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("webhook replay fields", () => {
  it.each([
    ["deliverEvent", () => deliverEvent(h.db, "org.created", { orgId: null })],
    ["deliverUserEvent", () => deliverUserEvent(h.db, "user.updated", { userId: user.id }, [])],
    ["deliverSessionsRevoked", () => deliverSessionsRevoked(h.db, [{ sid: "s1", userId: user.id, appId: null }], "revoked")],
  ])("%s signs a body that carries id and a ms timestamp", async (_name, deliver) => {
    const before = Date.now();
    await deliver();
    const after = Date.now();

    expect(sent).toHaveLength(1);
    const [{ body, headers }] = sent as [Sent];
    const payload = JSON.parse(body) as { id?: unknown; timestamp?: unknown };

    expect(typeof payload.id).toBe("string");
    expect((payload.id as string).length).toBeGreaterThan(0);
    expect(typeof payload.timestamp).toBe("number");
    expect(payload.timestamp).toBeGreaterThanOrEqual(before);
    expect(payload.timestamp).toBeLessThanOrEqual(after);

    expect(headers.get("X-Webhook-Delivery")).toBe(payload.id);
    // The signature covers the exact bytes sent, so id and timestamp are signed.
    expect(headers.get("X-Webhook-Signature")).toBe(await signPayload(SECRET, body));
  });
});
