/**
 * applications.ts — CRUD helpers for the `application` table.
 *
 * Applications are registered SDK consumers (analogous to Clerk "applications").
 * Each one gets:
 *   - A publishable key  (pk_dev_* / pk_live_*) — safe to embed in client code
 *   - A secret key       (sk_dev_* / sk_live_*) — shown once, stored as a hash
 *   - An origin allowlist — replaces the hardcoded ALLOWED_ORIGINS set
 *   - A redirect URI allowlist — for OAuth callback validation
 *   - Branding settings  — logo, favicon, colors, theme (served to SDK sign-in card)
 *   - Email settings     — from_name, from_email, per-app SMTP config
 *   - Billing fields     — plan, Stripe customer/subscription IDs
 *
 * The middleware layer validates the `X-Publishable-Key` header on every request
 * coming from an SDK consumer, then derives CORS + redirect-URI policy from the
 * matching row instead of the server-wide hardcoded lists.
 *
 * Plan + appearance data is KV-cached to avoid D1 on every SDK request.
 *   KV key: `appearance:{publishable_key}` (TTL: 5 min)
 *   KV key: `plan:{app_id}`               (TTL: 60 s)
 */

import type { KVNamespace } from "@cloudflare/workers-types";
import { generateAuthSlug } from "./lib/slugify";

// ── Types ──────────────────────────────────────────────────────────────────────

export interface Application {
  id: string;
  name: string;
  environment: "development" | "production";
  publishable_key: string;
  /**
   * The key this app had before it was promoted to production. Still accepted
   * everywhere a publishable key is, until an admin retires it.
   */
  legacy_publishable_key: string | null;
  /** The raw secret — only present immediately after creation, never persisted. */
  secret_key?: string;
  allowed_origins: string[];
  redirect_uris: string[];
  createdBy: string | null;
  createdAt: number;
  updatedAt: number;
  // ── Branding / Appearance (migration 0014)
  display_name: string | null;
  logo_url: string | null;
  favicon_url: string | null;
  primary_color: string;
  background_color: string;
  theme: "dark" | "light" | "auto";
  home_url: string | null;
  terms_url: string | null;
  privacy_url: string | null;
  hide_branding: boolean;
  // ── Email sender identity
  from_name: string | null;
  from_email: string | null;
  support_email: string | null;
  // ── Per-app SMTP (Pro+)
  smtp_host: string | null;
  smtp_port: number;
  smtp_user: string | null;
  smtp_secure: boolean;
  // smtp_pass_enc intentionally omitted from the public shape — never returned to API consumers
  // ── Billing
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  plan: "free" | "starter" | "pro" | "enterprise";
  plan_expires_at: number | null;
  // ── Platform lifecycle
  suspended_at: number | null;
  // ── Auth subdomain (migration 0018)
  /** Auto-generated immutable slug: {slug}.auth.115jon.com */
  auth_slug: string | null;
  /** Optional custom domain alias (e.g. login.mycompany.com) */
  custom_domain: string | null;
  // ── Device sign-in (migration 0029)
  /**
   * The app's own page for approving device codes (e.g.
   * https://meet.example.com/activate). Null: the hosted /device page.
   */
  device_verification_uri: string | null;
  // ── Sign-in alerts (migration 0032)
  /** Email users about sign-ins from a new device or country in this app. */
  sign_in_alerts: boolean;
  // ── Consent (migration 0033)
  /**
   * Run by the platform itself: turning a visitor's Kova session into an app
   * session needs no consent prompt. Only platform admins set it.
   */
  first_party: boolean;
}

/** DB row as stored in D1 (origins/uris are newline-delimited strings). */
export interface AppRow {
  id: string;
  name: string;
  environment: string;
  publishable_key: string;
  legacy_publishable_key: string | null;
  secret_key_hash: string;
  allowed_origins: string;
  redirect_uris: string;
  createdBy: string | null;
  createdAt: number;
  updatedAt: number;
  // Branding
  display_name: string | null;
  logo_url: string | null;
  favicon_url: string | null;
  primary_color: string | null;
  background_color: string | null;
  theme: string | null;
  home_url: string | null;
  terms_url: string | null;
  privacy_url: string | null;
  hide_branding: number | null;
  // Email
  from_name: string | null;
  from_email: string | null;
  support_email: string | null;
  // SMTP
  smtp_host: string | null;
  smtp_port: number | null;
  smtp_user: string | null;
  smtp_secure: number | null;
  // Billing
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  plan: string | null;
  plan_expires_at: number | null;
  // Lifecycle
  suspended_at: number | null;
  // Auth subdomain (migration 0018)
  auth_slug: string | null;
  custom_domain: string | null;
  device_verification_uri: string | null;
  sign_in_alerts?: number | null;
  first_party?: number | null;
}

