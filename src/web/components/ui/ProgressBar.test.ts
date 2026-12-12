import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProgressBar, progressPercent } from "./ProgressBar";

const render = (props: Parameters<typeof ProgressBar>[0]) => renderToStaticMarkup(createElement(ProgressBar, props));

describe("progressPercent", () => {
  it("clamps to 0..100 and survives bad input", () => {
    expect(progressPercent(5, 20)).toBe(25);
    expect(progressPercent(-3, 10)).toBe(0);
    expect(progressPercent(30, 10)).toBe(100);
    expect(progressPercent(Number.NaN, 10)).toBe(0);
    expect(progressPercent(1, 0)).toBe(0);
  });
});

describe("ProgressBar", () => {
  it("exposes a determinate value to assistive tech", () => {
    const html = render({ value: 3, max: 12, label: "Keys rotated", showCounter: true });
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-label="Keys rotated"');
    expect(html).toContain('aria-valuemin="0"');
    expect(html).toContain('aria-valuemax="12"');
    expect(html).toContain('aria-valuenow="3"');
    expect(html).toContain("--progress:25%");
    expect(html).toContain(">25%<");
    expect(html).not.toContain("data-indeterminate");
  });

  it("is indeterminate without a value: no aria-valuenow, no counter", () => {
    const html = render({ showCounter: true });
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-label="Progress"');
    expect(html).toContain("data-indeterminate");
    expect(html).not.toContain("aria-valuenow");
    expect(html).not.toContain("progress-counter");
  });

  it("keeps aria-valuenow inside the range", () => {
    expect(render({ value: 50, max: 10 })).toContain('aria-valuenow="10"');
  });
});
