import type { IncomingHttpHeaders } from "node:http";

import { AUTH_COOKIE_NAME, readCookie } from "./service.js";

/**
 * MOBILE-001 §2A.2: a native app holds no cookie jar, so it presents the very same opaque HCIS
 * session token in `Authorization: Bearer`. Session tokens are 32 random bytes in base64url
 * (crypto.generateSessionToken), and only that shape is ever accepted: the value is written into
 * the cookie header the rest of the API already reads, so a value carrying `;` or whitespace could
 * otherwise forge further cookies.
 */
const SESSION_TOKEN_SHAPE = /^[A-Za-z0-9_-]{32,128}$/;

/** The bearer session token of this request, or null when there is none of the expected shape. */
export function readBearerSessionToken(headers: IncomingHttpHeaders): string | null {
  const header = headers.authorization;
  if (typeof header !== "string") return null;
  const token = /^Bearer[ \t]+([^ \t,]+)[ \t]*$/i.exec(header)?.[1];
  return token && SESSION_TOKEN_SHAPE.test(token) ? token : null;
}

/**
 * The cookie header this request should be read with. An HCIS session cookie always wins, so a
 * bearer header can never displace the person signed in to the browser; otherwise the bearer
 * session is appended, and every existing route guard resolves it unchanged.
 *
 * CSRF (SEC-06) is unaffected: a browser cannot set `Authorization` on a cross-site request
 * without a preflight the API never grants, and a native client sends neither Sec-Fetch-Site nor
 * Origin, which isCrossSiteMutation already lets through.
 */
export function cookieHeaderWithBearerSession(headers: IncomingHttpHeaders): string | undefined {
  const cookieHeader = typeof headers.cookie === "string" ? headers.cookie : undefined;
  if (readCookie(cookieHeader, AUTH_COOKIE_NAME)) return cookieHeader;
  const token = readBearerSessionToken(headers);
  if (!token) return cookieHeader;
  const pair = `${AUTH_COOKIE_NAME}=${token}`;
  return cookieHeader ? `${cookieHeader}; ${pair}` : pair;
}