// ── Key generation ─────────────────────────────────────────────────────────────

/**
 * Generates a cryptographically random key with the given prefix.
 * Format: `{prefix}_{base62(32 random bytes)}`
 * e.g. `pk_dev_4aB9kLm2...`
 */
export function generateKey(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const result = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
  return `${prefix}_${result}`;
}

/**
 * One-way HMAC of the secret key using the env secret as the signing key.
 * This is intentionally NOT bcrypt (Workers runtime doesn't have it) but uses
 * HMAC-SHA256 which is acceptable for server-side secret validation since the
 * secret has 144 bits of entropy.
 */
async function hashSecret(raw: string, signingSecret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(signingSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, "0")).join("");
}

async function verifySecret(raw: string, stored: string, signingSecret: string): Promise<boolean> {
  const computed = await hashSecret(raw, signingSecret);
  // Constant-time compare
  if (computed.length !== stored.length) return false;
  let diff = 0;
  for (let i = 0; i < computed.length; i++) {
    diff |= computed.charCodeAt(i) ^ stored.charCodeAt(i);
  }
  return diff === 0;
}

// ── Row transformer ────────────────────────────────────────────────────────────

export function rowToApp(row: AppRow): Application {
  return {
    id: row.id,
    name: row.name,
    environment: row.environment as "development" | "production",
    publishable_key: row.publishable_key,
    legacy_publishable_key: row.legacy_publishable_key ?? null,
    allowed_origins: row.allowed_origins
      ? row.allowed_origins.split("\n").map(s => s.trim()).filter(Boolean)
      : [],
    redirect_uris: row.redirect_uris
      ? row.redirect_uris.split("\n").map(s => s.trim()).filter(Boolean)
      : [],
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    // Branding
    display_name: row.display_name ?? null,
    logo_url: row.logo_url ?? null,
    favicon_url: row.favicon_url ?? null,
    primary_color: row.primary_color ?? "#026f8e",
    background_color: row.background_color ?? "#0f172a",
    theme: (row.theme ?? "dark") as "dark" | "light" | "auto",
    home_url: row.home_url ?? null,
    terms_url: row.terms_url ?? null,
    privacy_url: row.privacy_url ?? null,
    hide_branding: Boolean(row.hide_branding),
    // Email
    from_name: row.from_name ?? null,
    from_email: row.from_email ?? null,
    support_email: row.support_email ?? null,
    // SMTP
    smtp_host: row.smtp_host ?? null,
    smtp_port: row.smtp_port ?? 587,
    smtp_user: row.smtp_user ?? null,
    smtp_secure: Boolean(row.smtp_secure),
    // Billing
    stripe_customer_id: row.stripe_customer_id ?? null,
    stripe_subscription_id: row.stripe_subscription_id ?? null,
    plan: (row.plan ?? "free") as "free" | "starter" | "pro" | "enterprise",
    plan_expires_at: row.plan_expires_at ?? null,
    // Lifecycle
    suspended_at: row.suspended_at ?? null,
    // Auth subdomain
    auth_slug: row.auth_slug ?? null,
    custom_domain: row.custom_domain ?? null,
    device_verification_uri: row.device_verification_uri ?? null,
    // Absent on rows cached before migration 0032: the column default is on.
    sign_in_alerts: row.sign_in_alerts == null ? true : Boolean(row.sign_in_alerts),
    // Absent on rows cached before migration 0033: not first-party.
    first_party: Boolean(row.first_party),
  };
}

// ── CRUD ───────────────────────────────────────────────────────────────────────

export async function listApplications(db: D1Database): Promise<Application[]> {
  const result = await db
    .prepare(
      `SELECT id, name, environment, publishable_key, secret_key_hash,
              allowed_origins, redirect_uris, createdBy, createdAt, updatedAt,
              display_name, logo_url, favicon_url, primary_color, background_color,
              theme, home_url, terms_url, privacy_url, hide_branding,
              from_name, from_email, support_email,
              smtp_host, smtp_port, smtp_user, smtp_secure,
              stripe_customer_id, stripe_subscription_id, plan, plan_expires_at,
              suspended_at, auth_slug, custom_domain, legacy_publishable_key,
              device_verification_uri, sign_in_alerts, first_party
       FROM application ORDER BY createdAt DESC`
    )
    .all<AppRow>();
  return (result.results ?? []).map(rowToApp);
}

