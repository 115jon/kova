# App access tokens (JWT)

An SDK backend can verify a user locally instead of calling `GET /api/auth/get-session` on every request. The client trades its app session token for a short-lived RS256 JWT. The backend verifies that JWT against Kova's JWKS. Kova's `session.revoked` webhook names the session (`sid`), so the backend can deny-list its JWTs before they expire.

Source: `src/worker/lib/app-jwt.ts`, `src/worker/routes/pub/apps.ts` (`POST /:pk/token`), `src/worker/lib/session-events.ts`.

## Exchange

```http
POST {AUTH_URL}/api/pub/apps/{publishableKey}/token
Authorization: Bearer {app session token}
```

The bearer is the app's own session token: the one the SDK holds (`useAuth().getToken()`), or the one the device flow or `/session-token` issued. Kova session tokens and other apps' tokens are refused.

Answer, `200`, `Cache-Control: no-store`:

```json
{ "token": "<jwt>", "token_type": "Bearer", "expires_in": 300, "expires_at": 1797004123 }
```

| Status | Body `error` | Meaning |
| --- | --- | --- |
| 401 | `invalid_token` | No bearer, or it is not a live session of this app, or the user is banned. Sign in again. |
| 403 | `origin_not_allowed` | A browser `Origin` the app does not list. Server-to-server calls send no Origin. |
| 403 | `Application suspended` | The app is suspended. |
| 404 | `Application not found` | Unknown publishable key. |
| 429 | `rate_limited` | More than 30 exchanges for one session in a minute. Wait `Retry-After` seconds. |

Every exchange reads the session from D1, so a revoked or expired session fails at the next exchange. An exchange also extends the session's expiry the way get-session does, so an app that only exchanges stays signed in. Exchange again shortly before `expires_at`, for example when fewer than 60 s are left.

## Claims

Header: `alg: RS256`, `kid` (a key in the JWKS).

| Claim | Value |
| --- | --- |
| `iss` | `{AUTH_URL}/api/auth`, e.g. `https://auth.115jon.com/api/auth` |
| `aud` | `[appId, publishableKey]`. Accept either; the app id survives key promotion. |
| `client_id` | the app id |
| `token_use` | `"app_access"`. OIDC ID tokens from the same keys never carry it. |
| `sub` | Kova user id |
| `sid` | the app session id (`session.id`), the deny-list key |
| `iat`, `nbf` | issue time (s) |
| `exp` | `iat + 300` |
| `jti` | random UUID |
| `name`, `picture`, `username`, `email` | profile, `null` when unset |
| `email_verified` | boolean |

Verify the signature, `iss`, `aud` (your app id or key), `exp`/`nbf` (allow a few seconds of skew), and `token_use === "app_access"`. Then check `sid` against your deny-list.

## JWKS and rotation

`GET {AUTH_URL}/api/auth/jwks`. It holds RS256 keys from Better Auth's jwt plugin, the same keys the OIDC issuer uses.

Cache the JWKS (an hour is fine) and look keys up by `kid`. On an unknown `kid`, refetch once, at most every few minutes, before rejecting. Keys are not rotated automatically today (no `rotationInterval` is set). A rotation adds the new key first and keeps the old one listed for longer than a token lives, so this rule covers it.

## Revocation: `session.revoked`

The event names users and sessions, so it goes only where it belongs:

- An app's endpoint (registered with `appId`: `POST /api/webhooks/endpoints` with `{ url, appId, events }`, admin only) receives the app's own sessions, when it subscribes to `session.revoked` or `*`.
- A platform endpoint (no `appId`) receives every session, but only when it lists `session.revoked` by name. `*` does not cover it.

Deliveries are signed like every Kova webhook: `X-Webhook-Signature: sha256=<hex HMAC-SHA256 of the raw body>`, plus `X-Webhook-Event` and `X-Webhook-Delivery`. The signed body always carries `id` (equal to `X-Webhook-Delivery`) and `timestamp` (ms when the event was created; retries resend the same bytes), so a receiver can reject replays: drop a delivery whose `timestamp` is outside its window, or whose `id` it has already seen.

```json
{
  "id": "1797003917371_5f0c…",
  "event": "session.revoked",
  "timestamp": 1797003917371,
  "data": {
    "reason": "signed_out",
    "sessions": [{ "sid": "sess_…", "userId": "user_…", "appId": "app_…" }]
  }
}
```

- `sessions` lists the rows that ended, possibly for several users. Ends within about 50 ms of each other (a bulk revoke) arrive as one delivery per reason, in chunks of at most 500 sessions. `appId` is `null` for a Kova (platform) session.
- `reason` is `signed_out`, `revoked`, `replaced`, `banned`, `locked` or `unknown`. Expired sessions send nothing, since their JWTs have expired too.
- Sources: app sign-out, Better Auth sign-out and revoke endpoints, the user's session pages and "This wasn't me", admin revoke, ban and lock.
- Deny-list each `sid` for at least 300 s (one JWT lifetime) after the event.

Account deletion also sends `user.deleted` with `{ userId }`; deny every JWT whose `sub` matches.

## Profile sync: `user.updated`

Any change to a user row sends `user.updated` with a full snapshot: `{ userId, name, username, image, emailVerified }`. That covers Better Auth's update-user, admin edits, and avatar upload or removal. `image: null` means the avatar was removed. The event also fires on writes that touch no profile field (a role change), so upsert it.

Every event about one user (`user.updated`, `user.deleted`, `user.signIn`, `user.signOut`, `user.passwordSet`, `user.avatarUpdated`, `user.wallpaperUpdated`, `session.revokeAll`) reaches an app's endpoint only for users who belong to that app (a membership or an app session), and a platform endpoint only when it lists the event by name. `*` on a platform endpoint covers none of them.

`user.signUp` (`{ userId, actorName, actorEmail }`) reaches an app's endpoint once, when the user first joins that app (signs in through it, or through the device flow), whether the account is new or not. A platform endpoint gets it when the account is created, and only if it lists `user.signUp` by name.

`user.avatarUpdated` is kept for older receivers; `user.updated` carries the same change as a full snapshot.

Delivery is best effort: 3 attempts, then the event is dropped. The 300 s lifetime bounds how long a missed event matters.

## get-session is still there

`GET /api/auth/get-session` with the bearer and `X-Publishable-Key` answers in one D1 read, or from isolate memory for 30 s after that. A revoke made in another isolate can take up to 30 s to show there.
