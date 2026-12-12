/**
 * App access tokens: short-lived RS256 JWTs an SDK backend verifies locally
 * against Kova's JWKS instead of calling get-session on every request.
 *
 * A client holding an app session token (session.app_id = the app) trades it
 * at POST /api/pub/apps/:pk/token for a JWT that names the session (`sid`),
 * so the app can deny-list it when Kova's `session.revoked` webhook fires.
 * The JWT lives APP_JWT_TTL_SECONDS; revocation is otherwise only noticed at
 * the next exchange.
 *
 * Signed by the jwt plugin with the same keys as the OIDC issuer. The two
 * never pass for each other: an OIDC token's `aud` is its OAuth client id,
 * this one's is the app id and publishable key, and it carries
 * `token_use: "app_access"`, which ID tokens never do.
 */
import type { Application } from "../applications";
import type { AppSessionBody } from "./session-read";

export const APP_JWT_TTL_SECONDS = 300;
export const APP_JWT_TOKEN_USE = "app_access";

/** The issuer every Kova JWT carries: the jwt plugin's (auth.ts). */
export function kovaJwtIssuer(authUrl: string): string {
  return `${String(authUrl ?? "").replace(/\/$/, "")}/api/auth`;
}

/** The claims of an app access token for `body` (a get-session answer). */
export function appJwtClaims(
  app: Pick<Application, "id" | "publishable_key">,
  body: AppSessionBody,
  authUrl: string,
  now = Date.now(),
): Record<string, unknown> {
  const iat = Math.floor(now / 1000);
  const { session, user } = body;
  return {
    iss: kovaJwtIssuer(authUrl),
    sub: String(user["id"]),
    aud: [app.id, app.publishable_key],
    client_id: app.id,
    sid: String(session["id"]),
    token_use: APP_JWT_TOKEN_USE,
    iat,
    nbf: iat,
    exp: iat + APP_JWT_TTL_SECONDS,
    jti: crypto.randomUUID(),
    name: user["name"] ?? null,
    picture: user["image"] ?? null,
    username: user["username"] ?? null,
    email: user["email"] ?? null,
    email_verified: user["emailVerified"] === true,
  };
}
