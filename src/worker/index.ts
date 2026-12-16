// ============================================================================
// Kova Auth — Cloudflare Worker Entry
//
// Routes:
//   /api/auth/*                 → Better Auth (per-app pk enforcement)
//   /api/user/*                 → User self-service (avatar, wallpaper, fields, password)
//   /api/org/*                  → Org management (logo upload/remove)
//   /api/admin/audit/*          → Audit logs
//   /api/admin/users/*          → User admin (detail, avatar, fields)
//   /api/admin/sessions/*       → Session management
//   /api/admin/orgs/*           → Org settings + domains
//   /api/admin/apps/*           → Application registry + per-app sub-routes
//   /api/pub/apps/*             → Public app metadata (appearance, plan)
//   /api/webhooks/*             → Webhook endpoints
//   /api/security/not-me        → "This wasn't me" from a sign-in alert email
//   /api/consent/*              → The hosted consent page's API (app use of the Kova account)
//   /api/device-challenges/*    → Bootstrap machine approval challenges
//   /api/avatar/*               → Legacy avatar redirect
//   /health                     → Health check
//   /.well-known/*              → OIDC discovery alias → /api/auth/.well-known/*
//   {slug}.<auth host>/*        → Hosted auth subdomain (per-app isolated sign-in)
//   AUTH_ALT_URLS hosts         → same routes, with AUTH_URL set to that host (lib/auth-hosts)
//   Dashboard documents/assets   → TanStack Start server entry
//
// Cloudflare primitives:
//   D1  (DB)          — primary database
//   KV  (KV)          — CORS origin cache + appearance cache + plan cache
//   Queue (APP_EVENTS) — async fan-out: deletion cleanup, plan sync, SMTP
//   DO  (APP_COUNTER) — per-app atomic stat counters (total_users, logins_24h)
// ============================================================================

import { Hono } from "hono";
import { AppCounter } from "./do/app-counter";
import { purgeExpiredAuditLogs } from "./lib/audit-retention";
import { envForHost } from "./lib/auth-hosts";
import { withExecutionContext } from "./lib/background";
import { SESSION_EXPIRES_IN_SECONDS } from "./lib/session-lifetime";
import { scopeSessionCookies } from "./lib/cookie-scope";
import { platformSessionOnly } from "./lib/platform-session";
import { resolveAppByHost } from "./lib/subdomain";
import { corsMiddleware } from "./middleware/cors";
import { handleQueueBatch } from "./queue-consumer";
import { adminRouter } from "./routes/admin";
import { appsRouter } from "./routes/apps";
import { appUsersRouter } from "./routes/apps/users";
import { authRouter } from "./routes/auth";
import { consentRouter } from "./routes/consent";
import { hostedAuthRouter } from "./routes/hosted-auth";
import { handleOAuthBounce, handleOAuthStart } from "./routes/oauth-bounce";
import { orgRouter } from "./routes/org";
import { pubAppsRouter } from "./routes/pub/apps";
import { securityRouter } from "./routes/security";
import { userRouter } from "./routes/user";
import { deviceChallengesRouter } from "./routes/device-challenges";
import { webhooksRouter } from "./routes/webhooks";
import { constantTimeEqual } from "./lib/stripe-webhook";
import { TIMING_HEADER, instrumentEnv, logRoute, newTimings, serverTimingHeader, withTimings, type RequestTimings } from "./lib/timing";
import { recordD1Usage } from "./lib/d1-usage";
import { pruneRateLimitRows } from "./lib/rate-limit";

// ── Durable Object export — required for Workers runtime to instantiate it ──
export { AppCounter };

// Re-export hasAdminRole for any consumers that import from index
export { hasAdminRole } from "./lib/roles";

// ASSETS remains available to hosted-auth route types and the generated asset
// binding. Dashboard requests are delegated to TanStack Start below.
const app = new Hono<{ Bindings: Env & { ASSETS: Fetcher } }>();

function normalizeHost(host: string) {
  try {
    return new URL(`http://${host}`).hostname.replace(/^\[|\]$/g, "");
  } catch {
    return null;
  }
}

export function isDashboardHost(host: string, baseHost: string) {
  const normalizedHost = normalizeHost(host);
  if (!normalizedHost) return false;

  if (normalizedHost === baseHost || ["localhost", "127.0.0.1", "::1"].includes(normalizedHost)) {
    return true;
  }

  return baseHost === "auth.lvh.me" && normalizedHost.endsWith(".115jon.com");
}

