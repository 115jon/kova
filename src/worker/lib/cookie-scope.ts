/**
 * Which origins may use the auth-domain session cookie.
 *
 * The session cookie is `SameSite=None` so SDK apps on other sites can turn it
 * into an app-scoped session, which means browsers attach it to every
 * cross-site fetch to Kova. CORS alone cannot contain that: a request still
 * runs even when its response is unreadable, and a registered app's origin
 * passes the preflight. So outside Kova's own pages the cookie is dropped
 * before any handler sees it, except where its use is scoped to one app:
 *
 * - /api/pub/apps/:pk/*: app-scoped by design, each route checks the Origin
 *   against that app.
 * - GET /api/auth/get-session and POST /api/auth/sign-out with the key of a
 *   live app that lists the Origin: get-session answers with that app's own
 *   session once the user has allowed the app (routes/auth.ts,
 *   lib/app-consent), and sign-out ends that app's sessions in this browser,
 *   never the browser's Kova session (lib/app-sign-out).
 * - /api/auth/callback/* and /api/auth/oauth2/callback/*: the identity
 *   provider posts back (Sign in with Apple's form_post carries its Origin).
 *
 * First-party origins (the auth server and dashboard, firstPartyOrigins) and
 * requests with no Origin (navigations, server-to-server calls) are left alone.
 * A hosted sign-in host (slug.auth..., or an app's custom domain) has its own
 * cookie, which only that host's own pages may use.
 * An app's own bearer token still works: only the session cookies are
 * dropped, so mid-sign-in cookies (two_factor, passkey challenge) keep
 * working. A platform session bearer is dropped too: an app origin never
 * holds one (lib/token-scope.ts).
 */
import { getApplicationByPublishableKeyCached, isOriginAllowed } from "../applications";
import { firstPartyOrigins, type FirstPartyHosts } from "../middleware/cors";
import { withoutSessionCookies } from "./bearer-headers";
import { requestSessionTokens } from "./platform-session";

const CALLBACK_PREFIXES = ["/api/auth/callback/", "/api/auth/oauth2/callback/"];
/** Cookie use an app may make with its own key. */
const KEYED_COOKIE_PATHS = new Map<string, string>([
  ["/api/auth/get-session", "GET"],
  ["/api/auth/sign-out", "POST"],
]);

/** True when `origin` may present the cookie on this request. */
async function cookieAllowed(request: Request, origin: string, db: D1Database, env: FirstPartyHosts): Promise<boolean> {
  const url = new URL(request.url);
  // Same-origin: a hosted sign-in host's own page, or Kova's.
  if (origin === url.origin) return true;
  // The raw path, matched exactly: anything spelled differently (case, encoding,
  // trailing slash) loses the cookie rather than slipping past this check.
  const path = url.pathname;
  if (CALLBACK_PREFIXES.some((prefix) => path.startsWith(prefix))) return true;

  // A hosted sign-in host (or an app's custom domain) serves only its own page.
  if (!firstPartyOrigins(env).has(url.origin)) return false;

  if (firstPartyOrigins(env).has(origin)) return true;
  if (path.startsWith("/api/pub/apps/")) return true;

  const method = KEYED_COOKIE_PATHS.get(path);
  if (!method || method !== request.method) return false;
  const pk = request.headers.get("X-Publishable-Key")?.trim();
  if (!pk) return false;
  const app = await getApplicationByPublishableKeyCached(db, pk).catch(() => null);
  return !!app && isOriginAllowed(app, origin);
}

/**
 * True when the request's bearer is a platform session (app_id NULL). Such a
 * token signs in as the user everywhere; only Kova's own pages and clients
 * that are not web pages (no Origin) may present one. Fails closed.
 */
async function bearsPlatformSession(headers: Headers, db: D1Database): Promise<boolean> {
  const authorization = headers.get("Authorization");
  if (!authorization) return false;
  const tokens = requestSessionTokens(new Headers({ authorization }));
  if (tokens.length === 0) return false;
  try {
    const row = await db
      .prepare(
        `SELECT 1 AS platform FROM session
         WHERE token IN (${tokens.map(() => "?").join(", ")}) AND (app_id IS NULL OR app_id = '')
         LIMIT 1`,
      )
      .bind(...tokens)
      .first();
    return !!row;
  } catch {
    return true;
  }
}

/**
 * The request with the session credentials its Origin may not use removed:
 * the session cookies (cookieAllowed), and a platform session bearer from any
 * origin but Kova's own pages. Otherwise the request itself.
 */
export async function scopeSessionCookies(
  request: Request,
  env: FirstPartyHosts & { DB: D1Database },
): Promise<Request> {
  const origin = request.headers.get("Origin");
  if (!origin) return request;
  let headers = request.headers;
  if (headers.get("Cookie") && !(await cookieAllowed(request, origin, env.DB, env))) {
    headers = withoutSessionCookies(headers);
  }
  const ownPage = origin === new URL(request.url).origin || firstPartyOrigins(env).has(origin);
  if (!ownPage && (await bearsPlatformSession(headers, env.DB))) {
    headers = new Headers(headers);
    headers.delete("Authorization");
  }
  if (headers === request.headers) return request;
  return new Request(request, { headers });
}