/** How long an isolate trusts an app row it read by publishable key. */
export const APPLICATION_CACHE_TTL_MS = 30_000;
/** How long after a write this isolate stops storing app rows. */
const APPLICATION_WRITE_WINDOW_MS = 5_000;
const APPLICATION_CACHE_MAX_ENTRIES = 500;
/** How long an isolate remembers that a publishable key matched no app. */
export const UNKNOWN_KEY_CACHE_TTL_MS = 10_000;
/** Unknown keys are kept apart, so a flood of made-up keys cannot evict real apps. */
const UNKNOWN_KEY_CACHE_MAX_ENTRIES = 1_000;
type ApplicationCache = {
  entries: Map<string, { app: Application; cachedUntil: number }>;
  misses: Map<string, number>; // key -> cachedUntil
  writeUntil: number;
};
const applicationCaches = new WeakMap<D1Database, ApplicationCache>();

/**
 * getApplicationByPublishableKey through an isolate-memory cache, for the
 * request paths that read an app on every call (get-session, CORS, cookie
 * scope). A change made in another isolate shows within
 * APPLICATION_CACHE_TTL_MS; writes through this module clear it at once and
 * stop it storing rows for APPLICATION_WRITE_WINDOW_MS, so a read racing the
 * write cannot cache the old row. An unknown key is remembered for
 * UNKNOWN_KEY_CACHE_TTL_MS, so a bad key cannot send every request to D1; an
 * app created in another isolate can therefore take that long to resolve
 * here. Admin pages read the table directly.
 */
export async function getApplicationByPublishableKeyCached(
  db: D1Database,
  publishableKey: string,
  now = Date.now(),
): Promise<Application | null> {
  const cache = applicationCacheFor(db);
  const hit = cache.entries.get(publishableKey);
  if (hit && hit.cachedUntil > now) return hit.app;
  const missUntil = cache.misses.get(publishableKey);
  if (missUntil !== undefined && missUntil > now) return null;
  const app = await getApplicationByPublishableKey(db, publishableKey);
  if (Date.now() < cache.writeUntil) return app;
  if (!app) {
    cache.misses.delete(publishableKey);
    if (cache.misses.size >= UNKNOWN_KEY_CACHE_MAX_ENTRIES) {
      const oldest = cache.misses.keys().next().value;
      if (oldest !== undefined) cache.misses.delete(oldest);
    }
    cache.misses.set(publishableKey, now + UNKNOWN_KEY_CACHE_TTL_MS);
    return null;
  }
  cache.misses.delete(publishableKey);
  cache.entries.delete(publishableKey);
  if (cache.entries.size >= APPLICATION_CACHE_MAX_ENTRIES) {
    const oldest = cache.entries.keys().next().value;
    if (oldest !== undefined) cache.entries.delete(oldest);
  }
  cache.entries.set(publishableKey, { app, cachedUntil: now + APPLICATION_CACHE_TTL_MS });
  return app;
}

function applicationCacheFor(db: D1Database): ApplicationCache {
  let cache = applicationCaches.get(db);
  if (!cache) {
    cache = { entries: new Map(), misses: new Map(), writeUntil: 0 };
    applicationCaches.set(db, cache);
  }
  return cache;
}

/**
 * Forgets every cached app row in this isolate and stops storing new ones for
 * APPLICATION_WRITE_WINDOW_MS. Call it before an application write.
 */
export function forgetCachedApplications(db: D1Database): void {
  const cache = applicationCacheFor(db);
  cache.entries.clear();
  cache.misses.clear();
  cache.writeUntil = Date.now() + APPLICATION_WRITE_WINDOW_MS;
}

/**
 * Resolves an app from its publishable key. A promoted app's pre-promotion key
 * (legacy_publishable_key) resolves to the same app until it is retired, so
 * installed clients keep working. Compare apps by `id`, never by key.
 */
export async function getApplicationByPublishableKey(
  db: D1Database,
  publishableKey: string
): Promise<Application | null> {
  const row = await db
    .prepare(
      `SELECT id, name, environment, publishable_key, secret_key_hash,
              allowed_origins, redirect_uris, createdBy, createdAt, updatedAt,
              display_name, logo_url, favicon_url, primary_color, background_color,
              theme, home_url, terms_url, privacy_url, hide_branding,
              from_name, from_email, support_email,
              smtp_host, smtp_port, smtp_user, smtp_secure,
              stripe_customer_id, stripe_subscription_id, plan, plan_expires_at,
              suspended_at, auth_slug, custom_domain, legacy_publishable_key,
              device_verification_uri, sign_in_alerts, first_party
       FROM application WHERE publishable_key = ? OR legacy_publishable_key = ? LIMIT 1`
    )
    .bind(publishableKey, publishableKey)
    .first<AppRow>();
  return row ? rowToApp(row) : null;
}

