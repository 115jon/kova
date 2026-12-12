/**
 * cors.ts — CORS + security header middleware for the kova-auth worker.
 *
 * ## Origin resolution — three-tier waterfall
 *
 * Tier 0  KV cache (O(1), ~1 ms)
 *         Key: `cors:origin:<origin>` → "1" (allowed) | "0" (denied)
 *         TTL: ORIGIN_CACHE_TTL_SECONDS (60 s).  Written on every D1 miss.
 *         Eliminates repeated D1 reads for the same origin across requests
 *         within the TTL window — critical for CORS preflight performance.
 *         A stale memory copy is served while it refreshes in the
 *         background, for at most ORIGIN_CACHE_MAX_STALE_MS (cachedDecision).
 *         Static first-party origins (Tier 2) skip it: they need no I/O.
 *
 * Tier 1  Publishable-key D1 lookup (actual requests only)
 *         X-Publishable-Key header is present on the real fetch but NOT on
 *         the browser OPTIONS preflight (browsers only advertise the header
 *         name in Access-Control-Request-Headers, never its value).
 *         When the key is present we can narrow the lookup to one app row.
 *
 * Tier 2  STATIC_ORIGINS (in-process Set, zero I/O)
 *         First-party services: the auth dashboard, CDN, whitelist for dev
 *         servers.  New external SDK consumers are NOT added here — they go
 *         through the Applications table (Tier 1 / Tier 3).
 *
 * Tier 3  Full application-table D1 scan (preflight fallback)
 *         When no publishable key is present (the preflight case) we must
 *         check whether the requesting origin is registered in any app's
 *         allowed_origins column.  Origins are stored as newline-delimited
 *         strings; we use SQLite's char(10) + instr() rather than a '\n'
 *         string literal to guarantee correct newline matching regardless of
 *         how the JavaScript template literal is processed.
 *
 * ## Security guarantees
 *
 * - A denied origin always receives `Access-Control-Allow-Origin: null` and
 *   `Access-Control-Allow-Credentials: false`.
 * - An allowed origin that is not first-party (firstPartyOrigins) gets
 *   `Access-Control-Allow-Credentials: true` only on a preflight or when the
 *   request carries a publishable key for an app that lists it. Without its
 *   key, an app's origin cannot read a credentialed response, so it never
 *   sees the auth-domain cookie session.
 * - The Vary: Origin header is always set so Cloudflare's edge cache stores
 *   separate copies per origin.
 * - KV caches only the allowed/denied decision — the raw allowed_origins
 *   data is never written to KV.
 */

import { alternateAuthOrigins } from "../lib/auth-hosts";
import type { Context, MiddlewareHandler } from "hono";
import type { KVNamespace } from "@cloudflare/workers-types";
import {
  getApplicationByPublishableKeyCached,
  isOriginAllowed,
} from "../applications";
import { setAppId } from "../lib/app-context";
import { inBackground } from "../lib/background";

// ── Constants ─────────────────────────────────────────────────────────────────

/**
 * KV cache TTL for the per-origin allowed decision.
 * 60 seconds is deliberately short: new apps propagate quickly, and revoked
 * apps are locked out within one minute.
 */
const ORIGIN_CACHE_TTL_SECONDS = 60;

/**
 * KV cache key prefix for the per-origin CORS decision.
 * Format: `cors:origin:<origin>` → `"1"` (allowed) | `"0"` (denied).
 */
const CACHE_KEY_PREFIX = "cors:origin:";
const PK_CACHE_KEY_PREFIX = "cors:pk-origin:";
/**
 * Longest an isolate serves a decision without a completed refresh, counted
 * from when it was decided. A removed origin stays allowed at most this long
 * on an isolate that keeps seeing it.
 */
export const ORIGIN_CACHE_MAX_STALE_MS = 10 * 60 * 1000;
const ORIGIN_MEMORY_CACHE_MAX_ENTRIES = 1_000;
const memoryOriginCache = new Map<
  string,
  { allowed: boolean; freshUntil: number; staleUntil: number; refreshing: boolean }
>();

