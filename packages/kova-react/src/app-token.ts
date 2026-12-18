/**
 * Getting an app bearer token and handing it to the app: the mint request,
 * the `persist` hand-off, and the credentials sign-in wrapper. Plain functions,
 * so the provider stays thin and these run in tests without a DOM.
 */

import { emailLinkCallbackUrl } from "./auth-result";
import { browserStorage, createPendingState } from "./auth-state";
import { resolveAuthUrl } from "./key";
import { MINT_DEADLINE_MS, deadlineSignal, isCredentialSignInUrl, readMintedSessionToken } from "./session-token";
import type { KovaAttemptKind, KovaTokenKind, KovaTokenSource } from "./types";

type StartAttempt = (kind: KovaAttemptKind, state?: string) => Promise<AbortSignal | false | undefined>;

/** Thrown when the app's `attemptStart` refuses a sign-in that would leave the page. */
export const ATTEMPT_REFUSED = "This sign-in could not start. Please try again.";

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/**
 * Passes a mint or exchange answer to `persist` (when the app owns storage),
 * then to `adopt`. False when the answer has no token, the attempt was
 * superseded, or `persist` refused it.
 */
export async function acceptMintedToken(
  data: unknown,
  kind: KovaTokenKind,
  signal: AbortSignal | undefined,
  persist: ((token: string, source: KovaTokenSource) => Promise<boolean> | boolean) | undefined,
  adopt: (token: string, source: KovaTokenSource) => void,
): Promise<boolean> {
  const minted = readMintedSessionToken(data);
  if (!minted || signal?.aborted) return false;
  const source: KovaTokenSource = {
    kind,
    ...(signal ? { signal } : {}),
    ...(minted.userId ? { userId: minted.userId } : {}),
    ...(minted.expiresAt ? { expiresAt: minted.expiresAt } : {}),
  };
  if (persist && !(await persist(minted.sessionToken, source))) return false;
  adopt(minted.sessionToken, source);
  return true;
}

/**
 * Ends one app session on Kova: POST /:pk/revoke-session, authorized by that
 * session's own token. Kova deletes only the session the token names, and only
 * for this app, so a call can never end any other session. Resolves true when
 * Kova answered 2xx, false when the request failed; it never throws.
 *
 * Call it for a token your app drops on its own, such as one it held outside
 * the provider. A token a new sign-in replaced goes through
 * `revokeSupersededSession` instead.
 */
export async function revokeSessionToken(o: {
  publishableKey: string;
  token: string;
  authUrl?: string;
  fetchImpl?: Fetch;
}): Promise<boolean> {
  const authUrl = resolveAuthUrl({ publishableKey: o.publishableKey, ...(o.authUrl ? { authUrl: o.authUrl } : {}) });
  try {
    const r = await (o.fetchImpl ?? fetch)(`${authUrl}/api/pub/apps/${o.publishableKey}/revoke-session`, {
      method: "POST",
      headers: { Authorization: `Bearer ${o.token}` },
      // Survives the page navigating away right after a switch.
      keepalive: true,
    });
    return r.ok;
  } catch {
    return false;
  }
}

/** What Kova did with a superseded token; see `revokeSupersededSession`. */
export type SupersededResult = "revoked" | "same_user" | "same_token" | "not_found";

/**
 * Asks Kova to end `previous`, the app session a new sign-in replaced: POST
 * /:pk/revoke-superseded, authorized by the new `token`. Kova decides from its
 * own records, so the browser need not know whose `previous` was. It revokes
 * `previous` only when it is a live session of this app held by a different
 * user; the same user signing in again keeps it (other tabs may still use it),
 * and an unknown, expired or other app's token is ignored. Resolves to what
 * Kova did, or null when the request failed; it never throws.
 *
 * The provider calls this itself when a mint or exchange replaces its token.
 */
