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
import { loadConfig, type ApiConfig } from "../src/config/env.js";
import {
  challengeFor,
  MobileHandoffStore,
  mobileFlowCookieName,
} from "../src/modules/auth/mobile-handoff.js";
import { encodeGateSnapshot, gateMarker } from "../src/modules/auth/gate.js";
import { OidcLoginService } from "../src/modules/auth/oidc-service.js";
import { registerAuthRoutes } from "../src/modules/auth/routes.js";
import { AuthService } from "../src/modules/auth/service.js";

// MOBILE-002: sign-in finishes in the system browser, which hands the app a one-time code.
const TOKEN = "mobile".padEnd(43, "A");
const VERIFIER = "v".repeat(64);
const CHALLENGE = challengeFor(VERIFIER);
const APP_REDIRECT = "id.or.sabilulquran.hcis://auth";

describe("MobileHandoffStore", () => {
  it("trades a freshly minted code for the session, but only for the holder of the verifier", () => {
    const store = new MobileHandoffStore();
    const code = store.issue(TOKEN, CHALLENGE);
    expect(code).not.toContain(TOKEN);
    expect(store.redeem(code, VERIFIER)).toBe(TOKEN);
  });

  it("refuses an intercepted code, because an interceptor has no verifier", () => {
    const store = new MobileHandoffStore();
    const code = store.issue(TOKEN, CHALLENGE);
    expect(store.redeem(code, "w".repeat(64))).toBeNull();
    // And the attempt spent it, so the interceptor gets no second guess.
    expect(store.redeem(code, VERIFIER)).toBeNull();
  });

  it("spends a code once: a redirect URL in history is worth nothing twice", () => {
    const store = new MobileHandoffStore();
    const code = store.issue(TOKEN, CHALLENGE);
    expect(store.redeem(code, VERIFIER)).toBe(TOKEN);
    expect(store.redeem(code, VERIFIER)).toBeNull();
  });

  it("lets a code die after two minutes", () => {
    let now = 1_000_000;
    const store = new MobileHandoffStore(() => now);
    const early = store.issue(TOKEN, CHALLENGE);
    now += 119_000;
    expect(store.redeem(early, VERIFIER)).toBe(TOKEN);
    const late = store.issue(TOKEN, CHALLENGE);
    now += 121_000;
    expect(store.redeem(late, VERIFIER)).toBeNull();
  });

  it.each([
    ["nothing", undefined],
    ["a number", 42],
    ["an empty string", ""],
    ["an unknown code", "not-a-code"],
    ["an absurdly long value", "a".repeat(513)],
  ])("refuses %s as a code", (_label, code) => {
    const store = new MobileHandoffStore();
    store.issue(TOKEN, CHALLENGE);
    expect(store.redeem(code, VERIFIER)).toBeNull();
  });

  it.each([
    ["nothing", undefined],
    ["a number", 42],
    ["a verifier shorter than RFC 7636 allows", "v".repeat(42)],
    ["a verifier longer than RFC 7636 allows", "v".repeat(129)],
    ["a verifier with reserved characters", `${"v".repeat(42)}/`],
  ])("refuses %s as a verifier", (_label, verifier) => {
    const store = new MobileHandoffStore();
    const code = store.issue(TOKEN, CHALLENGE);
    expect(store.redeem(code, verifier)).toBeNull();
  });

  it("drops the oldest pending handoff rather than growing without bound", () => {
    let now = 1_000;
    const store = new MobileHandoffStore(() => now);
    const first = store.issue(TOKEN, CHALLENGE);
    for (let index = 0; index < 4_096; index += 1) {
      now += 1;
      store.issue(`other${index}`.padEnd(43, "x"), CHALLENGE);
    }
    expect(store.redeem(first, VERIFIER)).toBeNull();
    // Every entry here cost an attacker a completed sign-in, and the newest still redeem.
    const last = store.issue(TOKEN, CHALLENGE);
    expect(store.redeem(last, VERIFIER)).toBe(TOKEN);
  });
});