// ── Static origin allowlist ────────────────────────────────────────────────────
//
// This set is for FIRST-PARTY services only: the auth server's own dashboard,
// internal tooling, and hardcoded dev servers.
//
// External SDK consumers (e.g. cdn.115jon.com, yap.115jon.com) must be
// registered as Applications in the Admin Dashboard.  Do not add arbitrary
// third-party origins here.
export const STATIC_ORIGINS = new Set<string>([
  // Dev — combined Vite + Miniflare dev server (direct port, no Caddy)
  "http://localhost:5174",
  // Dev — other local services
  "http://localhost:3000",
  "http://localhost:5173",
  "http://localhost:5175",
  "http://localhost:5180", // SDK demo app
  "http://localhost:8888", // kova-meet dev port
  // Dev — Caddy reverse proxy (auth.lvh.me → 127.0.0.1, Google OAuth-compatible)
  "https://auth.lvh.me",
  // Dev — Caddy reverse proxy (auth.localhost fallback for non-OAuth testing)
  "https://auth.localhost",
  // Production — the auth+dashboard host comes from AUTH_URL / DASHBOARD_URL
  // (staticOrigins below), so moving domains is a config change.
  "https://kova-auth-server.jontitor.workers.dev",
  "https://oci-a1.tail91a4f4.ts.net",
  "https://joi.tail91a4f4.ts.net:5174",
  "https://git.115jon.com",
]);

/** The env values that name Kova's own hosts. */
export type FirstPartyHosts = { AUTH_URL?: string; DASHBOARD_URL?: string; AUTH_ALT_URLS?: string };

function originOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/**
 * STATIC_ORIGINS plus the auth server's and dashboard's own origins, taken
 * from AUTH_URL, DASHBOARD_URL and AUTH_ALT_URLS rather than a hardcoded host.
 *
 * These are trusted origins (CORS reads, Better Auth's callback and origin
 * checks). Only firstPartyOrigins() may also use the auth-domain cookie.
 */
export function staticOrigins(env?: FirstPartyHosts): Set<string> {
  const origins = new Set(STATIC_ORIGINS);
  for (const origin of firstPartyOrigins(env)) origins.add(origin);
  return origins;
}

/** Local dev servers, first-party only while Kova itself runs locally. */
const DEV_FIRST_PARTY_ORIGINS = [
  "http://localhost:5174",
  "https://auth.lvh.me",
  "https://auth.localhost",
];
const DEV_AUTH_HOSTS = new Set(["auth.lvh.me", "auth.localhost", "localhost", "127.0.0.1"]);

/**
 * The origins that may use the auth-domain session cookie with no publishable
 * key: the auth server's own hosts and the dashboard. Every other origin,
 * registered apps and the rest of STATIC_ORIGINS included, gets no
 * credentialed CORS without its key and never reaches the cookie session
 * (lib/cookie-scope.ts).
 */
export function firstPartyOrigins(env?: FirstPartyHosts): Set<string> {
  const origins = new Set<string>();
  for (const origin of [originOf(env?.AUTH_URL), originOf(env?.DASHBOARD_URL)]) {
    if (origin) origins.add(origin);
  }
  // Every other Kova auth host (a domain move runs both for a while).
  if (env) for (const origin of alternateAuthOrigins(env)) origins.add(origin);
  let authHost = "";
  try {
    authHost = env?.AUTH_URL ? new URL(env.AUTH_URL).hostname : "";
  } catch {
    // Not a URL: no dev origins either.
  }
  if (DEV_AUTH_HOSTS.has(authHost)) for (const origin of DEV_FIRST_PARTY_ORIGINS) origins.add(origin);
  return origins;
}

const PUB_APP_PATH = /^\/api\/pub\/apps\/([^/]+)\//;

/**
 * The publishable key a request names: the path's on the app-scoped
 * /api/pub/apps/:pk/* routes, X-Publishable-Key elsewhere.
 */
export function requestPublishableKey(request: Request): string | null {
  let path = "";
  try {
    path = new URL(request.url).pathname;
  } catch {
    return null;
  }
  // On /api/pub/apps/:pk/* the path names the app the route serves, whatever
  // the header says.
  const match = PUB_APP_PATH.exec(path);
  if (match) {
    try {
      return decodeURIComponent(match[1]!);
    } catch {
      return null;
    }
  }
  return request.headers.get("X-Publishable-Key")?.trim() || null;
}

/** True when the request's publishable key names a live app that lists `origin`. */
export async function publishableKeyVouchesFor(
  request: Request,
  origin: string,
  db: D1Database
): Promise<boolean> {
  const pk = requestPublishableKey(request);
  if (!pk || !origin) return false;
  const app = await getApplicationByPublishableKeyCached(db, pk).catch(() => null);
  return !!app && isOriginAllowed(app, origin);
}

// ── Security headers (non-CORS) ───────────────────────────────────────────────

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

// ── Decision cache ────────────────────────────────────────────────────────────

