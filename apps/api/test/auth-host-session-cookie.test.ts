import { createHash } from "node:crypto";

import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import type { ApiConfig } from "../src/config/env.js";
import { canonicalCookieHeader, cookieHeaderWithBearerSession } from "../src/modules/auth/bearer-session.js";
import {
  encryptSecret,
  generateTotp,
  generateTotpSecret,
  hashPassword,
} from "../src/modules/auth/crypto.js";
import {
  AUTH_COOKIE_NAME,
  AuthService,
  OIDC_ID_TOKEN_COOKIE_NAME,
  oidcIdTokenCookieName,
  sessionCookieName,
} from "../src/modules/auth/service.js";

/**
 * SEC-11. Every SQ Suite application shares one registered domain, so a sibling application — or a
 * subdomain somebody takes over — can set a domain-wide cookie in a user's browser. The `__Host-`
 * prefix is what stops that: only the exact host that served the response may write such a cookie,
 * and the browser sends no Domain with it. These tests pin both halves of the fix: HCIS writes the
 * prefixed name wherever cookies are Secure, and refuses to read an unprefixed one there.
 */

const encryptionKey = "11".repeat(32);
const TOKEN = "mobile".padEnd(43, "A");
const PLANTED = "planted".padEnd(43, "P");

const PREFIXED_SESSION = `__Host-${AUTH_COOKIE_NAME}`;
const PREFIXED_ID_TOKEN = `__Host-${OIDC_ID_TOKEN_COOKIE_NAME}`;

describe("SEC-11 cookie names", () => {
  it("prefixes the credential cookies wherever cookies are Secure", () => {
    expect(sessionCookieName(true)).toBe(PREFIXED_SESSION);
    expect(oidcIdTokenCookieName(true)).toBe(PREFIXED_ID_TOKEN);
  });

  // Local development serves plain HTTP, where a browser rejects a `__Host-` cookie outright
  // because it cannot be Secure. Same reasoning as oidcStateCookieName.
  it("leaves them bare where cookies are not Secure", () => {
    expect(sessionCookieName(false)).toBe(AUTH_COOKIE_NAME);
    expect(oidcIdTokenCookieName(false)).toBe(OIDC_ID_TOKEN_COOKIE_NAME);
  });
});

describe("SEC-11 the session cookie HCIS writes", () => {
  async function superAdminRow() {
    const secret = generateTotpSecret();
    const encrypted = encryptSecret(secret, encryptionKey);
    return {
      secret,
      account: {
        id: "00000000-0000-4000-8000-000000000001",
        email: "admin@hcis.sabilulquran.or.id",
        principalType: "SUPER_ADMIN" as const,
        status: "active" as const,
        passwordHash: await hashPassword("very-long-test-password"),
        mfaSecretCiphertext: encrypted.ciphertext,
        mfaSecretIv: encrypted.iv,
        mfaSecretTag: encrypted.tag,
        mfaEnabledAt: new Date(),
      },
    };
  }

  async function sessionCookieFrom(secure: boolean): Promise<string> {
    const { account, secret } = await superAdminRow();
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("FROM accounts")) return { rows: [account], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });
    const service = new AuthService({ query } as unknown as Pool, encryptionKey, 8, secure);
    const result = await service.login(
      { email: account.email, password: "very-long-test-password", mfaCode: generateTotp(secret) },
      { ipAddress: "127.0.0.1", userAgent: "vitest" },
    );
    return result.setCookie;
  }

  // The prefix is only honoured by a browser when all three hold; a cookie that misses one is
  // rejected outright, which would lock everybody out rather than fail quietly.
  it("carries the prefix and the three attributes the prefix requires", async () => {
    const setCookie = await sessionCookieFrom(true);
    expect(setCookie.startsWith(`${PREFIXED_SESSION}=`)).toBe(true);
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("Path=/");
    expect(setCookie).not.toContain("Domain=");
  });

  it("stays bare and unprefixed in local development", async () => {
    const setCookie = await sessionCookieFrom(false);
    expect(setCookie.startsWith(`${AUTH_COOKIE_NAME}=`)).toBe(true);
    expect(setCookie).not.toContain("__Host-");
    expect(setCookie).not.toContain("Secure");
  });

  it("clears the cookie under the same name it was written with", () => {
    const service = (secure: boolean) => new AuthService({} as unknown as Pool, encryptionKey, 8, secure);
    expect(service(true).clearSessionCookie().startsWith(`${PREFIXED_SESSION}=;`)).toBe(true);
    expect(service(true).clearOidcIdTokenCookie().startsWith(`${PREFIXED_ID_TOKEN}=;`)).toBe(true);
    expect(service(false).clearSessionCookie().startsWith(`${AUTH_COOKIE_NAME}=;`)).toBe(true);
    expect(service(false).clearOidcIdTokenCookie().startsWith(`${OIDC_ID_TOKEN_COOKIE_NAME}=;`)).toBe(true);
  });

  // The server stops READING the bare names, but logout must still DELETE them, or signing out
  // leaves a live session token and an identity-bearing ID token in the jar for the rest of the TTL.
  it("expires the pre-SEC-11 cookies a browser still holds", () => {
    const clears = new AuthService({} as unknown as Pool, encryptionKey, 8, true).clearLegacyCookies();
    expect(clears).toEqual([
      `${AUTH_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure`,
      `${OIDC_ID_TOKEN_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure`,
    ]);
  });

  it("has nothing legacy to clear in local development, where the bare name is still current", () => {
    expect(new AuthService({} as unknown as Pool, encryptionKey, 8, false).clearLegacyCookies()).toEqual([]);
  });
});

