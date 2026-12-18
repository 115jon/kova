# @115jon/kova-react

> Drop-in React SDK for **kova-auth** — the self-hosted [Clerk](https://clerk.com) alternative built on Cloudflare Workers + Better Auth.

## Features

- 🔑 **`<SignIn />`** — email/password, magic link, passkey, OAuth social buttons, inline 2FA challenge
- ✍️ **`<SignUp />`** — email/password registration with live password-strength meter, verify-email state
- 👤 **`<UserButton />`** — avatar trigger with identity header, multi-session switcher, and sign-out
- 🏢 **`<OrgSwitcher />`** — organization picker with instant switch and personal-account fallback
- 🛡️ **`<Protect />`** — declarative route guard (`signed-in`, `signed-out`, or `role="admin"`)
- 🪝 **`useUser`, `useSession`, `useAuth`, `useOrganization`** — reactive auth state hooks
- 🎨 **Appearance API** — CSS-variable-based theming with per-element JS overrides; zero extra CSS required
- 📦 **Dual ESM + CJS** with full TypeScript declarations
- 🪶 **Zero runtime dependencies** beyond `better-auth` (peer: `react ≥ 18`)

---

## Installation

```bash
pnpm config set "@115jon:registry" https://npm.pkg.github.com
pnpm add @115jon/kova-react
```

The SDK is versioned independently from the Kova server and dashboard. Use the
latest `kova-react-vX.Y.Z` release tag when upgrading. `better-auth` is installed
as an SDK dependency. npm Git dependencies resolve the repository root, so npm
consumers should use a standalone package repository or the npm registry rather
than this monorepo subdirectory URL.

---

## Quick Start

### 1. Wrap your app

```tsx
// src/main.tsx
import { KovaAuthProvider } from "@115jon/kova-react";
import { createRoot } from "react-dom/client";
import App from "./App";

createRoot(document.getElementById("root")!).render(
  <KovaAuthProvider
    publishableKey="pk_live_..."         // from your app's Overview tab in the Kova dashboard
    afterSignInUrl="/dashboard"
    afterSignUpUrl="/onboarding"
    afterSignOutUrl="/sign-in"
  >
    <App />
  </KovaAuthProvider>
);
```

The provider talks to the hosted Kova service (`https://auth.115jon.com`) by
default. For a self-hosted or local Kova, also pass `authUrl`:

```tsx
<KovaAuthProvider authUrl="https://auth.lvh.me" publishableKey="pk_dev_...">
  <App />
</KovaAuthProvider>
```

### 2. Drop in auth components

```tsx
// src/pages/sign-in.tsx
import { SignIn } from "@115jon/kova-react";

export function SignInPage() {
  return (
    <div style={{ display: "flex", justifyContent: "center", paddingTop: 80 }}>
      <SignIn afterSignInUrl="/dashboard" signUpUrl="/sign-up" />
    </div>
  );
}
```

```tsx
// src/pages/sign-up.tsx
import { SignUp } from "@115jon/kova-react";

export function SignUpPage() {
  return <SignUp afterSignUpUrl="/onboarding" signInUrl="/sign-in" />;
}
```

#### Loading the forms on demand

`SignIn`, `SignUp` and `UserSecurity` also have their own entries:
`@115jon/kova-react/sign-in`, `@115jon/kova-react/sign-up` and
`@115jon/kova-react/user-security`. Import one lazily, and its code stays out of
your app's first bundle until the page that shows it loads. The provider and
hooks still come from `@115jon/kova-react`, and the components use that same
provider. A static import of the same component from `@115jon/kova-react`
anywhere in the app puts it back in the first bundle.

```tsx
import { lazy } from "react";

const SignIn = lazy(() => import("@115jon/kova-react/sign-in").then((m) => ({ default: m.SignIn })));
```

### 3. Add a user button to your nav

```tsx
import { UserButton } from "@115jon/kova-react";

function Navbar() {
  return (
    <nav>
      <Logo />
      <UserButton showName afterSignOutUrl="/sign-in" />
    </nav>
  );
}
```

### 4. Protect routes

```tsx
import { Protect } from "@115jon/kova-react";
import { Navigate } from "react-router-dom";

// Require sign-in
<Protect fallback={<Navigate to="/sign-in" />}>
  <Dashboard />
</Protect>

// Require admin role
<Protect role="admin" fallback={<p>Access denied</p>}>
  <AdminPanel />
</Protect>

// Redirect signed-in users away from auth pages
<Protect condition="signed-out" fallback={<Navigate to="/dashboard" />}>
  <SignIn />
</Protect>
```

---

## Hooks

| Hook | Description |
|------|-------------|
| `useAuth()` | `isLoaded`, `isSignedIn`, `userId`, `signOut`, `consentRequired`, `requestConsent` |
| `useUser()` | `user`, `isSignedIn`, `updateUser` (needs a Kova session; an app session gets 403) |
| `useSession()` | Full session + user object |
| `useOrganization()` | Active org, membership, role |
| `useSignIn()` | Imperative `signIn.email / magicLink / social / passkey / totp` |
| `useSignUp()` | Imperative `signUp.email`, `verificationPending` |

### Consent and sign-out

A visitor already signed in to Kova is not signed in to your app until they
allow it once. Until then `useAuth().consentRequired` is true and `<SignIn />`
offers **Continue with your Kova account**; `requestConsent(returnTo?)` sends
the browser to Kova's consent page and back. Signing in through your app's own
form counts as consent. Apps the platform runs itself (first-party) skip it.

`signOut()` ends your app's sessions in this browser. The user stays signed in
to Kova and to other apps. It then goes to `afterSignOutUrl`; `signOut(false)`
stays on the page.

When a sign-in replaces the token the provider holds, the provider asks Kova to
end the replaced session once the new token is in place. Kova decides: it ends
the old session only when it belongs to a different user, so the same account
signing in again keeps its old token (other tabs may still use it), and an
unknown, expired or other app's token is ignored. The request is authorized by
the new token and never ends it. Tokens your app switches through
`initialSessionToken` are never revoked. An app that manages tokens outside the
provider can make the same request with
`revokeSupersededSession({ publishableKey, token, previous })`, or end a token
it drops with `revokeSessionToken({ publishableKey, token })`.

```tsx
import { useUser } from "@115jon/kova-react";

function Profile() {
  const { user, isLoaded, isSignedIn } = useUser();
  if (!isLoaded) return <ProfileSkeleton />;
  if (!isSignedIn) return <p>Not signed in</p>;
  return <h1>Hello, {user.name}!</h1>;
}
```

### Storing the session token yourself

By default the SDK keeps your app's session token in `localStorage`. An app
that stores it elsewhere (a native shell, IndexedDB, an encrypted store) passes
`persist`, and seeds the SDK at startup with `initialSessionToken`:

```tsx
<KovaAuthProvider
  publishableKey="pk_live_..."
  initialSessionToken={await store.load()}
  persist={async (token, { kind, userId, expiresAt }) => store.save(token, { userId, expiresAt })}
  onSessionTokenChange={(token) => { if (!token) void store.clear(); }}
>
```

`persist` runs before the SDK uses a new token. Return `false` to refuse it.
With `persist` set, a sign-in with an email, username, phone, second factor or
passkey resolves only after the token is minted and persisted. `userId` and
`expiresAt` (ISO 8601) are absent from older Kova servers. The session
slides while used, so `expiresAt` is the earliest it can end.

`attemptStart(kind, state?)` hears each auth attempt as it starts: `mint`,
`exchange`, `credentials`, `outbound` (a hosted or emailed sign-in about to
leave the page, with its `state`) and `signout`. Return an `AbortSignal` that
you abort when a newer attempt takes over, so the older one's token is
dropped, or `false` to refuse the attempt. Use it to keep tabs from racing
each other. Mints and code exchanges give up after 8 seconds.

### Sign-in errors on return

When a sign-in comes back to your app and cannot finish, `useKovaAuth().authError`
holds a code, and `<SignIn />` shows its message (`authErrorMessage(code)`):

| Code | Meaning |
|------|---------|
| `INVALID_CODE` | Kova refused the returned code: expired, already used, or its session ended. Sign in again. |
| `EXCHANGE_FAILED` | The code exchange got no answer (8 s deadline, network or server error). The code may be spent: start a new sign-in, do not retry it. |
| `STATE_MISMATCH` / `MISSING_STATE` | The sign-in was not started in this browser (or `attemptStart` refused the exchange). |
| `OAUTH`, `CONSENT_DENIED`, `INVALID_TOKEN`, `TOKEN_EXPIRED`, … | A provider sign-in or emailed link failed on Kova's side. |

---

## Appearance API

Customize every token globally (on the provider) or per-component:

```tsx
<KovaAuthProvider
  publishableKey="pk_live_..."
  appearance={{
    variables: {
      colorPrimary: "#7c3aed",          // Violet instead of Kova teal
      colorBackground: "#0f0f1a",
      colorSurface: "#16162a",
      borderRadius: "12px",
    },
  }}
>
  <App />
</KovaAuthProvider>
```

The SDK doesn't load fonts. The default `fontFamily` is Archivo, falling back to
the system UI font; load Archivo on your page or set your own `fontFamily`.

Override individual elements (merged on top of provider appearance):

```tsx
<SignIn
  appearance={{
    elements: {
      card: { boxShadow: "none", border: "none" },
      formSubmitButton: { letterSpacing: "0.05em", textTransform: "uppercase" },
    },
  }}
/>
```

All elements are also addressable via the `data-ra-element` attribute in plain CSS:

```css
[data-ra-element="formSubmitButton"] {
  background: linear-gradient(135deg, #7c3aed, #3b82f6);
}
```

The provider sets only the `--ra-*` custom properties. The components' own
stylesheet is injected by the first SDK component that renders, so an app that
uses only the hooks never ships it. If you build your own markup from
`data-ra-root` / `data-ra-element` without rendering an SDK component, call
`useKovaBaseStyles()` in that component to get the same styles.

---

## Publishable Key

Kova issues opaque keys (`pk_dev_...` for development apps, `pk_live_...` for
production apps). A key identifies your application; it is not a secret and it
does not encode the auth server URL. Copy it from the app's Overview tab.

`encodePublishableKey` / `decodePublishableKey` remain for older self-describing
keys only. `decodePublishableKey` returns `null` for keys Kova issues.

---

## Redirect URIs

Register every URL Kova may send users back to under **Redirect URIs** in the
app's settings. A `redirect_url` that isn't registered is refused.

- `https://app.example.com/auth/callback` allows that path only (and, if you
  registered a query string, only that query).
- A bare origin with no query, `https://app.example.com/`, allows **any path**
  on that origin. Register exact paths unless that is what you want.
- Custom schemes such as `myapp://auth` match scheme, host and path.

When someone who is already signed in to Kova opens your hosted sign-in page
(`createHostedSignInUrl`), they choose which account to continue as, or sign in
with another one, before Kova sends them back. Add `prompt=login` to the URL to
always show the sign-in form instead.

---

## Imperative Client

For use outside React (e.g., loaders, middleware):

```ts
import { createKovaAuthClient } from "@115jon/kova-react";

export const authClient = createKovaAuthClient({
  authUrl: "https://auth.example.com",
  plugins: {
    organization: { teams: true },
    multiSession: true,
  },
});

// In a route loader:
const { data: session } = await authClient.getSession();
```

---

## Device Sign-In

For desktop apps, CLIs and TVs (RFC 8628). No React; also exported from `@115jon/kova-react/device`.

```ts
import { startDeviceSignIn } from "@115jon/kova-react";

const signIn = startDeviceSignIn({
  authUrl: "https://auth.115jon.com",
  publishableKey: "pk_live_...",
  device: { hostname: "ada-laptop", platform: "Windows" },
  onChange(state) {
    // state.status: starting | pending | approved | denied | expired | cancelled | error
    if (state.status === "pending") showCode(state.userCode, state.verificationUriComplete);
  },
});
window.addEventListener("focus", () => signIn.nudge());

const result = await signIn.done;
if (result.status === "approved") useBearer(result.sessionToken); // app-scoped session token
```

`expiresAt` is epoch milliseconds and `interval` is seconds. `cancel()` stops polling and drops
the code on the server. Network and 5xx failures while polling are retried quietly until the code
expires; only a failed start surfaces `{ status: "error", retryable: true }`.

### Approving codes on your own site

By default the device shows a hosted Kova page. To use your own page instead (like
`discord.com/activate`), set **Device activation URL** in the app's settings, for example
`https://yourapp.com/activate`. It must be https (or `http://localhost` for a development app)
and on one of the app's allowed origins. `verificationUriComplete` then becomes
`https://yourapp.com/activate?code=XXXX-XXXX`.

On that page, sign the user in with the provider as usual, then:

```tsx
import { useDeviceApproval } from "@115jon/kova-react";

function Activate() {
  const { isReady, getDeviceRequest, approveDeviceRequest, denyDeviceRequest } = useDeviceApproval();
  const code = new URLSearchParams(location.search).get("code") ?? "";
  // 1. getDeviceRequest(code): claims the code for this user and returns
  //    { ok: true, request: { userCode, status, device, requester, expiresAt } }
  // 2. Show the device and requester, then approveDeviceRequest(code) or denyDeviceRequest(code).
  // 3. "Not you?": await releaseDeviceRequest(code) BEFORE signing out, then sign in again.
}
```

The first signed-in account to look a code up holds it until the code is decided or expires;
any other account gets `access_denied`. To switch accounts, release first:
`releaseDeviceRequest(code)` gives the code back while the current session still exists. After
sign-out there is no session left to release it with, and the code stays held until it expires.

Outside React, `getDeviceRequest`, `approveDeviceRequest`, `denyDeviceRequest` and
`releaseDeviceRequest` take
`{ authUrl, publishableKey, sessionToken, userCode, fetch? }`. They are also exported from
`@115jon/kova-react/device`. `sessionToken` is the user's app session token
(`useKovaAuth().sessionToken`). These functions never throw. They resolve to `{ ok: true, … }` or
`{ ok: false, error, status, message, retryAfterSeconds? }`.

| `error` | Meaning |
| --- | --- |
| `invalid_session` | Not signed in to this app, or the session expired. Sign in again. |
| `origin_not_allowed` | The page is not on an allowed origin, or it runs in a desktop webview. |
| `invalid_code` / `invalid_request` | Unknown code, or one that is not `XXXX-XXXX`. |
| `expired_token` | The code expired. Start again on the device. |
| `access_denied` | Another account already looked this code up (it can release it). |
| `not_claimed` | Call `getDeviceRequest` before approving or denying. |
| `already_processed` | The code was already approved or denied (it can no longer be released). |
| `mfa_required` | An organization of this user requires two-factor authentication. |
| `rate_limited` | Too many attempts. `retryAfterSeconds` says when to retry. |
| `network_error`, `unexpected_response`, `server_error`, `temporarily_unavailable` | Retry later. |

The server only accepts these calls from a browser page on one of the app's allowed origins,
with the user's bearer token. Cookies are ignored, and a desktop webview origin
(`tauri.localhost`) is refused, so a device cannot approve its own code.

**Trust model.** The app session token is the credential for these calls. Anyone holding a user's
token can approve, deny or release device sign-ins for that same user and that same app, from a
page on one of the app's allowed origins. Release only drops that user's own claim on a pending
code; it cannot touch another account's claim or a decided code. Origin is a header a non-browser client can set to anything, so treat the
token like the session itself: keep it in memory, never log it, and revoke the session if it leaks.
A leaked token gives nothing beyond what it already gives (that user, that app).

Every request goes to the `authUrl` you configure. The built-in `https://auth.115jon.com` is
only a last resort when nothing is configured. Prefer `useDeviceApproval()` or the provider's
`useKovaAuth().authUrl` over passing URLs by hand. The older device-challenge helper
`resolveApproveUrl(challenge, kovaUrl)` needs `kovaUrl` passed explicitly. Without it, a challenge
that has no server `approveUrl` falls back to the default host.

---

## Plugin Configuration

All plugins from the kova-auth server are enabled by default. Opt out selectively:

```tsx
<KovaAuthProvider
  publishableKey="pk_live_..."
  plugins={{
    admin: false,      // disable admin client
    apiKey: false,     // disable API key client
    passkey: false,    // disable WebAuthn
  }}
/>
```

---

## Architecture

```
@115jon/kova-react
├── KovaAuthProvider   — context, CSS injection, client creation
├── Components          — SignIn / SignUp / UserButton / OrgSwitcher / Protect
│   ├── ui.tsx          — shared primitives (Card, FormField, Alert, Avatar, ProgressBar, Skeleton…)
│   └── icons.tsx       — inline SVG icons (no external icon lib)
├── Hooks               — useAuth / useUser / useSession / useOrganization / useSignIn / useSignUp
├── client.ts           — createKovaAuthClient (wraps better-auth/react)
├── key.ts              — publishable key encode/decode
└── styles/inject.ts    — CSS custom-property injection
```

All components use `data-ra-element` attributes and CSS custom properties (`--ra-*`) for zero-config theming that degrades cleanly without JavaScript.