export async function getApplicationById(
  db: D1Database,
  id: string
): Promise<Application | null> {
  const row = await db
    .prepare(
      `SELECT id, name, environment, publishable_key, secret_key_hash,
              allowed_origins, redirect_uris, createdBy, createdAt, updatedAt,
              display_name, logo_url, favicon_url, primary_color, background_color,
              theme, home_url, terms_url, privacy_url, hide_branding,
              from_name, from_email, support_email,
              smtp_host, smtp_port, smtp_user, smtp_secure,
              stripe_customer_id, stripe_subscription_id, plan, plan_expires_at,
              suspended_at, auth_slug, custom_domain, legacy_publishable_key,
              device_verification_uri, sign_in_alerts, first_party
       FROM application WHERE id = ? LIMIT 1`
    )
    .bind(id)
    .first<AppRow>();
  return row ? rowToApp(row) : null;
}

export interface CreateApplicationInput {
  name: string;
  environment: "development" | "production";
  allowed_origins: string[];
  redirect_uris: string[];
  /** Validated by the caller (validateApplicationPolicy). */
  device_verification_uri?: string | null;
  createdBy: string;
  signingSecret: string; // BETTER_AUTH_SECRET from env — used to HMAC the sk
}

export interface CreateApplicationResult {
  app: Application;
  /** Raw secret key — returned ONCE, never stored in plaintext. */
  rawSecretKey: string;
}

export async function createApplication(
  db: D1Database,
  input: CreateApplicationInput
): Promise<CreateApplicationResult> {
  const envPrefix = input.environment === "production" ? "live" : "dev";
  const id = `app_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const publishableKey = generateKey(`pk_${envPrefix}`);
  const rawSecretKey = generateKey(`sk_${envPrefix}`);
  const secretHash = await hashSecret(rawSecretKey, input.signingSecret);
  const authSlug = generateAuthSlug(input.name);
  const now = Date.now();

  await db
    .prepare(
      `INSERT INTO application
         (id, name, environment, publishable_key, secret_key_hash,
          allowed_origins, redirect_uris, createdBy, createdAt, updatedAt, auth_slug,
          device_verification_uri)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id, input.name, input.environment,
      publishableKey, secretHash,
      input.allowed_origins.join("\n"),
      input.redirect_uris.join("\n"),
      input.createdBy,
      now, now,
      authSlug,
      input.device_verification_uri ?? null
    )
    .run();

  const app = await getApplicationById(db, id);
  return { app: app!, rawSecretKey };
}

export interface UpdateApplicationInput {
  name?: string;
  allowed_origins?: string[];
  redirect_uris?: string[];
  // Branding
  display_name?: string | null;
  logo_url?: string | null;
  favicon_url?: string | null;
  primary_color?: string | null;
  background_color?: string | null;
  theme?: "dark" | "light" | "auto";
  hide_branding?: boolean;
  home_url?: string | null;
  terms_url?: string | null;
  privacy_url?: string | null;
  // Email identity
  from_name?: string | null;
  from_email?: string | null;
  support_email?: string | null;
  // SMTP (Pro+) — pass null fields to clear
  smtp_host?: string | null;
  smtp_port?: number;
  smtp_user?: string | null;
  smtp_pass_enc?: string | null;  // already encrypted by caller
  smtp_secure?: boolean;
  // Auth subdomain — only custom_domain is mutable; auth_slug is immutable
  custom_domain?: string | null;
  // Device sign-in — validated by the caller (validateApplicationPolicy)
  device_verification_uri?: string | null;
  sign_in_alerts?: boolean;
  first_party?: boolean;
}

/** Thrown when the row's environment changed after the caller validated against it. */
export class ApplicationConflictError extends Error {
  constructor() {
    super("The application changed environment while saving (it was promoted). Reload and try again.");
    this.name = "ApplicationConflictError";
  }
}

/**
 * `expectedEnvironment`: the environment the caller validated `input`
 * against. The UPDATE only applies while the row still has it; a promotion in
 * between throws ApplicationConflictError instead of saving settings that
 * were checked under development rules onto a production app.
 */
