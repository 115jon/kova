/**
 * <SignIn /> — drop-in, fully themeable sign-in card.
 *
 * Supports every auth method enabled on your kova-auth server:
 *  - Email + Password (with optional "remember me")
 *  - Magic Link (passwordless)
 *  - OAuth social providers (Google, Discord, etc.)
 *  - WebAuthn Passkey
 *  - TOTP / Email OTP two-factor challenge
 *
 * All methods are shown by default. Tabs are rendered only for methods
 * that require a form (email, magic-link); OAuth + passkey are always visible.
 *
 * Rate limit feedback:
 *  When the server returns 429 Too Many Requests, each form variant reads
 *  the `Retry-After` header (exposed via the `retryAfterSeconds` hook value),
 *  starts a live countdown, disables the submit button, and renders a
 *  `<RateLimitBanner>` with an animated progress bar.
 *
 * @example
 * ```tsx
 * <SignIn
 *   afterSignInUrl="/dashboard"
 *   signUpUrl="/sign-up"
 *   appearance={{ variables: { colorPrimary: "#7c3aed" } }}
 * />
 * ```
 */

import { type FormEvent, useEffect, useRef, useState } from "react";
import {
  authErrorMessage,
  isPasskeyCancel,
  passkeyUsableHere,
  unwrapAuthResult,
} from "../auth-result";
import { createPasswordResetUrl } from "../auth-state";
import { mergeAppearance, useKovaAuth } from "../context";
import { useRateLimit } from "../hooks/use-rate-limit";
import { consentUrlReturningTo, readAuthSessionPayload } from "../session-token";
import { useSignIn } from "../hooks/use-sign-in";
import type {
  Appearance,
  AppearanceElements,
  SignInProps,
  SignInTab,
} from "../types";
import { FingerprintIcon, MailIcon } from "./icons";
import { InAppBrowserNotice } from "./InAppBrowserNotice";
import { resolveAbsoluteUrl, SocialButtons } from "./social-buttons";
import {
  Alert,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  Divider,
  FormField,
  RateLimitBanner,
  Skeleton,
  SubmitButton,
  Tabs,
} from "./ui";
import { useKovaBaseStyles } from "../styles/inject";

// ── Sub-components ─────────────────────────────────────────────────────────────

