import { createHash } from "node:crypto";

import type { Pool } from "pg";
import { describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import type { ApiConfig } from "../src/config/env.js";
import { cookieHeaderWithBearerSession, readBearerSessionToken } from "../src/modules/auth/bearer-session.js";

// MOBILE-001 §2A.2: the native app presents the HCIS session token in Authorization: Bearer.
const TOKEN = "Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFiY2RlZmdoaQ";

describe("readBearerSessionToken", () => {
  it.each([
    ["lower-case scheme", `bearer ${TOKEN}`, TOKEN],
    ["extra spacing", `Bearer   ${TOKEN}  `, TOKEN],
    ["tab separator", `Bearer\t${TOKEN}`, TOKEN],
  ])("accepts %s", (_label, header, expected) => {
    expect(readBearerSessionToken({ authorization: header })).toBe(expected);
  });

  it.each([
    ["no header", undefined],
    ["another scheme", `Basic ${TOKEN}`],
    ["empty token", "Bearer "],
    ["token too short", "Bearer abc"],
    ["cookie injection", `Bearer ${TOKEN};admin=1`],
    ["whitespace injection", `Bearer ${TOKEN} x=1`],
    ["a machine JWT, which is not a session token", "Bearer aaa.bbb.ccc"],
    ["several credentials", `Bearer ${TOKEN}, Basic abc`],
  ])("rejects %s", (_label, header) => {
    expect(readBearerSessionToken(header === undefined ? {} : { authorization: header })).toBeNull();
  });

  it("rejects a header sent more than once", () => {
    expect(readBearerSessionToken({ authorization: [`Bearer ${TOKEN}`, "Bearer other"] })).toBeNull();
  });
});

describe("cookieHeaderWithBearerSession", () => {
  it("presents the bearer session as the session cookie", () => {
    expect(cookieHeaderWithBearerSession({ authorization: `Bearer ${TOKEN}` })).toBe(`hcis_session=${TOKEN}`);
  });

  it("keeps the other cookies of the request", () => {
    expect(cookieHeaderWithBearerSession({ authorization: `Bearer ${TOKEN}`, cookie: "theme=dark" })).toBe(
      `theme=dark; hcis_session=${TOKEN}`,
    );
  });

  it("never displaces the person signed in to the browser", () => {
    const headers = { authorization: `Bearer ${TOKEN}`, cookie: "hcis_session=browser-one" };
    expect(cookieHeaderWithBearerSession(headers)).toBe("hcis_session=browser-one");
  });

  it("leaves a request with no bearer untouched", () => {
    expect(cookieHeaderWithBearerSession({ cookie: "theme=dark" })).toBe("theme=dark");
    expect(cookieHeaderWithBearerSession({})).toBeUndefined();
  });

  it("ignores a malformed bearer rather than forging cookies", () => {
    expect(cookieHeaderWithBearerSession({ authorization: `Bearer ${TOKEN};hcis_session=forged` })).toBeUndefined();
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

  /** Answers the session lookup for TOKEN only, and nothing else, so /auth/me needs no database. */
  function poolForSession(): Pool {
    const hash = createHash("sha256").update(TOKEN).digest("hex");
    return {
      query: async (text: string, values?: unknown[]) => {
        if (text.includes("FROM auth_sessions") && values?.[0] === hash) {
          return {
            rows: [
              {
                sessionId: "session-1",
                accountId: "account-1",
                email: "pegawai@example.invalid",
                principalType: "EMPLOYEE",
                expiresAt: new Date(Date.now() + 3_600_000),
              },
            ],
          };
        }
        return { rows: [] };
      },
    } as unknown as Pool;
  }

  it("resolves /auth/me from the Authorization header alone", async () => {
    const app = await createApp(config, poolForSession());
    const response = await app.inject({ method: "GET", url: "/auth/me", headers: { authorization: `Bearer ${TOKEN}` } });
    expect(response.statusCode).toBe(200);
    expect(response.json().principal).toMatchObject({ id: "account-1", principalType: "EMPLOYEE" });
    await app.close();
  });

  it("still answers 401 for an unknown bearer token", async () => {
    const app = await createApp(config, poolForSession());
    const response = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { authorization: `Bearer ${"a".repeat(43)}` },
    });
    expect(response.statusCode).toBe(401);
    await app.close();
  });
});