describe("the marker cookie that carries the app's challenge", () => {
  const stateHash = "ab".repeat(32);

  it("uses the __Host- prefix whenever cookies are Secure", () => {
    expect(mobileFlowCookieName(stateHash, true)).toBe(`__Host-hcis_oidc_mobile_${"ab".repeat(16)}`);
    expect(mobileFlowCookieName(stateHash, false)).toBe(`hcis_oidc_mobile_${"ab".repeat(16)}`);
  });

  it("is bound to one sign-in, so it cannot be replayed into another", () => {
    const auth = new AuthService({} as Pool, "11".repeat(32), 8, false);
    const header = auth.buildMobileFlowCookie(stateHash, CHALLENGE, 600);
    expect(auth.readMobileFlowCookie(header, stateHash)).toBe(CHALLENGE);
    expect(auth.readMobileFlowCookie(header, "cd".repeat(32))).toBeNull();
  });
});

describe("MOBILE_APP_REDIRECT_URI", () => {
  const base = { DATABASE_URL: "postgres://unused", AUTH_ENCRYPTION_KEY: "11".repeat(32) };

  it("accepts a reverse-DNS app scheme", () => {
    expect(loadConfig({ ...base, MOBILE_APP_REDIRECT_URI: APP_REDIRECT }).MOBILE_APP_REDIRECT_URI)
      .toBe(APP_REDIRECT);
  });

  it.each([
    ["an https target, which a web page could receive", "https://penyerang.invalid/auth"],
    ["an http target", "http://localhost/auth"],
    ["javascript:", "javascript:alert(1)"],
    ["data:", "data:text/html,x"],
    ["Android's intent:, which can target any component", "intent://scan"],
    ["a bare scheme no app id could own", "hcis://auth"],
    ["a query of its own, which the code parameter would sit beside", "id.or.sq.hcis://auth?next=/x"],
    ["a fragment", "id.or.sq.hcis://auth#x"],
    ["credentials", "id.or.sq.hcis://user:pass@auth"],
    ["nonsense", "not a uri"],
  ])("refuses %s", (_label, value) => {
    expect(() => loadConfig({ ...base, MOBILE_APP_REDIRECT_URI: value })).toThrow();
  });
});

describe("the mobile routes stay shut until the app redirect is configured", () => {
  const config = {
    NODE_ENV: "test",
    HOST: "127.0.0.1",
    PORT: 3001,
    DATABASE_URL: "postgres://synthetic@127.0.0.1:1/unused",
    AUTH_MODE: "local",
    AUTH_ENCRYPTION_KEY: "11".repeat(32),
    AUTH_SESSION_TTL_HOURS: 8,
  } as ApiConfig;

  it.each([
    ["GET", "/auth/mobile/start"],
    ["POST", "/auth/mobile/exchange"],
  ])("answers 404 for %s %s", async (method, url) => {
    const app = await createApp(config, { query: async () => ({ rows: [] }) } as unknown as Pool);
    const response = await app.inject({
      method: method as "GET",
      url,
      payload: method === "POST" ? {} : undefined,
    });
    expect(response.statusCode).toBe(404);
    expect(response.json().code).toBe("MOBILE_LOGIN_DISABLED");
    await app.close();
  });
});

