import { describe, expect, it } from "vitest";
import { appSignInLook, appSignInProviders, DEFAULT_BACKGROUND, kovaSignInLook, resolveColorScheme } from "./app-sign-in";

describe("app sign-in look", () => {
  it("follows the app theme, and the system only for auto", () => {
    expect(resolveColorScheme("dark", false)).toBe("dark");
    expect(resolveColorScheme("light", true)).toBe("light");
    expect(resolveColorScheme("auto", true)).toBe("dark");
    expect(resolveColorScheme("auto", false)).toBe("light");
  });

  it("uses the app's colors for the page and the primary action", () => {
    const look = appSignInLook({ primaryColor: "#c2364a", backgroundColor: "#0c0e13", theme: "dark" }, false);
    expect(look).toMatchObject({ scheme: "dark", backdrop: "dark", background: "#0c0e13", primary: "#c2364a" });
    expect(look.variables.colorPrimary).toBe("#c2364a");
    expect(look.variables.colorBackground).toBe("#0c0e13");
  });

  it("keeps outside text readable when a light card sits on a dark background", () => {
    const look = appSignInLook({ primaryColor: null, backgroundColor: "#0f172a", theme: "light" }, true);
    expect(look.scheme).toBe("light");
    expect(look.backdrop).toBe("dark");
    expect(look.variables.colorSurface).toBe("#ffffff");
    expect(look.primary).toBe("#026f8e");
  });

  it("falls back to a background that matches the theme", () => {
    expect(appSignInLook({ primaryColor: null, backgroundColor: null, theme: "light" }, true).backdrop).toBe("light");
    expect(appSignInLook({ primaryColor: null, backgroundColor: "", theme: "dark" }, true).backdrop).toBe("dark");
    expect(appSignInLook({ primaryColor: null, backgroundColor: null, theme: "light" }, true).background).toBe(DEFAULT_BACKGROUND.light);
  });

  it("gives Kova's own page Flint paper and cut controls in the chosen scheme", () => {
    const look = kovaSignInLook("light");
    expect(look).toMatchObject({ scheme: "light", backdrop: "light", primary: "#026f8e", background: "#fdfcf9" });
    // Flint keeps pills for switches and avatars; controls share the 8px button radius.
    expect(look.variables.borderRadiusSm).toBe("8px");
    expect(look.variables.shadow).toBe("none");
    expect(look.variables.colorSurface).toBe("#f5f2ec");
    expect(look.variables.colorTextSecondary).toBe("#57534b");
    const dark = kovaSignInLook("dark");
    expect(dark.background).toBe("#101316");
    expect(dark.variables.colorSurface).toBe("#1c2125");
    expect(dark.variables.colorText).toBe("#eee9e0");
  });
});

describe("app sign-in providers", () => {
  const configured = [
    { id: "google", name: "Google" },
    { id: "discord", name: "Discord" },
    { id: "github", name: "GitHub" },
  ] as const;

  it("shows only providers the app enabled and Kova has credentials for", () => {
    expect(appSignInProviders(configured, ["google"])).toEqual([{ id: "google", label: "Google" }]);
    expect(appSignInProviders(configured, ["github", "apple", "google"])).toEqual([
      { id: "google", label: "Google" },
      { id: "github", label: "GitHub" },
    ]);
    expect(appSignInProviders(configured, [])).toEqual([]);
  });
});
