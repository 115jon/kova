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
 *   session (routes/auth.ts), and an app may end the browser's SSO session
 *   when its user signs out.
 * - /api/auth/callback/* and /api/auth/oauth2/callback/*: the identity
 *   provider posts back (Sign in with Apple's form_post carries its Origin).
 *
 * First-party origins (the auth server and dashboard, firstPartyOrigins) and
 * requests with no Origin (navigations, server-to-server calls) are left alone.
 * A hosted sign-in host (slug.auth..., or an app's custom domain) has its own
 * cookie, which only that host's own pages may use.
 * A bearer token still works: only the session cookies are dropped, so
 * mid-sign-in cookies (two_factor, passkey challenge) keep working.
 */
import { getApplicationByPublishableKey, isOriginAllowed } from "../applications";
import { firstPartyOrigins, type FirstPartyHosts } from "../middleware/cors";
import { withoutSessionCookies } from "./bearer-headers";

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
  const app = await getApplicationByPublishableKey(db, pk).catch(() => null);
  return !!app && isOriginAllowed(app, origin);
}

/**
 * The request with its session cookies removed when its Origin may not use
 * them, or the request itself.
 */
export async function scopeSessionCookies(
  request: Request,
  env: FirstPartyHosts & { DB: D1Database },
): Promise<Request> {
  const origin = request.headers.get("Origin");
  if (!origin || !request.headers.get("Cookie")) return request;
  if (await cookieAllowed(request, origin, env.DB, env)) return request;
  const headers = withoutSessionCookies(request.headers);
  if (headers === request.headers) return request;
  return new Request(request, { headers });
}
