/**
 * Per-request I/O timing: how long a request spent in D1, KV and the
 * AppCounter Durable Object, and how many D1 rows it read and wrote.
 *
 * The bindings are wrapped once per isolate (caches elsewhere key on the
 * D1Database and Env objects, so their identity must stay stable), and each
 * call charges its time to the request running it through AsyncLocalStorage.
 * Calls made outside a request (cron, tests) are not recorded.
 *
 * Durations are summed per kind, so parallel calls can add up to more than the
 * wall time. `total` is the time to the response headers.
 */
import { AsyncLocalStorage } from "node:async_hooks";

type Bucket = { ms: number; count: number };
export type RequestTimings = {
  start: number;
  d1: Bucket & { rowsRead: number; rowsWritten: number };
  kv: Bucket;
  do: Bucket;
};

const store = new AsyncLocalStorage<RequestTimings>();

export function newTimings(): RequestTimings {
  return {
    start: performance.now(),
    d1: { ms: 0, count: 0, rowsRead: 0, rowsWritten: 0 },
    kv: { ms: 0, count: 0 },
    do: { ms: 0, count: 0 },
  };
}

export function withTimings<T>(timings: RequestTimings, fn: () => T): T {
  return store.run(timings, fn);
}

type D1Meta = { rows_read?: number; rows_written?: number } | undefined;

function addRows(timings: RequestTimings, meta: D1Meta) {
  timings.d1.rowsRead += meta?.rows_read ?? 0;
  timings.d1.rowsWritten += meta?.rows_written ?? 0;
}

/** Runs `call` and charges its duration (and D1 row counts) to the current request. */
function timed<T>(kind: "d1" | "kv" | "do", call: () => Promise<T>, rows?: (result: T, timings: RequestTimings) => void): Promise<T> {
  const timings = store.getStore();
  if (!timings) return call();
  const started = performance.now();
  const charge = () => {
    timings[kind].ms += performance.now() - started;
    timings[kind].count += 1;
  };
  return call().then(
    (result) => {
      charge();
      rows?.(result, timings);
      return result;
    },
    (error: unknown) => {
      charge();
      throw error;
    },
  );
}

/**
 * A proxy over `target` whose listed methods are replaced; every other
 * property reads through, with methods bound to the real object (native
 * bindings refuse a proxy as `this`).
 */
function overlay<T extends object>(target: T, overrides: Record<string, unknown>): T {
  return new Proxy(target, {
    get(obj, prop, _receiver) {
      if (typeof prop === "string" && Object.prototype.hasOwnProperty.call(overrides, prop)) return overrides[prop];
      const value = Reflect.get(obj, prop, obj) as unknown;
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(obj) : value;
    },
  });
}

/** Wrapped statement -> the real one, for db.batch (it needs real statements). */
const realStatements = new WeakMap<object, D1PreparedStatement>();

function wrapStatement(statement: D1PreparedStatement): D1PreparedStatement {
  const wrapped = overlay(statement, {
    bind: (...values: unknown[]) => wrapStatement(statement.bind(...values)),
    // first() is all() plus the first row (as in workerd), but all() reports rows read.
    first: (column?: string) =>
      timed("d1", () => statement.all<Record<string, unknown>>(), (result, t) => addRows(t, result.meta as D1Meta)).then((result) => {
        const row = result.results?.[0];
        if (!row) return null;
        if (column === undefined) return row;
        if (!(column in row)) throw new Error(`D1_COLUMN_NOTFOUND: Column not found (${column})`);
        return row[column];
      }),
    all: () => timed("d1", () => statement.all(), (result, t) => addRows(t, result.meta as D1Meta)),
    run: () => timed("d1", () => statement.run(), (result, t) => addRows(t, result.meta as D1Meta)),
    raw: (options?: { columnNames?: boolean }) => timed("d1", () => statement.raw(options as { columnNames: true })),
  });
  realStatements.set(wrapped, statement);
  return wrapped;
}

function wrapD1<T extends Pick<D1Database, "prepare" | "batch">>(db: T): T {
  return overlay(db, {
    prepare: (query: string) => wrapStatement(db.prepare(query)),
    batch: (statements: D1PreparedStatement[]) =>
      timed(
        "d1",
        () => db.batch(statements.map((statement) => realStatements.get(statement) ?? statement)),
        (results, t) => { for (const result of results) addRows(t, result.meta as D1Meta); },
      ),
    ...("exec" in db ? { exec: (query: string) => timed("d1", () => (db as unknown as D1Database).exec(query)) } : {}),
    ...("withSession" in db
      ? { withSession: (...args: unknown[]) => wrapD1((db as unknown as { withSession: (...a: unknown[]) => D1Database }).withSession(...args)) }
      : {}),
  });
}