// ── Global middleware ────────────────────────────────────────────────────────
// Handles OPTIONS preflight and injects CORS + security headers on all responses.
app.use("*", corsMiddleware());

// ── Subdomain dispatch ───────────────────────────────────────────────────────
// Intercepts requests arriving on {slug}.<auth host> (or registered custom domains)
// BEFORE any other route handler. Resolves the slug → Application, then delegates
// the entire request to hostedAuthRouter.
//
// WHY before CORS: the hosted sign-in page is on a different origin from the
// dashboard. CORS on the subdomain is handled inside hostedAuthRouter itself.
//
// Session isolation: hostedAuthRouter creates a new createAuth() instance with
// baseURL = 'https://{slug}.<auth host>'. Better Auth emits cookies without
// a Domain= attribute → browser scopes them to the exact subdomain hostname.
app.use("*", async (c, next) => {
  // Guard: AUTH_URL must be set. If missing from the root .dev.vars, fall
  // through to normal routing rather than crashing the worker.
  // Fix: ensure .dev.vars exists and contains AUTH_URL=https://auth.lvh.me
  if (!c.env.AUTH_URL) {
    console.error("[kova-auth] AUTH_URL is not set. Check that .dev.vars is in the repository root.");
    return next();
  }

  let baseHost: string;
  try {
    baseHost = new URL(c.env.AUTH_URL).hostname; // e.g. "auth.115jon.com" or "auth.lvh.me"
  } catch {
    console.error(`[kova-auth] AUTH_URL is not a valid URL: "${c.env.AUTH_URL}"`);
    return next();
  }

  const host = c.req.header("Host") ?? "";

  // Root domain requests — fall through to normal routing
  if (!host || isDashboardHost(host, baseHost)) return next();

  // Subdomain or custom domain — resolve the owning application
  const ctx = await resolveAppByHost(c.req.raw, c.env.DB, c.env.KV, baseHost);
  if (!ctx) {
    // Unknown slug/domain — return a branded, minimal 404 HTML page
    return c.html(
      `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>kova-auth — Not Found</title>
      <style>body{font-family:monospace;display:flex;align-items:center;justify-content:center;min-height:100svh;margin:0;background:#0a0a0a;color:#a0a0a0;}</style></head>
      <body><div style="text-align:center"><p style="font-size:2rem;color:#f5f5f5;margin:0">404</p>
      <p style="margin:12px 0 0">Application not found.</p>
      <p style="margin:4px 0 0;font-size:0.8rem">Check the subdomain or contact the app owner.</p>
      <p style="margin:18px 0 0;font-size:0.72rem;color:#606060">Secured by <strong style="color:#a0a0a0">kova-auth</strong></p>
      </div></body></html>`,
      404
    );
  }

  // Stash the resolved context on c.env — this is the SAME object reference
  // passed to hostedAuthRouter.fetch() below. Hono context variables (c.set/get)
  // are scoped to a single context instance and are NOT visible across the
  // router boundary created by .fetch(). Env mutation is the safe cross-router
  // transport mechanism in Cloudflare Workers.
  (c.env as unknown as Record<string, unknown>)["__hostedApp"] = ctx;
  return hostedAuthRouter.fetch(c.req.raw, c.env, c.executionCtx);
});

// ── Health check ─────────────────────────────────────────────────────────────
// Minimal response — no service name or timestamp to avoid info leakage.
app.get("/health", (c) => c.json({ status: "ok" }));

app.all("/.well-known/*", async (c) => {
  const url = new URL(c.req.url);
  url.pathname = `/api/auth${url.pathname}`;
  return authRouter.fetch(new Request(url, c.req.raw), c.env, c.executionCtx);
});

// ── Platform-only routes ──────────────────────────────────────────────────────
// SDK apps hold app-scoped bearer tokens that Better Auth treats like any other
// session. Everything that manages the platform refuses them up front.
app.use("/api/admin/*", platformSessionOnly);
app.use("/api/org/*", platformSessionOnly);
app.use("/api/webhooks/*", platformSessionOnly);
app.use("/api/device-challenges/:id/approve", platformSessionOnly);
app.use("/api/device-challenges/:id/deny", platformSessionOnly);
app.use("/api/user/set-initial-password", platformSessionOnly);
// App sessions read the profile; changing it needs a Kova session.
app.use("/api/user/*", async (c, next) => {
  if (c.req.method === "GET" || c.req.method === "HEAD") return next();
  return platformSessionOnly(c, next);
});
// Consent is the user's to give, on Kova's own page (routes/consent.ts).
app.use("/api/consent/*", platformSessionOnly);

