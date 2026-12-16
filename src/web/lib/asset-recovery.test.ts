import { describe, expect, it } from "vitest";
import { ASSET_RECOVERY_SCRIPT, forgetSpentUrlValues } from "./asset-recovery";

type Listener = (event: { target?: unknown; preventDefault?: () => void }) => void;

function page(options: { storage?: "ok" | "throws"; now?: () => number } = {}) {
  const store = new Map<string, string>();
  const sessionStorage = {
    getItem: (key: string) => {
      if (options.storage === "throws") throw new Error("denied");
      return store.get(key) ?? null;
    },
    setItem: (key: string, value: string) => {
      if (options.storage === "throws") throw new Error("denied");
      store.set(key, value);
    },
  };
  const reloads: number[] = [];
  const timers: Array<{ delay: number; run: () => void }> = [];
  const listeners = new Map<string, Listener>();
  const window = {};
  const location = { reload: () => reloads.push(1) };
  const setTimeout = (run: () => void, delay: number) => timers.push({ delay, run });
  const addEventListener = (type: string, listener: Listener) => listeners.set(type, listener);
  new Function("sessionStorage", "location", "setTimeout", "addEventListener", "window", ASSET_RECOVERY_SCRIPT)(
    sessionStorage, location, setTimeout, addEventListener, window,
  );

  const fail = (tagName: string, url: string) =>
    listeners.get("error")!({ target: tagName === "SCRIPT" ? { tagName, src: url } : { tagName, href: url } });
  const preloadError = () => {
    let prevented = false;
    listeners.get("vite:preloadError")!({ preventDefault: () => { prevented = true; } });
    return prevented;
  };
  const flush = () => timers.splice(0).forEach((timer) => timer.run());
  return { fail, preloadError, flush, timers, reloads, window, listeners, store };
}

describe("asset recovery boot script", () => {
  it("reloads after a missing build script or stylesheet, backing off", () => {
    const p = page();
    p.fail("SCRIPT", "https://auth.example/assets/index-abc.js");
    expect(p.timers.map((t) => t.delay)).toEqual([1000]);
    p.flush();
    expect(p.reloads).toHaveLength(1);

    p.fail("LINK", "https://auth.example/assets/styles-abc.css");
    expect(p.timers.map((t) => t.delay)).toEqual([2000]);
  });

  it("stops after three reloads in a minute", () => {
    const p = page();
    for (let i = 0; i < 5; i++) p.fail("SCRIPT", "/assets/index-abc.js");
    expect(p.timers.map((t) => t.delay)).toEqual([1000, 2000, 3000]);
  });

  it("starts counting again once the last reload is over a minute old", () => {
    const p = page();
    p.store.set("kova:asset-reload", JSON.stringify({ n: 3, t: Date.now() - 61_000 }));
    p.fail("SCRIPT", "/assets/index-abc.js");
    expect(p.timers.map((t) => t.delay)).toEqual([1000]);
  });

  it("ignores other failures: images, scripts outside /assets/, window errors", () => {
    const p = page();
    p.fail("IMG", "/assets/logo.png");
    p.fail("SCRIPT", "https://static.example/beacon.js");
    p.listeners.get("error")!({ target: p.window });
    expect(p.timers).toHaveLength(0);
  });

  it("takes over a failed dynamic import, until it gives up", () => {
    const p = page();
    expect([p.preloadError(), p.preloadError(), p.preloadError()]).toEqual([true, true, true]);
    // Past the cap the import error reaches the app's own error handling.
    expect(p.preloadError()).toBe(false);
  });

  it("never reloads without sessionStorage, so it cannot loop", () => {
    const p = page({ storage: "throws" });
    p.fail("SCRIPT", "/assets/index-abc.js");
    expect(p.preloadError()).toBe(false);
    expect(p.timers).toHaveLength(0);
  });
});

describe("forgetSpentUrlValues", () => {
  function at(href: string) {
    const calls: Array<{ state: unknown; url: string }> = [];
    const win = {
      location: { href } as Location,
      history: { state: { __TSR_index: 3 }, replaceState: (state: unknown, _title: string, url: string) => calls.push({ state, url }) } as unknown as History,
    };
    return { win, calls };
  }

  it("takes a spent value out of the address bar, keeping the rest and the router's history state", () => {
    const { win, calls } = at("https://auth.example/reset-password?pk=pk_1&token=spent&state=s#top");
    forgetSpentUrlValues(["token"], win);
    expect(calls).toEqual([{ state: { __TSR_index: 3 }, url: "/reset-password?pk=pk_1&state=s#top" }]);
  });

  it("leaves the URL alone when the value is not there", () => {
    const { win, calls } = at("https://auth.example/reset-password?pk=pk_1");
    forgetSpentUrlValues(["token"], win);
    expect(calls).toEqual([]);
  });

  it("is what the recovery reload relies on: it reloads the URL as it stands", () => {
    expect(ASSET_RECOVERY_SCRIPT).toContain("location.reload()");
    expect(ASSET_RECOVERY_SCRIPT).not.toMatch(/location\.(assign|replace|href\s*=)/);
  });
});