/**
 * The decision for one cache key: the isolate's memory copy, then KV, then
 * `decide` (D1). Past ORIGIN_CACHE_TTL_SECONDS a memory copy is stale: it is
 * still served, and refreshed in the background, until
 * ORIGIN_CACHE_MAX_STALE_MS from when it was decided. Past that, or with no
 * copy, the request waits for the refresh. `decide` returning null means
 * "no decision" (an unknown publishable key): nothing is cached.
 */
async function cachedDecision(
  kv: KVNamespace,
  key: string,
  decide: () => Promise<boolean | null>,
  now = Date.now()
): Promise<boolean | null> {
  const cached = memoryOriginCache.get(key);
  if (cached && now < cached.freshUntil) return cached.allowed;
  if (cached && now < cached.staleUntil) {
    if (!cached.refreshing) {
      cached.refreshing = true;
      void inBackground(
        refreshDecision(kv, key, decide).finally(() => { cached.refreshing = false; }),
        "cors cache refresh",
      );
    }
    return cached.allowed;
  }
  return refreshDecision(kv, key, decide);
}

async function refreshDecision(
  kv: KVNamespace,
  key: string,
  decide: () => Promise<boolean | null>
): Promise<boolean | null> {
  const value = await kv.get(key).catch(() => null);
  if (value === "1" || value === "0") {
    rememberDecision(key, value === "1");
    return value === "1";
  }
  const allowed = await decide();
  if (allowed === null) {
    memoryOriginCache.delete(key);
    return null;
  }
  rememberDecision(key, allowed);
  kv.put(key, allowed ? "1" : "0", { expirationTtl: ORIGIN_CACHE_TTL_SECONDS }).catch(() => {
    /* non-fatal — best-effort cache warm */
  });
  return allowed;
}

function rememberDecision(key: string, allowed: boolean, now = Date.now()): void {
  memoryOriginCache.delete(key); // re-insert at the back: oldest-first eviction
  while (memoryOriginCache.size >= ORIGIN_MEMORY_CACHE_MAX_ENTRIES) {
    const oldest = memoryOriginCache.keys().next().value;
    if (oldest === undefined) break;
    memoryOriginCache.delete(oldest);
  }
  memoryOriginCache.set(key, {
    allowed,
    freshUntil: now + ORIGIN_CACHE_TTL_SECONDS * 1000,
    staleUntil: now + ORIGIN_CACHE_MAX_STALE_MS,
    refreshing: false,
  });
}

/** Test hook: forget every in-memory decision. */
export function forgetCorsDecisions(): void {
  memoryOriginCache.clear();
}

// ── Core origin resolution ────────────────────────────────────────────────────

/**
 * Resolves the canonical `Access-Control-Allow-Origin` value for a request.
 *
 * Returns the origin string if it should be reflected, or `""` if it must be
 * denied.  Never returns `"*"` — we always use credentialed, per-origin CORS.
 *
 * The three-tier waterfall is described in the module-level JSDoc.
 */
export async function resolveOrigin(
  request: Request,
  db: D1Database,
  kv: KVNamespace,
  env?: FirstPartyHosts
): Promise<string> {
  const origin = request.headers.get("Origin") ?? "";
  if (!origin) return "";

  // ── Tier 1: publishable-key D1 lookup ────────────────────────────────────
  //
  // X-Publishable-Key is present on actual API requests but NOT on OPTIONS
  // preflight (browsers only list the header name in
  // Access-Control-Request-Headers; the value is withheld until preflight
  // succeeds).  When present we can short-circuit to a single-row D1 read.
  const pk = request.headers.get("X-Publishable-Key");
  if (pk) {
    const decided = await cachedDecision(kv, `${PK_CACHE_KEY_PREFIX}${pk}:${origin}`, async () => {
      const app = await getApplicationByPublishableKeyCached(db, pk).catch(() => null);
      if (!app) return null; // Key not found in DB — fall through below.
      const allowed = isOriginAllowed(app, origin);
      // Store app_id on the Request so databaseHooks in auth.ts can access it.
      if (allowed) setAppId(request, app.id);
      return allowed;
    });
    if (decided !== null) return decided ? origin : "";
  }

  // ── Tier 2: static first-party origins (zero I/O) ────────────────────────
  if (staticOrigins(env).has(origin)) return origin;

  // ── Tier 0 + 3: cached decision, else the application-table scan ─────────
  const allowed = await cachedDecision(kv, `${CACHE_KEY_PREFIX}${origin}`, () => originIsRegistered(db, origin));
  return allowed ? origin : "";
}