describe("the sign-in a native app starts", () => {
  const config: ApiConfig = {
    NODE_ENV: "test",
    HOST: "127.0.0.1",
    PORT: 3001,
    DATABASE_URL: "postgres://unused",
    AUTH_MODE: "oidc",
    AUTH_ENCRYPTION_KEY: "11".repeat(32),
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
    HCIS_GATE_COOKIE_NAME: "sq_gerbang",
  } as ApiConfig;

  const stateHash = (state: string) => createHash("sha256").update(state, "utf8").digest("hex");
  const stateCookie = (state: string) => `hcis_oidc_state_${stateHash(state).slice(0, 32)}=1`;
  const markerCookie = (state: string, value = CHALLENGE) =>
    `${mobileFlowCookieName(stateHash(state), false)}=${value}`;
  const setCookies = (value: string | string[] | undefined) => [value ?? []].flat();

  const SID = "sso-synthetic";
  const principal = {
    id: "synthetic-account",
    email: "staff@example.org",
    principalType: "EMPLOYEE" as const,
  };
  const success = {
    session: { principal, expiresAt: "2099-01-01T00:00:00Z" },
    setCookie: "hcis_session=opaque; HttpOnly",
    token: TOKEN,
    idToken: null,
    returnTo: null,
    // SQ-GATE: a successful callback always writes the shared marker; the account did not change.
    accountChanged: false,
    gateMarker: gateMarker(SID),
  };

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

  const start = (query: string, headers: Record<string, string> = {}) =>
    app.inject({ method: "GET", url: `/auth/mobile/start?${query}`, headers });

  const callback = (state: string, cookie: string) =>
    app.inject({ method: "GET", url: `/auth/callback?code=opaque&state=${state}`, headers: { cookie } });

  it("parks the app's challenge in the marker cookie and sends it to Akun SQ", async () => {
    const response = await start(`code_challenge=${CHALLENGE}&code_challenge_method=S256`);
    expect(response.statusCode).toBe(302);
    const state = new URL(String(response.headers.location)).searchParams.get("state")!;
    expect(setCookies(response.headers["set-cookie"])).toEqual([
      `hcis_oidc_state_${stateHash(state).slice(0, 32)}=1; Path=/; HttpOnly; SameSite=Lax; Max-Age=600`,
      `${mobileFlowCookieName(stateHash(state), false)}=${CHALLENGE}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600`,
    ]);
  });

  it.each([
    ["no challenge at all", "code_challenge_method=S256"],
    ["a plain challenge, which PKCE's weaker method allows", `code_challenge=${CHALLENGE}&code_challenge_method=plain`],
    ["a challenge of the wrong shape", "code_challenge=short&code_challenge_method=S256"],
    ["no method", `code_challenge=${CHALLENGE}`],
  ])("refuses a start with %s", async (_label, query) => {
    const response = await start(query);
    expect(response.statusCode).toBe(400);
    expect(response.json().code).toBe("MOBILE_CHALLENGE_REQUIRED");
  });

  it("refuses a start navigated to from another site, so no page can begin one unasked", async () => {
    const query = `code_challenge=${CHALLENGE}&code_challenge_method=S256`;
    for (const site of ["cross-site", "same-site", "same-origin"]) {
      const refused = await start(query, { "sec-fetch-site": site });
      expect(refused.statusCode).toBe(400);
      expect(refused.json().code).toBe("MOBILE_START_NOT_APP_INITIATED");
    }
    expect((await start(query, { "sec-fetch-site": "none" })).statusCode).toBe(302);
    // Deliberately fail-open: a client that sends no Fetch Metadata at all still gets through,
    // rather than locking out older browsers. PKCE, not this guard, is what carries the weight.
    expect((await start(query)).statusCode).toBe(302);
  });

  it("sends a failed app sign-in with a malformed marker to the web login page, not the app", async () => {
    vi.spyOn(OidcLoginService.prototype, "complete").mockRejectedValue(new Error("synthetic"));
    const response = await callback("state-1", `${stateCookie("state-1")}; ${markerCookie("state-1", "bogus")}`);
    expect(response.headers.location).toBe("/?authError=oidc_failed");
  });

  it("hands the browser a code instead of a session, and leaves it holding neither", async () => {
    vi.spyOn(OidcLoginService.prototype, "complete").mockResolvedValue(success);
    const response = await callback("state-1", `${stateCookie("state-1")}; ${markerCookie("state-1")}`);

    expect(response.statusCode).toBe(302);
    const target = new URL(String(response.headers.location));
    expect(target.protocol).toBe("id.or.sabilulquran.hcis:");
    expect(target.searchParams.get("code")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // The one thing that must never travel in a redirect.
    expect(String(response.headers.location)).not.toContain(TOKEN);

    const cookies = setCookies(response.headers["set-cookie"]);
    expect(cookies.some((cookie) => cookie.startsWith("hcis_session="))).toBe(false);
    expect(cookies).toEqual([
      `hcis_oidc_state_${stateHash("state-1").slice(0, 32)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
      `${mobileFlowCookieName(stateHash("state-1"), false)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
    ]);
  });

  it("sends a failed app sign-in back to the app, not to the web login page", async () => {
    vi.spyOn(OidcLoginService.prototype, "complete").mockRejectedValue(new Error("synthetic"));
    const response = await callback("state-1", `${stateCookie("state-1")}; ${markerCookie("state-1")}`);
    const target = new URL(String(response.headers.location));
    expect(target.protocol).toBe("id.or.sabilulquran.hcis:");
    expect(target.searchParams.get("error")).toBe("oidc_failed");
    expect(target.searchParams.has("code")).toBe(false);
  });

  it("clears a marker whose challenge is malformed, and falls back to the browser flow", async () => {
    vi.spyOn(OidcLoginService.prototype, "complete").mockResolvedValue(success);
    const response = await callback("state-1", `${stateCookie("state-1")}; ${markerCookie("state-1", "bogus")}`);
    expect(response.headers.location).toBe("/");
    expect(setCookies(response.headers["set-cookie"])).toContain(
      `${mobileFlowCookieName(stateHash("state-1"), false)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
    );
  });

  it("leaves a browser sign-in exactly as it was, plus the gate marker", async () => {
    vi.spyOn(OidcLoginService.prototype, "complete").mockResolvedValue(success);
    const response = await callback("state-1", stateCookie("state-1"));
    expect(response.headers.location).toBe("/");
    expect(setCookies(response.headers["set-cookie"])).toEqual([
      "hcis_session=opaque; HttpOnly",
      `sq_gerbang=${gateMarker(SID)}; Path=/; HttpOnly; SameSite=Lax`,
      // SQ-GATE §4.2.5: every successful callback arms the loop guard with the gate as it was
      // before the callback — here, a browser that carried no marker at all.
      `hcis_gerbang_cek=${encodeGateSnapshot([])}; Path=/; HttpOnly; SameSite=Lax; Max-Age=120`,
      "hcis_oidc_id_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
      `hcis_oidc_state_${stateHash("state-1").slice(0, 32)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
    ]);
  });

  describe("and the exchange that ends it", () => {
    const exchange = (payload: Record<string, unknown>) =>
      app.inject({ method: "POST", url: "/auth/mobile/exchange", payload });

    const codeFromCallback = async () => {
      vi.spyOn(OidcLoginService.prototype, "complete").mockResolvedValue(success);
      const response = await callback("state-1", `${stateCookie("state-1")}; ${markerCookie("state-1")}`);
      return new URL(String(response.headers.location)).searchParams.get("code")!;
    };

    it("gives the app its session token, once", async () => {
      vi.spyOn(AuthService.prototype, "getSession").mockResolvedValue({
        principal,
        expiresAt: "2099-01-01T00:00:00Z",
      } as never);
      vi.spyOn(AuthService.prototype, "getSessionAuthorization").mockResolvedValue({
        permissions: [],
      } as never);
      const code = await codeFromCallback();

      const first = await exchange({ code, code_verifier: VERIFIER });
      expect(first.statusCode).toBe(200);
      expect(first.json().token).toBe(TOKEN);
      expect(first.headers["cache-control"]).toBe("no-store");

      const replay = await exchange({ code, code_verifier: VERIFIER });
      expect(replay.statusCode).toBe(401);
    });

    it("refuses an app that holds the code but not the verifier", async () => {
      const code = await codeFromCallback();
      const response = await exchange({ code, code_verifier: "w".repeat(64) });
      expect(response.statusCode).toBe(401);
      expect(response.json().code).toBe("HANDOFF_INVALID");
    });

    it.each([
      ["an empty body", {}],
      ["a code that was never issued", { code: "made-up", code_verifier: VERIFIER }],
    ])("refuses %s", async (_label, payload) => {
      expect((await exchange(payload)).statusCode).toBe(401);
    });
  });
});
