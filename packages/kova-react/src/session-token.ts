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
