# Postgres behind Hyperdrive: design note

Status: design only. Nothing here is built. The question it answers is whether Kova should move from D1 to a self-hosted Postgres reached through Hyperdrive, and if so, how the Alchemy stack (`alchemy.run.ts`) takes it.

## Short answer

Stay on D1 for now. Postgres through Hyperdrive is only faster than D1 when the Worker runs next to the database. Moving the Worker next to D1's primary buys most of that gain with no migration, so try that first.

Move to Postgres only for a reason D1 can't meet:

- joins with data that already lives in that Postgres;
- D1's size or single-writer limits;
- a Postgres setup with a replica and point-in-time backups.

## Where the time goes today

All figures are p50, measured with the `Server-Timing` breakdown (see `observability.md`) against prod. The client was in the central US, served from a nearby colo.

| Route | Queries | D1 time | Server time |
| --- | --- | --- | --- |
| Sign-in, unknown email | 2 | ~47 ms | ~60-110 ms |
| Sign-in, existing email | 3 | ~56 ms | ~62 ms |
| Bearer token with an unknown publishable key | 2 | ~19 ms | ~22 ms |

- **Per-query cost.** Each D1 query costs roughly 10-25 ms, almost all of it the round trip from the colo that runs the Worker to the region holding the D1 primary. Read replication is off.
- **D1 dominates.** On database routes it is most of the server time. Password hashing (scrypt) is the other large piece on sign-in, and is unaffected by the database choice.
- **Not every request touches the database.** `get-session` with a valid cookie cache doesn't, and the CORS and negative caches keep repeated lookups off it.

## What Postgres through Hyperdrive would change

Hyperdrive keeps a warm connection pool near the origin, so a Worker skips the TCP, TLS and auth handshakes. Each query still pays the network distance between the Worker and the origin. Three layouts:

| Layout | Per query | Per request | 3-query sign-in |
| --- | --- | --- | --- |
| Worker runs in the user's colo (today's model) | colo↔origin round trip, about the same as D1 today for nearby users, worse for distant ones | — | ~same as now |
| Worker placed next to the origin | ~1-3 ms | one user→origin hop (tens of ms for distant users) | ~15-20 ms for central-US users |
| Worker placed next to the D1 primary (no Postgres) | a few ms | the same single hop | expected to be close to the row above; measure it |

The second and third rows win for the same reason: placement collapses several round trips into one. The third needs no migration. With `assets.runWorkerFirst`, every request (static assets included) goes through the Worker, so placement moves asset requests too. Measure page loads as well as API routes.

**Next step if latency matters.** Deploy a throwaway copy with `placement` near the D1 primary, and compare `Server-Timing` and end-to-end times against the unplaced copy from the same client.

## Cost of the move

- **Query layer.**
  - About 190 raw `env.DB.prepare(...)` calls, a dozen `batch()` calls, and ~100 `D1Database` references are written against the D1 API.
  - They would go through a driver-neutral layer, such as Kysely or Drizzle, with `batch()` becoming transactions.
  - Better Auth itself switches with one option: `withCloudflare({ postgres: { db } })` takes a Drizzle `postgres-js` client in place of `d1Native`.
- **Schema.** The 36 SQLite migrations become a Postgres baseline. Integer timestamps and booleans need proper types, and the data has to be exported and imported with a cutover window or a dual-write period. Sessions move too, or everyone signs in again.
- **Tests.** The suite runs on SQLite. It would need a Postgres in tests, such as PGlite or a container.
- **Bundle and startup.** A Postgres driver adds bundle size and per-request connect work. Startup is ~40-70 ms today. Re-measure it.
- **Operations.** D1 is managed, with 30-day Time Travel restores. A single Postgres server needs backups with point-in-time recovery, patching and monitoring. While it is down, every app that signs in through Kova is down.
- **Money.** None either way. Kova's D1 use (about 2 MB, low query volume) sits inside the Workers Paid allowance, and Hyperdrive is included in that plan. The server is a fixed cost paid for other reasons.

## How it slots into the Alchemy stack

The stack already separates resources by stage, so Postgres is a per-stage choice. D1 stays declared, retained, for rollback.

```ts
import * as Redacted from "effect/Redacted";

const usePostgres = stage === "pg-preview"; // later: prod, once proven

const pg = usePostgres
  ? yield* Cloudflare.Hyperdrive.Connection("Postgres", {
      // No public port: reach the server through Cloudflare Access (or a
      // Workers VPC service over a tunnel). Values come from env/secrets.
      origin: {
        scheme: "postgres",
        host: process.env.KOVA_PG_HOST!,
        database: "kova",
        user: "kova_app",
        password: Redacted.make(process.env.KOVA_PG_PASSWORD!),
        accessClientId: Redacted.make(process.env.KOVA_PG_ACCESS_ID!),
        accessClientSecret: Redacted.make(process.env.KOVA_PG_ACCESS_SECRET!),
      },
      // Must stay off: a cached SELECT on session would keep serving a
      // revoked session until the cache expired.
      caching: { disabled: true },
      // Hyperdrive opens every connection the limit allows, and each idle
      // backend costs the server CPU and memory. Kova's concurrency is low.
      originConnectionLimit: 20,
    })
  : undefined;

const worker = yield* Cloudflare.Website.Vite("Worker", {
  // ...as today...
  env: { ...env, ...(pg ? { HYPERDRIVE: pg } : {}) },
  // Run next to the database, or every query pays the distance.
  placement: pg ? { host: `${process.env.KOVA_PG_HOST}:5432` } : undefined,
  crons: [...dailyCrons, ...(pg ? ["*/5 * * * *"] : [])],
});
```

Runtime pieces:

- **Client per request.** Open the client in each request from `env.HYPERDRIVE.connectionString`, with `postgres(url, { prepare: false, max: 5 })`. Hyperdrive pools in transaction mode, where named prepared statements from different requests collide, hence `prepare: false`. Don't keep a pool in module scope.
- **Migrations.** Drizzle-kit folders under `migrations/postgres/<timestamp>_<name>/migration.sql` (with `snapshot.json`), applied by a deploy step before the Worker upload. Alchemy's D1 `migrations` option doesn't apply to Postgres.
- **databaseHealth cron (every 5 min).** Times a `SELECT 1` and reads `pg_stat_activity` (total, active and waiting backends) and the server's CPU. It logs one structured line that alerts can read. Alert on sustained waiting clients (the connection limit is too low, or the server too slow) and on high CPU.

## When to revisit

- A feature needs joins between Kova's tables and data in that Postgres.
- D1 limits come into view: 10 GB per database, or write throughput on the single primary.
- The Postgres setup gains a replica and point-in-time backups, so it is at least as safe as D1 for the auth database.
