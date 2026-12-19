import { createHash } from "node:crypto";

import Fastify, { type FastifyInstance } from "fastify";
import { createLocalJWKSet, createRemoteJWKSet, customFetch, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import type { Pool } from "pg";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { ApiConfig } from "../src/config/env.js";
import { createLogoutTokenVerifier, LogoutTokenError, type VerifyLogoutToken } from "../src/modules/auth/logout-token.js";
import { OidcProvider } from "../src/modules/auth/oidc-provider.js";
import { OidcLoginService } from "../src/modules/auth/oidc-service.js";
import type { SqHubApplicationAccessClient } from "../src/modules/auth/application-access.js";
import { registerAuthRoutes } from "../src/modules/auth/routes.js";
import { AuthService } from "../src/modules/auth/service.js";

// AUTH-016: signing out of Akun SQ ends the HCIS session of that same sign-in, and nothing else.
const ISSUER = "https://identity.example.invalid/realms/synthetic";
const EVENT = "http://schemas.openid.net/event/backchannel-logout";
const KEY = "11".repeat(32);

describe("logout token verification", () => {
  let verify: VerifyLogoutToken;
  let sign: (claims?: JWTPayload, options?: { iat?: number; foreignKey?: boolean }) => Promise<string>;

  beforeAll(async () => {
    const own = await generateKeyPair("RS256");
    const foreign = await generateKeyPair("RS256");
    const jwk = { ...(await exportJWK(own.publicKey)), kid: "k1", alg: "RS256" };
    verify = createLogoutTokenVerifier({
      issuer: `${ISSUER}/`,
      clientId: "hcis",
      keys: createLocalJWKSet({ keys: [jwk] }),
    });
    sign = (claims = {}, options = {}) => {
      const payload: JWTPayload = {
        iss: ISSUER, aud: "hcis", sub: "opaque", sid: "sso-1", jti: "jti-1", events: { [EVENT]: {} }, ...claims,
      };
      return new SignJWT(payload)
        .setProtectedHeader({ alg: "RS256", kid: "k1" })
        .setIssuedAt(options.iat ?? Math.floor(Date.now() / 1000))
        .sign(options.foreignKey ? foreign.privateKey : own.privateKey);
    };
  });

  it("returns the sid of a genuine logout token", async () => {
    expect(await verify(await sign())).toBe("sso-1");
  });

  it.each<[string, JWTPayload]>([
    ["another issuer", { iss: "https://other.example.invalid" }],
    ["another client", { aud: "sq-hub" }],
    ["no logout event, which is what an ID token looks like", { events: undefined }],
    ["a different event", { events: { "http://example.invalid/event": {} } }],
    ["a nonce", { nonce: "n" }],
    ["no sid, rather than widening to the whole person", { sid: undefined }],
    ["no jti", { jti: undefined }],
  ])("refuses %s", async (_label, claims) => {
    await expect(verify(await sign(claims))).rejects.toMatchObject({ code: "INVALID_LOGOUT_TOKEN" });
  });

  it("refuses a stale token, a foreign signature, an unsigned token and plain garbage", async () => {
    const old = Math.floor(Date.now() / 1000) - 600;
    const body = Buffer.from(JSON.stringify({ iss: ISSUER, aud: "hcis", sid: "sso-1" })).toString("base64url");
    const unsigned = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${body}.`;
    for (const token of [await sign({}, { iat: old }), await sign({}, { foreignKey: true }), unsigned, "a.b.c"]) {
      await expect(verify(token)).rejects.toBeInstanceOf(LogoutTokenError);
    }
  });

  it("tells unreadable signing keys apart from a bad token", async () => {
    // No `keys` seam: this goes through the real `createRemoteJWKSet`, so the transport failure
    // travels the same path production would -- port 1 refuses at once.
    const offline = createLogoutTokenVerifier({ issuer: "http://127.0.0.1:1/realms/sq-staff", clientId: "hcis" });
    await expect(offline(await sign({ iss: "http://127.0.0.1:1/realms/sq-staff" })))
      .rejects.toMatchObject({ code: "JWKS_UNAVAILABLE" });
  });

  it("refuses an EC key used under an RSA alg as a bad token, not as an outage", async () => {
    // `jose` reports a key whose type does not match `alg` as a plain `TypeError`. While every
    // `TypeError` counted as "key set unreachable" this forgery answered 503: it looked like an
    // outage, Keycloak was told to retry, and the refusal was never recorded as a refusal.
    const ec = await generateKeyPair("ES256");
    const verifier = createLogoutTokenVerifier({
      issuer: ISSUER,
      clientId: "hcis",
      keys: async () => ec.publicKey,
    });
    await expect(verifier(await sign())).rejects.toMatchObject({ code: "INVALID_LOGOUT_TOKEN" });
  });

  it("refuses a forged token through the real remote key set, not through the test seam", async () => {
    // The seam above hands back a raw key and so skips the candidate filtering that production
    // actually does: `createRemoteJWKSet` picks candidates by `kid` and by the `kty` implied by
    // `alg`, so a token signed with the attacker's own key raises JWKSNoMatchingKey, never a
    // TypeError. Classifying that as "key set unreachable" would answer 503 and put the forgery
    // in the logs as an outage. This drives the real implementation over a stub transport.
    const attacker = await generateKeyPair("RS256");
    const realmJwk = { ...(await exportJWK((await generateKeyPair("RS256")).publicKey)), kid: "realm-1", alg: "RS256" };
    let served = 0;
    const remote = createRemoteJWKSet(new URL("https://keys.example.invalid/certs"), {
      [customFetch]: async () => {
        served += 1;
        return new Response(JSON.stringify({ keys: [realmJwk] }), {
          status: 200, headers: { "content-type": "application/json" },
        });
      },
    });
    const verifier = createLogoutTokenVerifier({ issuer: ISSUER, clientId: "hcis", keys: remote });
    const forged = await new SignJWT({
      iss: ISSUER, aud: "hcis", sub: "opaque", sid: "sso-1", jti: "jti-x", events: { [EVENT]: {} },
    })
      .setProtectedHeader({ alg: "RS256", kid: "tidak-ada-di-realm" })
      .setIssuedAt(Math.floor(Date.now() / 1000))
      .sign(attacker.privateKey);
    await expect(verifier(forged)).rejects.toMatchObject({ code: "INVALID_LOGOUT_TOKEN" });
    expect(served).toBeGreaterThan(0);
  });

  it("treats an aborted or timed-out key read as an outage, by the error's name", async () => {
    // The name clause is narrow on purpose: `jose` never reports a bad signature or a bad claim
    // under these names, so it cannot swallow a forgery. Without a test it was the one branch of
    // the classification nothing held in place.
    for (const name of ["AbortError", "TimeoutError"]) {
      const verifier = createLogoutTokenVerifier({
        issuer: ISSUER,
        clientId: "hcis",
        keys: async () => { throw Object.assign(new Error("aborted"), { name }); },
      });
      await expect(verifier(await sign())).rejects.toMatchObject({ code: "JWKS_UNAVAILABLE" });
    }
  });
});

describe("POST /auth/oidc/backchannel-logout", () => {
  const config = {
    NODE_ENV: "test", HOST: "127.0.0.1", PORT: 3001, DATABASE_URL: "postgres://unused",
    AUTH_MODE: "oidc", AUTH_ENCRYPTION_KEY: KEY, AUTH_SESSION_TTL_HOURS: 8,
    OIDC_ISSUER: ISSUER, OIDC_CLIENT_ID: "hcis", OIDC_CLIENT_SECRET: "synthetic-secret",
    OIDC_REDIRECT_URI: "https://hcis.example.invalid/auth/callback",
    OIDC_POST_LOGOUT_REDIRECT_URI: "https://hcis.example.invalid/",
    SQ_HUB_APPLICATION_ACCESS_URL: "https://hub.example.invalid/internal/v1/application-access/check",
    SQ_HUB_MACHINE_CLIENT_ID: "machine", SQ_HUB_MACHINE_CLIENT_SECRET: "synthetic-secret",
  } as ApiConfig;
  const url = "/auth/oidc/backchannel-logout";
  const form = { "content-type": "application/x-www-form-urlencoded" };
  let app: FastifyInstance;

  async function start(overrides: Partial<ApiConfig> = {}, verifyLogoutToken?: VerifyLogoutToken) {
    const query = vi.fn(async (sql: string) => sql.includes("UPDATE auth_sessions")
      ? { rows: [{ accountId: "a1", email: "staff@example.invalid" }], rowCount: 1 }
      : { rows: [], rowCount: 0 });
    app = Fastify({ logger: false });
    await registerAuthRoutes(app, { query } as unknown as Pool, { ...config, ...overrides } as ApiConfig,
      verifyLogoutToken ? { verifyLogoutToken } : {});
    return query;
  }
  afterEach(() => app.close());

  it("ends exactly the sessions of the sid the token names, and records it", async () => {
    const query = await start({}, async (token) => { expect(token).toBe("signed"); return "sso-1"; });
    const response = await app.inject({ method: "POST", url, headers: form, payload: "logout_token=signed" });

    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["set-cookie"]).toBeUndefined();
    const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain("s.oidc_sid = $1");
    expect(params).toEqual(["sso-1"]);
    expect(JSON.stringify(query.mock.calls[1])).toContain("auth.backchannel_logout");
  });

  it.each([["missing", ""], ["repeated", "logout_token=a&logout_token=b"]])(
    "refuses a %s token without touching the database", async (_label, payload) => {
      const query = await start({}, async () => "sso-1");
      expect((await app.inject({ method: "POST", url, headers: form, payload })).statusCode).toBe(400);
      expect(query).not.toHaveBeenCalled();
    });

  it("answers 400 to a refused token and 503 when the keys are unreadable", async () => {
    for (const [code, status] of [["INVALID_LOGOUT_TOKEN", 400], ["JWKS_UNAVAILABLE", 503]] as const) {
      const query = await start({}, async () => { throw new LogoutTokenError(code); });
      const response = await app.inject({ method: "POST", url, headers: form, payload: "logout_token=x" });
      expect(response.statusCode).toBe(status);
      expect(response.json().code).toBe(code);
      expect(query).not.toHaveBeenCalled();
      await app.close();
    }
  });

  /**
   * SQ-GATE §4.6: break-glass `AUTH_MODE=local` switches the gate off — sessions that already
   * carry an `oidc_sid` stay alive and nothing re-checks them. If the receiver went away with it,
   * both safety nets would fall at once and Akun SQ would have no way whatsoever of ending an
   * HCIS session. The receiver carries its own credential and reads no cookie, so it stays.
   */
  it("stays registered in break-glass local mode, because the gate does not", async () => {
    const query = await start({ AUTH_MODE: "local" }, async () => "sso-1");
    const response = await app.inject({ method: "POST", url, headers: form, payload: "logout_token=signed" });
    expect(response.statusCode).toBe(200);
    expect((query.mock.calls[0] as unknown as [string])[0]).toContain("s.oidc_sid = $1");
  });

  it("is off only where there is no Akun SQ issuer at all", async () => {
    await start({ AUTH_MODE: "local", OIDC_ISSUER: undefined, OIDC_CLIENT_ID: undefined });
    expect((await app.inject({ method: "POST", url, headers: form, payload: "logout_token=x" })).statusCode).toBe(404);
  });

  it("leaves every other route refusing form posts", async () => {
    await start();
    const response = await app.inject({ method: "POST", url: "/auth/logout", headers: form, payload: "a=b" });
    expect(response.statusCode).toBe(415);
  });
});

describe("a sign-in by somebody else on the same browser", () => {
  const identity = { issuer: ISSUER, subject: "newcomer", sid: "sso-2" };
  const state = "state-1";
  const callback = new URL(`https://hcis.example.invalid/auth/callback?code=x&state=${state}`);
  const context = { ipAddress: null, userAgent: null };

  function build(account: boolean) {
    const order: string[] = [];
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("DELETE FROM auth_oidc_transactions")) {
        return { rows: [{ codeVerifier: "v", nonce: "n", returnTo: null }], rowCount: 1 };
      }
      if (sql.includes("UPDATE auth_sessions")) order.push("revoke");
      if (sql.includes("INSERT INTO auth_sessions")) order.push("create");
      if (sql.includes("identity_subject = $2") && sql.includes("FROM accounts") && !sql.includes("UPDATE")) {
        return { rows: account ? [{ id: "a2", email: "n@example.invalid", principalType: "FOUNDATION_BOARD", status: "active" }] : [], rowCount: account ? 1 : 0 };
      }
      if (sql.includes("WHERE id = $1") && sql.includes("password_hash")) {
        return { rows: [{ id: "a2", email: "n@example.invalid", principalType: "FOUNDATION_BOARD", status: "active" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const pool = { query } as unknown as Pool;
    const service = new OidcLoginService(
      pool,
      { completeAuthorization: vi.fn(async () => identity) } as unknown as OidcProvider,
      { isAllowed: vi.fn(async () => true) } as unknown as SqHubApplicationAccessClient,
      new AuthService(pool, KEY, 8, true),
    );
    return { service, query, order };
  }
  const run = (service: OidcLoginService, previous: string | null) =>
    service.complete(callback, context, () => true, undefined, previous);

  it("ends the session left behind even when the newcomer has no HCIS account", async () => {
    const { service, query, order } = build(false);
    await expect(run(service, "left-behind")).rejects.toMatchObject({ code: "OIDC_ACCOUNT_NOT_MAPPED" });
    expect(order).toEqual(["revoke"]);
    // SQ-GATE section 4.2.4: the previous session of this browser ends whoever it belonged to,
    // so the token hash is the whole condition.
    const call = query.mock.calls.find(([sql]) => sql.includes("UPDATE auth_sessions")) as unknown as [string, unknown[]];
    expect(call[0]).toContain("s.token_hash = $1");
    expect(call[1]).toEqual([createHash("sha256").update("left-behind").digest("hex")]);
  });

  it("touches no session when the browser held none", async () => {
    const { service, order } = build(false);
    await expect(run(service, null)).rejects.toMatchObject({ code: "OIDC_ACCOUNT_NOT_MAPPED" });
    expect(order).toEqual([]);
  });

  it("stores the sid with the new session", async () => {
    const { service, query, order } = build(true);
    await run(service, "left-behind");
    expect(order).toEqual(["revoke", "create"]);
    const insert = query.mock.calls.find(([sql]) => sql.includes("INSERT INTO auth_sessions")) as unknown as [string, unknown[]];
    expect(insert[1].at(-2)).toBe("sso-2");
  });
});
