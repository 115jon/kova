/**
 * useAuth — combined auth state hook.
 *
 * A convenience hook that mirrors Clerk's `useAuth()` API for teams
 * already familiar with Clerk. Provides everything you need for a typical
 * "is the user signed in?" check without composing multiple hooks.
 *
 * @example
 * ```tsx
 * const { isSignedIn, isLoaded, userId, getToken } = useAuth();
 * if (!isLoaded) return <Skeleton />;
 * if (!isSignedIn) return null;
 * ```
 */

import { useCallback } from "react";
import { createKovaAuthClient } from "../client";
import { useKovaAuth } from "../context";
import { consentUrlReturningTo, readAuthSessionPayload } from "../session-token";

export interface UseAuthReturn {
  /** `false` until the initial session check completes (prevents flash of wrong UI). */
  isLoaded: boolean;
  /** `true` when a valid session exists. */
  isSignedIn: boolean;
  /** The current user's ID, or `null` if not signed in. */
  userId: string | null;
  /** HMAC session token (the raw Better Auth token), or `null`. */
  sessionId: string | null;
  orgId: string | null;
  orgRole: string | null;
  /** Return the current raw session token for bearer-authenticated app APIs. */
  getToken: () => Promise<string | null>;
  /**
   * Imperatively sign out, then go to `callbackURL` (default
   * `afterSignOutUrl`). Pass `false` to stay on the page.
   */
  signOut: (callbackURL?: string | false) => Promise<void>;
  /**
   * True when the browser is signed in to Kova but the user has not yet
   * allowed this app to use their account. `requestConsent()` asks them.
   */
  consentRequired: boolean;
  /**
   * Sends the browser to Kova's consent page, which comes back to `returnTo`
   * (default: the current page) once the user decides. A no-op when no
   * consent is needed.
   */
  requestConsent: (returnTo?: string) => void;
}

export function useAuth(): UseAuthReturn {
  const {
    client,
    authUrl,
    publishableKey,
    afterSignOutUrl,
    sessionResult,
    clearSessionToken,
    hasBearerSession,
    sessionToken,
    consentUrl,
    startAttempt,
  } = useKovaAuth();
  // Shared session subscription — avoids a duplicate get-session request.
  const result = sessionResult;

  const isLoaded = !result.isPending;
  const session = readAuthSessionPayload(result.data);
  const user = session?.user ?? null;
  const rawSession = session?.session ?? null;
  const rawSessionToken =
    (rawSession as { token?: string | null } | null)?.token ?? null;

  const signOut = useCallback(
    async (callbackURL?: string | false) => {
      const dest = callbackURL ?? afterSignOutUrl;
      const owner = await startAttempt("signout");
      if (owner === false) return;
      const signal = owner ? { signal: owner } : {};
      if (hasBearerSession) {
        // Cross-origin Bearer flow: revoke this app-scoped session token, end
        // this app's sessions for the browser (Kova's keyed sign-out, which
        // leaves the Kova session and other apps alone and stops the cookie
        // minting a new token), and only then clear the token locally.
        if (sessionToken && publishableKey) {
          try {
            await fetch(
              `${authUrl}/api/pub/apps/${publishableKey}/revoke-session`,
              {
                method: "POST",
                headers: { Authorization: `Bearer ${sessionToken}` },
                ...signal,
              },
            );
          } catch {}
        }
        try {
          await createKovaAuthClient({
            authUrl,
            publishableKey,
          }).signOut(owner ? { fetchOptions: signal } : undefined);
        } catch {}
        // A newer attempt took over: the token is its, not ours to clear.
        if (owner?.aborted) return;
        clearSessionToken();
        if (dest !== false && typeof window !== "undefined") {
          window.location.href = dest;
        }
      } else {
        // Same-origin cookie flow: call the server to invalidate ONLY this specific session.
        // Using `client.signOut()` with multi-session enabled deletes ALL sessions on the device.
        if (rawSessionToken && (client as any).multiSession) {
          await (client as any).multiSession.revokeDeviceSession({
            sessionToken: rawSessionToken,
          });
        } else {
          try {
            await client.signOut();
          } catch {}
        }

        if (dest !== false && !owner?.aborted && typeof window !== "undefined") {
          window.location.href = dest;
        }
      }
    },
    [
      afterSignOutUrl,
      authUrl,
      clearSessionToken,
      client,
      hasBearerSession,
      publishableKey,
      rawSessionToken,
      sessionToken,
      startAttempt,
    ],
  );

  const requestConsent = useCallback(
    (returnTo?: string) => {
      if (!consentUrl || typeof window === "undefined") return;
      window.location.assign(consentUrlReturningTo(consentUrl, returnTo ?? window.location.href));
    },
    [consentUrl],
  );

  const activeOrgId =
    (rawSession as { activeOrganizationId?: string | null } | null)
      ?.activeOrganizationId ?? null;

  return {
    isLoaded,
    isSignedIn: !!user,
    userId: user?.id ?? null,
    sessionId: sessionToken ?? rawSessionToken ?? null,
    orgId: activeOrgId,
    orgRole: null,
    getToken: async () => sessionToken ?? rawSessionToken ?? null,
    signOut,
    consentRequired: !user && consentUrl !== null,
    requestConsent,
  };
}
