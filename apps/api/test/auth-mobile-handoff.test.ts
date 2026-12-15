import type { Pool } from "pg";
import { describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import { loadConfig, type ApiConfig } from "../src/config/env.js";
import { MobileHandoffStore, mobileFlowCookieName } from "../src/modules/auth/mobile-handoff.js";
import { AuthService } from "../src/modules/auth/service.js";

// MOBILE-002: sign-in finishes in the system browser, which hands the app a one-time code.
const EXPIRES_AT = new Date(Date.now() + 8 * 3_600_000).toISOString();
const TOKEN = "mobile".padEnd(43, "A");

describe("MobileHandoffStore", () => {
  it("trades a freshly minted code for the session it was minted for", () => {
    const store = new MobileHandoffStore();
    const code = store.issue(TOKEN, EXPIRES_AT);
    expect(code).not.toContain(TOKEN);
    expect(store.redeem(code)).toEqual({ token: TOKEN, expiresAt: EXPIRES_AT });
  });

  it("spends a code once: a redirect URL in history is worth nothing twice", () => {
    const store = new MobileHandoffStore();
    const code = store.issue(TOKEN, EXPIRES_AT);
    expect(store.redeem(code)).not.toBeNull();
    expect(store.redeem(code)).toBeNull();
  });

  it("lets a code die after two minutes", () => {
    let now = 1_000_000;
    const store = new MobileHandoffStore(() => now);
    const early = store.issue(TOKEN, EXPIRES_AT);
    now += 119_000;
    expect(store.redeem(early)).not.toBeNull();
    const late = store.issue(TOKEN, EXPIRES_AT);
    now += 121_000;
    expect(store.redeem(late)).toBeNull();
  });

  it.each([
    ["nothing", undefined],
    ["a number", 42],
    ["an empty string", ""],
    ["an unknown code", "not-a-code"],
    ["an absurdly long value", "a".repeat(513)],
  ])("refuses %s", (_label, code) => {
    const store = new MobileHandoffStore();
    store.issue(TOKEN, EXPIRES_AT);
    expect(store.redeem(code)).toBeNull();
  });

  it("drops the oldest pending handoff rather than growing without bound", () => {
    let now = 1_000;
    const store = new MobileHandoffStore(() => now);
    const first = store.issue(TOKEN, EXPIRES_AT);
    for (let index = 0; index < 256; index += 1) {
      now += 1;
      store.issue(`other${index}`.padEnd(43, "x"), EXPIRES_AT);
    }
    expect(store.redeem(first)).toBeNull();
  });
});

describe("the marker cookie that tells the callback the app started this sign-in", () => {
  const stateHash = "ab".repeat(32);

  it("uses the __Host- prefix whenever cookies are Secure", () => {
    expect(mobileFlowCookieName(stateHash, true)).toBe(`__Host-hcis_oidc_mobile_${"ab".repeat(16)}`);
    expect(mobileFlowCookieName(stateHash, false)).toBe(`hcis_oidc_mobile_${"ab".repeat(16)}`);
  });

  it("is bound to one sign-in, so it cannot be replayed into another", () => {
    const auth = new AuthService({} as Pool, "11".repeat(32), 8, false);
    const header = auth.buildMobileFlowCookie(stateHash, 600);
    expect(auth.hasMobileFlowCookie(header, stateHash)).toBe(true);
    expect(auth.hasMobileFlowCookie(header, "cd".repeat(32))).toBe(false);
    expect(auth.hasMobileFlowCookie(auth.clearMobileFlowCookie(stateHash), stateHash)).toBe(false);
  });
});

describe("MOBILE_APP_REDIRECT_URI", () => {
  const base = { DATABASE_URL: "postgres://unused", AUTH_ENCRYPTION_KEY: "11".repeat(32) };

  it("accepts a private app scheme", () => {
    expect(loadConfig({ ...base, MOBILE_APP_REDIRECT_URI: "id.or.sabilulquran.hcis://auth" }).MOBILE_APP_REDIRECT_URI)
      .toBe("id.or.sabilulquran.hcis://auth");
  });

  it.each([
    ["an https target, which a web page could receive", "https://penyerang.invalid/auth"],
    ["an http target", "http://localhost/auth"],
    ["a query of its own, which the code parameter would sit beside", "hcis://auth?next=/x"],
    ["a fragment", "hcis://auth#x"],
    ["credentials", "hcis://user:pass@auth"],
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
    const response = await app.inject({ method: method as "GET", url, payload: method === "POST" ? {} : undefined });
    expect(response.statusCode).toBe(404);
    expect(response.json().code).toBe("MOBILE_LOGIN_DISABLED");
    await app.close();
  });
});
