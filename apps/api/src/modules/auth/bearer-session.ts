import type { IncomingHttpHeaders } from "node:http";

import { trimCookieText } from "./cookie-text.js";
import {
  AUTH_COOKIE_NAME,
  OIDC_ID_TOKEN_COOKIE_NAME,
  oidcIdTokenCookieName,
  readCookie,
  sessionCookieName,
} from "./service.js";

/**
 * Exactly what crypto.generateSessionToken emits: 32 random bytes in base64url, so 43 characters
 * and nothing else. The value is written into the cookie header the rest of the API already reads,
 * so anything carrying `;`, `=` or whitespace could otherwise forge further cookies.
 */
const SESSION_TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/** A request as this module reads it: Fastify's own, or a bare object in tests. */
export interface AuthorizationCarrier {
  headers: IncomingHttpHeaders;
  raw?: { rawHeaders?: readonly string[] | undefined } | undefined;
}

/**
 * How many times Authorization was sent. Node keeps the first and drops the rest, so a request
 * carrying two is ambiguous: the governance machine routes already refuse those, and so does the
 * bearer session, or the two layers would disagree about which credential applies.
 */
export function authorizationHeaderCount(request: AuthorizationCarrier): number {
  const raw = request.raw?.rawHeaders;
  if (!raw) return typeof request.headers.authorization === "string" ? 1 : 0;
  let count = 0;
  for (let index = 0; index < raw.length; index += 2) {
    if (raw[index]?.toLowerCase() === "authorization") count += 1;
  }
  return count;
}

/**
 * MOBILE-001 §2A.2: a native app holds no cookie jar, so it presents the very same opaque HCIS
 * session token in `Authorization: Bearer`. Returns it only when the header was sent once and
 * carries a value of the expected shape.
 */
export function readBearerSessionToken(request: AuthorizationCarrier): string | null {
  if (authorizationHeaderCount(request) !== 1) return null;
  const header = request.headers.authorization;
  if (typeof header !== "string") return null;
  const token = /^Bearer[ \t]+([^ \t,]+)[ \t]*$/i.exec(header)?.[1];
  return token && SESSION_TOKEN_SHAPE.test(token) ? token : null;
}

/**
 * Drops an empty `hcis_session=` pair. readCookie returns the FIRST match and reads an empty value
 * as "no session", without looking further, so leaving one in place would make every later pair of
 * that name unreachable — a client whose cookie store still holds the cleared logout cookie would
 * be refused forever.
 */
function withoutEmptySessionCookie(cookieHeader: string): string | undefined {
  const kept = cookieHeader
    .split(";")
    .map(trimCookieText)
    .filter((chunk) => {
      if (!chunk) return false;
      const separator = chunk.indexOf("=");
      const name = separator < 0 ? chunk : chunk.slice(0, separator);
      return trimCookieText(name) !== AUTH_COOKIE_NAME || trimCookieText(chunk.slice(separator + 1)) !== "";
    });
  return kept.length ? kept.join("; ") : undefined;
}

/** The cookies that carry a credential, by the bare name every reader in the API uses. */
const CANONICAL_CREDENTIAL_COOKIES: readonly string[] = [AUTH_COOKIE_NAME, OIDC_ID_TOKEN_COOKIE_NAME];
/** Their `__Host-` wire names, mapped back to the bare name a reader expects. */
const PREFIXED_CREDENTIAL_COOKIES = new Map<string, string>([
  [sessionCookieName(true), AUTH_COOKIE_NAME],
  [oidcIdTokenCookieName(true), OIDC_ID_TOKEN_COOKIE_NAME],
]);
/**
 * Any other spelling of a credential name: `__Secure-hcis_session`, `HCIS_SESSION`, and the like.
 * No reader is keyed on these, so they authenticate nobody today — but `__Secure-` is not
 * host-only, so a sibling SQ Suite application really can set one domain-wide, and the point of
 * this change is that nobody should have to re-check 40-odd call sites to know that is harmless.
 * They are dropped rather than passed through. Browsers match a cookie prefix case-insensitively,
 * so the comparison is too. Bytes no cookie name can hold are ignored for the comparison, so a
 * credential name dressed up with one is dropped as well instead of being left for a reader.
 */