// ── Route modules ─────────────────────────────────────────────────────────────
app.route("/api/auth", authRouter);
app.route("/api/user", userRouter);
app.route("/api/org", orgRouter);
app.route("/api/admin", adminRouter);
app.route("/api/admin/apps", appsRouter);
app.route("/api/admin/apps/:appId/users", appUsersRouter);
app.route("/api/pub/apps", pubAppsRouter);
app.route("/api/webhooks", webhooksRouter);
app.route("/api/device-challenges", deviceChallengesRouter);
app.route("/api/security", securityRouter);
app.route("/api/consent", consentRouter);

// ── Central OAuth bounce ──────────────────────────────────────────────────────
// After a social sign-in on the main auth domain, Better Auth redirects here.
// We read the new session, create an auth ticket, and redirect to the target
// app subdomain — so Google Console only ever needs ONE callback URL per provider.
app.get("/api/hosted/oauth-start", handleOAuthStart);
app.get("/api/hosted/oauth-complete", handleOAuthBounce);

// ── Legacy avatar redirect ────────────────────────────────────────────────────
//
// GET /api/avatar/*   → permanent redirect to CDN URL.
// Old DB rows stored relative /api/avatar/... paths; new uploads use absolute URLs.
app.get("/api/avatar/*", (c) => {
  const suffix = c.req.path.replace(/^\/api\/avatar\//, "");
  return Response.redirect(`${c.env.CDN_URL}/kova-auth/${suffix}`, 301);
});

app.notFound((c) => {
  return c.text("Not found", 404);
});

type WorkerFetch = (
  request: Request,
  env: Env,
  ctx: ExecutionContext,
) => Response | Promise<Response>;

function authBaseHost(authUrl: string | undefined) {
  if (!authUrl) return "";
  try {
    return new URL(authUrl).hostname;
  } catch {
    return "";
  }
}

export function shouldUseHono(request: Request, authUrl?: string) {
  const url = new URL(request.url);
  if (
    url.pathname === "/health"
    || url.pathname.startsWith("/api/")
    || url.pathname.startsWith("/.well-known/")
  ) {
    return true;
  }
  // Static assets are served by the ASSETS binding on every host. A hosted
  // auth subdomain (mira-wulx5t.auth…) is not the dashboard host, but its
  // sign-in page loads /assets/hosted-auth.js — routing that through Hono
  // 404s the bundle and the page renders "Failed to load".
  if (isDashboardAsset(request)) return false;
  return !isDashboardHost(url.host, authBaseHost(authUrl));
}

function isDashboardAsset(request: Request) {
  if (request.method !== "GET" && request.method !== "HEAD") return false;

  const { pathname } = new URL(request.url);
  return pathname.startsWith("/_build/")
    || pathname.startsWith("/assets/")
    || pathname === "/favicon.svg"
    || /\.[a-z0-9]+$/i.test(pathname);
}

export function createWorker(
  startFetch: WorkerFetch,
  apiFetch: WorkerFetch = (request, env, ctx) => app.fetch(request, env, ctx),
  assetFetch: WorkerFetch = (request, env) => env.ASSETS.fetch(request),
) {
  return {
    fetch(request: Request, baseEnv: Env, ctx: ExecutionContext) {
      // During a domain move (AUTH_ALT_URLS) each request sees AUTH_URL as
      // the Kova host it arrived on. Bindings are timed (lib/timing).
      const env = envForHost(instrumentEnv(baseEnv), new URL(request.url).hostname);
      const api = shouldUseHono(request, env.AUTH_URL);
      if (!api && isDashboardAsset(request)) {
        return assetFetch(request, env, ctx);
      }

      const timings = newTimings();
      return withTimings(timings, () => api
        // Only Kova's own pages, a hosted host's own page and app-scoped
        // routes may use the session cookie (lib/cookie-scope).
        // Lets Better Auth hooks hand work to ctx.waitUntil (lib/background).
        ? scopeSessionCookies(request, env).then((next) => withExecutionContext(ctx, () => apiFetch(next, env, ctx)))
        : Promise.resolve(startFetch(request, env, ctx)).then(withoutFraming))
        .then((response) => withServerTiming(request, response, timings, env));
    },
    queue: handleQueueBatch,
    scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
      ctx.waitUntil(runScheduledMaintenance(env));
    },
  };
}

/**
 * Logs the route line when sampled, and adds Server-Timing (d1, kv, do,
 * total) only for a caller that proves it is internal. Public responses never
 * get it: query and row counts differ between an existing and a missing
 * account, so the breakdown would let anyone probe for emails or usernames.
 * A WebSocket upgrade passes through untouched.
 */