describe("SEC-11 canonicalCookieHeader", () => {
  it("drops an unprefixed credential cookie a sibling application could have planted", () => {
    expect(canonicalCookieHeader(`${AUTH_COOKIE_NAME}=${PLANTED}`, true)).toBe("");
    expect(canonicalCookieHeader(`${OIDC_ID_TOKEN_COOKIE_NAME}=a.b.c`, true)).toBe("");
    expect(canonicalCookieHeader(`theme=dark; ${AUTH_COOKIE_NAME}=${PLANTED}`, true)).toBe("theme=dark");
  });

  it("renames the prefixed cookie to the name every route guard reads", () => {
    expect(canonicalCookieHeader(`${PREFIXED_SESSION}=${TOKEN}`, true)).toBe(`${AUTH_COOKIE_NAME}=${TOKEN}`);
    expect(canonicalCookieHeader(`${PREFIXED_ID_TOKEN}=a.b.c`, true)).toBe(`${OIDC_ID_TOKEN_COOKIE_NAME}=a.b.c`);
  });

  // The planted pair would otherwise come first and shadow the real one: readCookie returns the
  // first match of a name and looks no further.
  it("keeps the real session when a planted one is sent alongside it", () => {
    expect(canonicalCookieHeader(`${AUTH_COOKIE_NAME}=${PLANTED}; ${PREFIXED_SESSION}=${TOKEN}`, true)).toBe(
      `${AUTH_COOKIE_NAME}=${TOKEN}`,
    );
  });

  it("leaves unrelated cookies, and their order, alone", () => {
    expect(canonicalCookieHeader("theme=dark; lang=id", true)).toBeUndefined();
    expect(canonicalCookieHeader(`theme=dark; ${PREFIXED_SESSION}=${TOKEN}; lang=id`, true)).toBe(
      `theme=dark; ${AUTH_COOKIE_NAME}=${TOKEN}; lang=id`,
    );
  });

  it("changes nothing where cookies are not Secure", () => {
    expect(canonicalCookieHeader(`${AUTH_COOKIE_NAME}=${TOKEN}`, false)).toBeUndefined();
    expect(canonicalCookieHeader(`${PREFIXED_SESSION}=${TOKEN}`, false)).toBeUndefined();
  });

  it("does not touch the per-attempt OIDC state cookies, which are already prefixed", () => {
    expect(canonicalCookieHeader("__Host-hcis_oidc_state_abc=1", true)).toBeUndefined();
  });

  // `__Secure-` is NOT host-only, so a sibling application really can set one domain-wide. No
  // reader is keyed on these names, but letting them through means someone has to re-check every
  // call site to know that. They are dropped instead.
  it.each([
    "__Secure-hcis_session",
    "__secure-hcis_session",
    "__HOST-hcis_session",
    "HCIS_SESSION",
    "__Secure-hcis_oidc_id_token",
  ])("drops %s, a credential name under another spelling", (name) => {
    expect(canonicalCookieHeader(`theme=dark; ${name}=${PLANTED}`, true)).toBe("theme=dark");
  });

  it("still keeps a cookie that merely looks similar", () => {
    expect(canonicalCookieHeader("hcis_session_backup=x; my_hcis_session=y", true)).toBeUndefined();
  });
});

