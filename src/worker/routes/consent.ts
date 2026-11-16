/**
 * The API behind Kova's hosted consent page (/consent, src/web/routes).
 *
 *   GET  /api/consent/:pk?return_to=…  → the app, the signed-in user, and
 *                                         whether they already allowed it
 *   POST /api/consent/:pk { return_to } → records the consent, answers
 *                                         { redirect } for the page to follow
 *
 * Only Kova's own pages reach it with the session cookie (lib/cookie-scope),
 * and the POST also checks the Origin, so an app cannot consent for its user.
 * An app-scoped session is refused (index.ts platformSessionOnly).
 */
import { Hono, type Context } from "hono";
import { getApplicationByPublishableKey, isApplicationSuspended, type Application } from "../applications";
import { logAudit } from "../audit";
import { createAuth } from "../auth";
import { grantAppConsent, hasAppConsent, isConsentReturnAllowed } from "../lib/app-consent";
import { describeClient, geoFromCf, requestMeta } from "../lib/audit-context";
import { firstPartyOrigins } from "../middleware/cors";

const consentRouter = new Hono<{ Bindings: Env }>();
type C = Context<{ Bindings: Env }>;

function noStore(response: Response): Response {
  response.headers.set("Cache-Control", "no-store");
  return response;
}

async function liveApp(c: C): Promise<Application | null> {
  const app = await getApplicationByPublishableKey(c.env.DB, c.req.param("pk") ?? "").catch(() => null);
  return app && !isApplicationSuspended(app) ? app : null;
}

/** The browser's Kova session (app_id NULL), or null. */
async function platformUser(c: C) {
  const auth = createAuth(c.env, c.req.raw.cf as IncomingRequestCfProperties | undefined);
  const session = await auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
  if (!session?.user || !session.session) return null;
  const row = await c.env.DB
    .prepare("SELECT app_id FROM session WHERE id = ? LIMIT 1")
    .bind(session.session.id)
    .first<{ app_id: string | null }>()
    .catch(() => null);
  if (!row || row.app_id) return null;
  return session.user;
}

function appView(app: Application) {
  return {
    name: app.display_name || app.name,
    logoUrl: app.logo_url,
    homeUrl: app.home_url,
    privacyUrl: app.privacy_url,
    termsUrl: app.terms_url,
  };
}

consentRouter.get("/:pk", async (c) => {
  const app = await liveApp(c);
  if (!app) return noStore(Response.json({ error: "app_not_found" }, { status: 404 }));
  const returnTo = c.req.query("return_to");
  if (returnTo && !isConsentReturnAllowed(app, returnTo, c.env.AUTH_URL)) {
    return noStore(Response.json({ error: "return_to_not_allowed" }, { status: 400 }));
  }
  const user = await platformUser(c);
  return noStore(Response.json({
    app: appView(app),
    user: user ? { name: user.name ?? null, email: user.email, image: user.image ?? null } : null,
    consented: user ? await hasAppConsent(c.env.DB, user.id, app) : false,
  }));
});

consentRouter.post("/:pk", async (c) => {
  // Kova's own page only: the cookie is SameSite=None.
  const origin = c.req.header("Origin");
  if (!origin || (origin !== new URL(c.req.url).origin && !firstPartyOrigins(c.env).has(origin))) {
    return noStore(Response.json({ error: "origin_not_allowed" }, { status: 403 }));
  }
  const app = await liveApp(c);
  if (!app) return noStore(Response.json({ error: "app_not_found" }, { status: 404 }));
  const body = (await c.req.json().catch(() => null)) as { return_to?: unknown } | null;
  const returnTo = typeof body?.return_to === "string" && body.return_to ? body.return_to : null;
  if (returnTo && !isConsentReturnAllowed(app, returnTo, c.env.AUTH_URL)) {
    return noStore(Response.json({ error: "return_to_not_allowed" }, { status: 400 }));
  }
  const user = await platformUser(c);
  if (!user) return noStore(Response.json({ error: "not_authenticated" }, { status: 401 }));

  const added = await grantAppConsent(c.env.DB, user.id, app.id);
  if (!added && !(await hasAppConsent(c.env.DB, user.id, app))) {
    return noStore(Response.json({ error: "temporarily_unavailable" }, { status: 503 }));
  }
  if (added) {
    try {
      const { ipAddress, userAgent } = requestMeta(c.req.raw);
      const geo = geoFromCf(c.req.raw.cf as IncomingRequestCfProperties | undefined);
      await logAudit(c.env.DB, {
        userId: user.id,
        actor: user.id,
        actorName: user.name ?? null,
        actorEmail: user.email ?? null,
        action: "app.consentGranted",
        appId: app.id,
        ipAddress,
        userAgent,
        country: geo.country ?? null,
        city: geo.city ?? null,
        metadata: { client: describeClient(userAgent) },
      });
    } catch {
      // Audit is best-effort; the consent is recorded.
    }
  }
  return noStore(Response.json({ ok: true, redirect: returnTo ?? app.home_url ?? null }));
});

export { consentRouter };
