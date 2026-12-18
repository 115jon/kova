// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPendingState } from "./auth-state";
import { KovaAuthProvider } from "./context";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PK = "pk_dev_test";
let root: Root | null = null;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  localStorage.clear();
  window.history.replaceState({}, "", "/");
  vi.unstubAllGlobals();
});

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });

/**
 * Kova as the provider sees it. `session` is get-session's answer for the held
 * token (null: it never answers). `issued` is what a code exchange hands back;
 * the exchange answers only after get-session has, so the provider has had
 * the chance to learn whose the held token is.
 */
function kova(o: { session: { token: string; userId: string } | null; issued?: { token: string; userId?: string } }) {
  const revoked: string[] = [];
  let answered!: () => void;
  const sessionAnswered = new Promise<void>((resolve) => { answered = resolve; });
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/get-session") && o.session) {
      answered();
      return json({ session: { id: "s", token: o.session.token }, user: { id: o.session.userId, email: "x@example.test" } });
    }
    if (url.endsWith("/exchange-code") && o.issued) {
      if (o.session) await sessionAnswered;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return json({ sessionToken: o.issued.token, ...(o.issued.userId ? { userId: o.issued.userId } : {}) });
    }
    if (url.endsWith("/revoke-session")) {
      revoked.push(String(new Headers(init?.headers).get("Authorization")).replace("Bearer ", ""));
      return json({ ok: true });
    }
    return new Promise<Response>(() => {}); // appearance, /me: never settle
  }));
  return revoked;
}

async function render(initialSessionToken: string, withCode: boolean) {
  if (withCode) window.history.replaceState({}, "", `/?kova_auth_code=xfr_1&state=${createPendingState(localStorage, PK)}`);
  const persisted: string[] = [];
  const props = (token: string) => ({
    publishableKey: PK,
    authUrl: "https://auth.example",
    initialSessionToken: token,
    persist: (t: string) => { persisted.push(t); return true; },
    children: null,
  });
  if (!root) {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  }
  await act(async () => root!.render(h(KovaAuthProvider, props(initialSessionToken))));
  await settle();
  return { persisted, rerender: async (token: string) => { await act(async () => root!.render(h(KovaAuthProvider, props(token)))); await settle(); } };
}

describe("signing in over another account", () => {
  it("ends the replaced account's app session, presenting only its token", async () => {
    const revoked = kova({ session: { token: "tok_A", userId: "u_A" }, issued: { token: "tok_B", userId: "u_B" } });
    const { persisted } = await render("tok_A", true);
    expect(persisted).toEqual(["tok_B"]);
    expect(revoked).toEqual(["tok_A"]);
  });

  it("keeps the old token when the same account signs in again", async () => {
    const revoked = kova({ session: { token: "tok_A1", userId: "u_A" }, issued: { token: "tok_A2", userId: "u_A" } });
    const { persisted } = await render("tok_A1", true);
    expect(persisted).toEqual(["tok_A2"]);
    expect(revoked).toEqual([]);
  });

  it("revokes nothing when Kova hands back the token the browser already holds", async () => {
    const revoked = kova({ session: { token: "tok_A", userId: "u_A" }, issued: { token: "tok_A", userId: "u_A" } });
    await render("tok_A", true);
    expect(revoked).toEqual([]);
  });

  it("revokes nothing while it does not know whose the held token is", async () => {
    const revoked = kova({ session: null, issued: { token: "tok_B", userId: "u_B" } });
    const { persisted } = await render("tok_A", true);
    expect(persisted).toEqual(["tok_B"]);
    expect(revoked).toEqual([]);
  });

  it("revokes nothing when the new token's account is unknown (an older Kova)", async () => {
    const revoked = kova({ session: { token: "tok_A", userId: "u_A" }, issued: { token: "tok_B" } });
    await render("tok_A", true);
    expect(revoked).toEqual([]);
  });

  it("does not take a get-session answer for another token as the held token's account", async () => {
    const revoked = kova({ session: { token: "tok_OTHER", userId: "u_A" }, issued: { token: "tok_B", userId: "u_B" } });
    await render("tok_A", true);
    expect(revoked).toEqual([]);
  });
});

describe("tokens the app sets itself", () => {
  it("are never revoked when the app switches them through initialSessionToken", async () => {
    const revoked = kova({ session: { token: "tok_A", userId: "u_A" } });
    const { rerender } = await render("tok_A", false);
    await rerender("tok_B");
    expect(revoked).toEqual([]);
  });
});