export async function revokeSupersededSession(o: {
  publishableKey: string;
  token: string;
  previous: string;
  authUrl?: string;
  fetchImpl?: Fetch;
}): Promise<SupersededResult | null> {
  if (!o.previous || o.previous === o.token) return "same_token";
  const authUrl = resolveAuthUrl({ publishableKey: o.publishableKey, ...(o.authUrl ? { authUrl: o.authUrl } : {}) });
  try {
    const r = await (o.fetchImpl ?? fetch)(`${authUrl}/api/pub/apps/${o.publishableKey}/revoke-superseded`, {
      method: "POST",
      headers: { Authorization: `Bearer ${o.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ previous: o.previous }),
      // Survives the page navigating away right after a switch.
      keepalive: true,
    });
    if (!r.ok) return null;
    const body = (await r.json().catch(() => null)) as { result?: unknown } | null;
    return typeof body?.result === "string" ? body.result as SupersededResult : null;
  } catch {
    return null;
  }
}

/**
 * POST /session-token within MINT_DEADLINE_MS. Resolves to the answer body
 * (a token, or 403 consent_required), or null for any other status. Throws
 * when the request fails, times out, or `signals` abort.
 */
export async function requestSessionToken(
  authUrl: string,
  publishableKey: string,
  signals: (AbortSignal | undefined)[] = [],
  fetchImpl: Fetch = fetch,
): Promise<unknown> {
  const deadline = deadlineSignal(MINT_DEADLINE_MS, ...signals);
  try {
    const r = await fetchImpl(`${authUrl}/api/pub/apps/${publishableKey}/session-token`, {
      method: "POST",
      credentials: "include",
      headers: { "X-Publishable-Key": publishableKey },
      signal: deadline.signal,
    });
    const data: unknown = r.ok || r.status === 403 ? await r.json() : null;
    if (deadline.signal.aborted) throw new Error("[KovaAuth] session-token request aborted");
    return data;
  } finally {
    deadline.done();
  }
}

/**
 * A fetch for the Better Auth client that, around a credentials sign-in,
 * announces the attempt and mints the app token before resolving. Other
 * requests pass straight through. A second factor still to come (2FA
 * redirect) mints after that factor instead.
 */
export function credentialSignInFetch(
  startAttempt: (kind: "credentials") => Promise<AbortSignal | false | undefined>,
  mint: (kind: "credentials", owner?: AbortSignal) => Promise<unknown>,
  fetchImpl: Fetch = fetch,
): Fetch {
  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!isCredentialSignInUrl(url)) return fetchImpl(input, init);
    const owner = await startAttempt("credentials");
    if (owner === false) throw new Error("[KovaAuth] The app refused this sign-in attempt.");
    const response = await fetchImpl(input, init);
    if (!response.ok) return response;
    const body = (await response.clone().json().catch(() => null)) as { twoFactorRedirect?: unknown } | null;
    if (!body?.twoFactorRedirect) await mint("credentials", owner ?? undefined).catch(() => false);
    return response;
  };
}

/**
 * callbackURL for an emailed link (magic link, sign-up verification). With a
 * publishable key it records a pending state, announces the outbound attempt,
 * and returns through the bounce. Throws ATTEMPT_REFUSED when the app refuses.
 */
export async function outboundEmailLinkCallback(
  authUrl: string,
  publishableKey: string | undefined,
  dest: string,
  startAttempt: StartAttempt,
  storage: Storage | null = browserStorage(),
): Promise<string> {
  if (!publishableKey) return dest;
  const state = createPendingState(storage, publishableKey);
  if ((await startAttempt("outbound", state)) === false) throw new Error(ATTEMPT_REFUSED);
  return emailLinkCallbackUrl(authUrl, publishableKey, dest, state);
}

/**
 * How a transfer-code exchange ended. `INVALID_CODE`: Kova refused the code.
 * `EXCHANGE_FAILED`: no answer (deadline, network, server error); the code may
 * already be spent, so start a new sign-in rather than retry it. `superseded`:
 * a newer attempt took over, so nothing should be shown.
 */
export type ExchangeOutcome = "ok" | "INVALID_CODE" | "EXCHANGE_FAILED" | "superseded";

export async function exchangeTransferCode(
  authUrl: string,
  publishableKey: string,
  code: string,
  owner: AbortSignal | undefined,
  accept: (data: unknown) => Promise<boolean>,
  fetchImpl: Fetch = fetch,
): Promise<ExchangeOutcome> {
  const deadline = deadlineSignal(MINT_DEADLINE_MS, owner);
  let data: unknown;
  try {
    const r = await fetchImpl(`${authUrl}/api/pub/apps/${publishableKey}/exchange-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Publishable-Key": publishableKey },
      body: JSON.stringify({ code }),
      signal: deadline.signal,
    });
    if (r.status >= 500) return owner?.aborted ? "superseded" : "EXCHANGE_FAILED";
    data = r.ok ? await r.json() : null;
  } catch {
    return owner?.aborted ? "superseded" : "EXCHANGE_FAILED";
  } finally {
    deadline.done();
  }
  if (owner?.aborted) return "superseded";
  if (await accept(data)) return "ok";
  return owner?.aborted ? "superseded" : "INVALID_CODE";
}
