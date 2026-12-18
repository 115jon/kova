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
  vi.unstubAllGlobals();
});

/**
 * Lands on the app with a transfer code while the provider holds `held`, and
 * Kova's exchange answers `issued`. Returns every revoke-session call's token.
 */
async function signInOver(held: string, issued: string) {
  const state = createPendingState(localStorage, PK);
  window.history.replaceState({}, "", `/?kova_auth_code=xfr_1&state=${state}`);
  const revoked: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith("/exchange-code")) {
      return new Response(JSON.stringify({ sessionToken: issued, userId: "u_B", expiresAt: "2026-12-24T00:00:00.000Z" }));
    }
    if (url.endsWith("/revoke-session")) {
      revoked.push(String(new Headers(init?.headers).get("Authorization")).replace("Bearer ", ""));
      return new Response(JSON.stringify({ ok: true }));
    }
    return new Promise<Response>(() => {}); // session, appearance, /me: never settle
  }));
  const persisted: string[] = [];
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(h(KovaAuthProvider, {
      publishableKey: PK,
      authUrl: "https://auth.example",
      initialSessionToken: held,
      persist: (token: string) => { persisted.push(token); return true; },
      children: null,
    }));
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  return { revoked, persisted };
}

describe("signing in over another account", () => {
  it("ends the replaced account's app session on Kova, never the new one", async () => {
    const { revoked, persisted } = await signInOver("tok_A", "tok_B");
    expect(persisted).toEqual(["tok_B"]);
    expect(revoked).toEqual(["tok_A"]);
  });

  it("revokes nothing when Kova hands back the session the browser already holds", async () => {
    const { revoked, persisted } = await signInOver("tok_A", "tok_A");
    expect(persisted).toEqual(["tok_A"]);
    expect(revoked).toEqual([]);
  });
});
