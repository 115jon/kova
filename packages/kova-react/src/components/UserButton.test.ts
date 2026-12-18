// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KovaAuthProvider } from "../context";
import { UserButton } from "./UserButton";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const signOut = vi.fn<(callbackURL?: string | false) => Promise<void>>();

vi.mock("../hooks/use-auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, signOut }),
}));
vi.mock("../hooks/use-user", () => ({
  useUser: () => ({ user: { id: "u1", name: "Ada", email: "ada@example.test", image: null } }),
}));

let root: Root | null = null;

beforeEach(async () => {
  // The provider's own requests never settle: only the button matters here.
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(h(KovaAuthProvider, { publishableKey: "pk_dev_test", authUrl: "https://auth.example", children: h(UserButton) }));
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  signOut.mockReset();
  vi.unstubAllGlobals();
});

const trigger = () => document.querySelector<HTMLButtonElement>('[data-ra-element="userButtonTrigger"]')!;

/** Opens the menu and clicks Sign out; resolves once React has handled the click. */
async function clickSignOut() {
  await act(async () => trigger().click());
  const item = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.includes("Sign out"))!;
  await act(async () => item.click());
}

describe("UserButton sign-out", () => {
  it("is busy while signing out", async () => {
    signOut.mockReturnValue(new Promise(() => {}));
    await clickSignOut();
    expect(trigger().getAttribute("aria-busy")).toBe("true");
  });

  it("is no longer busy when the sign-out was refused and the user is still signed in", async () => {
    // What signOut does when the app's attemptStart refuses it: return without signing out.
    let settle!: () => void;
    signOut.mockReturnValue(new Promise<void>((resolve) => { settle = resolve; }));
    await clickSignOut();
    expect(trigger().getAttribute("aria-busy")).toBe("true");

    await act(async () => settle());
    expect(trigger().hasAttribute("aria-busy")).toBe(false);
  });

  it("is no longer busy when the sign-out failed, and the failure does not escape", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    signOut.mockRejectedValue(new Error("network"));
    try {
      await clickSignOut();
      await act(async () => {});
      expect(trigger().hasAttribute("aria-busy")).toBe(false);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});
