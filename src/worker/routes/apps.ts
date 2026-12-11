import { Hono } from "hono";
import type { KVNamespace } from "@cloudflare/workers-types";
import {
  type Application,
  ApplicationConflictError,
  createApplication,
  forgetCachedApplications,
  getApplicationById,
  listApplications,
  parseBrandingFields,
  parseDeviceVerificationUri,
  promoteApplication,
  publishableKeysOf,
  retireLegacyPublishableKey,
  rotateSecretKey,
  updateApplication,
  validateApplicationPolicy,
} from "../applications";
import { createAuth } from "../auth";
import { sessionExpiresAtMs } from "../lib/app-session";
import { appAssetKey, CDN_APP, deleteCdnObject, FAVICON_EXTENSION, isFileLike, scanUpload, sniffFaviconType, sniffImageType } from "../lib/cdn";
import { syncPlanFeatures } from "../lib/plan-limits";
import { hasAdminRole } from "../lib/roles";
import { verifyStripeWebhookSignature } from "../lib/stripe-webhook";
import type { AppEventMessage } from "../queue-consumer";

const appsRouter = new Hono<{ Bindings: Env }>();

// ── Applications API ───────────────────────────────────────────────────────────
//
// All routes require admin role.
//
// GET    /                         → list all apps
// POST   /                         → create app (returns rawSecretKey ONCE)
// GET    /:id                      → get single app
// PATCH  /:id                      → update settings (name, origins, branding, email, smtp)
// DELETE /:id                      → hard-delete with typed-name confirmation + Queue cleanup
// POST   /:id/rotate-secret        → rotate secret key
// POST   /:id/promote              → development → production (new pk_live_*, old pk kept as legacy alias, new sk_live_* ONCE)
// POST   /:id/retire-legacy-key    → stop accepting the pre-promotion publishable key
// POST   /:id/suspend              → platform-level suspend
// POST   /:id/unsuspend            → remove suspension
// GET    /:id/stats                → user/org/login counts (AppCounter DO + D1 fallback)
// POST   /:id/logo                 → upload logo (multipart → CDN, new immutable URL per upload → update logo_url → KV invalidate)
// DELETE /:id/logo                 → remove logo
// POST   /:id/favicon              → upload favicon
// DELETE /:id/favicon              → remove favicon
// POST   /:id/billing/checkout     → Stripe Checkout URL
// POST   /:id/billing/portal       → Stripe Customer Portal URL
// GET    /:id/oauth-providers       → list per-app enabled OAuth providers
// PUT    /:id/oauth-providers       → set enabled OAuth providers

// ── Auth guard ────────────────────────────────────────────────────────────────

async function requireAdmin(c: { req: { raw: Request }; env: Env }) {
  const auth = createAuth(c.env, c.req.raw.cf as IncomingRequestCfProperties | undefined);
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!session?.user || !hasAdminRole((session.user as { role?: string }).role)) {
    return null;
  }
  return session;
}

// ── KV cache invalidation helpers ─────────────────────────────────────────────

/**
 * Deletes the per-key CORS decisions (`cors:pk-origin:<key>:<origin>`, see
 * middleware/cors.ts) for every key the app answers to and every origin it
 * allows. Origin-only decisions (`cors:origin:<origin>`) are shared across
 * apps and expire on their own (60s).
 */
function invalidateAppCorsKv(kv: KVNamespace, app: Pick<Application, "publishable_key" | "legacy_publishable_key" | "allowed_origins">): void {
  for (const key of publishableKeysOf(app)) {
    for (const origin of app.allowed_origins) {
      kv.delete(`cors:pk-origin:${key}:${origin}`).catch(() => { });
    }
  }
}

/** Clears the app's KV caches under every key it answers to (current and legacy). */
function invalidateAppKv(kv: KVNamespace, app: Pick<Application, "id" | "publishable_key" | "legacy_publishable_key">): void {
  for (const key of publishableKeysOf(app)) kv.delete(`appearance:${key}`).catch(() => { });
  kv.delete(`plan:${app.id}`).catch(() => { });
}

const APP_LOGO_MAX_BYTES = 2 * 1024 * 1024;
const APP_FAVICON_MAX_BYTES = 512 * 1024;

async function cdnErrorMessage(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  if (!text.trim()) return `HTTP ${res.status}`;
  try {
    const body = JSON.parse(text) as { error?: unknown; message?: unknown };
    if (typeof body.error === "string" && body.error.trim()) return body.error;
    if (typeof body.message === "string" && body.message.trim()) return body.message;
  } catch { /* fall through */ }
  return text;
}