function isCredentialCookieVariant(name: string): boolean {
  const lower = name.replace(/[^\x21-\x7e]/g, "").toLowerCase();
  const bare = lower.replace(/^__(host|secure)-/, "");
  return CANONICAL_CREDENTIAL_COOKIES.some((candidate) => bare === candidate.toLowerCase());
}

/**
 * SEC-11: with Secure cookies HCIS writes its credential cookies under `__Host-` names, which only
 * this exact host can set. Route guards still read the bare name, so the header is canonicalized
 * here, once, on the way in:
 *
 *  - a bare `hcis_session` / `hcis_oidc_id_token` pair is DROPPED. HCIS itself no longer writes
 *    one, so it is either stale from before this change or planted by a sibling SQ Suite
 *    application or a subdomain somebody took over — never something to authenticate on.
 *  - a `__Host-` pair is renamed to the bare name, so every reader resolves it unchanged.
 *
 * Without Secure cookies (local development over plain HTTP) no prefix is written and the header is
 * left exactly as it is.
 */
export function canonicalCookieHeader(cookieHeader: string, secure: boolean): string | undefined {
  if (!secure) return undefined;

  let changed = false;
  const kept: string[] = [];
  for (const chunk of cookieHeader.split(";")) {
    const trimmed = trimCookieText(chunk);
    if (!trimmed) continue;
    const separator = trimmed.indexOf("=");
    const name = trimCookieText(separator < 0 ? trimmed : trimmed.slice(0, separator));

    const bare = PREFIXED_CREDENTIAL_COOKIES.get(name);
    if (bare) {
      changed = true;
      kept.push(`${bare}=${separator < 0 ? "" : trimCookieText(trimmed.slice(separator + 1))}`);
      continue;
    }

    // Everything else that names a credential — the bare name included — is dropped.
    if (isCredentialCookieVariant(name)) {
      changed = true;
      continue;
    }

    kept.push(trimmed);
  }

  if (!changed) return undefined;
  return kept.join("; ");
}

/**
 * The cookie header this request should be read with, or undefined to leave it exactly as it is.
 * The header is first canonicalized (see canonicalCookieHeader), so what follows judges only
 * cookies this host itself can have set. An HCIS session cookie always wins, so a bearer header can
 * never displace the person signed in to the browser; otherwise the bearer session is appended and
 * every existing route guard resolves it unchanged.
 *
 * CSRF (SEC-06) is unaffected: this API registers no CORS plugin, so a browser never gets the
 * preflight it would need to set `Authorization` cross-site, and a native client sends neither
 * Sec-Fetch-Site nor Origin, which isCrossSiteMutation already lets through. Adding a CORS plugin
 * that allows the Authorization header, or credentials, would undo that — see auth-csrf.test.ts.
 */
export function cookieHeaderWithBearerSession(
  request: AuthorizationCarrier,
  secure: boolean,
): string | undefined {
  const rawHeader = request.headers.cookie;
  if (rawHeader !== undefined && typeof rawHeader !== "string") {
    // Not reachable today — nginx proxies HTTP/1.1 and Node joins repeated Cookie headers into one
    // string — but leaving an unexpected shape untouched would skip the SEC-11 drop above, so under
    // Secure cookies it loses its cookies rather than keeping a credential nobody canonicalized.
    return secure ? "" : undefined;
  }

  const canonical = rawHeader === undefined ? undefined : canonicalCookieHeader(rawHeader, secure);
  const cookieHeader = canonical ?? rawHeader;

  const token = readBearerSessionToken(request);
  if (!token) return canonical;
  if (readCookie(cookieHeader, AUTH_COOKIE_NAME)) return canonical;

  const kept = cookieHeader ? withoutEmptySessionCookie(cookieHeader) : undefined;
  const pair = `${AUTH_COOKIE_NAME}=${token}`;
  return kept ? `${kept}; ${pair}` : pair;
}
