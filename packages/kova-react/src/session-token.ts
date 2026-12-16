export function shouldMintAppSessionToken(input: {
  publishableKey?: string;
  sessionToken: string | null;
  isPending: boolean;
}): boolean {
  return Boolean(input.publishableKey) && !input.sessionToken && !input.isPending;
}

export type AuthSessionPayload = {
  session?: {
    id?: string;
    token?: string | null;
    activeOrganizationId?: string | null;
  } | null;
  user?: {
    id: string;
    name?: string | null;
    email?: string;
  } | null;
} | null;

export function readAuthSessionPayload(data: unknown): AuthSessionPayload {
  if (!data || typeof data !== "object") return null;
  return data as AuthSessionPayload;
}

/**
 * The consent page URL from a `session-token` answer of 403
 * `consent_required`: the user is signed in to Kova but has not allowed this
 * app yet. Null for anything else.
 */
export function readConsentUrl(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const { error, consentUrl } = data as { error?: unknown; consentUrl?: unknown };
  if (error !== "consent_required" || typeof consentUrl !== "string") return null;
  try {
    const url = new URL(consentUrl);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** The consent page URL with where to come back to. */
export function consentUrlReturningTo(consentUrl: string, returnTo: string): string {
  const url = new URL(consentUrl);
  url.searchParams.set("return_to", returnTo);
  return url.toString();
}

/** What `/session-token` and `/exchange-code` answer. Older servers send only `sessionToken`. */
export interface MintedSessionToken {
  sessionToken: string;
  userId?: string;
  /** ISO 8601. The session slides while used, so this is a floor, not a deadline. */
  expiresAt?: string;
}

export function readMintedSessionToken(data: unknown): MintedSessionToken | null {
  if (!data || typeof data !== "object") return null;
  const { sessionToken, userId, expiresAt } = data as Record<string, unknown>;
  if (typeof sessionToken !== "string" || !sessionToken) return null;
  return {
    sessionToken,
    ...(typeof userId === "string" ? { userId } : {}),
    ...(typeof expiresAt === "string" ? { expiresAt } : {}),
  };
}

/** How long a mint or code exchange may take before the SDK gives up on it. */
export const MINT_DEADLINE_MS = 8_000;

/**
 * A signal that aborts after `ms` or when any of `signals` aborts, and a
 * `done()` that stops the timer and detaches. Built by hand because
 * AbortSignal.timeout and AbortSignal.any are missing from older WebViews.
 */
export function deadlineSignal(
  ms: number,
  ...signals: (AbortSignal | undefined)[]
): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, ms);
  const outer = signals.filter((s): s is AbortSignal => s !== undefined);
  for (const s of outer) {
    if (s.aborted) abort();
    else s.addEventListener("abort", abort, { once: true });
  }
  return {
    signal: controller.signal,
    done: () => {
      clearTimeout(timer);
      for (const s of outer) s.removeEventListener("abort", abort);
    },
  };
}

/**
 * Better Auth paths that sign in with credentials typed into this page. With
 * app-owned persistence the SDK mints and persists the app token before such a
 * sign-in resolves.
 */
const CREDENTIAL_SIGN_IN_PATH =
  /\/(?:sign-in\/(?:email|username|phone-number)|sign-up\/email|two-factor\/verify-[^/?]+|passkey\/verify-authentication)(?:\?|$)/;

export function isCredentialSignInUrl(input: string): boolean {
  return CREDENTIAL_SIGN_IN_PATH.test(input);
}
