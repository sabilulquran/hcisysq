import type { IncomingHttpHeaders } from "node:http";

import { AUTH_COOKIE_NAME, readCookie } from "./service.js";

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
    .map((chunk) => chunk.trim())
    .filter((chunk) => {
      if (!chunk) return false;
      const separator = chunk.indexOf("=");
      const name = separator < 0 ? chunk : chunk.slice(0, separator);
      return name.trim() !== AUTH_COOKIE_NAME || chunk.slice(separator + 1).trim() !== "";
    });
  return kept.length ? kept.join("; ") : undefined;
}

/**
 * The cookie header this request should be read with, or undefined to leave it exactly as it is.
 * An HCIS session cookie always wins, so a bearer header can never displace the person signed in
 * to the browser; otherwise the bearer session is appended and every existing route guard resolves
 * it unchanged.
 *
 * CSRF (SEC-06) is unaffected: this API registers no CORS plugin, so a browser never gets the
 * preflight it would need to set `Authorization` cross-site, and a native client sends neither
 * Sec-Fetch-Site nor Origin, which isCrossSiteMutation already lets through. Adding a CORS plugin
 * that allows the Authorization header, or credentials, would undo that — see auth-csrf.test.ts.
 */
export function cookieHeaderWithBearerSession(request: AuthorizationCarrier): string | undefined {
  const cookieHeader = request.headers.cookie;
  // A cookie header of an unexpected type is left untouched rather than dropping someone's cookies.
  if (cookieHeader !== undefined && typeof cookieHeader !== "string") return undefined;

  const token = readBearerSessionToken(request);
  if (!token) return undefined;
  if (readCookie(cookieHeader, AUTH_COOKIE_NAME)) return undefined;

  const kept = cookieHeader ? withoutEmptySessionCookie(cookieHeader) : undefined;
  const pair = `${AUTH_COOKIE_NAME}=${token}`;
  return kept ? `${kept}; ${pair}` : pair;
}