export function withServerTiming(
  request: Request,
  response: Response,
  timings: RequestTimings,
  env: Partial<Pick<Env, "ROUTE_LOG_SAMPLE_RATE" | "TIMING_SECRET">>,
): Response {
  logRoute(request, response.status, timings, env.ROUTE_LOG_SAMPLE_RATE);
  if (!timingRequested(request, env.TIMING_SECRET)) return response;
  if (response.status === 101 || (response as Response & { webSocket?: unknown }).webSocket) return response;
  const value = serverTimingHeader(timings);
  try {
    response.headers.append("Server-Timing", value);
    return response;
  } catch {
    // Immutable headers (a passed-through fetch response): copy them.
    const headers = new Headers(response.headers);
    headers.append("Server-Timing", value);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
}

/** True when the request carries `X-Kova-Timing` equal to TIMING_SECRET (unset: never). */
function timingRequested(request: Request, secret: string | undefined): boolean {
  const given = request.headers.get(TIMING_HEADER);
  return !!secret && !!given && constantTimeEqual(given, secret);
}

/**
 * Kova's own pages are never framed: the consent page, settings and the
 * dashboard act on the signed-in session, so a framing site could trick a
 * click (the session cookie is SameSite=None).
 *
 * Their HTML is also never reused without asking the server: it names the
 * current build's hashed files, which a deploy removes (see
 * src/web/lib/asset-recovery.ts).
 */
export function withoutFraming(response: Response): Response {
  const headers = new Headers(response.headers);
  if (!headers.has("Cache-Control") && headers.get("Content-Type")?.startsWith("text/html")) {
    headers.set("Cache-Control", "no-cache");
  }
  headers.set("X-Frame-Options", "DENY");
  const csp = headers.get("Content-Security-Policy");
  if (!csp) headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  else if (!/frame-ancestors/i.test(csp)) headers.set("Content-Security-Policy", `${csp}; frame-ancestors 'none'`);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** Daily cron (wrangler.toml [triggers]): audit log retention, stale app sign-out marks, D1 usage history. */
export async function runScheduledMaintenance(env: Pick<Env, "DB"> & Partial<Pick<Env, "CF_ANALYTICS_TOKEN" | "CF_ACCOUNT_ID" | "D1_DATABASE_ID">>): Promise<void> {
  try {
    const result = await purgeExpiredAuditLogs(env.DB);
    console.log(`[kova-auth] audit retention: deleted ${result.deleted} rows older than ${new Date(result.cutoff).toISOString()} in ${result.batches} batch(es)${result.complete ? "" : "; more remain for the next run"}`);
  } catch (error) {
    console.error("[kova-auth] audit retention failed", error);
  }
  try {
    // App sign-out marks outlive no session they could still protect.
    await env.DB
      .prepare("DELETE FROM app_signout_mark WHERE created_at < ?")
      .bind(Date.now() - SESSION_EXPIRES_IN_SECONDS * 1000)
      .run();
  } catch (error) {
    console.error("[kova-auth] app sign-out mark cleanup failed", error);
  }
  try {
    // Better Auth no longer prunes its rate-limit rows (lib/rate-limit).
    await pruneRateLimitRows(env.DB);
  } catch (error) {
    console.error("[kova-auth] rate-limit row cleanup failed", error);
  }
  try {
    const days = await recordD1Usage(env);
    if (days) console.log(`[kova-auth] d1 usage: recorded ${days.join(", ") || "no days"}`);
  } catch (error) {
    console.error("[kova-auth] d1 usage failed", error);
  }
}

type StartHandler = { fetch(request: Request): Response | Promise<Response> };
let startHandler: Promise<StartHandler> | undefined;

/**
 * The TanStack Start (dashboard SSR) handler, loaded on the first request that
 * needs it so a cold isolate serving /api/* never evaluates its graph. A
 * failed load is forgotten, so the next request tries again.
 */
export function loadStartHandler(
  load: () => Promise<StartHandler> = () =>
    import("@tanstack/react-start/server-entry").then((module) => module.default),
): Promise<StartHandler> {
  startHandler ??= load().catch((error: unknown) => {
    startHandler = undefined;
    throw error;
  });
  return startHandler;
}

const worker = createWorker(async (request) => (await loadStartHandler()).fetch(request));

export default worker;

// ── Queue consumer export ─────────────────────────────────────────────────────
//
// Cloudflare Workers queue consumers are exported as a `queue` handler on the
// default export object, alongside the composed HTTP fetch handler.