// ── LIST ──────────────────────────────────────────────────────────────────────

appsRouter.get("/", async (c) => {
  const session = await requireAdmin(c);
  if (!session) return Response.json({ error: "Forbidden" }, { status: 403 });
  const apps = await listApplications(c.env.DB);
  return Response.json({ apps });
});

// ── CREATE ───────────────────────────────────────────────────────────────────

appsRouter.post("/", async (c) => {
  const session = await requireAdmin(c);
  if (!session) return Response.json({ error: "Forbidden" }, { status: 403 });

  const body = (await c.req.raw.json()) as {
    name: string;
    environment: "development" | "production";
    allowed_origins: string[];
    redirect_uris: string[];
    device_verification_uri?: unknown;
  };
  if (!body.name) {
    return Response.json({ error: "name is required" }, { status: 400 });
  }
  const environment = body.environment ?? "development";
  const allowedOrigins = body.allowed_origins ?? [];
  const redirectUris = body.redirect_uris ?? [];
  const deviceUri = parseDeviceVerificationUri(body);
  if ("error" in deviceUri) {
    return Response.json({ error: deviceUri.error }, { status: 400 });
  }
  const policyError = validateApplicationPolicy({
    environment,
    allowed_origins: allowedOrigins,
    redirect_uris: redirectUris,
    device_verification_uri: deviceUri.value,
  });
  if (policyError) {
    return Response.json({ error: policyError }, { status: 400 });
  }
  const result = await createApplication(c.env.DB, {
    name: body.name,
    environment,
    allowed_origins: allowedOrigins,
    redirect_uris: redirectUris,
    device_verification_uri: deviceUri.value ?? null,
    createdBy: session.user.id,
    signingSecret: c.env.BETTER_AUTH_SECRET,
  });
  return Response.json(result, { status: 201 });
});

// ── GET SINGLE ───────────────────────────────────────────────────────────────

appsRouter.get("/:id", async (c) => {
  const session = await requireAdmin(c);
  if (!session) return Response.json({ error: "Forbidden" }, { status: 403 });
  const app = await getApplicationById(c.env.DB, c.req.param("id"));
  if (!app) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ app });
});

// ── UPDATE ───────────────────────────────────────────────────────────────────

appsRouter.patch("/:id", async (c) => {
  const session = await requireAdmin(c);
  if (!session) return Response.json({ error: "Forbidden" }, { status: 403 });

  const id = c.req.param("id");
  const existing = await getApplicationById(c.env.DB, id);
  if (!existing) return Response.json({ error: "Not found" }, { status: 404 });

  const body = (await c.req.raw.json()) as Record<string, unknown>;
  const nextAllowedOrigins = (body.allowed_origins as string[] | undefined) ?? existing.allowed_origins;
  const nextRedirectUris = (body.redirect_uris as string[] | undefined) ?? existing.redirect_uris;
  const deviceUri = parseDeviceVerificationUri(body);
  if ("error" in deviceUri) {
    return Response.json({ error: deviceUri.error }, { status: 400 });
  }
  // Checked with the next origins too: dropping the origin the device page
  // lives on must not leave a URL that no longer matches.
  const policyError = validateApplicationPolicy({
    environment: existing.environment,
    allowed_origins: nextAllowedOrigins,
    redirect_uris: nextRedirectUris,
    device_verification_uri: deviceUri.value === undefined ? existing.device_verification_uri : deviceUri.value,
  });
  if (policyError) {
    return Response.json({ error: policyError }, { status: 400 });
  }
  const branding = parseBrandingFields(body);
  if ("error" in branding) {
    return Response.json({ error: branding.error }, { status: 400 });
  }
  if (body.sign_in_alerts !== undefined && typeof body.sign_in_alerts !== "boolean") {
    return Response.json({ error: "sign_in_alerts must be a boolean" }, { status: 400 });
  }
  // First-party apps skip the consent prompt (lib/app-consent). This router is
  // admin-only, so only a platform admin can set it.
  if (body.first_party !== undefined && typeof body.first_party !== "boolean") {
    return Response.json({ error: "first_party must be a boolean" }, { status: 400 });
  }
  let app: Application | null;
  try {
    app = await updateApplication(c.env.DB, id, {
      name: body.name as string | undefined,
      allowed_origins: body.allowed_origins as string[] | undefined,
      redirect_uris: body.redirect_uris as string[] | undefined,
      display_name: body.display_name as string | null | undefined,
      primary_color: branding.values.primary_color,
      background_color: branding.values.background_color,
      theme: body.theme as "dark" | "light" | "auto" | undefined,
      hide_branding: body.hide_branding as boolean | undefined,
      home_url: branding.values.home_url,
      terms_url: branding.values.terms_url,
      privacy_url: branding.values.privacy_url,
      from_name: body.from_name as string | null | undefined,
      from_email: body.from_email as string | null | undefined,
      support_email: body.support_email as string | null | undefined,
      smtp_host: body.smtp_host as string | null | undefined,
      smtp_port: body.smtp_port as number | undefined,
      smtp_user: body.smtp_user as string | null | undefined,
      smtp_secure: body.smtp_secure as boolean | undefined,
      device_verification_uri: deviceUri.value,
      sign_in_alerts: body.sign_in_alerts as boolean | undefined,
      first_party: body.first_party as boolean | undefined,
    }, undefined, existing.environment);
  } catch (error) {
    // Validated under one environment, promoted before the write landed.
    if (error instanceof ApplicationConflictError) {
      return Response.json({ error: "conflict", message: error.message }, { status: 409 });
    }
    throw error;
  }
  if (!app) return Response.json({ error: "Not found" }, { status: 404 });

  // Invalidate KV appearance cache
  invalidateAppKv(c.env.KV, existing);

  return Response.json({ app });
});

