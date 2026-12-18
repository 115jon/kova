/**
 * @kova/react
 *
 * Drop-in React SDK for kova-auth — the self-hosted Clerk alternative.
 *
 * Quick start:
 * ```tsx
 * import { KovaAuthProvider, SignIn, useUser } from "@kova/react";
 *
 * // Wrap your app:
 * <KovaAuthProvider publishableKey="pk_live_..." afterSignInUrl="/dashboard">
 *   <App />
 * </KovaAuthProvider>
 *
 * // Drop-in sign-in card:
 * <SignIn afterSignInUrl="/dashboard" />
 *
 * // Access the current user anywhere:
 * const { user, isSignedIn } = useUser();
 * ```
 */

// ── Provider ─────────────────────────────────────────────────────────────────
export { KovaAuthProvider } from "./context";
export type { KovaAuthProviderProps } from "./context";

// ── Components ───────────────────────────────────────────────────────────────
// UI building-blocks that can also be embedded in custom profile pages.
export { ConnectedAccounts } from "./components/ConnectedAccounts";
export { OrgSwitcher } from "./components/OrgSwitcher";
export { Protect } from "./components/Protect";
export { SignIn } from "./components/SignIn";
export { SignUp } from "./components/SignUp";
export { UserButton } from "./components/UserButton";
export { UserSecurity } from "./components/UserSecurity";
// Injects the components' stylesheet for custom markup built from data-ra-* elements.
export { useKovaBaseStyles } from "./styles/inject";

// ── Hooks ─────────────────────────────────────────────────────────────────────
export { useAuth } from "./hooks/use-auth";
export type { UseAuthReturn } from "./hooks/use-auth";

export { useLinkedAccounts } from "./hooks/use-linked-accounts";

export { useOrganization } from "./hooks/use-organization";
export { useSession } from "./hooks/use-session";
export { useSignIn } from "./hooks/use-sign-in";
export type { UseSignInReturn } from "./hooks/use-sign-in";
export { useSignUp } from "./hooks/use-sign-up";
export type { UseSignUpReturn } from "./hooks/use-sign-up";
export { useUser } from "./hooks/use-user";
export { useDeviceApproval } from "./hooks/use-device-approval";
export type { UseDeviceApprovalReturn } from "./hooks/use-device-approval";

/**
 * Rate-limit countdown hook + utilities.
 *
 * Use `useRateLimit()` to build custom forms that react to 429 responses.
 * Use `extractRetryAfter()` to parse `Retry-After` from any Better Auth error shape.
 */
export {
  extractRetryAfter,
  rateLimitMessage,
  useRateLimit,
} from "./hooks/use-rate-limit";
export type { UseRateLimitReturn } from "./hooks/use-rate-limit";

/**
 * Low-level context access — prefer the purpose-built hooks above.
 */
export { appearanceLoadErrorMessage, useKovaAuth } from "./context";
export { authErrorMessage } from "./auth-result";
export { createHostedSignInUrl, createPasswordResetUrl } from "./auth-state";
// Ends one app session by its own token (the provider does this for a token it replaces).
export { revokeSessionToken, revokeSupersededSession, type SupersededResult } from "./app-token";
export type { KovaAuthContextValue, ServerAppearance } from "./context";

// ── Client factory ────────────────────────────────────────────────────────────
export { createKovaAuthClient } from "./client";
export type { ClientOptions, KovaAuthClient } from "./client";

// ── Device challenges (vanilla, no React) ─────────────────────────────────────
export {
  DEFAULT_KOVA_URL,
  approveUrl,
  challengeCreateUrl,
  challengePollUrl,
  createDeviceChallenge,
  isDeviceChallengeId,
  pollDeviceChallenge,
  resolveApproveUrl,
} from "./device";
export type {
  CreateDeviceChallengeInput,
  DeviceChallenge,
  DeviceChallengeStatus,
} from "./device";


// ── Device sign-in (RFC 8628, vanilla, no React) ──────────────────────────────
export { startDeviceSignIn } from "./device-sign-in";
export type { DeviceSignIn, DeviceSignInOptions, DeviceSignInState } from "./device-sign-in";

// ── Device approval on your own /activate page (vanilla, no React) ────────────
export { approveDeviceRequest, denyDeviceRequest, getDeviceRequest, releaseDeviceRequest } from "./device-approval";
export type {
  DeviceApprovalError,
  DeviceApprovalErrorCode,
  DeviceApprovalOptions,
  DeviceDecisionResult,
  DeviceReleaseResult,
  DeviceRequest,
  DeviceRequestResult,
} from "./device-approval";

// ── Account sessions + activity (vanilla, no React) ───────────────────────────
export {
  AccountApiError,
  getAccountActivity,
  getAccountSessions,
  revokeAccountSession,
  revokeOtherAccountSessions,
} from "./account";
export type {
  AccountActivityEvent,
  AccountActivityPage,
  AccountClientInfo,
  AccountRequestOptions,
  AccountSession,
} from "./account";

// ── In-app browser detection ──────────────────────────────────────────────────
export { detectInAppBrowser, suggestedBrowser } from "./in-app-browser";

// ── Key utilities ─────────────────────────────────────────────────────────────
export { KOVA_HOSTED_AUTH_URL, decodePublishableKey, encodePublishableKey } from "./key";
export type { DecodedKey } from "./key";

// ── Webhook verification ───────────────────────────────────────────────────────
export { verifyWebhookSignature } from "./webhook";
export type { VerifyOptions, WebhookEvent } from "./webhook";

// ── Types (all public interfaces) ─────────────────────────────────────────────
export type {
  // Appearance
  Appearance,
  AppearanceElements,
  AppearanceVariables,
  // Domain models (linked accounts)
  LinkedAccount,
  OAuthProvider,
  OrgSwitcherProps,
  PluginConfig,
  ProtectProps,
  // Config
  KovaAuthConfig,
  KovaAttemptKind,
  KovaTokenKind,
  KovaTokenSource,
  KovaMembership,
  KovaOrganization,
  KovaSession,
  KovaUser,
  // Component props
  SignInProps,
  SignInTab,
  SignUpProps,
  // Hook returns
  UseLinkedAccountsReturn,
  UseOrganizationReturn,
  UserButtonProps,
  UserSecurityProps,
  UseSessionReturn,
  UseUserReturn,
} from "./types";