export async function updateApplication(
  db: D1Database,
  id: string,
  input: UpdateApplicationInput,
  kv?: KVNamespace,
  expectedEnvironment?: Application["environment"]
): Promise<Application | null> {
  forgetCachedApplications(db);
  const now = Date.now();
  const sets: string[] = ["updatedAt = ?"];
  const bindings: (string | number | null)[] = [now];

  // Helper to conditionally push a field
  const addField = (col: string, val: string | number | boolean | null | undefined) => {
    if (val === undefined) return;
    sets.push(`${col} = ?`);
    bindings.push(typeof val === "boolean" ? (val ? 1 : 0) : val);
  };

  addField("name", input.name);
  addField("display_name", input.display_name);
  addField("logo_url", input.logo_url);
  addField("favicon_url", input.favicon_url);
  addField("primary_color", input.primary_color);
  addField("background_color", input.background_color);
  addField("theme", input.theme);
  addField("hide_branding", input.hide_branding);
  addField("home_url", input.home_url);
  addField("terms_url", input.terms_url);
  addField("privacy_url", input.privacy_url);
  addField("from_name", input.from_name);
  addField("from_email", input.from_email);
  addField("support_email", input.support_email);
  addField("smtp_host", input.smtp_host);
  addField("smtp_port", input.smtp_port);
  addField("smtp_user", input.smtp_user);
  addField("smtp_pass_enc", input.smtp_pass_enc);
  addField("smtp_secure", input.smtp_secure);
  addField("custom_domain", input.custom_domain);
  addField("device_verification_uri", input.device_verification_uri);
  addField("sign_in_alerts", input.sign_in_alerts);
  addField("first_party", input.first_party);

  if (input.allowed_origins !== undefined) {
    sets.push("allowed_origins = ?");
    bindings.push(input.allowed_origins.join("\n"));
  }
  if (input.redirect_uris !== undefined) {
    sets.push("redirect_uris = ?");
    bindings.push(input.redirect_uris.join("\n"));
  }

  const where = expectedEnvironment ? "id = ? AND environment = ?" : "id = ?";
  const result = await db
    .prepare(`UPDATE application SET ${sets.join(", ")} WHERE ${where}`)
    .bind(...bindings, id, ...(expectedEnvironment ? [expectedEnvironment] : []))
    .run();
  if (expectedEnvironment && !result.meta?.changes) {
    const exists = await db.prepare(`SELECT 1 AS found FROM application WHERE id = ? LIMIT 1`).bind(id).first();
    if (exists) throw new ApplicationConflictError();
    return null;
  }

  const updated = await getApplicationById(db, id);

  // Invalidate subdomain KV caches — fire-and-forget.
  // Keys mirror the patterns in lib/subdomain.ts.
  if (kv && updated?.auth_slug) kv.delete(`slug:${updated.auth_slug}`).catch(() => { });
  if (kv && updated?.custom_domain) kv.delete(`domain:${updated.custom_domain}`).catch(() => { });
  // Also bust the OLD custom_domain if it changed
  if (kv && input.custom_domain !== undefined && input.custom_domain !== updated?.custom_domain) {
    kv.delete(`domain:${input.custom_domain}`).catch(() => { });
  }

  return updated;
}

export async function deleteApplication(db: D1Database, id: string, kv?: KVNamespace): Promise<void> {
  forgetCachedApplications(db);
  // Read the slug before deletion so we can invalidate the KV cache
  if (kv) {
    const app = await getApplicationById(db, id).catch(() => null);
    if (app?.auth_slug) kv.delete(`slug:${app.auth_slug}`).catch(() => { });
    if (app?.custom_domain) kv.delete(`domain:${app.custom_domain}`).catch(() => { });
  }
  await db.prepare(`DELETE FROM application WHERE id = ?`).bind(id).run();
}

/**
 * Rotates the secret key for an application.
 * Returns the new raw secret — show it to the user once, then it's gone.
 */
export async function rotateSecretKey(
  db: D1Database,
  id: string,
  signingSecret: string
): Promise<string> {
  forgetCachedApplications(db);
  const envRow = await db
    .prepare(`SELECT environment FROM application WHERE id = ? LIMIT 1`)
    .bind(id)
    .first<{ environment: string }>();
  if (!envRow) throw new Error("Application not found");

  const envPrefix = envRow.environment === "production" ? "live" : "dev";
  const newRawKey = generateKey(`sk_${envPrefix}`);
  const newHash = await hashSecret(newRawKey, signingSecret);

  await db
    .prepare(`UPDATE application SET secret_key_hash = ?, updatedAt = ? WHERE id = ?`)
    .bind(newHash, Date.now(), id)
    .run();

  return newRawKey;
}