// ── HARD DELETE (Clerk-style with typed name confirmation) ────────────────────

appsRouter.delete("/:id", async (c) => {
  const session = await requireAdmin(c);
  if (!session) return Response.json({ error: "Forbidden" }, { status: 403 });

  const id = c.req.param("id");
  const app = await getApplicationById(c.env.DB, id);
  if (!app) return Response.json({ error: "Not found" }, { status: 404 });

  // Require typed name confirmation to match Clerk's UX
  const body = await c.req.raw.json().catch(() => ({})) as { confirmedName?: string };
  if (body.confirmedName !== app.name) {
    return Response.json(
      { error: `Name confirmation required. Type "${app.name}" exactly to delete.` },
      { status: 400 }
    );
  }

  // 1. Enqueue async side-effects (R2 cleanup, Stripe archival) — don't block
  const msg: AppEventMessage = {
    type: "app.deleted",
    appId: id,
    publishableKey: app.publishable_key,
    logoUrl: app.logo_url,
    faviconUrl: app.favicon_url,
    stripeCustomerId: app.stripe_customer_id,
    stripeSubscriptionId: app.stripe_subscription_id,
  };
  await c.env.APP_EVENTS.send(msg).catch(() => { });

  // 2. Sync KV invalidation immediately (don't wait for queue consumer)
  invalidateAppKv(c.env.KV, app);

  // 3. Hard delete — ON DELETE CASCADE removes app_user, app_oauth_provider,
  //    app_email_template, app_plan_feature, and organization WHERE app_id = ?
  await c.env.DB.prepare("DELETE FROM application WHERE id = ?").bind(id).run();

  return Response.json({ ok: true });
});

// ── ROTATE SECRET ─────────────────────────────────────────────────────────────

appsRouter.post("/:id/rotate-secret", async (c) => {
  const session = await requireAdmin(c);
  if (!session) return Response.json({ error: "Forbidden" }, { status: 403 });
  const rawSecretKey = await rotateSecretKey(c.env.DB, c.req.param("id"), c.env.BETTER_AUTH_SECRET);
  return Response.json({ rawSecretKey });
});

// ── PROMOTE TO PRODUCTION ─────────────────────────────────────────────────────
//
// New pk_live_* publishable key; the old key keeps resolving as
// legacy_publishable_key so installed clients keep working (sessions are
// app-scoped by app_id and are unaffected). The secret rotates to sk_live_*
// and is returned once.

appsRouter.post("/:id/promote", async (c) => {
  const session = await requireAdmin(c);
  if (!session) return Response.json({ error: "Forbidden" }, { status: 403 });

  const id = c.req.param("id");
  const result = await promoteApplication(c.env.DB, id, c.env.BETTER_AUTH_SECRET);
  if (!result.ok) {
    const status = result.reason === "not_found" ? 404 : result.reason === "invalid_policy" ? 400 : 409;
    return Response.json({ error: result.error, code: result.reason }, { status });
  }

  invalidateAppKv(c.env.KV, result.app);
  return Response.json({ app: result.app, rawSecretKey: result.rawSecretKey });
});

