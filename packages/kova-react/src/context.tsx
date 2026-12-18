/**
 * KovaAuthProvider + useKovaAuth context
 *
 * Appearance priority (highest wins):
 *   component-level prop > provider-level prop > server-fetched > SDK defaults
 *
 * On mount, fetches /api/pub/apps/:pk/appearance and merges:
 *  - primaryColor, backgroundColor → CSS vars
 *  - enabledProviders → filters the OAuth buttons shown (no code change needed)
 *  - faviconUrl → optionally injected into <head> when manageFavicon is true
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { browserStorage, consumePendingState } from "./auth-state";
import { createKovaAuthClient, type KovaAuthClient } from "./client";
import { resolveAuthUrl } from "./key";
import { acceptMintedToken, adoptReplacing, credentialSignInFetch, exchangeTransferCode, requestSessionToken, revokeSessionToken, type HeldToken } from "./app-token";
import {
  readAuthSessionPayload,
  readConsentUrl,
  readMintedSessionToken,
  shouldMintAppSessionToken,
} from "./session-token";
import { injectAppearanceVars } from "./styles/inject";
import type {
  Appearance,
  AppearanceVariables,
  OAuthProvider,
  KovaAttemptKind,
  KovaAuthConfig,
  KovaTokenKind,
  KovaTokenSource,
} from "./types";

// ── Default appearance variables ─────────────────────────────────────────────

const DEFAULT_VARS: Required<AppearanceVariables> = {
  colorPrimary: "#026f8e",
  colorPrimaryHover: "#025a73",
  colorBackground: "#131515",
  colorSurface: "#1a1c1c",
  colorSurfaceRaised: "#222525",
  colorText: "#ffffff",
  colorTextSecondary: "#b8b8b8",
  colorTextTertiary: "#8a9090",
  colorBorder: "rgba(255,255,255,0.10)",
  colorBorderStrong: "rgba(255,255,255,0.18)",
  colorError: "#ff6b6b",
  colorSuccess: "#4ade80",
  colorWarning: "#ffb020",
  shadow: "0 8px 20px rgba(0,0,0,0.35)",
  borderRadius: "20px",
  borderRadiusSm: "12px",
  fontFamily: '"Archivo", system-ui, -apple-system, "Segoe UI", sans-serif',
  fontFamilyMono: '"IBM Plex Mono", ui-monospace, monospace',
  fontSize: "15px",
};

const ALL_OAUTH_PROVIDERS: OAuthProvider[] = [
  { id: "google", label: "Google" },
  { id: "discord", label: "Discord" },
  { id: "github", label: "GitHub" },
  { id: "microsoft", label: "Microsoft" },
  { id: "apple", label: "Apple" },
  { id: "facebook", label: "Facebook" },
];
const DEFAULT_OAUTH_PROVIDERS = ALL_OAUTH_PROVIDERS.filter((p) =>
  ["google", "discord", "github", "microsoft"].includes(p.id),
);

// ── Server appearance payload shape ──────────────────────────────────────────

export function appearanceLoadErrorMessage(err: unknown): string {
  if (err instanceof TypeError) {
    return "This origin is not allowed to talk to the auth server. Add it to the application's allowed origins.";
  }
  if (err instanceof Error && err.message) return err.message;
  return "Could not load sign-in settings.";
}

export interface ServerAppearance {
  displayName: string;
  logoUrl: string | null;
  faviconUrl: string | null;
  primaryColor: string | null;
  backgroundColor: string | null;
  theme: "dark" | "light" | "auto";
  homeUrl: string | null;
  termsUrl: string | null;
  privacyUrl: string | null;
  /** Whether the app has paid to suppress the kova-auth badge. */
  hideBranding: boolean;
  /** Provider IDs enabled in the dashboard, e.g. ["google","github"] */
  enabledProviders: string[];
}

// ── Context value ────────────────────────────────────────────────────────────

