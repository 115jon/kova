/**
 * Getting an app bearer token and handing it to the app: the mint request,
 * the `persist` hand-off, and the credentials sign-in wrapper. Plain functions,
 * so the provider stays thin and these run in tests without a DOM.
 */

import { MINT_DEADLINE_MS, deadlineSignal, isCredentialSignInUrl, readMintedSessionToken } from "./session-token";
import type { KovaTokenKind, KovaTokenSource } from "./types";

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
