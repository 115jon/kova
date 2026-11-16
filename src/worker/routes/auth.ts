import { Hono } from "hono";
import type { KVNamespace } from "@cloudflare/workers-types";
import { getApplicationByPublishableKey, isApplicationSuspended, isDesktopShellOrigin, isOriginAllowed, isRedirectUriAllowed } from "../applications";
import { createAuth } from "../auth";
import {
  buildOidcContinueLocation,
  OIDC_ACCOUNT_SELECTED_PARAM,
  shouldOfferOidcAccountPicker,
} from "../lib/oidc-account-picker";
import {
  dashboardCanUseCookieSession,
  isSessionUnexpired,
  resolveAppScopedSession,
  sdkCookieProvesIdentity,
  slideSessionExpiry,
  slidingRefreshValues,
} from "../lib/app-session";
import { inBackground } from "../lib/background";
import {
  ensureTrustedOidcClients,
  legacyAuthorizeUrl,
  legacyTokenRequest,
  trustedOidcClients,
} from "../lib/oidc-provider";
import { requestWithoutCookiesForBearer, withoutCookiesForBearer } from "../lib/bearer-headers";
import { isDeviceAuthPath } from "../lib/device-host-guard";
import { isPlatformOnlyAuthPath, rejectAppScopedSession } from "../lib/platform-session";
import { firstPartyOrigins, withHeaders } from "../middleware/cors";
import { withWallpaper } from "./user-wallpaper";

const authRouter = new Hono<{ Bindings: Env }>();

/** Where an internal bounce URL (`/api/hosted/oauth-complete?...`) sends the browser, if it says. */
function bounceDestination(bounceUrl: string): string | null {
  try {
    return new URL(bounceUrl).searchParams.get("redirect_uri");
  } catch {
    return null;
  }
}

/** D1 returns SQLite integers where Better Auth's own session response has booleans. */
function sqliteBool(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true";
}

