/**
 * One-time, per-user consent for an SDK app to use the visitor's Kova account.
 *
 * An app holding its publishable key, on one of its listed origins, can ask
 * Kova to turn the browser's Kova session (the auth-domain cookie) into an app
 * session: GET /api/auth/get-session with the key, POST
 * /api/pub/apps/:pk/session-token and /me, and the social bounces on Kova's
 * own host (/api/hosted/oauth-complete). An app can trigger every one of them
 * without the user choosing it, so each one first needs:
 *
 * - the app to be first-party (application.first_party, set by platform
 *   admins only), or
 * - an app_consent row for (user, app), written when the user allows the app
 *   on Kova's own /consent page, or when they sign in through the app's own
 *   form with their credentials (lib/token-scope).
 *
 * Without it, get-session answers null with a `Kova-Consent-Required` header
 * and session-token answers 403 `consent_required`, both carrying the URL of
 * the hosted consent page.
 */
import { type Application, isOriginAllowed, isRedirectUriAllowed } from "../applications";

/** Response header on a keyed get-session that needs consent: the consent page URL. */
export const CONSENT_REQUIRED_HEADER = "Kova-Consent-Required";

/** True when `userId` may use `app` without being asked. Fails closed. */
export async function hasAppConsent(
  db: D1Database,
  userId: string,
  app: Pick<Application, "id" | "first_party">,
): Promise<boolean> {
  if (app.first_party) return true;
  try {
    const row = await db
      .prepare("SELECT 1 AS granted FROM app_consent WHERE user_id = ? AND app_id = ? LIMIT 1")
      .bind(userId, app.id)
      .first();
    return !!row;
  } catch {
    return false;
  }
}

/** Records the user's consent for the app. Idempotent; never throws. */
export async function grantAppConsent(db: D1Database, userId: string, appId: string): Promise<boolean> {
  try {
    const result = await db
      .prepare("INSERT OR IGNORE INTO app_consent (user_id, app_id, created_at) VALUES (?, ?, ?)")
      .bind(userId, appId, Date.now())
      .run();
    return Number(result.meta?.changes ?? 0) > 0;
  } catch {
    return false;
  }
}

/**
 * The hosted consent page on Kova's own host. `returnTo` is where the page
 * sends the browser afterwards; the SDK adds it when it has none here.
 */
export function consentPageUrl(authUrl: string, publishableKey: string, returnTo?: string | null): string {
  const url = new URL("/consent", authUrl);
  url.searchParams.set("pk", publishableKey);
  if (returnTo) url.searchParams.set("return_to", returnTo);
  return url.toString();
}

/** The social bounce on Kova's own host (SDK and hosted), which may come back through consent. */
const SDK_BOUNCE_PATH = "/api/hosted/oauth-complete";

/**
 * Where the consent page may send the browser for `app`: one of the app's
 * redirect URIs, a page on one of its allowed origins, or the social bounce
 * on Kova's own host (the SDK one for the same key, or a hosted one with its
 * signed context), which checks its own destination again.
 */
export function isConsentReturnAllowed(app: Application, returnTo: string, authUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(returnTo);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return isRedirectUriAllowed(app, returnTo);
  if (url.username || url.password) return false;
  let kova: URL;
  try {
    kova = new URL(authUrl);
  } catch {
    return false;
  }
  if (url.origin === kova.origin) {
    if (url.pathname !== SDK_BOUNCE_PATH) return false;
    // The hosted bounce's signed context names its app; the bounce checks it
    // and asks again for any other app.
    if (url.searchParams.get("ctx")) return true;
    if (url.searchParams.get("mode") !== "sdk") return false;
    const pk = url.searchParams.get("pk");
    return !!pk && (pk === app.publishable_key || pk === app.legacy_publishable_key);
  }
  return isRedirectUriAllowed(app, returnTo) || isOriginAllowed(app, url.origin);
}
