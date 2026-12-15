import { createHash } from "node:crypto";

import Fastify, { type FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ISSUER = "https://login.sabilulquran.or.id/realms/sq-staff-staging";

vi.mock("openid-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("openid-client")>();
  return {
    ...actual,
    discovery: vi.fn(
      async () =>
        new actual.Configuration(
          {
            issuer: ISSUER,
            authorization_endpoint: `${ISSUER}/protocol/openid-connect/auth`,
            token_endpoint: `${ISSUER}/protocol/openid-connect/token`,
            end_session_endpoint: `${ISSUER}/protocol/openid-connect/logout`,
          },
          "hcis-staging",
          "synthetic-secret",
        ),
    ),
  };
});

import { createApp } from "../src/app.js";
import type { ApiConfig } from "../src/config/env.js";
import { challengeFor, mobileFlowCookieName } from "../src/modules/auth/mobile-handoff.js";
import { OidcLoginService } from "../src/modules/auth/oidc-service.js";
import { registerAuthRoutes } from "../src/modules/auth/routes.js";
import { AuthService } from "../src/modules/auth/service.js";

/**
 * MOBILE-002 M-08: an app has no cookie to carry the ID token back, so the session keeps it.
 * Without it, signing out of the app left the Akun SQ session alive and "keluar" then "masuk"
 * succeeded with no credentials.
 */
const KEY = "11".repeat(32);
const TOKEN = "mobile".padEnd(43, "A");
const ID_TOKEN = "header.payload.signature";
const VERIFIER = "v".repeat(64);
const CHALLENGE = challengeFor(VERIFIER);
const APP_REDIRECT = "id.or.sabilulquran.hcis://auth";

describe("the ID token a session keeps for its app", () => {
  const poolWith = (rows: Record<string, unknown>[]) => {
    const query = vi.fn(async () => ({ rows, rowCount: rows.length }));
    return { pool: { query } as unknown as Pool, query };
  };

  it("is stored encrypted, never in the clear", async () => {
    const { pool, query } = poolWith([]);
    await new AuthService(pool, KEY, 8, false).rememberOidcIdToken(TOKEN, ID_TOKEN);

    const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain("oidc_id_token_ciphertext");
    expect(params[0]).toBe(createHash("sha256").update(TOKEN).digest("hex"));
    expect(params.slice(1)).not.toContain(ID_TOKEN);
    expect(JSON.stringify(params)).not.toContain("payload");
  });

  it("comes back out of logout, for the session that was just revoked", async () => {
    const { pool, query } = poolWith([]);
    await new AuthService(pool, KEY, 8, false).rememberOidcIdToken(TOKEN, ID_TOKEN);
    const [, written] = query.mock.calls[0] as unknown as [string, string[]];

    // The same three columns the write put down, read back by a logout on another connection.
    const { pool: readerPool, query: readerQuery } = poolWith([
      {
        accountId: "synthetic-account",
        email: "staff@example.org",
        ciphertext: written[1],
        iv: written[2],
        tag: written[3],
      },
    ]);
    const reader = new AuthService(readerPool, KEY, 8, false);
    expect(await reader.logout(TOKEN, { ipAddress: null, userAgent: null })).toBe(ID_TOKEN);

    // And it is spent: nothing is left in the row, or in every backup of it, after sign-out.
    const clearing = readerQuery.mock.calls.map((call) => String(call[0])).find(
      (sql) => sql.includes("oidc_id_token_ciphertext = NULL"),
    );
    expect(clearing).toBeDefined();
  });

  it("is simply absent for a browser session, which keeps using its cookie", async () => {
    const { pool } = poolWith([
      { accountId: "a", email: "staff@example.org", ciphertext: null, iv: null, tag: null },
    ]);
    const auth = new AuthService(pool, KEY, 8, false);
    expect(await auth.logout(TOKEN, { ipAddress: null, userAgent: null })).toBeNull();
  });

  it("gives up quietly when the key no longer opens it, and still ends the session", async () => {
    const { pool, query } = poolWith([
      {
        accountId: "a",
        email: "staff@example.org",
        ciphertext: "not-decryptable",
        iv: "AAAAAAAAAAAAAAAA",
        tag: "AAAAAAAAAAAAAAAAAAAAAA",
      },
    ]);
    const auth = new AuthService(pool, KEY, 8, false);
    expect(await auth.logout(TOKEN, { ipAddress: null, userAgent: null })).toBeNull();
    expect(String(query.mock.calls[0]?.[0])).toContain("SET revoked_at = now()");
  });
});

