import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as root from "./index";
import * as signIn from "./sign-in";
import * as signUp from "./sign-up";
import * as userSecurity from "./user-security";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const tsupConfig = read("../tsup.config.ts");
const pkg = JSON.parse(read("../package.json")) as {
  exports: Record<string, { types: string; import: string; require: string }>;
};

describe("package entries", () => {
  it("builds every subpath the package exports", () => {
    for (const [subpath, target] of Object.entries(pkg.exports)) {
      const name = subpath === "." ? "index" : subpath.slice(2);
      expect(existsSync(new URL(`./${name}.ts`, import.meta.url)), subpath).toBe(true);
      expect(target).toEqual({ types: `./dist/${name}.d.ts`, import: `./dist/${name}.js`, require: `./dist/${name}.cjs` });
    }
    expect(tsupConfig).toContain('entry: ["src/**/*.ts", "src/**/*.tsx", "!src/**/*.test.ts", "!src/**/*.test.tsx"]');
    // One shared copy of the provider's context across entries.
    expect(tsupConfig).toMatch(/^\s*splitting: true,/m);
  });

  it("serves the same components from the subpaths as from the root", () => {
    expect(signIn.SignIn).toBe(root.SignIn);
    expect(signUp.SignUp).toBe(root.SignUp);
    expect(userSecurity.UserSecurity).toBe(root.UserSecurity);
  });
});
