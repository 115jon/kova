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
 * Kova as the provider sees it. A code exchange hands back `issued`; every
 * revoke-superseded call is recorded as the new token (Bearer) and `previous`.
 * The provider never learns whose the held token is: get-session never answers.
 */
function kova(o: { issued?: { token: string; userId?: string } } = {}) {
  const asked: { bearer: string; previous: unknown }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith("/exchange-code") && o.issued) {
      return json({ sessionToken: o.issued.token, ...(o.issued.userId ? { userId: o.issued.userId } : {}) });
    }
    if (url.endsWith("/revoke-superseded")) {
      const bearer = String(new Headers(init?.headers).get("Authorization")).replace("Bearer ", "");
      asked.push({ bearer, previous: JSON.parse(String(init?.body)).previous });
      return json({ ok: true, result: "revoked" });
    }
    if (url.endsWith("/revoke-session")) throw new Error("the provider never revokes by the old token alone");
    return new Promise<Response>(() => {}); // get-session, appearance, /me: never settle
  }));
  return asked;
}

/**
 * Renders the provider with `initialSessionToken`. `persist` can re-render the
 * app with the new token before it resolves, as an app that keeps the token in
 * its own state does.
 */
async function render(initialSessionToken: string, withCode: boolean, o: { rerenderOnPersist?: boolean } = {}) {
  if (withCode) window.history.replaceState({}, "", `/?kova_auth_code=xfr_1&state=${createPendingState(localStorage, PK)}`);
  const persisted: string[] = [];
  const props = (token: string): Parameters<typeof KovaAuthProvider>[0] => ({
    publishableKey: PK,
    authUrl: "https://auth.example",
    initialSessionToken: token,
    persist: async (t: string) => {
      persisted.push(t);
      if (o.rerenderOnPersist) {
        root!.render(h(KovaAuthProvider, props(t)));
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      return true;
    },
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

describe("signing in over another token", () => {
  it("asks Kova, as the new token, to end the old one, without knowing whose it was", async () => {
    const asked = kova({ issued: { token: "tok_B", userId: "u_B" } });
    const { persisted } = await render("tok_A", true);
    expect(persisted).toEqual(["tok_B"]);
    expect(asked).toEqual([{ bearer: "tok_B", previous: "tok_A" }]);
  });

  it("still names the old token when persist re-renders the app with the new one first", async () => {
    const asked = kova({ issued: { token: "tok_B", userId: "u_B" } });
    const { persisted } = await render("tok_A", true, { rerenderOnPersist: true });
    expect(persisted).toEqual(["tok_B"]);
    expect(asked).toEqual([{ bearer: "tok_B", previous: "tok_A" }]);
  });

  it("asks even when the new token's account is unknown (an older Kova); Kova decides", async () => {
    const asked = kova({ issued: { token: "tok_B" } });
    await render("tok_A", true);
    expect(asked).toEqual([{ bearer: "tok_B", previous: "tok_A" }]);
  });

  it("asks nothing when Kova hands back the token the browser already holds", async () => {
    const asked = kova({ issued: { token: "tok_A", userId: "u_A" } });
    await render("tok_A", true);
    expect(asked).toEqual([]);
  });
});

describe("tokens the app sets itself", () => {
  it("are never revoked when the app switches them through initialSessionToken", async () => {
    const asked = kova();
    const { rerender } = await render("tok_A", false);
    await rerender("tok_B");
    expect(asked).toEqual([]);
  });
});