function PasskeyButton({ elements }: { elements?: AppearanceElements }) {
  const { client } = useKovaAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handlePasskey = async () => {
    setLoading(true);
    setError(null);
    try {
      // Signing in sets the session cookie and the client's session store;
      // the page that hosts this card decides where to go next.
      await unwrapAuthResult(() =>
        (
          client as unknown as {
            signIn: { passkey: () => Promise<unknown> };
          }
        ).signIn.passkey(),
      );
    } catch (err) {
      const failure = err as { code?: string; message?: string };
      // Dismissing the browser's prompt is not a failure.
      if (isPasskeyCancel(failure)) return;
      setError(failure.message || "Passkey authentication failed. Try another method.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {error && <Alert variant="error">{error}</Alert>}
      <button
        type="button"
        data-ra-element="socialButton"
        style={elements?.socialButton}
        disabled={loading}
        onClick={() => void handlePasskey()}
      >
        <FingerprintIcon size={18} />
        {loading ? "Authenticating…" : "Sign in with passkey"}
      </button>
    </>
  );
}

function useSeedRateLimitCountdown(
  retryAfterSeconds: number | null,
  recordRateLimit: (retryAfterSeconds: number) => void,
) {
  const prevRetryAfterRef = useRef<number | null>(null);

  useEffect(() => {
    if (retryAfterSeconds === null) {
      prevRetryAfterRef.current = null;
      return;
    }

    if (retryAfterSeconds === prevRetryAfterRef.current) {
      return;
    }

    prevRetryAfterRef.current = retryAfterSeconds;
    recordRateLimit(retryAfterSeconds);
  }, [recordRateLimit, retryAfterSeconds]);
}

function EmailPasswordForm({
  afterSignInUrl,
  forgotPasswordUrl,
  elements,
}: {
  afterSignInUrl: string;
  forgotPasswordUrl: string | null | undefined;
  elements?: AppearanceElements;
}) {
  const { signIn, isLoading, error, twoFactorRequired, retryAfterSeconds } =
    useSignIn();
  const { authUrl, publishableKey } = useKovaAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Rate-limit countdown — seeded by retryAfterSeconds from the hook
  const { isRateLimited, secondsRemaining, recordRateLimit } = useRateLimit();
  useSeedRateLimitCountdown(retryAfterSeconds, recordRateLimit);

  const absCallbackUrl = resolveAbsoluteUrl(authUrl, afterSignInUrl);

  const validate = (): boolean => {
    const errs: Record<string, string> = {};
    if (!email.trim()) errs["email"] = "Email is required.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      errs["email"] = "Enter a valid email address.";
    if (!password) errs["password"] = "Password is required.";
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isRateLimited) return; // hard guard — button is also disabled
    if (twoFactorRequired) {
      await signIn.totp({ code: totp }).catch(() => null);
      return;
    }
    if (!validate()) return;
    await signIn
      .email({ email, password, callbackURL: absCallbackUrl })
      .catch(() => null);
  };

  if (twoFactorRequired) {
    return (
      <form onSubmit={(e) => void handleSubmit(e)} noValidate>
        <Alert variant="info">
          Two-factor authentication required. Enter your 6-digit code.
        </Alert>
        {error && <Alert variant="error">{error}</Alert>}
        {isRateLimited && (
          <RateLimitBanner
            secondsRemaining={secondsRemaining}
            totalSeconds={retryAfterSeconds ?? secondsRemaining}
          />
        )}
        <FormField
          id="ra-totp"
          label="Authenticator Code"
          type="text"
          value={totp}
          onChange={setTotp}
          placeholder="000000"
          autoComplete="one-time-code"
          required
          disabled={isRateLimited}
          elements={elements}
        />
        <SubmitButton
          isLoading={isLoading}
          disabled={isRateLimited}
          elements={elements}
        >
          Verify Code
        </SubmitButton>
      </form>
    );
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate>
      {error && !isRateLimited && <Alert variant="error">{error}</Alert>}
      {isRateLimited && (
        <RateLimitBanner
          secondsRemaining={secondsRemaining}
          totalSeconds={retryAfterSeconds ?? secondsRemaining}
        />
      )}
      <FormField
        id="ra-email"
        label="Email address"
        type="email"
        value={email}
        onChange={setEmail}
        placeholder="you@example.com"
        autoComplete="email"
        required
        disabled={isRateLimited}
        error={fieldErrors["email"]}
        elements={elements}
      />
      <FormField
        id="ra-password"
        label="Password"
        type="password"
        value={password}
        onChange={setPassword}
        placeholder="••••••••••••"
        autoComplete="current-password"
        required
        disabled={isRateLimited}
        error={fieldErrors["password"]}
        elements={elements}
      />
      {forgotPasswordUrl !== null && (
        <p style={{ textAlign: "right", margin: "-6px 0 14px", fontSize: "0.82rem" }}>
          <a
            href={forgotPasswordUrl ?? `${authUrl}/reset-password`}
            onClick={(e) => {
              if (forgotPasswordUrl !== undefined) return; // explicit URL: plain link
              // Minted on click, not render, so idle forms leave no pending states.
              e.preventDefault();
              window.location.assign(
                createPasswordResetUrl({
                  authUrl,
                  publishableKey,
                  redirectUrl: resolveAbsoluteUrl(authUrl, afterSignInUrl),
                }),
              );
            }}
          >
            Forgot password?
          </a>
        </p>
      )}
      <SubmitButton
        isLoading={isLoading}
        disabled={isRateLimited}
        elements={elements}
      >
        Continue
      </SubmitButton>
    </form>
  );
}

function MagicLinkForm({
  afterSignInUrl,
  elements,
}: {
  afterSignInUrl: string;
  elements?: AppearanceElements;
}) {
  const { signIn, isLoading, error, retryAfterSeconds } = useSignIn();
  const { authUrl } = useKovaAuth();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);

  // Rate-limit countdown
  const { isRateLimited, secondsRemaining, recordRateLimit } = useRateLimit();
  useSeedRateLimitCountdown(retryAfterSeconds, recordRateLimit);

  const absCallbackUrl = resolveAbsoluteUrl(authUrl, afterSignInUrl);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isRateLimited) return;
    setFieldError(null);
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setFieldError("Enter a valid email address.");
      return;
    }
    try {
      await signIn.magicLink({ email, callbackURL: absCallbackUrl });
      setSent(true);
    } catch {
      // error is surfaced via the hook
    }
  };

  if (sent) {
    return (
      <Alert variant="success">
        ✉️ Magic link sent! Check your email and click the link to sign in.
      </Alert>
    );
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate>
      {error && !isRateLimited && <Alert variant="error">{error}</Alert>}
      {isRateLimited && (
        <RateLimitBanner
          secondsRemaining={secondsRemaining}
          totalSeconds={retryAfterSeconds ?? secondsRemaining}
        />
      )}
      <FormField
        id="ra-magic-email"
        label="Email address"
        type="email"
        value={email}
        onChange={setEmail}
        placeholder="you@example.com"
        autoComplete="email"
        required
        disabled={isRateLimited}
        error={fieldError}
        elements={elements}
      />
      <SubmitButton
        isLoading={isLoading}
        disabled={isRateLimited}
        elements={elements}
      >
        <MailIcon size={15} />
        Send sign-in link
      </SubmitButton>
    </form>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────

const TABS: Array<{ id: SignInTab; label: string }> = [
  { id: "email", label: "Password" },
  { id: "magic-link", label: "Magic Link" },
  { id: "passkey", label: "Passkey" },
];

export function SignIn({
  afterSignInUrl,
  signUpUrl = "/sign-up",
  defaultTab = "email",
  forgotPasswordUrl,
  appearance: instanceAppearance,
  className,
}: SignInProps) {
  useKovaBaseStyles();
  const {
    appearance: providerAppearance,
    afterSignInUrl: providerAfterSignIn,
    oauthProviders,
    isAppearanceLoaded,
    appearanceError,
    retryAppearance,
    serverAppearance,
    authError,
    consentUrl,
    sessionResult,
  } = useKovaAuth();
  // Signed in to Kova but not yet allowed to use the account here: offer the
  // one-time consent on Kova, which comes back to afterSignInUrl.
  const offerConsent = consentUrl !== null && !readAuthSessionPayload(sessionResult.data)?.user;

  const merged = mergeAppearance(providerAppearance, instanceAppearance);
  const title = serverAppearance?.displayName
    ? `Sign in to ${serverAppearance.displayName}`
    : "Sign in";
  const el = merged.elements ?? {};
  const resolvedUrl = afterSignInUrl ?? providerAfterSignIn;

  // Known only in the browser, so it starts false and the tab appears on mount.
  const { authUrl } = useKovaAuth();
  const [passkeyOffered, setPasskeyOffered] = useState(false);
  useEffect(() => {
    setPasskeyOffered(
      passkeyUsableHere(authUrl, window.location, typeof window.PublicKeyCredential !== "undefined"),
    );
  }, [authUrl]);
  const tabs = passkeyOffered ? TABS : TABS.filter((tab) => tab.id !== "passkey");
  const [requestedTab, setActiveTab] = useState<SignInTab>(defaultTab);
  const activeTab = tabs.some((tab) => tab.id === requestedTab) ? requestedTab : "email";

  if (!isAppearanceLoaded) {
    return (
      <Card elements={el} className={className}>
        <CardHeader
          title="Sign in"
          subtitle="Welcome back. Choose your sign-in method."
          elements={el}
        />
        <CardBody elements={el}>
          {appearanceError ? (
            <>
              <Alert variant="error">{appearanceError}</Alert>
              <button
                type="button"
                data-ra-element="formSubmitButton"
                style={el.formSubmitButton}
                onClick={retryAppearance}
              >
                Try again
              </button>
            </>
          ) : (
            <>
              <div
                data-ra-element="socialButtonsRoot"
                style={el.socialButtonsRoot}
              >
                <Skeleton height={38} />
                <Skeleton height={38} />
                <Skeleton height={38} />
              </div>
              <Divider elements={el} />
              <Skeleton height={42} style={{ marginBottom: 20 }} />
              <Skeleton height={36} style={{ marginBottom: 14 }} />
              <Skeleton height={36} style={{ marginBottom: 14 }} />
              <Skeleton height={40} />
            </>
          )}
        </CardBody>
      </Card>
    );
  }

  return (
    <Card elements={el} className={className}>
      <CardHeader
        title={title}
        subtitle="Welcome back. Choose your sign-in method."
        elements={el}
      />

      <CardBody elements={el}>
        <InAppBrowserNotice elements={el} />
        {authError && <Alert variant="error">{authErrorMessage(authError)}</Alert>}
        {offerConsent && consentUrl && (
          <>
            <button
              type="button"
              data-ra-element="formSubmitButton"
              style={el.formSubmitButton}
              onClick={() => {
                window.location.assign(
                  consentUrlReturningTo(consentUrl, new URL(resolvedUrl, window.location.href).toString()),
                );
              }}
            >
              Continue with your Kova account
            </button>
            <Divider elements={el} />
          </>
        )}
        {/* OAuth social providers */}
        {oauthProviders.length > 0 && (
          <>
            <SocialButtons
              elements={el}
              callbackURL={resolvedUrl}
              errorCallbackURL="/sign-in?error=oauth"
            />
            <Divider elements={el} />
          </>
        )}

        {/* Method tabs (email | magic-link | passkey) */}
        <Tabs
          tabs={tabs}
          active={activeTab}
          onSelect={(id) => setActiveTab(id as SignInTab)}
          elements={el}
        />

        {activeTab === "email" && (
          <EmailPasswordForm
            afterSignInUrl={resolvedUrl}
            forgotPasswordUrl={forgotPasswordUrl}
            elements={el}
          />
        )}
        {activeTab === "magic-link" && (
          <MagicLinkForm afterSignInUrl={resolvedUrl} elements={el} />
        )}
        {activeTab === "passkey" && (
          <PasskeyButton elements={el} />
        )}
      </CardBody>

      <CardFooter elements={el}>
        {signUpUrl !== null && (
          <>
            <span style={{ color: "var(--ra-color-text-tertiary)" }}>
              Don&apos;t have an account?{" "}
            </span>
            <a href={signUpUrl}>Sign up</a>
          </>
        )}
      </CardFooter>
    </Card>
  );
}

// Re-export appearance type for convenience
export type { Appearance };
