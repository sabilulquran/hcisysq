import { createHash } from "node:crypto";

import type { Pool } from "pg";
import { describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import { gateMarker } from "../src/modules/auth/gate.js";
import type { ApiConfig } from "../src/config/env.js";
import {
  authorizationHeaderCount,
  cookieHeaderWithBearerSession,
  readBearerSessionToken,
} from "../src/modules/auth/bearer-session.js";

// MOBILE-001 §2A.2: the native app presents the HCIS session token in Authorization: Bearer.
const TOKEN = "mobile".padEnd(43, "A");
const BROWSER_TOKEN = "browser".padEnd(43, "B");
const BROWSER_SID = "sso-browser";

function carrier(authorization?: string, cookie?: unknown) {
  return { headers: { ...(authorization === undefined ? {} : { authorization }), ...(cookie === undefined ? {} : { cookie }) } };
}

describe("readBearerSessionToken", () => {
  it.each([
    ["lower-case scheme", `bearer ${TOKEN}`],
    ["extra spacing", `Bearer   ${TOKEN}  `],
    ["tab separator", `Bearer\t${TOKEN}`],
  ])("accepts %s", (_label, header) => {
    expect(readBearerSessionToken(carrier(header))).toBe(TOKEN);
  });

  it.each([
    ["no header", undefined],
    ["another scheme", `Basic ${TOKEN}`],
    ["empty token", "Bearer "],
    ["token too short", "Bearer abc"],
    ["one character short", `Bearer ${"a".repeat(42)}`],
    ["one character long", `Bearer ${"a".repeat(44)}`],
    ["cookie injection", `Bearer ${TOKEN};admin=1`],
    ["whitespace injection", `Bearer ${TOKEN} x=1`],
    ["a machine JWT, which is not a session token", "Bearer aaa.bbb.ccc"],
    ["several credentials", `Bearer ${TOKEN}, Basic abc`],
  ])("rejects %s", (_label, header) => {
    expect(readBearerSessionToken(carrier(header))).toBeNull();
  });

  it("refuses a request that carries Authorization twice", () => {
    const request = {
      headers: { authorization: `Bearer ${TOKEN}` },
      raw: { rawHeaders: ["Host", "hcis.invalid", "Authorization", `Bearer ${TOKEN}`, "authorization", "Bearer other"] },
    };
    expect(authorizationHeaderCount(request)).toBe(2);
    expect(readBearerSessionToken(request)).toBeNull();
    expect(cookieHeaderWithBearerSession(request, false)).toBeUndefined();
  });
});

describe("cookieHeaderWithBearerSession", () => {
  it("presents the bearer session as the session cookie", () => {
    expect(cookieHeaderWithBearerSession(carrier(`Bearer ${TOKEN}`), false)).toBe(`hcis_session=${TOKEN}`);
  });

  it("keeps the other cookies of the request", () => {
    expect(cookieHeaderWithBearerSession(carrier(`Bearer ${TOKEN}`, "theme=dark"), false)).toBe(
      `theme=dark; hcis_session=${TOKEN}`,
    );
  });

  it("never displaces the person signed in to the browser", () => {
    expect(cookieHeaderWithBearerSession(carrier(`Bearer ${TOKEN}`, `hcis_session=${BROWSER_TOKEN}`), false)).toBeUndefined();
  });

  it("drops a cleared session cookie that would otherwise hide the bearer", () => {
    expect(cookieHeaderWithBearerSession(carrier(`Bearer ${TOKEN}`, "hcis_session=; theme=dark"), false)).toBe(
      `theme=dark; hcis_session=${TOKEN}`,
    );
    expect(cookieHeaderWithBearerSession(carrier(`Bearer ${TOKEN}`, "hcis_session="), false)).toBe(`hcis_session=${TOKEN}`);
  });

  it("leaves a request with no usable bearer untouched", () => {
    expect(cookieHeaderWithBearerSession(carrier(undefined, "theme=dark"), false)).toBeUndefined();
    expect(cookieHeaderWithBearerSession(carrier(), false)).toBeUndefined();
    expect(cookieHeaderWithBearerSession(carrier(`Bearer ${TOKEN};hcis_session=forged`), false)).toBeUndefined();
  });

  it("leaves a cookie header of an unexpected type alone", () => {
    expect(cookieHeaderWithBearerSession(carrier(`Bearer ${TOKEN}`, ["theme=dark"]), false)).toBeUndefined();
  });
});

describe("the API accepts a bearer session end to end", () => {
  const config = {
    NODE_ENV: "test",
    HOST: "127.0.0.1",
    PORT: 3001,
    DATABASE_URL: "postgres://synthetic@127.0.0.1:1/unused",
    AUTH_MODE: "local",
    AUTH_ENCRYPTION_KEY: "11".repeat(32),
    AUTH_SESSION_TTL_HOURS: 8,
  } as ApiConfig;

  const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

  /** Answers the session lookup for the two known tokens, and records what gets revoked. */
  function poolForSessions(): { pool: Pool; revoked: string[] } {
    const accounts = new Map([
      [hashOf(TOKEN), "account-mobile"],
      [hashOf(BROWSER_TOKEN), "account-browser"],
    ]);
    const revoked: string[] = [];
    const pool = {
      query: async (text: string, values?: unknown[]) => {
        const hash = typeof values?.[0] === "string" ? values[0] : "";
        if (text.includes("FROM auth_sessions") && accounts.has(hash)) {
          return {
            rows: [
              {
                sessionId: `session-${accounts.get(hash)}`,
                accountId: accounts.get(hash),
                email: "pegawai@example.invalid",
                principalType: "EMPLOYEE",
                expiresAt: new Date(Date.now() + 3_600_000),
                // SQ-GATE: the browser session is bound to an Akun SQ session; the app's is not.
                oidcSid: accounts.get(hash) === "account-browser" ? BROWSER_SID : null,
              },
            ],
          };
        }
        if (text.includes("UPDATE auth_sessions") && accounts.has(hash)) {
          revoked.push(hash);
          return { rows: [{ accountId: accounts.get(hash), email: "pegawai@example.invalid" }] };
        }
        return { rows: [] };
      },
    } as unknown as Pool;
    return { pool, revoked };
  }

  it("resolves /auth/me from the Authorization header alone", async () => {
    const app = await createApp(config, poolForSessions().pool);
    const response = await app.inject({ method: "GET", url: "/auth/me", headers: { authorization: `Bearer ${TOKEN}` } });
    expect(response.statusCode).toBe(200);
    expect(response.json().principal).toMatchObject({ id: "account-mobile", principalType: "EMPLOYEE" });
    await app.close();
  });

  it("still answers 401 for an unknown bearer token", async () => {
    const app = await createApp(config, poolForSessions().pool);
    const response = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { authorization: `Bearer ${"z".repeat(43)}` },
    });
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("answers as the browser session when a request carries both", async () => {
    const app = await createApp(config, poolForSessions().pool);
    const response = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: {
        authorization: `Bearer ${TOKEN}`,
        cookie: `hcis_session=${BROWSER_TOKEN}; sq_gerbang=${gateMarker(BROWSER_SID)}`,
      },
    });
    expect(response.json().principal).toMatchObject({ id: "account-browser" });
    await app.close();
  });

  it("resolves the bearer when the client still holds a cleared session cookie", async () => {
    const app = await createApp(config, poolForSessions().pool);
    const response = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { authorization: `Bearer ${TOKEN}`, cookie: "hcis_session=; theme=dark" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().principal).toMatchObject({ id: "account-mobile" });
    await app.close();
  });

  it("lets a bearer client mutate: SEC-06 never sees a cross-site browser request", async () => {
    const app = await createApp(config, poolForSessions().pool);
    const response = await app.inject({
      method: "POST",
      url: "/auth/logout",
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(response.statusCode).not.toBe(403);
    await app.close();
  });

  // The bearer header is CSRF-safe only because no browser can set it cross-site. This fails the
  // day a CORS plugin allows the Authorization header or credentials, which would undo SEC-06.
  it("grants no cross-site preflight for the Authorization header", async () => {
    const app = await createApp(config, poolForSessions().pool);
    const preflight = await app.inject({
      method: "OPTIONS",
      url: "/auth/me",
      headers: {
        origin: "https://penyerang.invalid",
        "access-control-request-method": "GET",
        "access-control-request-headers": "authorization",
      },
    });
    expect(preflight.headers["access-control-allow-origin"]).toBeUndefined();
    expect(preflight.headers["access-control-allow-headers"]).toBeUndefined();
    expect(preflight.headers["access-control-allow-credentials"]).toBeUndefined();
    await app.close();
  });

  it("signs both sessions out when a request carries both", async () => {
    const { pool, revoked } = poolForSessions();
    const app = await createApp(config, pool);
    await app.inject({
      method: "POST",
      url: "/auth/logout",
      headers: { authorization: `Bearer ${TOKEN}`, cookie: `hcis_session=${BROWSER_TOKEN}` },
    });
    expect(revoked).toEqual([hashOf(BROWSER_TOKEN), hashOf(TOKEN)]);
    await app.close();
  });
});
