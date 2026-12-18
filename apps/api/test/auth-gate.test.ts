import Fastify, { type FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import type { ApiConfig } from "../src/config/env.js";
import {
  GATE_CHANGED_CODE,
  GATE_NEEDS_CHECK_CODE,
  GateCookieWriter,
  gateMarker,
  encodeGateSnapshot,
  gateOutcome,
  readCookieValues,
  withGateContext,
} from "../src/modules/auth/gate.js";
import { OidcProvider } from "../src/modules/auth/oidc-provider.js";
import { OidcLoginService, OidcSilentLoginRequired } from "../src/modules/auth/oidc-service.js";
import type { SqHubApplicationAccessClient } from "../src/modules/auth/application-access.js";
import { registerAuthRoutes } from "../src/modules/auth/routes.js";
import { AuthService } from "../src/modules/auth/service.js";

/**
 * SQ-GATE — satu peramban, satu akun (SQ Hub HUB-IMPL-025, ADR-0019 rev 3).
 * Every numbered item of §6 of that specification is proved here.
 */

const ISSUER = "https://login.example.invalid/realms/sq-staff";
const KEY = "11".repeat(32);
const SESSION_TOKEN = "browser".padEnd(43, "B");

const config = {
  NODE_ENV: "test", HOST: "127.0.0.1", PORT: 3001, DATABASE_URL: "postgres://unused",
  AUTH_MODE: "oidc", AUTH_ENCRYPTION_KEY: KEY, AUTH_SESSION_TTL_HOURS: 8,
  OIDC_ISSUER: ISSUER, OIDC_CLIENT_ID: "hcis", OIDC_CLIENT_SECRET: "synthetic-secret",
  OIDC_REDIRECT_URI: "https://hcis.example.invalid/auth/callback",
  OIDC_POST_LOGOUT_REDIRECT_URI: "https://hcis.example.invalid/",
  SQ_HUB_APPLICATION_ACCESS_URL: "https://hub.example.invalid/internal/v1/application-access/check",
  SQ_HUB_MACHINE_CLIENT_ID: "machine", SQ_HUB_MACHINE_CLIENT_SECRET: "synthetic-secret",
} as ApiConfig;

// §6.1 — the marker is a contract between applications, so the vectors are reproduced exactly.
describe("§3 penanda gerbang", () => {
  it.each([
    ["f1a2b3c4-0000-4000-8000-000000000001", "mr-3rnlOjc8n0zXH"],
    ["3c4d5e6f-0000-4000-8000-000000000002", "p09GRkqM46mGl0nY"],
  ])("reproduces the published vector for %s", (sid, expected) => {
    expect(gateMarker(sid)).toBe(expected);
  });

  it("says nothing about who is signed in, and changes with every Akun SQ session", () => {
    const first = gateMarker("sso-1");
    expect(first).toHaveLength(16);
    expect(first).not.toBe(gateMarker("sso-2"));
    expect(first).not.toContain("sso-1");
  });
});

// §4.3 as a table, before any route is involved.
describe("§4.3 pemeriksaan tiap permintaan", () => {
  const marker = gateMarker("sso-1");

  const noGuard = (gate: string[]) => ({ gate, recheckOf: null });

  it("uses a session whose marker matches", () => {
    expect(gateOutcome(noGuard([marker]), "sso-1")).toEqual({ kind: "pass", recheckSuppressed: false });
  });

  it("refuses a session whose marker is another Akun SQ session", () => {
    expect(gateOutcome(noGuard([gateMarker("sso-2")]), "sso-1")).toEqual({ kind: "changed" });
  });

  it.each([
    ["no gate cookie at all", noGuard([]), "sso-1"],
    ["a session from before this release", noGuard([marker]), null],
  ])("asks for a check when there is nothing to compare: %s", (_label, cookies, sid) => {
    expect(gateOutcome(cookies, sid)).toEqual({ kind: "needs_check" });
  });

  /**
   * Any sibling subdomain may set `sq_gerbang=rubbish; Domain=sabilulquran.or.id; Path=/api`,
   * which the browser sends BEFORE the real `Path=/` cookie and which HCIS can never overwrite.
   * A reader that stopped at the first value would drag every member of staff through a full
   * OIDC round trip every 120 seconds, for ever.
   */
  it("finds the real marker among every sq_gerbang the browser sent", () => {
    expect(gateOutcome(noGuard(["rubbish-from-a-neighbour", marker]), "sso-1"))
      .toEqual({ kind: "pass", recheckSuppressed: false });
    expect(gateOutcome(noGuard([marker, "rubbish-from-a-neighbour"]), "sso-1"))
      .toEqual({ kind: "pass", recheckSuppressed: false });
  });

  // §6.8 — the loop guard, and only while the gate it was taken against has not moved.
  describe("the loop guard", () => {
    it("suppresses a forged constant marker, which is what it is for", () => {
      expect(gateOutcome({ gate: ["forged-marker"], recheckOf: encodeGateSnapshot(["forged-marker"]) }, "sso-1"))
        .toEqual({ kind: "pass", recheckSuppressed: true });
    });

    it("suppresses nothing once sq_gerbang has moved on", () => {
      // 10:00:00 sign in; 10:00:40 somebody else signs in elsewhere; 10:00:45 this tab asks.
      // The guard was taken against the old value, so it has no say and the session is revoked.
      expect(gateOutcome({ gate: [gateMarker("sso-of-account-b")], recheckOf: gateMarker("sso-1") }, "sso-1"))
        .toEqual({ kind: "changed" });
      // The same when the neighbour's rubbish is alongside: the set is not what was recorded.
      expect(gateOutcome({ gate: ["rubbish", gateMarker("sso-of-account-b")], recheckOf: encodeGateSnapshot(["rubbish"]) }, "sso-1"))
        .toEqual({ kind: "changed" });
    });

    it("never lets a session with no sid through, guard or no guard", () => {
      // HCIS cannot show this session belongs to this gate, so it is not used — and it cannot
      // loop, because one silent check always replaces it with a session that carries a sid.
      expect(gateOutcome({ gate: [], recheckOf: encodeGateSnapshot([]) }, null)).toEqual({ kind: "needs_check" });
      expect(gateOutcome({ gate: [marker], recheckOf: encodeGateSnapshot([marker]) }, null)).toEqual({ kind: "needs_check" });
    });

    it("records the absence of a marker as such, and honours that", () => {
      const none = encodeGateSnapshot([]);
      expect(gateOutcome({ gate: [], recheckOf: none }, "sso-1")).toEqual({ kind: "pass", recheckSuppressed: true });
      // …but a marker that has appeared since is not the absence that was recorded.
      expect(gateOutcome({ gate: [gateMarker("sso-2")], recheckOf: none }, "sso-1")).toEqual({ kind: "changed" });
    });

    it("reads the same gate the same way however the browser orders or repeats it", () => {
      // The send order of two cookies of one name is the browser's business, not ours, and a
      // sibling subdomain can plant a duplicate. Neither may look like a gate that has moved:
      // that would throw every member of staff into an OIDC round trip for nothing.
      const a = gateMarker("sso-a");
      const b = gateMarker("sso-b");
      expect(encodeGateSnapshot([a, b])).toBe(encodeGateSnapshot([b, a]));
      expect(encodeGateSnapshot([a, b, a])).toBe(encodeGateSnapshot([a, b]));
      expect(encodeGateSnapshot([a])).not.toBe(encodeGateSnapshot([a, b]));
      // Fixed width, so a subdomain planting many markers cannot grow the cookie without bound.
      expect(encodeGateSnapshot(Array.from({ length: 100 }, (_, i) => gateMarker(`sso-${i}`)))).toHaveLength(16);
      // And the guard still holds across a reordering of the very same gate.
      expect(gateOutcome({ gate: [b, a], recheckOf: encodeGateSnapshot([a, b]) }, "sso-x")).toEqual({
        kind: "pass",
        recheckSuppressed: true,
      });
    });
  });
});

describe("reading every value of a repeated cookie", () => {
  it("returns them in header order and skips the empty ones", () => {
    expect(readCookieValues("sq_gerbang=a; other=x; sq_gerbang=b", "sq_gerbang")).toEqual(["a", "b"]);
    expect(readCookieValues("sq_gerbang=; sq_gerbang=b", "sq_gerbang")).toEqual(["b"]);
    expect(readCookieValues("other=x", "sq_gerbang")).toEqual([]);
    expect(readCookieValues(undefined, "sq_gerbang")).toEqual([]);
  });
});

// §6.7 — the shape of the four cookies.
describe("§3 cookies", () => {
  it("writes no Max-Age on the shared marker, and pins it to the domain in production", () => {
    const cookie = new GateCookieWriter(true).gate("marker-1");
    expect(cookie).toBe("sq_gerbang=marker-1; Path=/; HttpOnly; SameSite=Lax; Domain=sabilulquran.or.id; Secure");
    expect(cookie).not.toContain("Max-Age");
  });

  it("drops Domain and Secure in development, so it is an ordinary host cookie", () => {
    expect(new GateCookieWriter(false).gate("marker-1"))
      .toBe("sq_gerbang=marker-1; Path=/; HttpOnly; SameSite=Lax");
  });

  it("gives the loop guard 120 seconds and the notice 60, and leaves the notice readable", () => {
    const writer = new GateCookieWriter(true);
    const marker1 = gateMarker("sso-1");
    expect(writer.recheck([marker1])).toBe(
      `hcis_gerbang_cek=${encodeGateSnapshot([marker1])}; Path=/; HttpOnly; SameSite=Lax; Max-Age=120; Secure`);
    // It carries a digest of what it saw, never a bare `1`: a guard that only meant "a check ran
    // recently" kept serving the old account for two minutes after the gate had already moved.
    expect(writer.recheck([])).toContain(`hcis_gerbang_cek=${encodeGateSnapshot([])};`);
    expect(writer.recheck(["a", "b"])).toContain(`hcis_gerbang_cek=${encodeGateSnapshot(["a", "b"])};`);
    // Whatever the gate held, the cookie is the same fixed width, so no neighbour can bloat it.
    expect(writer.recheck(["a", "b"]).split("=")[1].split(";")[0]).toHaveLength(16);
    // The page reads this one to show the notice, so it is deliberately not HttpOnly.
    expect(writer.accountNotice()).toBe("hcis_kabar_akun=1; Path=/; SameSite=Lax; Max-Age=60; Secure");
    expect(writer.accountNotice()).not.toContain("HttpOnly");
  });

  it("keeps the session cookie and the ID token cookie as browser-session cookies", () => {
    const auth = new AuthService({} as unknown as Pool, KEY, 8, true);
    expect(auth.buildOidcIdTokenCookie("a.b.c")).not.toContain("Max-Age");
    expect(auth.clearSessionCookie()).toContain("Max-Age=0");
  });
});

/** A pool that answers the session lookup for one browser session, and records revocations. */
function sessionPool(options: { sid: string | null; accountId?: string }) {
  const revoked: string[] = [];
  const audited: string[] = [];
  const query = vi.fn(async (sql: string, values?: unknown[]) => {
    if (sql.includes("FROM auth_sessions s") && sql.includes("JOIN accounts a") && sql.includes("SELECT")) {
      return {
        rows: [{
          sessionId: "session-1",
          accountId: options.accountId ?? "account-a",
          email: "staff@example.invalid",
          principalType: "EMPLOYEE",
          expiresAt: new Date(Date.now() + 3_600_000),
          oidcSid: options.sid,
        }],
        rowCount: 1,
      };
    }
    if (sql.includes("UPDATE auth_sessions s") && sql.includes("SET revoked_at")) {
      revoked.push(String(values?.[0]));
      return { rows: [{ accountId: "account-a", email: "staff@example.invalid" }], rowCount: 1 };
    }
    if (sql.includes("INSERT INTO auth_audit_events")) {
      audited.push(String(values?.[2]));
      return { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  return { pool: { query } as unknown as Pool, revoked, audited, query };
}

// §6.2 — the three outcomes, through the API as a whole.
describe("§6.2 a browser session against the gate", () => {
  let app: FastifyInstance;
  afterEach(() => app?.close());

  const call = (cookie: string) =>
    app.inject({ method: "GET", url: "/auth/me", headers: { cookie } });

  it("serves a session whose marker matches", async () => {
    const { pool, revoked } = sessionPool({ sid: "sso-1" });
    app = await createApp(config, pool);
    const response = await call(`hcis_session=${SESSION_TOKEN}; sq_gerbang=${gateMarker("sso-1")}`);
    expect(response.statusCode).toBe(200);
    expect(revoked).toEqual([]);
  });

  it("revokes the row and answers GERBANG_BERUBAH when the gate holds another session", async () => {
    const { pool, revoked, audited } = sessionPool({ sid: "sso-1" });
    app = await createApp(config, pool);
    const response = await call(`hcis_session=${SESSION_TOKEN}; sq_gerbang=${gateMarker("sso-2")}`);
    expect(response.statusCode).toBe(401);
    expect(response.json().code).toBe(GATE_CHANGED_CODE);
    expect(revoked).toHaveLength(1);
    expect(audited).toContain("auth.gate.session_revoked");
  });

  it("answers GERBANG_PERLU_DIPERIKSA without revoking when there is no marker", async () => {
    const { pool, revoked } = sessionPool({ sid: "sso-1" });
    app = await createApp(config, pool);
    const response = await call(`hcis_session=${SESSION_TOKEN}`);
    expect(response.statusCode).toBe(401);
    expect(response.json().code).toBe(GATE_NEEDS_CHECK_CODE);
    expect(revoked).toEqual([]);
  });

  it("asks for a check, and does not revoke, a session from before this release", async () => {
    const { pool, revoked } = sessionPool({ sid: null });
    app = await createApp(config, pool);
    const response = await call(`hcis_session=${SESSION_TOKEN}; sq_gerbang=${gateMarker("sso-1")}`);
    expect(response.statusCode).toBe(401);
    expect(response.json().code).toBe(GATE_NEEDS_CHECK_CODE);
    expect(revoked).toEqual([]);
  });

  // §6.8 again, this time end to end: a forged marker that has not changed since the round trip
  // is suppressed, because that is the loop the guard exists to break.
  it("serves the request after a silent check when the forged marker has not moved", async () => {
    const { pool } = sessionPool({ sid: "sso-1" });
    app = await createApp(config, pool);
    const response = await call(
      `hcis_session=${SESSION_TOKEN}; sq_gerbang=forged-marker`
      + `; hcis_gerbang_cek=${encodeGateSnapshot(["forged-marker"])}`,
    );
    expect(response.statusCode).toBe(200);
  });

  /**
   * §6.3, the owner's case. An HCIS session belongs to account A while the gate already holds
   * account B. HCIS must never answer 200 as A.
   *
   * The guard cookie is deliberately LEFT IN PLACE here, and it is a real one: the browser was
   * signed in at 10:00:00, so it is holding a guard taken against account A's own marker. If
   * the guard were merely "a check ran in the last 120 seconds", this request at 10:00:45 would
   * be answered 200 as account A — which is exactly the bug the owner reported. It is honoured
   * only while `sq_gerbang` is still what it was, and it is not.
   */
  it("never answers 200 as the old account while the gate holds another", async () => {
    const { pool } = sessionPool({ sid: "sso-of-account-a", accountId: "account-a" });
    app = await createApp(config, pool);
    const response = await call(
      `hcis_session=${SESSION_TOKEN}; sq_gerbang=${gateMarker("sso-of-account-b")}`
      + `; hcis_gerbang_cek=${encodeGateSnapshot([gateMarker("sso-of-account-a")])}`,
    );
    expect(response.statusCode).toBe(401);
    expect(response.json().code).toBe(GATE_CHANGED_CODE);
    expect(JSON.stringify(response.json())).not.toContain("account-a");
  });

  /** The same, without the guard cookie, so neither half can hide a failure in the other. */
  it("never answers 200 as the old account when no check has run at all", async () => {
    const { pool } = sessionPool({ sid: "sso-of-account-a", accountId: "account-a" });
    app = await createApp(config, pool);
    const response = await call(
      `hcis_session=${SESSION_TOKEN}; sq_gerbang=${gateMarker("sso-of-account-b")}`,
    );
    expect(response.statusCode).toBe(401);
    expect(JSON.stringify(response.json())).not.toContain("account-a");
  });

  /**
   * MOBILE-001/002: the native app presents the same token in `Authorization: Bearer`. It has no
   * browser, therefore no shared cookie, and must not be measured against one.
   */
  it("leaves a bearer session alone, marker or no marker", async () => {
    const { pool, revoked } = sessionPool({ sid: null });
    app = await createApp(config, pool);
    const response = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { authorization: `Bearer ${SESSION_TOKEN}` },
    });
    expect(response.statusCode).toBe(200);
    expect(revoked).toEqual([]);
  });

  /** A background job or CLI resolves a session with no request behind it at all. */
  it("leaves a session resolved outside any request alone", async () => {
    const { pool } = sessionPool({ sid: null });
    const auth = new AuthService(pool, KEY, 8, true);
    await expect(auth.getSession(SESSION_TOKEN)).resolves.not.toBeNull();
  });

  /**
   * The regression guard of §6.3 must be able to fail. With the gate context absent — which is
   * what switching the check off looks like from inside getSession — the very same session is
   * served as account A, which is the failure this release exists to prevent.
   */
  it("would serve the old account if the gate check were not applied", async () => {
    const { pool } = sessionPool({ sid: "sso-of-account-a", accountId: "account-a" });
    const auth = new AuthService(pool, KEY, 8, true);
    const served = await withGateContext(
      {
        cookies: { gate: [gateMarker("sso-of-account-b")], recheckOf: null },
        // No browser session token: the gate check has nothing to act on, as if it were off.
        browserSessionToken: null,
        ipAddress: null,
        userAgent: null,
      },
      () => auth.getSession(SESSION_TOKEN),
    );
    expect(served?.principal.id).toBe("account-a");
  });
});

// §4.1, §4.2 — the start route and the callback.
describe("§4.1 rute mulai dan §4.2 callback", () => {
  let app: FastifyInstance;
  afterEach(() => app?.close());

  async function startApp(complete?: OidcLoginService["complete"]) {
    const { pool } = sessionPool({ sid: "sso-1" });
    app = Fastify({ logger: false });
    if (complete) vi.spyOn(OidcLoginService.prototype, "complete").mockImplementation(complete);
    vi.spyOn(OidcLoginService.prototype, "begin").mockImplementation(async function begin(
      this: OidcLoginService,
      _returnTo,
      options,
    ) {
      return {
        url: new URL(`https://login.example.invalid/authorize?prompt=${options?.silent ? "none" : "login"}`),
        stateHash: "a".repeat(64),
      };
    });
    await registerAuthRoutes(app, pool, config);
    return app;
  }

  afterEach(() => vi.restoreAllMocks());

  it("asks Akun SQ with prompt=none and arms the loop guard when periksa=1", async () => {
    await startApp();
    const response = await app.inject({
      method: "GET",
      url: "/auth/oidc/start?periksa=1&returnTo=/app/leave",
      headers: { cookie: "sq_gerbang=rubbish-from-a-neighbour; sq_gerbang=seen-now" },
    });
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toContain("prompt=none");
    // The guard records every sq_gerbang it saw, so it stops honouring itself the moment any of
    // them changes. A bare `1` here would keep serving the old account for two minutes.
    expect([response.headers["set-cookie"] ?? []].flat().join("\n"))
      .toContain(`hcis_gerbang_cek=${encodeGateSnapshot(["rubbish-from-a-neighbour", "seen-now"])};`);
  });

  /**
   * An ordinary start stays interactive. It arms the loop guard all the same: §4.4 sends
   * GERBANG_BERUBAH here, and a forged host cookie that shadows the real domain cookie would
   * otherwise bounce the browser between HCIS and Akun SQ for ever.
   */
  it("leaves an ordinary start interactive, and still arms the loop guard", async () => {
    await startApp();
    const response = await app.inject({ method: "GET", url: "/auth/oidc/start?returnTo=/app/leave" });
    expect(response.headers.location).not.toContain("prompt=none");
    // Nothing seen is recorded as such, and honoured only while nothing is still what there is.
    expect([response.headers["set-cookie"] ?? []].flat().join("\n"))
      .toContain(`hcis_gerbang_cek=${encodeGateSnapshot([])};`);
  });

  // §6.5
  it("revokes the local session and starts an ordinary sign-in after login_required", async () => {
    await startApp(async () => {
      throw new OidcSilentLoginRequired("/app/leave");
    });
    const response = await app.inject({
      method: "GET",
      url: "/auth/callback?error=login_required&state=state-1",
      headers: { cookie: `hcis_session=${SESSION_TOKEN}` },
    });
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe("/api/auth/oidc/start?returnTo=%2Fapp%2Fleave");
    const cookies = [response.headers["set-cookie"] ?? []].flat().join("\n");
    expect(cookies).toContain("hcis_session=; Path=/");
    expect(cookies).toContain("sq_gerbang=; Path=/");
  });

  // §6.3, second half: after the silent check the session is the new account's, with the notice.
  it("writes the marker, and the notice only when the account really changed", async () => {
    const result = {
      session: { principal: { id: "account-b", email: "b@example.invalid", principalType: "EMPLOYEE" as const }, expiresAt: "2099-01-01T00:00:00Z" },
      setCookie: "hcis_session=new; Path=/; HttpOnly; SameSite=Lax",
      token: "new",
      idToken: null,
      returnTo: "/app",
      accountChanged: true,
      gateMarker: gateMarker("sso-of-account-b"),
    };
    await startApp(async () => result);
    const response = await app.inject({
      method: "GET",
      url: "/auth/callback?code=x&state=state-1",
      headers: { cookie: `hcis_session=${SESSION_TOKEN}` },
    });
    const cookies = [response.headers["set-cookie"] ?? []].flat().join("\n");
    expect(cookies).toContain(`sq_gerbang=${gateMarker("sso-of-account-b")}`);
    expect(cookies).toContain("hcis_kabar_akun=1");

    await app.close();
    await startApp(async () => ({ ...result, accountChanged: false }));
    const same = await app.inject({ method: "GET", url: "/auth/callback?code=x&state=state-1" });
    expect([same.headers["set-cookie"] ?? []].flat().join("\n")).not.toContain("hcis_kabar_akun");
  });
});

// §6.4 — an ID token with no `sid` is refused, and no session is created.
describe("§4.2.2 callback tanpa klaim sid", () => {
  it("refuses with OIDC_SID_MISSING and creates nothing", async () => {
    const created: string[] = [];
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("DELETE FROM auth_oidc_transactions")) {
        return { rows: [{ codeVerifier: "v", nonce: "n", returnTo: null, silent: false }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO auth_sessions")) created.push("session");
      return { rows: [], rowCount: 0 };
    });
    const pool = { query } as unknown as Pool;
    const service = new OidcLoginService(
      pool,
      { completeAuthorization: vi.fn(async () => ({ issuer: ISSUER, subject: "opaque" })) } as unknown as OidcProvider,
      { isAllowed: vi.fn(async () => true) } as unknown as SqHubApplicationAccessClient,
      new AuthService(pool, KEY, 8, true),
    );

    await expect(
      service.complete(
        new URL("https://hcis.example.invalid/auth/callback?code=x&state=state-1"),
        { ipAddress: null, userAgent: null },
        () => true,
      ),
    ).rejects.toMatchObject({ code: "OIDC_SID_MISSING" });
    expect(created).toEqual([]);
    const reasons = query.mock.calls
      .filter(([sql]) => String(sql).includes("INSERT INTO auth_audit_events"))
      .map(([, params]) => (params as unknown[])[6]);
    expect(reasons).toContain("SID_MISSING");
  });
});
