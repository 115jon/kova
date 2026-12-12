import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { armReveal, Reveal } from "./motion";

interface FakeElement {
  attrs: Record<string, string>;
  top: number;
  setAttribute(name: string, value: string): void;
  getBoundingClientRect(): { top: number };
}

function fakeElement(top: number): FakeElement {
  const attrs: Record<string, string> = {};
  return {
    attrs,
    top,
    setAttribute: (name, value) => { attrs[name] = value; },
    getBoundingClientRect: () => ({ top }),
  };
}

const asElement = (el: FakeElement) => el as unknown as Element;

type Callback = (entries: { isIntersecting: boolean }[]) => void;

function stubBrowser({ reduced = false, observer = true }: { reduced?: boolean; observer?: boolean } = {}) {
  const instances: { callback: Callback; observe: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[] = [];
  vi.stubGlobal("window", { innerHeight: 800, matchMedia: () => ({ matches: reduced }) });
  if (observer) {
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe = vi.fn();
        disconnect = vi.fn();
        constructor(public callback: Callback) { instances.push(this); }
      },
    );
  }
  return instances;
}

afterEach(() => vi.unstubAllGlobals());

describe("armReveal", () => {
  it("arms below the fold and plays once on entry", () => {
    const observers = stubBrowser();
    const el = fakeElement(1600);
    armReveal(asElement(el));
    expect(el.attrs["data-reveal"]).toBe("armed");
    const [observer] = observers;
    expect(observer!.observe).toHaveBeenCalledOnce();

    observer!.callback([{ isIntersecting: false }]);
    expect(el.attrs["data-reveal"]).toBe("armed");
    observer!.callback([{ isIntersecting: true }]);
    expect(el.attrs["data-reveal"]).toBe("shown");
    expect(observer!.disconnect).toHaveBeenCalledOnce();
  });

  it("never hides what starts on screen", () => {
    const observers = stubBrowser();
    const el = fakeElement(120);
    armReveal(asElement(el));
    expect(el.attrs["data-reveal"]).toBe("shown");
    expect(observers).toHaveLength(0);
  });

  it("shows immediately under reduced motion", () => {
    const observers = stubBrowser({ reduced: true });
    const el = fakeElement(2000);
    armReveal(asElement(el));
    expect(el.attrs["data-reveal"]).toBe("shown");
    expect(observers).toHaveLength(0);
  });

  it("shows immediately without IntersectionObserver", () => {
    stubBrowser({ observer: false });
    const el = fakeElement(2000);
    armReveal(asElement(el));
    expect(el.attrs["data-reveal"]).toBe("shown");
  });

  it("releases the observer on cleanup", () => {
    const observers = stubBrowser();
    const stop = armReveal(asElement(fakeElement(2000)));
    stop();
    expect(observers[0]!.disconnect).toHaveBeenCalledOnce();
  });
});

describe("Reveal on the server", () => {
  it("renders visible markup: no data-reveal, so nothing starts hidden", () => {
    const html = renderToStaticMarkup(createElement(Reveal, { as: "section", variant: "up", delay: 120, className: "x" }, "hi"));
    expect(html).toBe('<section class="reveal-up x" style="transition-delay:120ms">hi</section>');
    expect(html).not.toContain("data-reveal");
  });

  it("adds no class for a scope-only reveal", () => {
    expect(renderToStaticMarkup(createElement(Reveal, { variant: "scope" }, "hi"))).toBe("<div>hi</div>");
  });
});
