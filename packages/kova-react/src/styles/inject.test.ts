// @vitest-environment happy-dom
import { act, createElement as h, Fragment, useLayoutEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignIn } from "../components/SignIn";
import { UserButton } from "../components/UserButton";
import { KovaAuthProvider } from "../context";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

function mount(children: ReactNode) {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  return act(async () => {
    root!.render(h(KovaAuthProvider, { publishableKey: "pk_dev_test", authUrl: "https://auth.example", children }));
  });
}

beforeEach(() => {
  // The provider's session and appearance requests never settle: only the first render matters here.
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("component stylesheet", () => {
  it("is injected once for two components, before their first paint", async () => {
    let atLayout = -1;
    function BeforePaint() {
      // Layout effects run after DOM mutations but before the browser paints.
      useLayoutEffect(() => {
        atLayout = document.querySelectorAll("style#ra-base").length;
      }, []);
      return null;
    }

    await mount(h(Fragment, null, h(SignIn), h(UserButton), h(BeforePaint)));

    expect(atLayout).toBe(1);
    const base = document.querySelectorAll("style#ra-base");
    expect(base).toHaveLength(1);
    expect(base[0]!.textContent).toContain("[data-ra-root]");
  });

  it("is not injected when only the provider renders; the variables still are", async () => {
    await mount(null);

    expect(document.getElementById("ra-base")).toBeNull();
    const vars = document.getElementById("ra-vars");
    expect(vars?.textContent).toContain("--ra-color-primary");
    expect(vars?.textContent).not.toContain("[data-ra-root]");
  });
});