describe("signing out of the app", () => {
  const config: ApiConfig = {
    NODE_ENV: "test",
    HOST: "127.0.0.1",
    PORT: 3001,
    DATABASE_URL: "postgres://unused",
    AUTH_MODE: "oidc",
    AUTH_ENCRYPTION_KEY: KEY,
    AUTH_SESSION_TTL_HOURS: 8,
    OIDC_ISSUER: ISSUER,
    OIDC_CLIENT_ID: "hcis-staging",
    OIDC_CLIENT_SECRET: "synthetic-secret",
    OIDC_REDIRECT_URI: "https://hcis-staging.sabilulquran.or.id/auth/callback",
    OIDC_POST_LOGOUT_REDIRECT_URI: "https://hcis-staging.sabilulquran.or.id/",
    SQ_HUB_APPLICATION_ACCESS_URL:
      "https://hub-staging.sabilulquran.or.id/internal/v1/application-access/check",
    SQ_HUB_MACHINE_CLIENT_ID: "hcis-api-staging",
    SQ_HUB_MACHINE_CLIENT_SECRET: "synthetic-machine-secret",
    MOBILE_APP_REDIRECT_URI: APP_REDIRECT,
  } as ApiConfig;

  const stateHash = (state: string) => createHash("sha256").update(state, "utf8").digest("hex");
  let app: FastifyInstance;

  beforeEach(async () => {
    app = Fastify({ logger: false });
    await registerAuthRoutes(
      app,
      { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) } as unknown as Pool,
      config,
    );
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await app.close();
  });

  it("keeps the ID token when the app's sign-in completes", async () => {
    const remember = vi.spyOn(AuthService.prototype, "rememberOidcIdToken").mockResolvedValue();
    vi.spyOn(OidcLoginService.prototype, "complete").mockResolvedValue({
      session: {
        principal: { id: "a", email: "staff@example.org", principalType: "EMPLOYEE" as const },
        expiresAt: "2099-01-01T00:00:00Z",
      },
      setCookie: "hcis_session=opaque; HttpOnly",
      token: TOKEN,
      idToken: ID_TOKEN,
      returnTo: null,
    });

    await app.inject({
      method: "GET",
      url: "/auth/callback?code=opaque&state=state-1",
      headers: {
        cookie: `hcis_oidc_state_${stateHash("state-1").slice(0, 32)}=1; ${mobileFlowCookieName(stateHash("state-1"), false)}=${CHALLENGE}`,
      },
    });

    expect(remember).toHaveBeenCalledWith(TOKEN, ID_TOKEN);
  });

  it("asks Akun SQ to end its own session, using the token the session kept", async () => {
    vi.spyOn(AuthService.prototype, "logout").mockResolvedValue(ID_TOKEN);
    const response = await app.inject({
      method: "POST",
      url: "/auth/logout",
      headers: { authorization: `Bearer ${TOKEN}` },
    });

    expect(response.statusCode).toBe(200);
    const logoutUrl = new URL(response.json().logoutUrl);
    expect(logoutUrl.searchParams.get("id_token_hint")).toBe(ID_TOKEN);
  });

  it("still signs the app out when no hint survived", async () => {
    vi.spyOn(AuthService.prototype, "logout").mockResolvedValue(null);
    const response = await app.inject({
      method: "POST",
      url: "/auth/logout",
      headers: { authorization: `Bearer ${TOKEN}` },
    });

    expect(response.statusCode).toBe(200);
    expect(new URL(response.json().logoutUrl).searchParams.has("id_token_hint")).toBe(false);
  });

  it("uses the hint of the session it was handed, on the path the app really takes", async () => {
    // createApp, not a bare Fastify: its edge hook moves the bearer token into the cookie header,
    // so for an app request the cookie and the bearer name one and the same session.
    const full = await createApp(
      config,
      { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) } as unknown as Pool,
    );
    const logout = vi.spyOn(AuthService.prototype, "logout").mockResolvedValue(ID_TOKEN);

    const response = await full.inject({
      method: "POST",
      url: "/auth/logout",
      headers: { authorization: `Bearer ${TOKEN}` },
    });

    expect(new URL(response.json().logoutUrl).searchParams.get("id_token_hint")).toBe(ID_TOKEN);
    expect(logout).toHaveBeenCalledTimes(1);
    expect(logout.mock.calls[0]?.[0]).toBe(TOKEN);
    await full.close();
  });

  it("prefers the session the request names over a second one it also carries", async () => {
    const browserToken = "browser".padEnd(43, "B");
    // Two sessions, two different hints: only the ordering decides which one is answered for.
    const logout = vi.spyOn(AuthService.prototype, "logout")
      .mockResolvedValueOnce("primary.hint.value")
      .mockResolvedValueOnce("secondary.hint.value");

    const response = await app.inject({
      method: "POST",
      url: "/auth/logout",
      headers: { cookie: `hcis_session=${browserToken}`, authorization: `Bearer ${TOKEN}` },
    });

    expect(logout.mock.calls.map((call) => call[0])).toEqual([browserToken, TOKEN]);
    expect(new URL(response.json().logoutUrl).searchParams.get("id_token_hint"))
      .toBe("primary.hint.value");
  });

  it("never borrows the other session's hint, leaving Akun SQ to ask who is signing out", async () => {
    const browserToken = "browser".padEnd(43, "B");
    // The session the request names kept no hint; the second session it carries did. Spending the
    // one sign-out on that one would end the wrong person's Akun SQ session.
    const logout = vi.spyOn(AuthService.prototype, "logout")
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce("other.sessions.hint");

    const response = await app.inject({
      method: "POST",
      url: "/auth/logout",
      headers: { cookie: `hcis_session=${browserToken}`, authorization: `Bearer ${TOKEN}` },
    });

    // Both sessions still end; only the hint is withheld.
    expect(logout.mock.calls.map((call) => call[0])).toEqual([browserToken, TOKEN]);
    expect(new URL(response.json().logoutUrl).searchParams.has("id_token_hint")).toBe(false);
  });

  it("leaves a browser sign-out on its own cookie, which still wins", async () => {
    const logout = vi.spyOn(AuthService.prototype, "logout").mockResolvedValue("stored.but.ignored");
    const response = await app.inject({
      method: "POST",
      url: "/auth/logout",
      headers: { cookie: `hcis_session=${TOKEN}; hcis_oidc_id_token=${ID_TOKEN}` },
    });

    expect(new URL(response.json().logoutUrl).searchParams.get("id_token_hint")).toBe(ID_TOKEN);
    expect(logout).toHaveBeenCalledTimes(1);
  });
});
