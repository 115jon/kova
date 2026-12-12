# Observability

## Server-Timing

Every API and page response (not static dashboard assets) carries a `Server-Timing` header:

```
Server-Timing: d1;dur=8.4;desc="2 q, 3 read, 0 written", kv;dur=1.2;desc="1 op", total;dur=11.9
```

- `d1`: time in D1 calls, how many calls, and the rows they read and wrote, as D1 reports them.
- `kv`: time in KV calls (get, put, delete, list).
- `do`: time in AppCounter Durable Object calls.
- `total`: time until the response headers were ready.

A kind appears only when the request used it. Durations are summed per kind, so parallel calls can add up to more than `total`. Work handed to `waitUntil` after the response is not included.

The bindings are wrapped once per isolate in `src/worker/lib/timing.ts`. Each call is charged to its request through AsyncLocalStorage.

## Route logs

One JSON line per sampled request, with `kind: "route"`, `method`, `route`, `status`, `ms`, `colo`, and per-kind `d1` / `kv` / `do` totals. In `route`, ids, keys and tokens in the path are folded to `:id`. Lines carry no user, session, query string or IP data.

- `ROUTE_LOG_SAMPLE_RATE` (0–1, default `0.01`) sets the share of requests that log.
- Every 5xx and every request slower than 1 s logs regardless.

## Daily D1 usage

The daily cron writes one row per UTC day into `d1_usage_daily`, from Cloudflare's GraphQL analytics. Each row has read and write queries, rows read and written, and p50/p90 batch time, plus the database size on the newest day. Each run rewrites the last three days, because analytics arrive late.

It runs only when the `CF_ANALYTICS_TOKEN` (Account Analytics read), `CF_ACCOUNT_ID` and `D1_DATABASE_ID` secrets are all set.

```sh
wrangler d1 execute kova-auth-db --remote --command "SELECT * FROM d1_usage_daily ORDER BY date DESC LIMIT 14"
```