// -- Auth routes -- with per-app enforcement when X-Publishable-Key is set --
//
// Requests carrying X-Publishable-Key are validated against the registered
// application's allowlists BEFORE reaching Better Auth (which has no concept
// of per-app config). Two checks:
//
//   1. Origin enforcement  -- request Origin must be in the app's allowed_origins
//      (non-empty list). Blocks unauthorized domains from calling auth APIs.
//
//   2. callbackURL enforcement -- for sign-in / sign-up flows, the callbackURL
//      in the JSON body must start with one of the app's redirect_uris.
//      Prevents open-redirect attacks.
//
// Requests without a publishable key (admin dashboard, server-to-server)
// pass through unchanged -- Better Auth's trustedOrigins applies.
authRouter.all("/*", async (c) => {
  const { req, env } = c;
  const db = env.DB;
  const request = req.raw;

  // Device codes all belong to SDK apps. They are issued and redeemed through
  // /api/pub/apps/:pk/device/* and approved on the app's own hosted host, so
  // the platform host serves none of the plugin's endpoints.
  if (isDeviceAuthPath(req.path)) {
    return withHeaders(Response.json({ error: "not_found" }, { status: 404 }), request, db, env.KV, env);
  }

  if (req.method === "GET" && req.path.endsWith("/oauth2/authorize")) {
    const url = new URL(req.url);
    if (
      shouldOfferOidcAccountPicker({
        method: req.method,
        pathname: url.pathname,
        clientId: url.searchParams.get("client_id"),
        forgejoClientId: env.FORGEJO_OIDC_CLIENT_ID,
        accountSelected: url.searchParams.get(OIDC_ACCOUNT_SELECTED_PARAM),
      })
    ) {
      return c.redirect(buildOidcContinueLocation(url.origin, url.search), 302);
    }
  }

  const pk = req.header("X-Publishable-Key");
  const app = pk ? await getApplicationByPublishableKey(db, pk).catch(() => null) : null;
  const isAuthServerOrigin = (origin: string) => {
    if (!origin) return false;
    try {
      return origin === new URL(env.AUTH_URL).origin;
    } catch {
      return false;
    }
  };

  if (req.method === "GET" && req.path.endsWith("/get-session")) {
    const bearerToken = req.header("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
    if (bearerToken && pk && app && !isApplicationSuspended(app)) {
      const origin = req.header("Origin") ?? "";
      if (origin && !isAuthServerOrigin(origin) && !isOriginAllowed(app, origin)) {
        return withHeaders(
          Response.json(
            {
              error: "origin_not_allowed",
              message: `Origin '${origin}' is not in the allowed origins list for application '${app.name}'. Update the application's allowed origins in the kova-auth dashboard.`,
            },
            { status: 403 }
          ),
          request,
          db,
          env.KV,
          env
        );
      }

      const sessionRow = await db
        .prepare(
          `SELECT id, userId, token, expiresAt, createdAt, updatedAt, ipAddress, userAgent, activeOrganizationId, app_id
           FROM session
           WHERE token = ? AND app_id = ?
           LIMIT 1`
        )
        .bind(bearerToken, app.id)
        .first<Record<string, unknown>>()
        .catch(() => null);

      if (!sessionRow?.["userId"] || !isSessionUnexpired(sessionRow["expiresAt"])) {
        return withHeaders(Response.json(null), request, db, env.KV, env);
      }

      const userRow = await db
        .prepare("SELECT id, name, email, emailVerified, image, role, banned, createdAt, updatedAt, username, twoFactorEnabled FROM user WHERE id = ? LIMIT 1")
        .bind(sessionRow["userId"])
        .first<Record<string, unknown>>()
        .catch(() => null);

      if (!userRow?.["id"] || sqliteBool(userRow["banned"])) {
        return withHeaders(Response.json(null), request, db, env.KV, env);
      }

      // This path skips Better Auth, so it slides the expiry itself, at most
      // once per update age, the way Better Auth refreshes the rows it reads.
      const slid = slidingRefreshValues({ expiresAt: sessionRow["expiresAt"], updatedAt: sessionRow["updatedAt"] });
      if (slid) {
        const sessionId = String(sessionRow["id"]);
        await inBackground(slideSessionExpiry(db, sessionId, slid), "session refresh");
        sessionRow["expiresAt"] = slid.expiresAt;
        sessionRow["updatedAt"] = slid.updatedAt;
      }

      return withHeaders(
        Response.json({
          session: sessionRow,
          user: await withWallpaper(db, {
            ...userRow,
            emailVerified: sqliteBool(userRow["emailVerified"]),
            banned: false,
            twoFactorEnabled: sqliteBool(userRow["twoFactorEnabled"]),
          }),
        }),
        request,
        db,
        env.KV,
        env
      );
    }

    const auth = createAuth(env, req.raw.cf as IncomingRequestCfProperties | undefined);
    const sessionData = await auth.api.getSession({ headers: withoutCookiesForBearer(req.raw.headers) }).catch(() => null);

    if (!sessionData?.session?.id) {
      return withHeaders(Response.json(null), request, db, env.KV, env);
    }

    const row = await db
      .prepare("SELECT app_id FROM session WHERE id = ? LIMIT 1")
      .bind(sessionData.session.id)
      .first<{ app_id: string | null }>()
      .catch(() => null);

    if (pk) {
      if (!app || isApplicationSuspended(app)) {
        return withHeaders(Response.json(null), request, db, env.KV, env);
      }

      const origin = req.header("Origin") ?? "";
      if (origin && !isAuthServerOrigin(origin) && !isOriginAllowed(app, origin)) {
        return withHeaders(
          Response.json(
            {
              error: "origin_not_allowed",
              message: `Origin '${origin}' is not in the allowed origins list for application '${app.name}'. Update the application's allowed origins in the kova-auth dashboard.`,
            },
            { status: 403 }
          ),
          request,
          db,
          env.KV,
          env
        );
      }

      if (!sdkCookieProvesIdentity(row?.app_id) || !sessionData.user?.id) {
        return withHeaders(Response.json(null), request, db, env.KV, env);
      }

      // A cookie never mints an app token for the desktop shell's origin.
      // Browsers resolve *.localhost to loopback, so any local process on :80
      // could serve tauri.localhost in the user's normal browser and turn the
      // SameSite=None auth cookie into a bearer. The real shell always sends
      // its bearer (handled above), so nothing legitimate lands here.
      if (!bearerToken && isDesktopShellOrigin(origin)) {
        return withHeaders(Response.json(null), request, db, env.KV, env);
      }

      const appSession = await resolveAppScopedSession(db, {
        userId: sessionData.user.id,
        appId: app.id,
        parentSessionId: sessionData.session.id,
        ipAddress: req.header("CF-Connecting-IP") ?? null,
        userAgent: req.header("User-Agent") ?? null,
        cf: req.raw.cf as IncomingRequestCfProperties | undefined,
        via: "session_token",
        kv: env.KV,
      });
      if (!appSession) {
        return withHeaders(Response.json(null), request, db, env.KV);
      }
      return withHeaders(
        Response.json({
          session: appSession,
          user: await withWallpaper(db, sessionData.user),
        }),
        request,
        db,
        env.KV,
        env
      );
    }

    // No key: only Kova's own pages (or a caller with no Origin, i.e. not a
    // browser fetch) get the platform session, whose token signs in as the user
    // everywhere. Apps send their key and get their own session above.
    const callerOrigin = req.header("Origin");
    const firstPartyCaller = !callerOrigin || firstPartyOrigins(env).has(callerOrigin);
    const dashboardSession = firstPartyCaller && dashboardCanUseCookieSession(row?.app_id) ? sessionData : null;
    const body = dashboardSession?.user
      ? { ...dashboardSession, user: await withWallpaper(db, dashboardSession.user) }
      : dashboardSession;
    return withHeaders(
      Response.json(body),
      request,
      db,
      env.KV,
      env
    );
  }

  if (pk) {
    if (app) {
      if (isApplicationSuspended(app)) {
        return withHeaders(
          Response.json(
            { error: "application_suspended", message: "This application is suspended." },
            { status: 403 }
          ),
          request,
          db,
          env.KV,
          env
        );
      }

      // -- 1. Origin check --
      const origin = req.header("Origin") ?? "";
      if (origin && !isAuthServerOrigin(origin) && !isOriginAllowed(app, origin)) {
        return withHeaders(
          Response.json(
            {
              error: "origin_not_allowed",
              message: `Origin '${origin}' is not in the allowed origins list for application '${app.name}'. Update the application's allowed origins in the kova-auth dashboard.`,
            },
            { status: 403 }
          ),
          request,
          db,
          env.KV,
          env
        );
      }

      // -- 2. callbackURL / redirect URI check --
      const isAuthFlow =
        req.method === "POST" &&
        (req.path.includes("/sign-in/") ||
          req.path.includes("/sign-up/") ||
          req.path.includes("/magic-link"));

      if (isAuthFlow) {
        try {
          const bodyClone = request.clone();
          const body = (await bodyClone.json()) as Record<string, unknown>;
          const callbackURL =
            typeof body["callbackURL"] === "string" ? body["callbackURL"] : null;
          // The auth server's own /api/hosted/* bounce endpoints are allowed as
          // callbackURL without being listed in the app's redirect_uris, but they
          // send the browser on to their redirect_uri, so that is what the
          // allowlist applies to. Checking it here fails a bad redirect when the
          // email is requested instead of when the link is clicked.
          const isInternalBounce = callbackURL?.startsWith(`${env.AUTH_URL}/api/hosted/`) ?? false;
          const destination = isInternalBounce ? bounceDestination(callbackURL!) : callbackURL;
          if (destination && !isRedirectUriAllowed(app, destination)) {
            return withHeaders(
              Response.json(
                {
                  error: "redirect_uri_not_allowed",
                  message: `callbackURL '${destination}' is not in the allowed redirect URIs for application '${app.name}'. Update the application's redirect URIs in the kova-auth dashboard.`,
                },
                { status: 403 }
              ),
              request,
              db,
              env.KV,
              env
            );
          }
        } catch {
          // Body not JSON or missing — non-standard flow, pass through.
        }
      }
      // NOTE: SDK UI enforcement is intentionally NOT implemented via a
      // request header check here. Headers are trivially spoofable and provide
      // no real protection.
      //
      // The correct enforcement model — used by Clerk — is a HOSTED REDIRECT
      // FLOW: apps redirect to auth.115jon.site/sign-in?pk=...&redirect_uri=...
      // Our server renders the sign-in page (always with our branding) and mints
      // a short-lived auth ticket. Since we control the hosted page's HTML,
      // branding cannot be removed. This is the planned "dynamic domains" feature.
    }
  }

  if (isPlatformOnlyAuthPath(new URL(req.url).pathname)) {
    const rejection = await rejectAppScopedSession(db, request.headers);
    if (rejection) return withHeaders(rejection, request, db, env.KV, env);
  }

  const auth = createAuth(env, req.raw.cf as IncomingRequestCfProperties | undefined);
  // Never hand Better Auth a bearer together with the browser's auth cookies
  // (lib/bearer-headers.ts): it would delete this browser's SSO session.
  let authRequest = requestWithoutCookiesForBearer(request);

  // -- OIDC issuer (1:15 Forgejo, LiteLLM) --
  // Seed the env-configured clients before the plugin looks them up, and keep
  // the request shapes the pre-1.7 oidcProvider accepted working for them.
  if (req.path.includes("/oauth2/")) {
    const clients = trustedOidcClients(env);
    try {
      await ensureTrustedOidcClients(auth, clients);
    } catch (error) {
      console.error("[kova-auth] OIDC client seeding failed", error);
    }
    const trustedIds = new Set(clients.map((client) => client.clientId));
    const url = new URL(req.url);
    if (req.method === "GET" && req.path.endsWith("/oauth2/authorize")) {
      const next = legacyAuthorizeUrl(url, trustedIds);
      if (next) authRequest = new Request(next, authRequest);
    } else if (req.path.endsWith("/oauth2/token")) {
      authRequest = (await legacyTokenRequest(authRequest, trustedIds)) ?? authRequest;
    } else if (req.path.endsWith("/oauth2/endsession")) {
      // Renamed in the new plugin; the old discovery doc advertised this path.
      url.pathname = url.pathname.replace(/\/oauth2\/endsession$/, "/oauth2/end-session");
      authRequest = new Request(url, authRequest);
    }
  }

  // Wrap auth.handler() response with CORS + security headers.
  //
  // withHeaders() does `new Headers(response.headers)` first, so all headers
  // emitted by Better Auth — including Retry-After on 429, Set-Cookie on
  // successful sign-in, and X-RateLimit-* counters — are preserved. Only
  // the CORS access-control and security (X-Frame-Options, etc.) headers are
  // added on top. Without this, cross-origin clients receive a CORS failure
  // on every 429, preventing the JS from reading Retry-After.
  const response = await auth.handler(authRequest);
  if (req.path.endsWith("/list-sessions")) {
    return withHeaders(await withoutSessionTokens(response), request, db, env.KV, env);
  }
  return withHeaders(response, request, db, env.KV, env);
});

/**
 * Better Auth's list-sessions returns every session's raw token, and each one
 * signs in as the user. Nothing Kova serves needs them (sessions are revoked by
 * id through /api/admin/sessions and /api/pub/apps/:pk/sessions), so drop them.
 */
async function withoutSessionTokens(response: Response): Promise<Response> {
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return response;
  const body: unknown = await response.clone().json().catch(() => undefined);
  if (!Array.isArray(body)) return response;
  const sessions = body.map((entry: unknown) => {
    if (typeof entry !== "object" || entry === null) return entry;
    const { token: _token, ...rest } = entry as Record<string, unknown>;
    return rest;
  });
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return new Response(JSON.stringify(sessions), { status: response.status, statusText: response.statusText, headers });
}

export { authRouter };
