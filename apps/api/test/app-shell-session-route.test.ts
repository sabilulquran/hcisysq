import type { Pool } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import type { ApiConfig } from "../src/config/env.js";
import { gateMarker } from "../src/modules/auth/gate.js";

/**
 * Titipan owner (SQ-Hub PR #339, docs/design/sq-core-app-shell.md "Wajib untuk aplikasi baru"):
 * a refusal screen must name the account it refuses, so every application serves one route that
 * reads the session cookie alone and answers `{ displayName, username }`.
 *
 * It names a person, so what it must NOT answer matters as much as what it does: no NIP, no NIK,
 * no e-mail address.
 */

const SESSION_TOKEN = "browser".padEnd(43, "B");
const SID = "sso-1";

const config = {
  NODE_ENV: "test", HOST: "127.0.0.1", PORT: 3001, DATABASE_URL: "postgres://unused",
  // oidc, because the gate only exists where Akun SQ does, and this route must obey it.
  AUTH_MODE: "oidc", AUTH_ENCRYPTION_KEY: "11".repeat(32), AUTH_SESSION_TTL_HOURS: 8,
  HCIS_GATE_COOKIE_NAME: "sq_gerbang",
  OIDC_ISSUER: "https://login.example.invalid/realms/sq-staff", OIDC_CLIENT_ID: "hcis",
  OIDC_CLIENT_SECRET: "synthetic-secret",
  OIDC_REDIRECT_URI: "https://hcis.example.invalid/auth/callback",
  OIDC_POST_LOGOUT_REDIRECT_URI: "https://hcis.example.invalid/",
  SQ_HUB_APPLICATION_ACCESS_URL: "https://hub.example.invalid/internal/v1/application-access/check",
  SQ_HUB_MACHINE_CLIENT_ID: "machine", SQ_HUB_MACHINE_CLIENT_SECRET: "synthetic-secret",
} as ApiConfig;

function pool(options: { session: boolean; fullName?: string | null; username?: string | null }) {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("full_name") && sql.includes("oidc_username")) {
      return options.session
        ? {
          rows: [{
            fullName: options.fullName ?? null,
            email: "staf.sintetis@example.invalid",
            username: options.username ?? null,
          }],
          rowCount: 1,
        }
        : { rows: [], rowCount: 0 };
    }
    if (sql.includes("FROM auth_sessions s") && sql.includes("SELECT")) {
      return options.session
        ? {
          rows: [{
            sessionId: "session-1",
            accountId: "account-1",
            email: "staf.sintetis@example.invalid",
            principalType: "EMPLOYEE",
            expiresAt: new Date(Date.now() + 3_600_000),
            oidcSid: SID,
          }],
          rowCount: 1,
        }
        : { rows: [], rowCount: 0 };
    }
    return { rows: [], rowCount: 0 };
  });
  return { query } as unknown as Pool;
}

describe("GET /auth/sesi", () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  afterEach(() => app?.close());

  const cookie = `hcis_session=${SESSION_TOKEN}; sq_gerbang=${gateMarker(SID)}`;

  it("answers the display name and the Akun SQ username, and nothing else", async () => {
    app = await createApp(config, pool({ session: true, fullName: "Nama Sintetis", username: "nama.sintetis" }));
    const response = await app.inject({ method: "GET", url: "/auth/sesi", headers: { cookie } });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      displayName: "Nama Sintetis", username: "nama.sintetis", directoryName: "Nama Sintetis",
    });
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("carries no e-mail, NIP or NIK", async () => {
    app = await createApp(config, pool({ session: true, fullName: "Nama Sintetis", username: "nama.sintetis" }));
    const body = (await app.inject({ method: "GET", url: "/auth/sesi", headers: { cookie } })).body;
    expect(body).not.toContain("@");
    expect(body.toLowerCase()).not.toContain("nip");
    expect(body.toLowerCase()).not.toContain("nik");
  });

  it("answers the username as null for a session that predates the column", async () => {
    app = await createApp(config, pool({ session: true, fullName: "Nama Sintetis" }));
    expect((await app.inject({ method: "GET", url: "/auth/sesi", headers: { cookie } })).json())
      .toEqual({ displayName: "Nama Sintetis", username: null, directoryName: "Nama Sintetis" });
  });

  it("answers 401 without a session", async () => {
    app = await createApp(config, pool({ session: false }));
    expect((await app.inject({ method: "GET", url: "/auth/sesi" })).statusCode).toBe(401);
  });

  it("follows the gate like every other route, so it never names a replaced account", async () => {
    app = await createApp(config, pool({ session: true, fullName: "Nama Sintetis" }));
    const response = await app.inject({
      method: "GET",
      url: "/auth/sesi",
      headers: { cookie: `hcis_session=${SESSION_TOKEN}; sq_gerbang=${gateMarker("sso-another")}` },
    });
    expect(response.statusCode).toBe(401);
    expect(response.json().code).toBe("GERBANG_BERUBAH");
  });
});
