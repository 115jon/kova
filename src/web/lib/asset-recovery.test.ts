import { describe, expect, it } from "vitest";
import { ASSET_RECOVERY_SCRIPT, forgetSpentUrlValues } from "./asset-recovery";

type Listener = (event: { target?: unknown; preventDefault?: () => void }) => void;

type FakeElement = {
  tagName: string;
  textContent: string;
  children: FakeElement[];
  attributes: Record<string, string>;
  href?: string;
  rel?: string;
  type?: string;
  onclick?: () => void;
  replacedBy?: FakeElement;
  setAttribute(name: string, value: string): void;
  appendChild(child: FakeElement): void;
  cloneNode(): FakeElement;
  replaceWith(next: FakeElement): void;
};

function element(tagName: string, init: Partial<FakeElement> = {}): FakeElement {
  const el: FakeElement = {
    tagName, textContent: "", children: [], attributes: {}, ...init,
    setAttribute(name, value) { el.attributes[name] = value; },
    appendChild(child) { el.children.push(child); },
    cloneNode() { return element(el.tagName, { href: el.href, rel: el.rel }); },
    replaceWith(next) { el.replacedBy = next; },
  };
  // textContent replaces children, as in the DOM.
  return new Proxy(el, {
    set(target, key, value) {
      if (key === "textContent") target.children = [];
      (target as Record<string | symbol, unknown>)[key] = value;
      return true;
    },
  });
}

/** One browser tab: a shared clock and session store, and a fresh page per load. */
function tab(options: { storage?: "throws" } = {}) {
  let now = 1_000_000;
  const store = new Map<string, string>();
  const sessionStorage = {
    getItem: (key: string) => { if (options.storage) throw new Error("denied"); return store.get(key) ?? null; },
    setItem: (key: string, value: string) => { if (options.storage) throw new Error("denied"); store.set(key, value); },
    removeItem: (key: string) => { if (options.storage) throw new Error("denied"); store.delete(key); },
  };
  let reloads = 0;

  function load() {
    const timers: Array<{ delay: number; run: () => void }> = [];
    const listeners = new Map<string, Listener>();
    const window = {};
    const body = element("BODY");
    const document = { body, createElement: (tag: string) => element(tag.toUpperCase()) };
    new Function(
      "sessionStorage", "location", "setTimeout", "addEventListener", "window", "document", "Date", ASSET_RECOVERY_SCRIPT,
    )(
      sessionStorage, { reload: () => { reloads++; } },
      (run: () => void, delay: number) => timers.push({ delay, run }),
      (type: string, listener: Listener) => listeners.set(type, listener),
      window, document, { now: () => now },
    );
    const fire = (target: unknown) => listeners.get("error")!({ target });
    return {
      timers, listeners, window, body,
      failScript: (url = "https://auth.example/assets/index-abc.js") => fire({ tagName: "SCRIPT", src: url }),
      fire,
      preloadError() {
        let prevented = false;
        listeners.get("vite:preloadError")!({ preventDefault: () => { prevented = true; } });
        return prevented;
      },
      loaded: () => listeners.get("load")!({}),
      /** Waits out the scheduled attempt and runs it. */
      wait() {
        const timer = timers.shift()!;
        now += timer.delay;
        timer.run();
        return timer.delay;
      },
      overlay: () => body.children[0],
    };
  }
  return { load, store, reloads: () => reloads, advance: (ms: number) => { now += ms; } };
}

describe("asset recovery boot script", () => {
  it("reloads after a failed build script on a 1, 2, 4, 8 s then 15 s schedule, for 3 minutes", () => {
    const t = tab();
    const delays: number[] = [];
    let page = t.load();
    page.failScript();
    while (page.timers.length) {
      delays.push(page.wait());
      page = t.load(); // the reload
      page.failScript();
    }
    expect(delays.slice(0, 6)).toEqual([1000, 2000, 4000, 8000, 15000, 15000]);
    expect(delays.slice(4).every((delay) => delay === 15000)).toBe(true);
    // 15 s of backoff, then 15 s steps until 3 minutes have passed: 4 + 11 attempts.
    expect(delays).toHaveLength(15);
    expect(t.reloads()).toBe(15);
  });

  it("covers the page while it waits, then shows the failure with a Reload button", () => {
    const t = tab();
    let page = t.load();
    page.failScript();
    expect(page.overlay()?.textContent).toBe("Kova was just updated, loading\u2026");
    expect(page.overlay()?.attributes["role"]).toBe("status");

    t.advance(180_000);
    page = t.load();
    page.failScript();
    expect(page.timers).toHaveLength(0);
    expect(page.overlay()?.textContent).toBe("Kova could not finish loading.");
    const button = page.overlay()!.children[0]!;
    expect(button.textContent).toBe("Reload");

    // A manual reload starts a fresh budget.
    button.onclick!();
    expect(t.reloads()).toBe(1);
    page = t.load();
    page.failScript();
    expect(page.timers.map((timer) => timer.delay)).toEqual([1000]);
  });

  it("schedules one attempt however many files fail on a page", () => {
    const page = tab().load();
    page.failScript();
    page.failScript("https://auth.example/assets/sign-in-abc.js");
    expect(page.preloadError()).toBe(true);
    expect(page.timers).toHaveLength(1);
  });

  it("retries a stylesheet in place under a fresh URL, without reloading", () => {
    const t = tab();
    const page = t.load();
    const link = element("LINK", { rel: "stylesheet", href: "https://auth.example/assets/styles-abc.css" });
    page.fire(link);
    expect(page.overlay()).toBeUndefined();
    page.wait();
    expect(t.reloads()).toBe(0);
    expect(link.replacedBy?.href).toBe("https://auth.example/assets/styles-abc.css?retry=1");
  });

  it("starts a fresh budget after a page loads cleanly", () => {
    const t = tab();
    let page = t.load();
    page.failScript();
    page.wait();
    t.advance(170_000);
    page = t.load();
    page.loaded();
    page = t.load();
    page.failScript();
    expect(page.timers.map((timer) => timer.delay)).toEqual([1000]);
  });

  it("takes over a failed dynamic import until the budget ends", () => {
    const t = tab();
    let page = t.load();
    expect(page.preloadError()).toBe(true);
    page.wait();
    t.advance(180_000);
    page = t.load();
    // Past the budget the import error reaches the app's own error handling too.
    expect(page.preloadError()).toBe(false);
  });

  it("ignores other failures: images, scripts outside /assets/, window errors", () => {
    const page = tab().load();
    page.fire({ tagName: "IMG", src: "/assets/logo.png" });
    page.failScript("https://static.example/beacon.js");
    page.fire(page.window);
    expect(page.timers).toHaveLength(0);
    expect(page.overlay()).toBeUndefined();
  });

  it("never reloads or covers the page without sessionStorage, so it cannot loop", () => {
    const page = tab({ storage: "throws" }).load();
    page.failScript();
    expect(page.preloadError()).toBe(false);
    expect(page.timers).toHaveLength(0);
    expect(page.overlay()).toBeUndefined();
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
