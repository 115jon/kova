/**
 * auth-ticket.ts — Short-lived, single-use authorization code for the hosted redirect flow.
 *
 * ## Flow (OAuth Authorization Code analogy)
 *
 *  1. User signs in on sdk-demo-abc.auth.115jon.com/sign-in
 *  2. After successful sign-in, the hosted page JS calls:
 *       POST /api/hosted/create-ticket
 *       Headers: Cookie: (subdomain session cookie)
 *       Body: { redirect_uri, state }
 *  3. Worker creates a ticket (random 256-bit code), records its hash in D1
 *     (60s expiry), and returns { ticketCode }
 *  4. Hosted page redirects browser to:
 *       {redirect_uri}?code={ticketCode}&state={state}
 *  5. App backend calls:
 *       POST /api/hosted/exchange-ticket
 *       Headers: Authorization: Bearer {sk_dev_...}
 *       Body: { code, redirect_uri }
 *  6. Worker validates the secret key, then claims the ticket in one atomic
 *     D1 delete that also checks app and redirect_uri, returns { userId, user }
 *
 * ## Security properties
 *
 *  - Tickets are 256-bit random values (Web Crypto) — not guessable; only
 *    their SHA-256 is stored
 *  - Single-use: exchange is one atomic DELETE … RETURNING, so of any number
 *    of concurrent exchanges exactly one gets the row
 *  - Short TTL: 60-second hard expiry, checked in the same statement
 *  - redirect_uri binding: stored in ticket, verified on exchange (open-redirect protection)
 *  - appId binding: ticket only exchangeable by the owning application's secret key
 *  - Expired rows are swept on each insert
 */

// ── Types ──────────────────────────────────────────────────────────────────────

export interface AuthTicketPayload {
  /** ID of the user who authenticated */
  userId: string;
  /** Better Auth session ID minted during sign-in */
  sessionId: string;
  /** ID of the application that owns this ticket */
  appId: string;
  /** The exact redirect_uri the app provided when initiating the flow */
  redirectUri: string;
}

export interface ExchangeTicketResult {
  userId: string;
  sessionId: string;
}

// ── Session Transfer Code (embedded SDK cross-origin flow) ─────────────────────
//
// Unlike AuthTicket (hosted subdomain flow → requires sk_* to exchange), a
// SessionTransferCode is exchangeable with only the publishable key.  It carries
// the raw Better Auth session token so the SDK can inject it as a Bearer token
// in the Authorization header for subsequent get-session / API calls.
//
// Security properties:
//   - 256-bit random code — not guessable; only its SHA-256 is stored
//   - Single-use: exchange is one atomic DELETE … RETURNING in D1, so of any
//     number of concurrent exchanges exactly one gets the row
//   - 60-second hard expiry, checked in the same statement
//   - app-bound — only the initiating app (either of its keys) can exchange it
//   - origin-bound — stored origin must match the exchange Origin header
//   - The returned sessionToken IS the raw Better Auth session token; it is
//     equivalent to the cookie value and is validated against D1 on every use.
//     Storing it in JS memory (not localStorage) provides the same security
//     posture as sessionStorage — cleared on tab close, invisible to other tabs.

export interface ExchangeTransferResult {
  /** Raw session token to inject as `Authorization: Bearer <token>` */
  sessionToken: string;
}

// ── Constants ──────────────────────────────────────────────────────────────────

/** How long an auth ticket can be exchanged (ms). 60s is deliberately short — use it fast. */
const TICKET_TTL_MS = 60_000;
/** How long a session transfer code can be exchanged (ms). */
const TRANSFER_TTL_MS = 60_000;

// ── Ticket generator ───────────────────────────────────────────────────────────

/**
 * Generates a cryptographically-random ticket code.
 * Format: `ticket_` + 43-character base64url string (~256 bits entropy).
 * Uses Web Crypto API — works in Cloudflare Workers, Node 18+, and browsers.
 */
function generateTicketCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32)); // 256 bits
  // base64url encoding (RFC 4648 §5): replace + → -, / → _, strip =
  const b64 = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
  return `ticket_${b64}`;
}

// ── Public API ─────────────────────────────────────────────────────────────────

/**
 * Creates an auth ticket and records it in D1 (only its hash). The same write
 * sweeps expired tickets.
 *
 * @param payload - Ticket contents (userId, sessionId, appId, redirectUri)
 * @returns The opaque ticket code to pass back to the client in a redirect
 */
