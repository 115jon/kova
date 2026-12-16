# App session tokens

An SDK app holds its own session token and sends it as `Authorization: Bearer`. Two endpoints issue one. `@115jon/kova-react` calls both, so most apps never call them directly.

Source: `src/worker/routes/pub/apps.ts` (`POST /:pk/session-token`, `POST /:pk/exchange-code`).

## Mint from a Kova session

```http
POST {AUTH_URL}/api/pub/apps/{publishableKey}/session-token
Cookie: {Kova session cookie}    (or Authorization: Bearer {this app's session token})
Origin: {an allowed origin of the app}
```

The browser is signed in to Kova. Kova returns this browser's session for the app, and mints one the first time it is asked. Every call from the same browser returns the same token.

## Exchange a transfer code

```http
POST {AUTH_URL}/api/pub/apps/{publishableKey}/exchange-code
Content-Type: application/json
Origin: {the origin of the redirect URI the code was issued for}

{ "code": "xfr_…" }
```

Kova appends `kova_auth_code` to the app's redirect URI after an OAuth or hosted sign-in. The code works once and expires after 60 seconds.

## Answer

Both endpoints answer `200`:

```json
{ "sessionToken": "…", "userId": "…", "expiresAt": "2026-12-23T18:04:11.123Z" }
```

| Field | Meaning |
| --- | --- |
| `sessionToken` | The app session token. Send it as `Authorization: Bearer`. |
| `userId` | The user the session belongs to. |
| `expiresAt` | When the session expires, as ISO 8601 UTC, in the same format as `session.expiresAt` from `get-session`. The session's expiry moves forward while the app uses it, so this is the earliest it can end, not a fixed deadline. It is `null` only if Kova could not read the stored expiry. |

Servers before `userId` and `expiresAt` were added return only `sessionToken`, so treat both as optional.

## Errors

| Status | Endpoint | Body | Meaning |
| --- | --- | --- | --- |
| 401 | session-token | `{error:"Not authenticated"}` | No session, an invalid session, or a session that may not act for this app. |
| 401 | session-token | `{error:"app_session_revoked"}` | This browser was signed out of the app from another device. Show sign-in. |
| 403 | session-token | `{error:"consent_required", consentUrl}` | The user has not allowed this app yet. Send them to `consentUrl`. |
| 400 | exchange-code | `{error:"code is required"}` or `{error:"Invalid JSON body"}` | The request body is malformed. |
| 401 | exchange-code | `{error:"invalid_code"}` | The code is unknown, expired, already used, or from another origin, or its session ended during the code's 60 seconds. |
| 403 | both | `{error:"Application suspended"}` | The app is suspended. |
| 404 | both | `{error:"Application not found"}` | The publishable key is unknown. |
