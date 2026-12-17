import { defineConfig } from "tsup";

export default defineConfig({
  // One output file per source module. The package exports only index, device,
  // sign-in, sign-up and user-security; the rest are internal. An app that
  // lazy-loads a component entry then keeps that component's code (and the
  // helpers only it uses) out of its boot bundle, which coarse shared chunks
  // would pull in with the provider.
  entry: ["src/**/*.ts", "src/**/*.tsx", "!src/**/*.test.ts", "!src/**/*.test.tsx"],
  format: ["esm", "cjs"],
  dts: true,
  sourcemap: true,
  clean: true,
  // Entries share modules instead of copying them, so there is one copy of the
  // provider's context and a component from a subpath finds the root's provider.
  splitting: true,
  treeshake: true,
  minify: false,
  external: [
    "react",
    "react-dom",
    "react/jsx-runtime",
    "react/jsx-dev-runtime",
  ],
  esbuildOptions(options) {
    options.jsx = "automatic";
  },
});