export interface KovaAuthContextValue {
  client: KovaAuthClient;
  authUrl: string;
  /** The publishable key used to initialise this Provider instance. */
  publishableKey?: string;
  appearance: Appearance;
  vars: Required<AppearanceVariables>;
  oauthProviders: OAuthProvider[];
  /** Live server-fetched branding — null until the first fetch resolves. */
  serverAppearance: ServerAppearance | null;
  /** True once server appearance has resolved, failed, or immediately when no publishable key is used. */
  isAppearanceLoaded: boolean;
  /** Why appearance loading failed, if it did. Null while loading or after a successful fetch. */
  appearanceError: string | null;
  /** Re-run the public appearance fetch. */
  retryAppearance: () => void;
  /**
   * Error code the auth server put on the return URL as `kova_auth_error`
   * (an expired or invalid emailed link). Read once on load; the cards show it.
   */
  authError: string | null;
  afterSignInUrl: string;
  afterSignUpUrl: string;
  afterSignOutUrl: string;
  mode: "live" | "test";
  isPlatformAdmin: boolean;
  /** Shared session subscription — sourced once from client.useSession(). */
  sessionResult: ReturnType<KovaAuthClient["useSession"]>;
  /** Raw Better Auth session token suitable for Authorization: Bearer. */
  sessionToken: string | null;
  /**
   * Clears the in-memory Bearer session token (cross-origin SDK sign-out).
   *
   * Calling this forgets the token in this browser without ending it on the
   * auth server. `useAuth().signOut()` ends it: from an app's own origin,
   * Kova's sign-out ends this app's sessions in this browser only, and the
   * user stays signed in to Kova and to other apps.
   */
  clearSessionToken: () => void;
  /**
   * True when a cross-origin Bearer token is active (OAuth transfer flow).
   * Components can use this to adjust sign-out behaviour.
   */
  hasBearerSession: boolean;
  /**
   * Kova's consent page for this app, when the browser is signed in to Kova
   * but the user has not yet allowed this app to use their account. Null
   * otherwise. `useAuth().requestConsent()` goes there and back.
   */
  consentUrl: string | null;
  /**
   * Announces an auth attempt to the app's `attemptStart`. Resolves to the
   * attempt's signal, `false` when the app refused it, or undefined.
   */
  startAttempt: (kind: KovaAttemptKind, state?: string) => Promise<AbortSignal | false | undefined>;
}

const KovaAuthContext = createContext<KovaAuthContextValue | null>(null);
KovaAuthContext.displayName = "KovaAuthContext";

function sessionStorageKey(publishableKey?: string) {
  return publishableKey ? `kova-auth:${publishableKey}:session-token` : null;
}

function readStoredSessionToken(publishableKey?: string) {
  if (typeof window === "undefined") return null;
  const key = sessionStorageKey(publishableKey);
  return key ? window.localStorage.getItem(key) : null;
}

function writeStoredSessionToken(
  publishableKey: string | undefined,
  token: string | null,
) {
  if (typeof window === "undefined") return;
  const key = sessionStorageKey(publishableKey);
  if (!key) return;
  if (token) window.localStorage.setItem(key, token);
  else window.localStorage.removeItem(key);
}

// ── Provider ─────────────────────────────────────────────────────────────────

export interface KovaAuthProviderProps extends KovaAuthConfig {
  children: ReactNode;
}