export type PromoteApplicationResult =
  | { ok: true; app: Application; rawSecretKey: string }
  | { ok: false; reason: "not_found" | "already_production" | "legacy_key_in_use" | "invalid_policy"; error: string };

/**
 * Promotes a development app to production: a new pk_live_* publishable key,
 * the old key kept as `legacy_publishable_key` so installed clients keep
 * working, and a new sk_live_* secret. Returns the raw secret once, like
 * rotateSecretKey; the old secret stops working immediately.
 *
 * Refuses an app that is already production, one that still has an
 * unretired legacy key (promoting again would drop it), and one whose
 * origins/redirects a production app may not have.
 */
export async function promoteApplication(
  db: D1Database,
  id: string,
  signingSecret: string
): Promise<PromoteApplicationResult> {
  forgetCachedApplications(db);
  const app = await getApplicationById(db, id);
  if (!app) return { ok: false, reason: "not_found", error: "Application not found" };
  if (app.environment === "production") {
    return { ok: false, reason: "already_production", error: "Application is already in production" };
  }
  if (app.legacy_publishable_key) {
    return { ok: false, reason: "legacy_key_in_use", error: "Retire the legacy publishable key before promoting again" };
  }
  const policyError = validateApplicationPolicy({
    environment: "production",
    allowed_origins: app.allowed_origins,
    redirect_uris: app.redirect_uris,
    device_verification_uri: app.device_verification_uri,
  });
  if (policyError) {
    return { ok: false, reason: "invalid_policy", error: `Cannot promote: ${policyError}` };
  }

  const publishableKey = generateKey("pk_live");
  const rawSecretKey = generateKey("sk_live");
  const secretHash = await hashSecret(rawSecretKey, signingSecret);

  // Conditional on the state read above, so two concurrent promotions cannot
  // both succeed (the loser would otherwise overwrite the legacy key).
  const result = await db
    .prepare(
      `UPDATE application
         SET environment = 'production',
             legacy_publishable_key = publishable_key,
             publishable_key = ?,
             secret_key_hash = ?,
             updatedAt = ?
       WHERE id = ? AND environment != 'production' AND legacy_publishable_key IS NULL`
    )
    .bind(publishableKey, secretHash, Date.now(), id)
    .run();
  if (!result.meta?.changes) {
    return { ok: false, reason: "already_production", error: "Application is already in production" };
  }

  const promoted = await getApplicationById(db, id);
  return { ok: true, app: promoted!, rawSecretKey };
}

/**
 * Stops accepting a promoted app's pre-promotion publishable key. Returns the
 * retired key (for cache invalidation), or null when there was none.
 */
export async function retireLegacyPublishableKey(
  db: D1Database,
  id: string
): Promise<string | null> {
  forgetCachedApplications(db);
  const row = await db
    .prepare(`SELECT legacy_publishable_key FROM application WHERE id = ? LIMIT 1`)
    .bind(id)
    .first<{ legacy_publishable_key: string | null }>();
  if (!row?.legacy_publishable_key) return null;
  await db
    .prepare(`UPDATE application SET legacy_publishable_key = NULL, updatedAt = ? WHERE id = ?`)
    .bind(Date.now(), id)
    .run();
  return row.legacy_publishable_key;
}

/** Every publishable key that currently resolves to this app. */
export function publishableKeysOf(app: Pick<Application, "publishable_key" | "legacy_publishable_key">): string[] {
  return app.legacy_publishable_key ? [app.publishable_key, app.legacy_publishable_key] : [app.publishable_key];
}

/**
 * Validates a secret key against a stored application.
 * Used for server-to-server calls where the full sk is provided.
 */
export async function validateSecretKey(
  db: D1Database,
  appId: string,
  rawSecretKey: string,
  signingSecret: string
): Promise<boolean> {
  const row = await db
    .prepare(`SELECT secret_key_hash FROM application WHERE id = ? LIMIT 1`)
    .bind(appId)
    .first<{ secret_key_hash: string }>();
  if (!row) return false;
  return verifySecret(rawSecretKey, row.secret_key_hash, signingSecret);
}

// ── Origin / redirect validation ───────────────────────────────────────────────

function isDevelopmentHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "localhost" || host === "127.0.0.1" || host === "tauri.localhost") return true;
  if (host.endsWith(".ts.net")) return true;

  const octets = host.split(".");
  if (octets.length !== 4 || octets.some(octet => !/^\d{1,3}$/.test(octet))) return false;
  const first = Number(octets[0]);
  const second = Number(octets[1]);
  if (octets.some(octet => !Number.isInteger(Number(octet)) || Number(octet) > 255)) return false;

  return first === 10
    || (first === 172 && second >= 16 && second <= 31)
    || (first === 192 && second === 168)
    || (first === 100 && second >= 64 && second <= 127);
}

function isDevelopmentHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "http:" && isDevelopmentHost(u.hostname);
  } catch {
    return false;
  }
}

function isCustomSchemeRedirectUri(u: URL): boolean {
  return /^[a-z][a-z0-9+.-]*:$/.test(u.protocol)
    && !["http:", "https:", "javascript:", "data:", "vbscript:", "file:", "about:", "blob:"].includes(u.protocol);
}

export function isApplicationSuspended(app: Pick<Application, "suspended_at">): boolean {
  return app.suspended_at !== null && app.suspended_at !== undefined;
}

/**
 * Tauri's Windows webview serves a desktop build from http://tauri.localhost
 * (unless the app opts into https). It never leaves the machine, so a
 * production desktop app may list it as an origin. It is not a valid
 * production redirect URI; desktop builds use device sign-in or a custom scheme.
 */
const DESKTOP_WEBVIEW_ORIGIN = "http://tauri.localhost";

/** Tauri's webview host, on either scheme. */
export function isDesktopShellHost(hostname: string): boolean {
  return hostname.toLowerCase() === "tauri.localhost";
}

/**
 * True when `origin` is the desktop shell's (http or https tauri.localhost).
 * Browsers resolve *.localhost to loopback, so any local process can serve
 * this origin in the user's normal browser: it identifies nothing, and must
 * never be enough on its own to mint or use a session.
 */
export function isDesktopShellOrigin(origin: string | null | undefined): boolean {
  if (!origin) return false;
  try {
    return isDesktopShellHost(new URL(origin).hostname);
  } catch {
    return false;
  }
}

/** localhost, *.localhost, 127.0.0.0/8 and [::1]. */
function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || /^127(\.\d{1,3}){3}$/.test(host);
}

export function isValidOrigin(value: string, environment: Application["environment"]): boolean {
  try {
    const u = new URL(value);
    if (u.origin !== value) return false;
    if (value === DESKTOP_WEBVIEW_ORIGIN) return true;
    return u.protocol === "https:" || (environment === "development" && isDevelopmentHttpUrl(value));
  } catch {
    return false;
  }
}

export function isValidRedirectUri(value: string, environment: Application["environment"]): boolean {
  try {
    const u = new URL(value);
    if (isCustomSchemeRedirectUri(u)) return !!u.hostname;
    return u.protocol === "https:" || (environment === "development" && isDevelopmentHttpUrl(value));
  } catch {
    return false;
  }
}

/**
 * The app's own device approval page: https, or http://localhost[:port] for
 * development apps. No credentials or fragment. Its origin must also be one
 * of the app's allowed origins (validateApplicationPolicy checks that).
 */
export function isValidDeviceVerificationUri(value: string, environment: Application["environment"]): boolean {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  if (u.username || u.password || u.hash) return false;
  // Never the desktop shell: the page that approves must not be the device asking.
  if (isDesktopShellHost(u.hostname)) return false;
  // A production approval page must be a real site, not this machine.
  if (environment === "production" && isLoopbackHost(u.hostname)) return false;
  if (u.protocol === "https:") return !!u.hostname;
  return environment === "development" && u.protocol === "http:" && u.hostname === "localhost";
}

/**
 * verificationUri and verificationUriComplete for a device code. The app's
 * own page keeps its query string; `code` is set (replacing any existing one).
 */
export function deviceVerificationUris(base: string, displayCode: string): { verificationUri: string; verificationUriComplete: string } {
  const complete = new URL(base);
  complete.searchParams.set("code", displayCode);
  return { verificationUri: base, verificationUriComplete: complete.toString() };
}

export function validateApplicationPolicy(input: {
  environment: Application["environment"];
  allowed_origins: string[];
  redirect_uris: string[];
  device_verification_uri?: string | null;
}): string | null {
  if (input.environment === "production") {
    if (input.allowed_origins.length === 0) return "production apps require at least one allowed origin";
    if (input.redirect_uris.length === 0) return "production apps require at least one redirect URI";
  }

  const invalidOrigin = input.allowed_origins.find((origin) => !isValidOrigin(origin, input.environment));
  if (invalidOrigin) return `invalid allowed origin: ${invalidOrigin}`;

  const invalidRedirect = input.redirect_uris.find((uri) => !isValidRedirectUri(uri, input.environment));
  if (invalidRedirect) return `invalid redirect URI: ${invalidRedirect}`;

  const deviceUri = input.device_verification_uri;
  if (deviceUri) {
    if (!isValidDeviceVerificationUri(deviceUri, input.environment)) {
      return input.environment === "production"
        ? `invalid device verification URL: ${deviceUri} (production apps need https)`
        : `invalid device verification URL: ${deviceUri} (use https, or http://localhost)`;
    }
    const origin = new URL(deviceUri).origin;
    if (!input.allowed_origins.includes(origin)) {
      return `device verification URL origin ${origin} must be one of the allowed origins`;
    }
  }

  return null;
}