/**
 * Tier 3: whether any app lists `origin` (the preflight path).
 *
 * Origins are stored as a newline-delimited (char(10)) text column. We use
 * SQLite's `char(10)` function — NOT the string literal `'\n'` — to produce
 * the actual newline byte (0x0A). Using `'\n'` in a SQLite string literal
 * yields the two-character sequence backslash + n, which will NOT match the
 * stored newline byte and causes silent false-negatives.
 *
 * `instr(haystack, needle)` returns the 1-based index of the first
 * occurrence of needle in haystack, or 0 if not found. Wrapping both sides in
 * char(10) matches whole tokens, not substrings (`https://example.com` cannot
 * match `https://evil-example.com`).
 */
async function originIsRegistered(db: D1Database, origin: string): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT id
         FROM application
        WHERE instr(
                char(10) || allowed_origins || char(10),
                char(10) || ?1        || char(10)
              ) > 0
        LIMIT 1`
    )
    .bind(origin)
    .first<{ id: string }>()
    .catch(() => null);
  return row !== null;
}

// ── Credentials ───────────────────────────────────────────────────────────────

/**
 * Whether a browser may read this response to a credentialed request.
 *
 * - Nothing may on a hosted sign-in host or custom domain: its page is
 *   same-origin and its cookie is that page's alone.
 * - First-party origins (the auth server and dashboard) always may.
 * - A preflight may: it carries no publishable key and no cookie, and the
 *   actual request is decided below.
 * - Any other allowed origin may only when the request's publishable key
 *   (header or /api/pub/apps/:pk path) belongs to an app that lists it. Those
 *   requests only ever see that app's own sessions (routes/auth.ts get-session,
 *   routes/pub/*), and lib/cookie-scope.ts keeps the cookie away from the rest.
 */
async function allowsCredentials(
  request: Request,
  origin: string,
  db: D1Database,
  env?: FirstPartyHosts
): Promise<boolean> {
  const firstParty = firstPartyOrigins(env);
  // A hosted sign-in host (or an app's custom domain) serves its own page,
  // same-origin; nothing reads its cookie session cross-site.
  let servedOrigin = "";
  try {
    servedOrigin = new URL(request.url).origin;
  } catch {
    return false;
  }
  if (!firstParty.has(servedOrigin)) return false;
  if (firstParty.has(origin)) return true;
  if (request.method === "OPTIONS") return true;
  return publishableKeyVouchesFor(request, origin, db);
}

// ── Header builders ───────────────────────────────────────────────────────────

/**
 * Builds the complete set of CORS response headers for a request.
 * Always sets `Vary: Origin` so Cloudflare's edge cache stores distinct
 * responses per origin.
 */
export async function buildCorsHeaders(
  request: Request,
  db: D1Database,
  kv: KVNamespace,
  env?: FirstPartyHosts
): Promise<Record<string, string>> {
  const origin = await resolveOrigin(request, db, kv, env);
  const credentials = !!origin && (await allowsCredentials(request, origin, db, env));
  return {
    "Access-Control-Allow-Origin": origin || "null",
    "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, X-Publishable-Key, X-Kova-Auth-SDK",
    "Access-Control-Allow-Credentials": credentials ? "true" : "false",
    // A keyed get-session that needs the user's consent says where to get it
    // (lib/app-consent).
    "Access-Control-Expose-Headers": "Kova-Consent-Required",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

/**
 * Clones `response`, overlaying CORS + security headers while preserving
 * every existing header (Set-Cookie, Retry-After, etc.).
 */
export async function withHeaders(
  response: Response,
  request: Request,
  db: D1Database,
  kv: KVNamespace,
  env?: FirstPartyHosts
): Promise<Response> {
  const headers = new Headers(response.headers);
  const overlay: Record<string, string> = {
    ...(await buildCorsHeaders(request, db, kv, env)),
    ...SECURITY_HEADERS,
  };
  for (const [key, value] of Object.entries(overlay)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// ── Hono middleware ───────────────────────────────────────────────────────────

/**
 * Hono middleware that:
 *  1. Short-circuits OPTIONS preflight requests with a minimal 204 response
 *     carrying correct CORS headers (no worker business logic runs).
 *  2. Adds CORS + security headers to every subsequent response without
 *     discarding existing response headers.
 */
export function corsMiddleware(): MiddlewareHandler<{ Bindings: Env }> {
  return async (c: Context<{ Bindings: Env }>, next) => {
    const { DB: db, KV: kv } = c.env;

    // Fast-path: OPTIONS preflight — resolve origin, respond, done.
    if (c.req.method === "OPTIONS") {
      const headers = await buildCorsHeaders(c.req.raw, db, kv, c.env);
      return new Response(null, { status: 204, headers });
    }

    await next();

    // Overlay CORS + security headers on the worker response.
    c.res = await withHeaders(c.res, c.req.raw, db, kv, c.env);
  };
}