export function KovaAuthProvider({
  children,
  publishableKey,
  authUrl,
  plugins,
  appearance,
  appAppearance,
  oauthProviders,
  manageFavicon = false,
  sessionOptions,
  initialSessionToken,
  onSessionTokenChange,
  persist,
  attemptStart,
  isPlatformAdmin = false,
  afterSignInUrl = "/",
  afterSignUpUrl = "/",
  afterSignOutUrl = "/sign-in",
  ...rest
}: KovaAuthProviderProps & { isPlatformAdmin?: boolean }) {
  void rest;

  // Derive mode from the publishable key prefix:
  //   pk_live_ → "live"  (production)
  //   pk_dev_ / pk_test_ → "test"  (shows Development badge)
  //   fallback (authUrl-only) → "live"
  const mode = useMemo<"live" | "test">(() => {
    if (!publishableKey) return "live";
    return publishableKey.startsWith("pk_live_") ? "live" : "test";
  }, [publishableKey]);

  const resolvedAuthUrl = useMemo(
    () => resolveAuthUrl({ publishableKey, authUrl }),

    [publishableKey, authUrl],
  );

  // ── Session token for cross-origin Bearer auth ───────────────────────────────
  // Declared BEFORE `client` so the useMemo below can reference it as a dep.
  // When null (normal same-origin flow), the client is created without a Bearer
  // header. When set (after exchange-code on cross-origin OAuth return), the
  // client is recreated exactly once with the Authorization header injected.
  // An app that owns persistence (`persist`) seeds the token itself.
  const ownsPersistence = persist !== undefined;
  const [sessionToken, setSessionToken] = useState<string | null>(
    () => initialSessionToken ?? (ownsPersistence ? null : readStoredSessionToken(publishableKey)),
  );
  // The app's callbacks, read at call time so inline functions do not restart
  // effects or rebuild the client.
  const onSessionTokenChangeRef = useRef(onSessionTokenChange);
  onSessionTokenChangeRef.current = onSessionTokenChange;
  const persistRef = useRef(persist);
  persistRef.current = persist;
  const attemptStartRef = useRef(attemptStart);
  attemptStartRef.current = attemptStart;

  // The token this provider holds right now and whose it is, for a mint or
  // exchange to see which account it replaces. Every change of the held token
  // goes through setPersistentSessionToken below; only a mint or exchange says
  // whose a token is, and get-session fills that in for any other token.
  const heldRef = useRef<HeldToken>({ token: sessionToken, userId: null });

  const setPersistentSessionToken = useCallback(
    (token: string | null, info?: KovaTokenSource) => {
      if (!ownsPersistence) writeStoredSessionToken(publishableKey, token);
      heldRef.current = { token, userId: (token && info?.userId) || null };
      setSessionToken(token);
      onSessionTokenChangeRef.current?.(token, info);
    },
    [publishableKey, ownsPersistence],
  );
  const clearSessionToken = useCallback(
    () => setPersistentSessionToken(null),
    [setPersistentSessionToken],
  );

  useEffect(() => {
    if (initialSessionToken === undefined) return;
    setPersistentSessionToken(initialSessionToken);
  }, [initialSessionToken, setPersistentSessionToken]);

  const startAttempt = useCallback(
    async (kind: KovaAttemptKind, state?: string): Promise<AbortSignal | false | undefined> =>
      (await attemptStartRef.current?.(kind, state)) ?? undefined,
    [],
  );

  // Hands a mint or exchange answer to the app's `persist`, then adopts it.
  // A new token that replaces a different one (another account signed in
  // over this one) ends the replaced session on Kova too.
  const acceptMinted = useCallback(
    (data: unknown, kind: KovaTokenKind, signal?: AbortSignal) =>
      acceptMintedToken(data, kind, signal, persistRef.current, (token, source) =>
        adoptReplacing(
          heldRef.current,
          { token, userId: source.userId },
          () => setPersistentSessionToken(token, source),
          (previous) =>
            publishableKey && revokeSessionToken({ publishableKey, token: previous, authUrl: resolvedAuthUrl })),
      ),
    [setPersistentSessionToken, publishableKey, resolvedAuthUrl],
  );

  // Signed in to Kova, but this app needs the user's consent first
  // (the session-token mint answers 403 consent_required).
  const [consentUrl, setConsentUrl] = useState<string | null>(null);

  // Mints this browser's app token from its Kova session. `owner` is the
  // attempt's signal (handed to persist); `cancel` only stops the request.
  const mintSessionToken = useCallback(
    async (kind: KovaTokenKind, owner?: AbortSignal, cancel?: AbortSignal): Promise<boolean> => {
      if (!publishableKey) return false;
      const data = await requestSessionToken(resolvedAuthUrl, publishableKey, [owner, cancel]);
      if (await acceptMinted(data, kind, owner)) {
        setConsentUrl(null);
        return true;
      }
      if (!owner?.aborted) setConsentUrl(readConsentUrl(data));
      return false;
    },
    [acceptMinted, publishableKey, resolvedAuthUrl],
  );
  const mintRef = useRef(mintSessionToken);
  mintRef.current = mintSessionToken;

  const signInFetch = useMemo(
    () => credentialSignInFetch(startAttempt, (kind, owner) => mintRef.current(kind, owner)),
    [startAttempt],
  );

  // ── Auth client — recreated only when Bearer token changes ────────────────
  const client = useMemo(
    () =>
      createKovaAuthClient({
        authUrl: resolvedAuthUrl,
        publishableKey,
        plugins,
        sessionOptions,
        fetchOptions: {
          ...(sessionToken ? { headers: { Authorization: `Bearer ${sessionToken}` } } : {}),
          // With app-owned persistence, a credentials sign-in resolves only
          // once the app token is minted and persisted (or refused).
          ...(ownsPersistence ? { customFetchImpl: signInFetch } : {}),
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resolvedAuthUrl, publishableKey, sessionToken, ownsPersistence],
  );

  // ── Single session subscription — shared across all hooks ────────────────
  const sessionResult = client.useSession();

  // Learn whose the held token is from a get-session answer for that same token.
  const sessionPayload = readAuthSessionPayload(sessionResult.data);
  const answeredToken = sessionPayload?.session?.token ?? null;
  const answeredUserId = sessionPayload?.user?.id ?? null;
  useEffect(() => {
    const held = heldRef.current;
    if (held.token && !held.userId && answeredUserId && answeredToken === held.token) {
      heldRef.current = { token: held.token, userId: answeredUserId };
    }
  }, [answeredToken, answeredUserId]);

  useEffect(() => {
    if (
      !shouldMintAppSessionToken({
        publishableKey,
        sessionToken,
        isPending: sessionResult.isPending,
      })
    ) {
      return;
    }

    const cancel = new AbortController();
    void startAttempt("mint")
      .then((owner) => (owner === false || cancel.signal.aborted ? false : mintSessionToken("mint", owner, cancel.signal)))
      .catch(() => {
        /* best-effort: normal sign-in still redirects if needed */
      });

    return () => cancel.abort();
  }, [
    mintSessionToken,
    publishableKey,
    sessionResult.isPending,
    sessionToken,
    startAttempt,
  ]);

  const [authError, setAuthError] = useState<string | null>(null);

  // ── Detect OAuth transfer code on mount ──────────────────────────────────
  // After the cross-origin OAuth flow lands at the consumer app with
  // ?kova_auth_code=xfr_..., we clean the URL immediately (prevents Referer
  // leakage) then exchange the 60s single-use code for the raw session token.
  useEffect(() => {
    if (typeof window === "undefined" || !publishableKey) return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("kova_auth_code");
    if (!code) return;
    const state = params.get("state");

    const cleanUrl = new URL(window.location.href);
    for (const k of ["kova_auth_code", "code", "state"]) cleanUrl.searchParams.delete(k);
    window.history.replaceState({}, "", cleanUrl.toString());

    if (!state) {
      console.warn("[KovaAuth] kova_auth_code arrived without state. Build hosted sign-in links with createHostedSignInUrl().");
      setAuthError("MISSING_STATE");
      return;
    }

    // Only a code for a flow this browser started may sign it in (login CSRF).
    if (!consumePendingState(browserStorage(), publishableKey, state)) {
      setAuthError("STATE_MISMATCH");
      return;
    }

    void (async () => {
      const owner = await startAttempt("exchange", state);
      if (owner === false) {
        setAuthError("STATE_MISMATCH");
        return;
      }
      const minted: { token?: string } = {};
      const outcome = await exchangeTransferCode(resolvedAuthUrl, publishableKey, code, owner, async (data) => {
        minted.token = readMintedSessionToken(data)?.sessionToken;
        return acceptMinted(data, "exchange", owner);
      });
      if (outcome === "superseded") return;
      if (outcome !== "ok") {
        setAuthError(outcome);
        return;
      }
      const token = minted.token;
      // Register the user in app_user immediately with the Bearer token.
      // The mount-time /me call fires before the token is ready and may fail
      // cross-origin (SameSite=None cookie blocked). This call is the reliable
      // fallback that runs as soon as we have a valid token.
      void fetch(`${resolvedAuthUrl}/api/pub/apps/${publishableKey}/me`, {
        method: "POST",
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {
        /* best-effort */
      });
    })().catch(() => {
      /* best-effort */
    });
  }, [resolvedAuthUrl, publishableKey, acceptMinted, startAttempt]); // intentionally run once on mount

  // A failed emailed link or provider sign-in returns here as ?kova_auth_error=CODE
  // (or ?error=oauth). Clean the URL like the code above, and keep the code for
  // the cards to show.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    // Kova's consent page sends a declined user back with ?kova_consent=denied.
    const failure = params.get("kova_auth_error")
      ?? (params.get("error") === "oauth" ? "OAUTH" : null)
      ?? (params.get("kova_consent") === "denied" ? "CONSENT_DENIED" : null);
    if (!failure) return;
    setAuthError(failure);
    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete("kova_auth_error");
    cleanUrl.searchParams.delete("kova_consent");
    if (params.get("error") === "oauth") cleanUrl.searchParams.delete("error");
    cleanUrl.searchParams.delete("state");
    window.history.replaceState({}, "", cleanUrl.toString());
  }, []);

  useEffect(() => {
    if (!sessionToken) return;
    void sessionResult.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionToken]);

  // ── Server appearance ─────────────────────────────────────────────────────
  const [fetchedAppearance, setServerAppearance] =
    useState<ServerAppearance | null>(null);
  const serverAppearance = appAppearance ?? fetchedAppearance;
  const [appearanceError, setAppearanceError] = useState<string | null>(null);
  const [appearanceRetry, setAppearanceRetry] = useState(0);
  const retryAppearance = useCallback(() => {
    setAppearanceError(null);
    setAppearanceRetry((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!publishableKey || appAppearance) return;
    let cancelled = false;
    // Public endpoint — KV-cached server-side (5 min TTL).
    // cache: "no-store" bypasses the browser cache so we always reflect the
    // latest KV value. This prevents Cloudflare's CDN from serving a stale
    // appearance after the operator changes colors in the dashboard.
    void fetch(`${resolvedAuthUrl}/api/pub/apps/${publishableKey}/appearance`, {
      cache: "no-store",
    })
      .then(async (r) => {
        if (r.ok) return r.json() as Promise<ServerAppearance>;
        throw new Error(`Appearance request failed (${r.status})`);
      })
      .then((data) => {
        if (cancelled) return;
        setServerAppearance(data);
        setAppearanceError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setAppearanceError(appearanceLoadErrorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [resolvedAuthUrl, publishableKey, appAppearance, appearanceRetry]);

  // Inject/update favicon from server only when explicitly enabled.
  // Embedded SDK components should not overwrite the host site's favicon.
  useEffect(() => {
    if (!manageFavicon) return;
    const url = serverAppearance?.faviconUrl;
    if (!url) return;
    let el = document.querySelector<HTMLLinkElement>("link[rel~='icon']");
    if (!el) {
      el = document.createElement("link");
      el.rel = "icon";
      document.head.appendChild(el);
    }
    el.href = url;
  }, [manageFavicon, serverAppearance?.faviconUrl]);

  // ── Merge: defaults → server colors → developer prop ─────────────────────
  const vars = useMemo<Required<AppearanceVariables>>(() => {
    const serverOverrides: Partial<AppearanceVariables> = serverAppearance
      ? {
          ...(serverAppearance.primaryColor
            ? { colorPrimary: serverAppearance.primaryColor }
            : {}),
          ...(serverAppearance.primaryColor
            ? { colorPrimaryHover: serverAppearance.primaryColor }
            : {}),
          ...(serverAppearance.backgroundColor
            ? { colorBackground: serverAppearance.backgroundColor }
            : {}),
        }
      : {};
    const merged = {
      ...DEFAULT_VARS,
      ...serverOverrides,
      ...(appearance?.variables ?? {}),
    };
    if (
      !appearance?.variables?.colorPrimaryHover &&
      merged.colorPrimary !== DEFAULT_VARS.colorPrimary
    ) {
      merged.colorPrimaryHover = merged.colorPrimary;
    }
    return merged;
  }, [serverAppearance, appearance?.variables]);

  const styleIdRef = useRef<string | null>(null);
  useEffect(() => {
    styleIdRef.current = injectAppearanceVars(vars, styleIdRef.current);
  }, [vars]);

  // ── OAuth providers: server list → developer override ────────────────────
  const resolvedProviders = useMemo<OAuthProvider[]>(() => {
    if (oauthProviders) return oauthProviders;
    if (serverAppearance) {
      return ALL_OAUTH_PROVIDERS.filter((p) =>
        serverAppearance.enabledProviders.includes(p.id),
      );
    }
    return DEFAULT_OAUTH_PROVIDERS;
  }, [oauthProviders, serverAppearance]);

  const value = useMemo<KovaAuthContextValue>(
    () => ({
      client,
      authUrl: resolvedAuthUrl,
      publishableKey,
      appearance: appearance ?? {},
      vars,
      oauthProviders: resolvedProviders,
      serverAppearance,
      isAppearanceLoaded:
        !publishableKey || serverAppearance !== null || appearanceError !== null,
      appearanceError,
      retryAppearance,
      authError,
      afterSignInUrl,
      afterSignUpUrl,
      afterSignOutUrl,
      mode,
      isPlatformAdmin,
      sessionResult,
      sessionToken:
        sessionToken ??
        readAuthSessionPayload(sessionResult.data)?.session?.token ??
        null,
      clearSessionToken,
      hasBearerSession: sessionToken !== null,
      consentUrl,
      startAttempt,
    }),
    [
      client,
      resolvedAuthUrl,
      publishableKey,
      appearance,
      vars,
      resolvedProviders,
      serverAppearance,
      appearanceError,
      retryAppearance,
      authError,
      afterSignInUrl,
      afterSignUpUrl,
      afterSignOutUrl,
      mode,
      isPlatformAdmin,
      sessionResult,
      clearSessionToken,
      sessionToken,
      consentUrl,
      startAttempt,
    ],
  );

  return (
    <KovaAuthContext.Provider value={value}>
      {children}
    </KovaAuthContext.Provider>
  );
}

// ── useKovaAuth ─────────────────────────────────────────────────────────────

export function useKovaAuth(): KovaAuthContextValue {
  const ctx = useContext(KovaAuthContext);
  if (!ctx) {
    throw new Error(
      "[KovaAuth] `useKovaAuth` was called outside of <KovaAuthProvider>. " +
        "Make sure your component is a descendant of <KovaAuthProvider>.",
    );
  }
  return ctx;
}

// ── mergeAppearance ───────────────────────────────────────────────────────────

export function mergeAppearance(
  base: Appearance,
  override?: Appearance,
): Appearance {
  if (!override) return base;
  return {
    variables: { ...base.variables, ...override.variables },
    elements: { ...base.elements, ...override.elements },
  };
}