// ── RETIRE LEGACY PUBLISHABLE KEY ─────────────────────────────────────────────

appsRouter.post("/:id/retire-legacy-key", async (c) => {
  const session = await requireAdmin(c);
  if (!session) return Response.json({ error: "Forbidden" }, { status: 403 });

  const id = c.req.param("id");
  const app = await getApplicationById(c.env.DB, id);
  if (!app) return Response.json({ error: "Not found" }, { status: 404 });

  const retired = await retireLegacyPublishableKey(c.env.DB, id);
  if (!retired) return Response.json({ error: "No legacy publishable key to retire" }, { status: 409 });

  // `app` was read before retiring, so this covers the retired key too.
  invalidateAppKv(c.env.KV, app);
  invalidateAppCorsKv(c.env.KV, app);
  const updated = await getApplicationById(c.env.DB, id);
  return Response.json({ app: updated });
});

// ── SUSPEND / UNSUSPEND ───────────────────────────────────────────────────────

appsRouter.post("/:id/suspend", async (c) => {
  const session = await requireAdmin(c);
  if (!session) return Response.json({ error: "Forbidden" }, { status: 403 });

  const id = c.req.param("id");
  const app = await getApplicationById(c.env.DB, id);
  if (!app) return Response.json({ error: "Not found" }, { status: 404 });

  forgetCachedApplications(c.env.DB);
  await c.env.DB
    .prepare("UPDATE application SET suspended_at = ?, updatedAt = ? WHERE id = ?")
    .bind(Date.now(), Date.now(), id)
    .run();

  // Invalidate appearance + per-key CORS decisions in KV. Each isolate's
  // in-memory CORS cache still holds a decision for up to 60s.
  invalidateAppKv(c.env.KV, app);
  invalidateAppCorsKv(c.env.KV, app);

  return Response.json({ ok: true });
});

appsRouter.post("/:id/unsuspend", async (c) => {
  const session = await requireAdmin(c);
  if (!session) return Response.json({ error: "Forbidden" }, { status: 403 });

  const id = c.req.param("id");
  const app = await getApplicationById(c.env.DB, id);
  if (!app) return Response.json({ error: "Not found" }, { status: 404 });

  forgetCachedApplications(c.env.DB);
  await c.env.DB
    .prepare("UPDATE application SET suspended_at = NULL, updatedAt = ? WHERE id = ?")
    .bind(Date.now(), id)
    .run();

  invalidateAppKv(c.env.KV, app);

  return Response.json({ ok: true });
});

// ── STATS (AppCounter DO + D1 fallback) ───────────────────────────────────────