function wrapKV(kv: Env["KV"]): Env["KV"] {
  const timedMethod = (name: "get" | "getWithMetadata" | "put" | "delete" | "list") =>
    (...args: unknown[]) => timed("kv", () => (kv[name] as (...a: unknown[]) => Promise<unknown>).apply(kv, args));
  return overlay(kv, {
    get: timedMethod("get"),
    getWithMetadata: timedMethod("getWithMetadata"),
    put: timedMethod("put"),
    delete: timedMethod("delete"),
    list: timedMethod("list"),
  });
}

function wrapDurableObjects(namespace: DurableObjectNamespace): DurableObjectNamespace {
  return overlay(namespace, {
    get: (...args: Parameters<DurableObjectNamespace["get"]>) => {
      const stub = namespace.get(...args);
      return overlay(stub, {
        fetch: (...fetchArgs: Parameters<DurableObjectStub["fetch"]>) => timed("do", () => stub.fetch(...fetchArgs)),
      });
    },
  });
}

const instrumentedEnvs = new WeakMap<object, Env>();
const wrappedBindings = new WeakMap<object, object>();

/** One wrapper per binding object, however many env objects carry it. */
function once<T extends object>(binding: T | undefined, wrap: (binding: T) => T): T | undefined {
  if (!binding) return binding;
  let wrapped = wrappedBindings.get(binding) as T | undefined;
  if (!wrapped) {
    wrapped = wrap(binding);
    wrappedBindings.set(binding, wrapped);
  }
  return wrapped;
}

/**
 * `env` with DB, KV and APP_COUNTER timed. The same env, and the same binding
 * in any env, always maps to the same wrapper. Every other property reads
 * through to `env` live; bindings a test env lacks stay missing.
 */
export function instrumentEnv(env: Env): Env {
  let result = instrumentedEnvs.get(env);
  if (!result) {
    result = new Proxy(env, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver) as unknown;
        if (prop === "DB") return once(value as Env["DB"] | undefined, wrapD1);
        if (prop === "KV") return once(value as Env["KV"] | undefined, wrapKV);
        if (prop === "APP_COUNTER") return once(value as Env["APP_COUNTER"] | undefined, wrapDurableObjects);
        return value;
      },
    });
    instrumentedEnvs.set(env, result);
  }
  return result;
}

/** Request header that unlocks Server-Timing; its value must equal the TIMING_SECRET secret. */
export const TIMING_HEADER = "X-Kova-Timing";

const ms = (value: number) => value.toFixed(1);

/** The Server-Timing header value: d1, kv, do (when used) and total. */
export function serverTimingHeader(timings: RequestTimings, now = performance.now()): string {
  const parts: string[] = [];
  const { d1, kv } = timings;
  if (d1.count) parts.push(`d1;dur=${ms(d1.ms)};desc="${d1.count} q, ${d1.rowsRead} read, ${d1.rowsWritten} written"`);
  if (kv.count) parts.push(`kv;dur=${ms(kv.ms)};desc="${kv.count} op"`);
  if (timings.do.count) parts.push(`do;dur=${ms(timings.do.ms)};desc="${timings.do.count} call"`);
  parts.push(`total;dur=${ms(now - timings.start)}`);
  return parts.join(", ");
}

/** Route log lines: this share of requests, plus every 5xx and every slow one. */
const DEFAULT_SAMPLE_RATE = 0.01;
export const SLOW_REQUEST_MS = 1000;

/** Path with ids, keys and tokens folded to `:id`, so lines group by route. */
export function routeOf(pathname: string): string {
  return pathname
    .split("/")
    .map((segment) =>
      /^\d+$/.test(segment)
      || /^(pk|sk)_(live|test)_/.test(segment)
      || /^[a-z]{2,5}_[A-Za-z0-9_-]{6,}$/.test(segment)
      || (segment.length >= 16 && /\d/.test(segment))
        ? ":id"
        : segment,
    )
    .join("/");
}

/**
 * Logs one JSON line for a sampled, failed or slow request. Carries no user,
 * session or IP data: route, status and I/O totals only.
 */
export function logRoute(
  request: Request,
  status: number,
  timings: RequestTimings,
  sampleRate: string | undefined,
  now = performance.now(),
  random = Math.random,
): void {
  const total = now - timings.start;
  const rate = sampleRate === undefined || sampleRate === "" ? DEFAULT_SAMPLE_RATE : Number(sampleRate);
  if (!(status >= 500 || total >= SLOW_REQUEST_MS || random() < (Number.isFinite(rate) ? rate : DEFAULT_SAMPLE_RATE))) return;
  const colo = (request as Request & { cf?: { colo?: string } }).cf?.colo ?? null;
  console.log(JSON.stringify({
    kind: "route",
    method: request.method,
    route: routeOf(new URL(request.url).pathname),
    status,
    ms: Math.round(total),
    d1: { ms: Math.round(timings.d1.ms), q: timings.d1.count, read: timings.d1.rowsRead, written: timings.d1.rowsWritten },
    kv: { ms: Math.round(timings.kv.ms), ops: timings.kv.count },
    do: { ms: Math.round(timings.do.ms), calls: timings.do.count },
    colo,
  }));
}