describe("SEC-11 against Authorization: Bearer", () => {
  const carrier = (authorization?: string, cookie?: string) => ({
    headers: {
      ...(authorization === undefined ? {} : { authorization }),
      ...(cookie === undefined ? {} : { cookie }),
    },
  });

  // MOBILE-001 made "a real session cookie always beats a bearer header" a security property. It
  // only holds if the cookie cannot be planted, which is what the prefix buys.
  it("still lets a real session cookie beat the bearer header", () => {
    expect(
      cookieHeaderWithBearerSession(carrier(`Bearer ${TOKEN}`, `${PREFIXED_SESSION}=${"browser".padEnd(43, "B")}`), true),
    ).toBe(`${AUTH_COOKIE_NAME}=${"browser".padEnd(43, "B")}`);
  });

  // The whole point: a planted cookie is not a real session cookie, so it no longer wins anything.
  it("does not let a planted cookie beat the bearer header", () => {
    expect(cookieHeaderWithBearerSession(carrier(`Bearer ${TOKEN}`, `${AUTH_COOKIE_NAME}=${PLANTED}`), true)).toBe(
      `${AUTH_COOKIE_NAME}=${TOKEN}`,
    );
  });

  it("canonicalizes even when no bearer header is present", () => {
    expect(cookieHeaderWithBearerSession(carrier(undefined, `${PREFIXED_SESSION}=${TOKEN}`), true)).toBe(
      `${AUTH_COOKIE_NAME}=${TOKEN}`,
    );
    expect(cookieHeaderWithBearerSession(carrier(undefined, `${AUTH_COOKIE_NAME}=${PLANTED}`), true)).toBe("");
  });
});

describe("SEC-11 end to end with Secure cookies", () => {
  const config = {
    NODE_ENV: "production",
    HOST: "127.0.0.1",
    PORT: 3001,
    DATABASE_URL: "postgres://synthetic@127.0.0.1:1/unused",
    AUTH_MODE: "local",
    AUTH_ENCRYPTION_KEY: encryptionKey,
    AUTH_SESSION_TTL_HOURS: 8,
  } as ApiConfig;

  const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

  function poolForSession(): Pool {
    return {
      query: async (text: string, values?: unknown[]) => {
        const hash = typeof values?.[0] === "string" ? values[0] : "";
        if (text.includes("FROM auth_sessions") && hash === hashOf(TOKEN)) {
          return {
            rows: [{
              sessionId: "session-mobile",
              accountId: "account-mobile",
              email: "pegawai@example.invalid",
              principalType: "EMPLOYEE",
              expiresAt: new Date(Date.now() + 3_600_000),
            }],
          };
        }
        return { rows: [] };
      },
    } as unknown as Pool;
  }

  it("resolves a session presented under the prefixed name", async () => {
    const app = await createApp(config, poolForSession());
    const response = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { cookie: `${PREFIXED_SESSION}=${TOKEN}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().principal).toMatchObject({ id: "account-mobile" });
    await app.close();
  });

  // The session fixation this closes: a sibling application plants a session of its choosing and
  // the person browses HCIS inside it.
  it("refuses the very same session presented under the unprefixed name", async () => {
    const app = await createApp(config, poolForSession());
    const response = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { cookie: `${AUTH_COOKIE_NAME}=${TOKEN}` },
    });
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  // Finding 1 of the SEC-11 security review: a browser that signs out must not keep the old cookies.
  it("expires the pre-SEC-11 cookies on logout", async () => {
    const app = await createApp(config, poolForSession());
    const response = await app.inject({
      method: "POST",
      url: "/auth/logout",
      headers: { cookie: `${PREFIXED_SESSION}=${TOKEN}` },
    });
    const setCookie = ([] as string[]).concat(response.headers["set-cookie"] as string | string[]);
    expect(setCookie).toContain(`${AUTH_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure`);
    expect(setCookie).toContain(`${OIDC_ID_TOKEN_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure`);
    expect(setCookie.some((value) => value.startsWith(`${PREFIXED_SESSION}=;`))).toBe(true);
    await app.close();
  });

  it("still accepts the bearer session when no cookie is sent", async () => {
    const app = await createApp(config, poolForSession());
    const response = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(response.statusCode).toBe(200);
    await app.close();
  });
});
