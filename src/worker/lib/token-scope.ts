/**
 * Session tokens in /api/auth responses.
 *
 * A platform session token (session.app_id NULL) signs in as the user
 * everywhere Kova does. Kova's own pages may hold one; nothing else may:
 *
 * - Listings (list-sessions, admin/list-user-sessions) never carry tokens.
 *   Sessions are managed by id (/api/admin/sessions, /api/pub/apps/:pk/sessions).
 * - A response read by another origin (an SDK app signing in with its key)
 *   carries that app's own session token in place of the platform one, and no
 *   bearer plugin `set-auth-token` header.
 */
import type { Application } from "../applications";
import { grantAppConsent } from "./app-consent";
import { resolveAppScopedSession } from "./app-session";

const LISTING_PATHS = ["/list-sessions", "/admin/list-user-sessions"];

export function isSessionListingPath(path: string): boolean {
  return LISTING_PATHS.some((suffix) => path.endsWith(suffix));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.headers.get("content-type")?.includes("application/json")) return undefined;
  return response.clone().json().catch(() => undefined);
}

function rebuilt(response: Response, body: unknown, headers = new Headers(response.headers)): Response {
  headers.delete("content-length");
  return new Response(JSON.stringify(body), { status: response.status, statusText: response.statusText, headers });
}

function withoutToken(entry: unknown): unknown {
  if (!isRecord(entry)) return entry;
  const { token: _token, ...rest } = entry;
  return rest;
}

/**
 * A session listing without its tokens: Better Auth's list-sessions (an array)
 * and admin list-user-sessions (`{ sessions }`).
 */
export async function withoutListedTokens(response: Response): Promise<Response> {
  if (!response.ok) return response;
  const body = await readJson(response);
  if (Array.isArray(body)) return rebuilt(response, body.map(withoutToken));
  if (isRecord(body) && Array.isArray(body["sessions"])) {
    return rebuilt(response, { ...body, sessions: body["sessions"].map(withoutToken) });
  }
  return response;
}

/**
 * The response with every platform session token swapped for `app`'s own
 * session for it (or removed when there is no app), for a response another
 * origin will read. Covers `token` and `session.token`, where Better Auth's
 * sign-in, sign-up and 2FA endpoints put the new session's token.
 */
export async function withAppScopedTokens(
  response: Response,
  input: { db: D1Database; kv?: Pick<Env["KV"], "get">; app: Application | null; request: Request },
): Promise<Response> {
  const headers = new Headers(response.headers);
  const hadHeader = headers.has("set-auth-token");
  headers.delete("set-auth-token");
  const body = await readJson(response);
  if (!isRecord(body)) {
    return hadHeader
      ? new Response(response.body, { status: response.status, statusText: response.statusText, headers })
      : response;
  }

  const scoped = async (token: unknown): Promise<string | undefined> => {
    if (typeof token !== "string" || !token) return undefined;
    const row = await input.db
      .prepare("SELECT id, userId, app_id FROM session WHERE token = ? LIMIT 1")
      .bind(token)
      .first<{ id: string; userId: string; app_id: string | null }>()
      .catch(() => null);
    if (!row || !input.app) return undefined;
    if (row.app_id === input.app.id) return token;
    if (row.app_id) return undefined;
    const appSession = await resolveAppScopedSession(input.db, {
      userId: row.userId,
      appId: input.app.id,
      parentSessionId: row.id,
      ipAddress: input.request.headers.get("CF-Connecting-IP"),
      userAgent: input.request.headers.get("User-Agent"),
      cf: input.request.cf as IncomingRequestCfProperties | undefined,
      via: "session_token",
      kv: input.kv,
    });
    // The user just signed in through the app's own form: their consent for it.
    if (appSession) await grantAppConsent(input.db, row.userId, input.app.id);
    return appSession?.token;
  };

  let changed = false;
  const next: Record<string, unknown> = { ...body };
  if ("token" in body && body["token"] !== null && body["token"] !== undefined) {
    const token = await scoped(body["token"]);
    if (token !== body["token"]) {
      changed = true;
      if (token) next["token"] = token;
      else delete next["token"];
    }
  }
  const session = body["session"];
  if (isRecord(session) && "token" in session) {
    const token = await scoped(session["token"]);
    if (token !== session["token"]) {
      changed = true;
      next["session"] = token ? { ...session, token } : withoutToken(session);
    }
  }
  if (!changed) {
    return hadHeader
      ? new Response(response.body, { status: response.status, statusText: response.statusText, headers })
      : response;
  }
  return rebuilt(response, next, headers);
}