/**
 * Parses `device_verification_uri` from an admin body: undefined when absent,
 * null to clear (null or blank), otherwise the trimmed string, or an error
 * for a non-string. validateApplicationPolicy checks the value itself.
 */
export function parseDeviceVerificationUri(body: Record<string, unknown>): { value: string | null | undefined } | { error: string } {
  const raw = body.device_verification_uri;
  if (raw === undefined) return { value: undefined };
  if (raw === null) return { value: null };
  if (typeof raw !== "string") return { error: "device_verification_uri must be a string" };
  const trimmed = raw.trim();
  return { value: trimmed || null };
}

const BRANDING_URL_FIELDS = ["home_url", "terms_url", "privacy_url"] as const;
const BRANDING_COLOR_FIELDS = ["primary_color", "background_color"] as const;
const HEX_COLOR = /^#[0-9a-f]{3,8}$/i;

export type BrandingField = (typeof BRANDING_URL_FIELDS)[number] | (typeof BRANDING_COLOR_FIELDS)[number];

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Validates the branding fields of an admin PATCH body. These reach hosted
 * pages, inline styles and public links, so they cannot be free-form. A field
 * left out stays out of `values`; an empty URL clears it.
 */
export function parseBrandingFields(
  body: Record<string, unknown>,
): { values: Partial<Record<BrandingField, string | null>> } | { error: string } {
  const values: Partial<Record<BrandingField, string | null>> = {};

  for (const field of BRANDING_URL_FIELDS) {
    const raw = body[field];
    if (raw === undefined) continue;
    if (raw === null || raw === "") {
      values[field] = null;
      continue;
    }
    const url = typeof raw === "string" ? raw.trim() : "";
    if (!isHttpUrl(url)) return { error: `${field} must be an http(s) URL` };
    values[field] = url;
  }

  for (const field of BRANDING_COLOR_FIELDS) {
    const raw = body[field];
    if (raw === undefined) continue;
    if (raw !== null && !(typeof raw === "string" && HEX_COLOR.test(raw))) {
      return { error: `${field} must be a hex color like #3b82f6` };
    }
    values[field] = raw;
  }

  return { values };
}

/**
 * http(s) redirects must match a registration's origin and path, and its query
 * when it has one. A registration of only an origin and `/` (no query) allows
 * any path and query on that origin. Custom schemes match scheme, host and path.
 */
export function isRedirectUriAllowed(app: Application, uri: string): boolean {
  if (isApplicationSuspended(app)) return false;

  let requested: URL;
  try {
    requested = new URL(uri);
  } catch {
    return false;
  }
  if (!isValidRedirectUri(uri, app.environment)) return false;
  if (app.redirect_uris.length === 0) {
    return app.environment === "development" && isDevelopmentHttpUrl(uri);
  }

  return app.redirect_uris.some((allowed) => {
    let registered: URL;
    try {
      registered = new URL(allowed);
    } catch {
      return false;
    }
    if (isCustomSchemeRedirectUri(registered) || isCustomSchemeRedirectUri(requested)) {
      if (!isCustomSchemeRedirectUri(registered) || !isCustomSchemeRedirectUri(requested)) return false;
      if (registered.protocol !== requested.protocol) return false;
      if (registered.hostname !== requested.hostname) return false;
      if (registered.pathname !== requested.pathname) return false;
      if (registered.search && registered.search !== requested.search) return false;
      return true;
    }
    if (registered.origin !== requested.origin) return false;
    if (registered.pathname === "/" && !registered.search) return true;
    if (registered.pathname !== requested.pathname) return false;
    if (registered.search && registered.search !== requested.search) return false;
    return true;
  });
}

export function isOriginAllowed(app: Application, origin: string): boolean {
  if (isApplicationSuspended(app)) return false;
  if (app.allowed_origins.length === 0) {
    return app.environment === "development" && isDevelopmentHttpUrl(origin);
  }
  return app.allowed_origins.some(o => o === origin);
}