appsRouter.get("/:id/stats", async (c) => {
  const session = await requireAdmin(c);
  if (!session) return Response.json({ error: "Forbidden" }, { status: 403 });

  const id = c.req.param("id");

  // Try AppCounter DO first (accurate real-time counters)
  interface DoStats { total_users: number; total_orgs: number; logins_24h: number }
  let doStats: DoStats | null = null;
  try {
    const doId = c.env.APP_COUNTER.idFromName(id);
    const stub = c.env.APP_COUNTER.get(doId);
    const res = await stub.fetch("https://do/stats");
    if (res.ok) doStats = await res.json<DoStats>();
  } catch { /* DO unavailable in local dev without --remote */ }

  // D1 fallback counts (always accurate, slightly slower)
  const [userRow, orgRow, sessionRow] = await Promise.all([
    c.env.DB.prepare("SELECT COUNT(*) AS n FROM app_user WHERE app_id = ?").bind(id).first<{ n: number }>(),
    c.env.DB.prepare("SELECT COUNT(*) AS n FROM organization WHERE app_id = ?").bind(id).first<{ n: number }>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM session WHERE app_id = ? AND ${sessionExpiresAtMs()} > ?`
    ).bind(id, Date.now()).first<{ n: number }>(),
  ]);

  // D1 is always the source of truth for stable counts.
  // The DO (APP_COUNTER) starts at 0 and is only incremented on new events,
  // so it under-counts for users who signed up before the DO was created, or
  // in local dev where the DO is reset between restarts.
  //
  // Only logins_24h needs the DO — it's a sliding-window counter that would
  // require a full table scan with a time-window filter in D1.
  const stats = {
    total_users: userRow?.n ?? 0,
    total_orgs: orgRow?.n ?? 0,
    logins_24h: doStats?.logins_24h ?? 0,
    active_sessions: sessionRow?.n ?? 0,
  };

  // Sync DO total counters from D1 when they're stale (fire-and-forget).
  // This corrects the DO after migrations or first-time deployments so
  // future increments start from the right baseline.
  if (doStats && (doStats.total_users < stats.total_users || doStats.total_orgs < stats.total_orgs)) {
    try {
      const doId = c.env.APP_COUNTER.idFromName(id);
      c.env.APP_COUNTER.get(doId).fetch("https://do/set", {
        method: "POST",
        body: JSON.stringify({ total_users: stats.total_users, total_orgs: stats.total_orgs }),
      }).catch(() => { });
    } catch { /* ignore — DO binding missing in local dev */ }
  }

  return Response.json({ stats });
});

// ── LOGO UPLOAD ───────────────────────────────────────────────────────────────
//
// Every upload gets its own CDN key and is stored as the CDN's direct URL, which
// the CDN serves as `public, max-age=31536000, immutable`. The key is the cache
// buster: a new logo is a new URL, so browsers never revalidate an old one and
// the applications list can render hundreds of rows without touching Kova.
// (Share links, which logos used before, are `max-age=300, must-revalidate` and
// cost the CDN a KV write per view.)

/**
 * Best-effort removal of a replaced or removed logo or favicon. A stored URL is data, so
 * only a key inside this app's own folder is ever deleted; share-link assets
 * have no known key and stay.
 */
async function deleteAppAsset(env: Env, appId: string, assetUrl: string | null): Promise<void> {
  const key = appAssetKey(env.CDN_URL, appId, assetUrl);
  if (key) await deleteCdnObject(env, key);
}

appsRouter.post("/:id/logo", async (c) => {
  const session = await requireAdmin(c);
  if (!session) return Response.json({ error: "Forbidden" }, { status: 403 });

  const id = c.req.param("id");
  const app = await getApplicationById(c.env.DB, id);
  if (!app) return Response.json({ error: "Not found" }, { status: 404 });

  const formData = await c.req.raw.formData().catch(() => null);
  const file = formData?.get("file");
  if (!isFileLike(file)) return Response.json({ error: "No file uploaded" }, { status: 400 });

  // Validate size (max 2 MB)
  if (file.size > APP_LOGO_MAX_BYTES) {
    return Response.json({ error: "File too large (max 2 MB)" }, { status: 400 });
  }

  // The bytes decide the type; the client's Content-Type is only a claim.
  const bytes = await file.arrayBuffer();
  const type = sniffImageType(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 12)));
  if (!type) {
    return Response.json({ error: "Only JPEG, PNG and WebP images are accepted" }, { status: 400 });
  }

  const key = `apps/${id}/logo-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}.webp`;
  const uploadForm = new FormData();
  uploadForm.append("file", new File([bytes], "logo.webp", { type }));
  uploadForm.append("app", CDN_APP);
  uploadForm.append("key", key);
  uploadForm.append("uploader", session.user.id);
  uploadForm.append("tags", "app-logo");
  uploadForm.append("cacheControl", "immutable");

  const cdnRes = await fetch(`${c.env.CDN_URL}/upload`, {
    method: "POST",
    headers: { "CDN-API-Key": c.env.CDN_API_KEY },
    body: uploadForm,
  });

  if (!cdnRes.ok) {
    return Response.json({ error: `CDN upload failed: ${await cdnErrorMessage(cdnRes)}` }, { status: 502 });
  }

  const { url: logoUrl } = await cdnRes.json<{ url?: string }>();
  if (!logoUrl) {
    return Response.json({ error: "CDN upload response did not include a URL" }, { status: 502 });
  }

  // Same content scan as avatars. The upload is already public at its URL, so a
  // rejected image is deleted right away and never stored on the application.
  if (!(await scanUpload(c.env.CDN_URL, c.env.CDN_API_KEY, `${CDN_APP}/${key}`))) {
    c.executionCtx.waitUntil(deleteCdnObject(c.env, `${CDN_APP}/${key}`));
    return Response.json({ error: "Image rejected: content policy violation" }, { status: 422 });
  }

  // Persist URL + invalidate KV appearance cache
  await updateApplication(c.env.DB, id, { logo_url: logoUrl });
  invalidateAppKv(c.env.KV, app);
  c.executionCtx.waitUntil(deleteAppAsset(c.env, id, app.logo_url));

  return Response.json({ logoUrl });
});

appsRouter.delete("/:id/logo", async (c) => {
  const session = await requireAdmin(c);
  if (!session) return Response.json({ error: "Forbidden" }, { status: 403 });

  const id = c.req.param("id");
  const app = await getApplicationById(c.env.DB, id);
  if (!app) return Response.json({ error: "Not found" }, { status: 404 });

  await updateApplication(c.env.DB, id, { logo_url: null });
  invalidateAppKv(c.env.KV, app);
  c.executionCtx.waitUntil(deleteAppAsset(c.env, id, app.logo_url));

  return Response.json({ ok: true });
});

// ── FAVICON UPLOAD ────────────────────────────────────────────────────────────

appsRouter.post("/:id/favicon", async (c) => {
  const session = await requireAdmin(c);
  if (!session) return Response.json({ error: "Forbidden" }, { status: 403 });

  const id = c.req.param("id");
  const app = await getApplicationById(c.env.DB, id);
  if (!app) return Response.json({ error: "Not found" }, { status: 404 });

  const formData = await c.req.raw.formData().catch(() => null);
  const file = formData?.get("file");
  if (!isFileLike(file)) return Response.json({ error: "No file uploaded" }, { status: 400 });

  if (file.size > APP_FAVICON_MAX_BYTES) {
    return Response.json({ error: "Favicon too large (max 512 KB)" }, { status: 400 });
  }

  // The bytes decide the type; the client's Content-Type is only a claim.
  const bytes = await file.arrayBuffer();
  const type = sniffFaviconType(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 12)));
  if (!type) {
    return Response.json({ error: "Only PNG, ICO and WebP favicons are accepted" }, { status: 400 });
  }

  const ext = FAVICON_EXTENSION[type];
  const key = `apps/${id}/favicon-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}.${ext}`;
  const uploadForm = new FormData();
  uploadForm.append("file", new File([bytes], `favicon.${ext}`, { type }));
  uploadForm.append("app", CDN_APP);
  uploadForm.append("key", key);
  uploadForm.append("uploader", session.user.id);
  uploadForm.append("tags", "app-favicon");
  uploadForm.append("cacheControl", "immutable");

  const cdnRes = await fetch(`${c.env.CDN_URL}/upload`, {
    method: "POST",
    headers: { "CDN-API-Key": c.env.CDN_API_KEY },
    body: uploadForm,
  });

  if (!cdnRes.ok) {
    return Response.json({ error: `CDN upload failed: ${await cdnErrorMessage(cdnRes)}` }, { status: 502 });
  }

  const { url: faviconUrl } = await cdnRes.json<{ url?: string }>();
  if (!faviconUrl) {
    return Response.json({ error: "CDN upload response did not include a URL" }, { status: 502 });
  }

  if (!(await scanUpload(c.env.CDN_URL, c.env.CDN_API_KEY, `${CDN_APP}/${key}`))) {
    c.executionCtx.waitUntil(deleteCdnObject(c.env, `${CDN_APP}/${key}`));
    return Response.json({ error: "Image rejected: content policy violation" }, { status: 422 });
  }

  await updateApplication(c.env.DB, id, { favicon_url: faviconUrl });
  invalidateAppKv(c.env.KV, app);
  c.executionCtx.waitUntil(deleteAppAsset(c.env, id, app.favicon_url));

  return Response.json({ faviconUrl });
});

appsRouter.delete("/:id/favicon", async (c) => {
  const session = await requireAdmin(c);
  if (!session) return Response.json({ error: "Forbidden" }, { status: 403 });

  const id = c.req.param("id");
  const app = await getApplicationById(c.env.DB, id);
  if (!app) return Response.json({ error: "Not found" }, { status: 404 });

  await updateApplication(c.env.DB, id, { favicon_url: null });
  invalidateAppKv(c.env.KV, app);
  c.executionCtx.waitUntil(deleteAppAsset(c.env, id, app.favicon_url));

  return Response.json({ ok: true });
});

// ── BILLING: Stripe Checkout / Portal ─────────────────────────────────────────

appsRouter.post("/:id/billing/checkout", async (c) => {
  const session = await requireAdmin(c);
  if (!session) return Response.json({ error: "Forbidden" }, { status: 403 });

  if (!c.env.STRIPE_SECRET_KEY) {
    return Response.json({ error: "Billing not configured" }, { status: 503 });
  }

  const id = c.req.param("id");
  const app = await getApplicationById(c.env.DB, id);
  if (!app) return Response.json({ error: "Not found" }, { status: 404 });

  const body = await c.req.raw.json().catch(() => ({})) as { priceId?: string };
  if (!body.priceId) return Response.json({ error: "priceId is required" }, { status: 400 });

  // Create Stripe customer if not already exists
  let customerId = app.stripe_customer_id;
  if (!customerId) {
    const custRes = await fetch("https://api.stripe.com/v1/customers", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${c.env.STRIPE_SECRET_KEY}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: `email=${encodeURIComponent(session.user.email ?? "")}&name=${encodeURIComponent(app.name)}&metadata[app_id]=${id}`,
    });
    if (!custRes.ok) return Response.json({ error: "Failed to create Stripe customer" }, { status: 502 });
    const cust = await custRes.json<{ id: string }>();
    customerId = cust.id;
    forgetCachedApplications(c.env.DB);
    await c.env.DB
      .prepare("UPDATE application SET stripe_customer_id = ?, updatedAt = ? WHERE id = ?")
      .bind(customerId, Date.now(), id)
      .run();
  }

  const dashUrl = c.env.DASHBOARD_URL;
  const checkoutRes = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${c.env.STRIPE_SECRET_KEY}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: [
      `customer=${customerId}`,
      `line_items[0][price]=${body.priceId}`,
      `line_items[0][quantity]=1`,
      `mode=subscription`,
      `success_url=${encodeURIComponent(`${dashUrl}/applications/${id}?tab=billing&checkout=success`)}`,
      `cancel_url=${encodeURIComponent(`${dashUrl}/applications/${id}?tab=billing`)}`,
      `metadata[app_id]=${id}`,
      `subscription_data[metadata][app_id]=${id}`,
    ].join("&"),
  });

  if (!checkoutRes.ok) return Response.json({ error: "Failed to create checkout session" }, { status: 502 });
  const checkout = await checkoutRes.json<{ url: string }>();
  return Response.json({ url: checkout.url });
});

appsRouter.post("/:id/billing/portal", async (c) => {
  const session = await requireAdmin(c);
  if (!session) return Response.json({ error: "Forbidden" }, { status: 403 });

  if (!c.env.STRIPE_SECRET_KEY) {
    return Response.json({ error: "Billing not configured" }, { status: 503 });
  }

  const id = c.req.param("id");
  const app = await getApplicationById(c.env.DB, id);
  if (!app?.stripe_customer_id) {
    return Response.json({ error: "No billing account found" }, { status: 404 });
  }

  const portalRes = await fetch("https://api.stripe.com/v1/billing_portal/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${c.env.STRIPE_SECRET_KEY}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: [
      `customer=${app.stripe_customer_id}`,
      `return_url=${encodeURIComponent(`${c.env.DASHBOARD_URL}/applications/${id}?tab=billing`)}`,
    ].join("&"),
  });

  if (!portalRes.ok) return Response.json({ error: "Failed to create portal session" }, { status: 502 });
  const portal = await portalRes.json<{ url: string }>();
  return Response.json({ url: portal.url });
});

// ── STRIPE WEBHOOK (plan update) ─────────────────────────────────────────────

appsRouter.post("/billing/webhook", async (c) => {
  if (!c.env.STRIPE_SECRET_KEY || !c.env.STRIPE_WEBHOOK_SECRET) {
    return Response.json({ error: "Not configured" }, { status: 503 });
  }

  const sig = c.req.raw.headers.get("stripe-signature") ?? "";
  const body = await c.req.raw.text();

  if (!(await verifyStripeWebhookSignature(body, sig, c.env.STRIPE_WEBHOOK_SECRET))) {
    return Response.json({ error: "Invalid signature" }, { status: 400 });
  }

  const event = JSON.parse(body) as { type: string; data: { object: Record<string, unknown> } };

  if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.created") {
    const sub = event.data.object;
    const appId = (sub["metadata"] as Record<string, string>)?.["app_id"];
    if (appId) {
      const { PLAN_LIMITS } = await import("../lib/plan-limits");
      const priceId = (sub["items"] as { data: Array<{ price: { id: string } }> })?.data?.[0]?.price?.id;
      // Map price ID back to plan name
      const plan = priceId === c.env.STRIPE_PRICE_PRO ? "pro"
        : priceId === c.env.STRIPE_PRICE_STARTER ? "starter"
          : priceId === c.env.STRIPE_PRICE_ENTERPRISE ? "enterprise"
            : "free";

      forgetCachedApplications(c.env.DB);
      await c.env.DB.prepare(
        `UPDATE application SET plan = ?, stripe_subscription_id = ?, plan_expires_at = ?, updatedAt = ? WHERE id = ?`
      ).bind(plan, sub["id"] as string, (sub["current_period_end"] as number) * 1000, Date.now(), appId).run();

      await syncPlanFeatures(c.env.DB, appId, plan as "free" | "starter" | "pro" | "enterprise");

      // Queue plan.updated for KV cache invalidation
      c.env.APP_EVENTS.send({ type: "plan.updated", appId, plan: plan as "free" | "starter" | "pro" | "enterprise" }).catch(() => { });
    }
  }

  if (event.type === "customer.subscription.deleted") {
    const sub = event.data.object;
    const appId = (sub["metadata"] as Record<string, string>)?.["app_id"];
    if (appId) {
      forgetCachedApplications(c.env.DB);
      await c.env.DB.prepare(
        `UPDATE application SET plan = 'free', stripe_subscription_id = NULL, plan_expires_at = NULL, updatedAt = ? WHERE id = ?`
      ).bind(Date.now(), appId).run();
      await syncPlanFeatures(c.env.DB, appId, "free");
      c.env.APP_EVENTS.send({ type: "plan.updated", appId, plan: "free" }).catch(() => { });
    }
  }

  return Response.json({ received: true });
});

// ── OAUTH PROVIDERS ────────────────────────────────────────────────────────────

const SUPPORTED_PROVIDERS = ["google", "discord", "github", "microsoft", "apple", "facebook"] as const;
type SupportedProvider = typeof SUPPORTED_PROVIDERS[number];

/** GET /:id/oauth-providers — returns current per-app provider config */
appsRouter.get("/:id/oauth-providers", async (c) => {
  const session = await requireAdmin(c);
  if (!session) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const id = c.req.param("id");
  const app = await getApplicationById(c.env.DB, id);
  if (!app) return Response.json({ error: "Not found" }, { status: 404 });

  // Return all supported providers with their enabled state
  const rows = await c.env.DB
    .prepare("SELECT provider, enabled FROM app_oauth_provider WHERE app_id = ?")
    .bind(id)
    .all<{ provider: string; enabled: number }>()
    .then(r => r.results)
    .catch(() => [] as { provider: string; enabled: number }[]);

  const enabledSet = new Set(rows.filter(r => r.enabled).map(r => r.provider));
  // If no rows exist, only the providers our platform has actually configured
  // credentials for default to enabled. Apple/Facebook default OFF.
  const platformConfigured = new Set(["google", "github", "discord", "microsoft"]);
  const hasConfig = rows.length > 0;

  const providers = SUPPORTED_PROVIDERS.map(id => ({
    id,
    enabled: hasConfig ? enabledSet.has(id) : platformConfigured.has(id),
  }));

  return Response.json({ providers });
});

/** PUT /:id/oauth-providers — set which providers are enabled */
appsRouter.put("/:id/oauth-providers", async (c) => {
  const session = await requireAdmin(c);
  if (!session) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const id = c.req.param("id");
  const app = await getApplicationById(c.env.DB, id);
  if (!app) return Response.json({ error: "Not found" }, { status: 404 });

  const body = await c.req.json<{ providers: { id: string; enabled: boolean }[] }>();
  if (!Array.isArray(body.providers)) {
    return Response.json({ error: "providers array required" }, { status: 400 });
  }

  const now = Date.now();
  const { generateId } = await import("better-auth");

  // Upsert each provider row
  const stmts = body.providers
    .filter(p => (SUPPORTED_PROVIDERS as ReadonlyArray<string>).includes(p.id))
    .map(p =>
      c.env.DB.prepare(
        `INSERT INTO app_oauth_provider (id, app_id, provider, enabled, updatedAt)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (app_id, provider)
         DO UPDATE SET enabled = excluded.enabled, updatedAt = excluded.updatedAt`
      ).bind(`aop_${generateId(10)}`, id, p.id, p.enabled ? 1 : 0, now)
    );

  if (stmts.length) {
    await c.env.DB.batch(stmts).catch(e => {
      console.error("[apps] oauth-providers batch failed", e);
    });
  }

  // Invalidate appearance KV cache so SDK picks up new provider list
  invalidateAppKv(c.env.KV, app);

  return Response.json({ ok: true });
});

export { appsRouter };
