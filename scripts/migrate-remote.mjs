// Applies pending D1 migrations to the remote database, then proves none are left.
// `pnpm run deploy` runs this before `wrangler deploy`, so code never ships ahead
// of its schema (see migrations/README.md: migrations must stay backward-compatible).
// Any failure (wrong database, apply error, migrations still
// pending) exits non-zero and stops the deploy.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

// The binding name from wrangler.toml: it resolves no matter what the database is called.
const DATABASE = "DB";

const wranglerDir = dirname(createRequire(import.meta.url).resolve("wrangler/package.json"));
const wranglerBin = join(wranglerDir, "bin", "wrangler.js");

function wrangler(args, capture) {
  const result = spawnSync(process.execPath, [wranglerBin, ...args], {
    // CI=1 answers wrangler's "apply these migrations?" prompt.
    env: { ...process.env, CI: "1" },
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
  });
  if (capture) process.stdout.write(`${result.stdout ?? ""}${result.stderr ?? ""}`);
  return result;
}

function fail(message) {
  console.error(`\nmigrate-remote: ${message}. Deploy stopped.`);
  process.exit(1);
}

const { version } = JSON.parse(readFileSync(join(wranglerDir, "package.json"), "utf8"));
console.log(`migrate-remote: wrangler ${version}, database binding ${DATABASE}`);

const apply = wrangler(["d1", "migrations", "apply", DATABASE, "--remote"], false);
if (apply.status !== 0) fail(`applying migrations failed (exit ${apply.status ?? apply.signal})`);

const list = wrangler(["d1", "migrations", "list", DATABASE, "--remote"], true);
if (list.status !== 0) fail(`listing migrations failed (exit ${list.status ?? list.signal})`);
if (!/No migrations to apply/.test(`${list.stdout}${list.stderr}`)) fail("migrations are still pending");

console.log("migrate-remote: remote database is up to date.");