export async function createAuthTicket(
  db: D1Database,
  payload: AuthTicketPayload,
  now = Date.now(),
): Promise<string> {
  const code = generateTicketCode();
  await db.batch([
    db.prepare("DELETE FROM auth_ticket WHERE expires_at <= ?").bind(now),
    db
      .prepare(
        `INSERT INTO auth_ticket (code_hash, app_id, redirect_uri, user_id, session_id, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        await codeHash(code),
        payload.appId,
        payload.redirectUri,
        payload.userId,
        payload.sessionId,
        now + TICKET_TTL_MS,
      ),
  ]);
  return code;
}

/**
 * Claims an auth ticket: one atomic DELETE … RETURNING, so a ticket is
 * exchanged at most once however many requests race for it. A ticket for
 * another app or redirect_uri, or past its expiry, matches nothing and is left
 * as it is.
 *
 * @param code        - The ticket code from the redirect query parameter
 * @param appId       - The application ID derived from the secret key (pre-validated by caller)
 * @param redirectUri - The redirect_uri the app is claiming — must match stored value
 * @returns The ticket's user and session, or null if invalid/used/expired/mismatched
 */
export async function exchangeAuthTicket(
  db: D1Database,
  code: string,
  appId: string,
  redirectUri: string,
  now = Date.now(),
): Promise<ExchangeTicketResult | null> {
  const row = await db
    .prepare(
      `DELETE FROM auth_ticket
       WHERE code_hash = ? AND app_id = ? AND redirect_uri = ? AND expires_at > ?
       RETURNING user_id, session_id`,
    )
    .bind(await codeHash(code), appId, redirectUri, now)
    .first<{ user_id: string; session_id: string }>();
  return row ? { userId: row.user_id, sessionId: row.session_id } : null;
}

// ── Session Transfer Code API ──────────────────────────────────────────────────

/**
 * Creates a session transfer code and records it in D1 (only its hash).
 *
 * Called after a successful sign-in on the auth domain, by
 * /api/hosted/oauth-complete?mode=sdk and the native hand-off. The code goes
 * back to the app in the URL (?kova_auth_code=xxx) and the SDK exchanges it
 * for the session token. The same write sweeps expired codes.
 *
 * @param expectedOrigin Origin of the allowlisted redirect_uri. An opaque or
 *                       custom-scheme origin ("null", mira://) accepts any
 *                       exchange origin: native webviews send their own.
 */
export async function createSessionTransferCode(
  db: D1Database,
  input: { appId: string; sessionToken: string; expectedOrigin: string },
  now = Date.now(),
): Promise<string> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const b64 = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
  const code = `xfr_${b64}`; // `xfr_` prefix distinguishes transfer codes from tickets

  const anyOrigin = isOpaqueOrCustomSchemeOrigin(input.expectedOrigin);
  await db.batch([
    db.prepare("DELETE FROM session_transfer_code WHERE expires_at <= ?").bind(now),
    db
      .prepare(
        `INSERT INTO session_transfer_code (code_hash, app_id, session_token, expected_origin, any_origin, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        await codeHash(code),
        input.appId,
        input.sessionToken,
        anyOrigin ? input.expectedOrigin : (webOrigin(input.expectedOrigin) ?? input.expectedOrigin),
        anyOrigin ? 1 : 0,
        now + TRANSFER_TTL_MS,
      ),
  ]);
  return code;
}

/**
 * Claims a session transfer code: one atomic DELETE … RETURNING, so a code is
 * exchanged at most once however many requests race for it. A code for
 * another app, from another origin, or past its expiry matches nothing and is
 * left as it is.
 *
 * @param appId  The requesting app. A promoted app keeps its id, so codes
 *               minted under either of its keys exchange.
 * @param origin Browser Origin header from the exchange request
 * @returns The session token, or null if the code is invalid, used, expired or mismatched
 */
export async function exchangeSessionTransferCode(
  db: D1Database,
  code: string,
  appId: string,
  origin: string | null,
  now = Date.now(),
): Promise<ExchangeTransferResult | null> {
  const row = await db
    .prepare(
      `DELETE FROM session_transfer_code
       WHERE code_hash = ? AND app_id = ? AND expires_at > ? AND (any_origin = 1 OR expected_origin = ?)
       RETURNING session_token`,
    )
    .bind(await codeHash(code), appId, now, webOrigin(origin))
    .first<{ session_token: string }>();
  return row ? { sessionToken: row.session_token } : null;
}

async function codeHash(code: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function isOpaqueOrCustomSchemeOrigin(value: string): boolean {
  if (value === "null") return true;
  try {
    const url = new URL(value);
    return url.protocol !== "http:" && url.protocol !== "https:";
  } catch {
    return false;
  }
}

/** The http(s) origin of a URL or Origin header, or null. */
function webOrigin(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}
