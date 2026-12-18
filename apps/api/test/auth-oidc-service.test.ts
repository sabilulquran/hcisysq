import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import {
  ApplicationAccessError,
  SqHubApplicationAccessClient,
} from "../src/modules/auth/application-access.js";
import { OidcProvider } from "../src/modules/auth/oidc-provider.js";
import { OidcLoginService } from "../src/modules/auth/oidc-service.js";
import { AuthService } from "../src/modules/auth/service.js";

const context = { ipAddress: "127.0.0.1", userAgent: "vitest" };
const mappedAccount = {
  id: "00000000-0000-4000-8000-000000000021",
  email: "staff@example.org",
  principalType: "EMPLOYEE" as const,
  status: "active" as const,
};

function buildHarness(options?: {
  identity?: { issuer: string; subject: string; sid?: string };
  accountRows?: Array<typeof mappedAccount>;
  allowed?: boolean;
  accessError?: boolean;
  transactionReturnTo?: string | null;
  transactionMissing?: boolean;
  providerRejects?: boolean;
}) {
  // SQ-GATE: every genuine Keycloak ID token carries `sid`, and the callback refuses one without.
  const identity = { sid: "sso-1", ...(options?.identity ?? {
    issuer: "https://login-staging.sabilulquran.or.id/realms/sq-staff-staging",
    subject: "opaque-subject-1",
  }) };
  const accountRows = options?.accountRows ?? [mappedAccount];
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("DELETE FROM auth_oidc_transactions")) {
      if (options?.transactionMissing) return { rows: [], rowCount: 0 };
      return {
        rows: [{ codeVerifier: "verifier", nonce: "nonce", returnTo: options?.transactionReturnTo ?? null }],
        rowCount: 1,
      };
    }
    if (sql.includes("FROM accounts") && sql.includes("identity_issuer")) {
      return { rows: accountRows, rowCount: accountRows.length };
    }
    return { rows: [], rowCount: 1 };
  });
  const provider = {
    completeAuthorization: vi.fn(async () => {
      if (options?.providerRejects) throw new Error("token verification failed");
      return identity;
    }),
  } as unknown as OidcProvider;
  const applicationAccess = {
    isAllowed: vi.fn(async () => {
      if (options?.accessError) throw new ApplicationAccessError("unavailable");
      return options?.allowed ?? true;
    }),
  } as unknown as SqHubApplicationAccessClient;
  const auth = {
    createSessionForAccountId: vi.fn(async (accountId: string) => ({
      session: {
        principal: {
          id: accountId,
          email: mappedAccount.email,
          principalType: "EMPLOYEE" as const,
        },
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
      setCookie: "hcis_session=opaque; HttpOnly",
    })),
  } as unknown as AuthService;
  const service = new OidcLoginService(
    { query } as unknown as Pool,
    provider,
    applicationAccess,
    auth,
  );

  return { service, query, provider, applicationAccess, auth, identity };
}

// The browser presented the per-state cookie set by /auth/oidc/start (SEC-05).
const bound = () => true;

/** AUTH-012 Rev 2: the reason codes written with `auth.oidc.callback.invalid`. */
function refusalReasons(query: ReturnType<typeof vi.fn>): unknown[] {
  return query.mock.calls
    .filter(([sql, params]) =>
      String(sql).includes("INSERT INTO auth_audit_events")
      && Array.isArray(params)
      && params[2] === "auth.oidc.callback.invalid")
    .map(([, params]) => (params as unknown[])[6]);
}

const callback = () =>
  new URL(
    "https://hcis-staging.sabilulquran.or.id/auth/callback?code=opaque&state=state-1",
  );

describe("OidcLoginService", () => {
  it("maps exact issuer + sub and preserves the original accounts.id", async () => {
    const { service, query, auth, identity } = buildHarness();
    const result = await service.complete(callback(), context, bound);

    const mappingCall = query.mock.calls.find(([sql]) => String(sql).includes("identity_issuer"));
    expect(mappingCall?.[1]).toEqual([identity.issuer, identity.subject]);
    expect(auth.createSessionForAccountId).toHaveBeenCalledWith(
      mappedAccount.id,
      context,
      "auth.oidc.login.succeeded",
      "sso-1",
      null,
    );
    expect(result.session.principal.id).toBe(mappedAccount.id);
    expect(result.idToken).toBeNull();
  });

  it("returns the ID token so logout can send it as id_token_hint", async () => {
    const { service } = buildHarness({
      identity: {
        issuer: "https://login-staging.sabilulquran.or.id/realms/sq-staff-staging",
        subject: "opaque-subject-1",
        idToken: "header.payload.signature",
      } as { issuer: string; subject: string },
    });
    const result = await service.complete(callback(), context, bound);
    expect(result.idToken).toBe("header.payload.signature");
  });

  it("returns the returnTo stored with the consumed transaction", async () => {
    const { service } = buildHarness({ transactionReturnTo: "/app/leave" });
    expect((await service.complete(callback(), context, bound)).returnTo).toBe("/app/leave");
  });

  it("re-validates the stored returnTo instead of trusting the row", async () => {
    const { service } = buildHarness({ transactionReturnTo: "//evil.example" });
    expect((await service.complete(callback(), context, bound)).returnTo).toBeNull();
  });

  it.each([
    [
      "wrong issuer with the same subject",
      { issuer: "https://wrong.example/realm", subject: "opaque-subject-1" },
    ],
    [
      "same issuer with the wrong subject",
      {
        issuer: "https://login-staging.sabilulquran.or.id/realms/sq-staff-staging",
        subject: "wrong-subject",
      },
    ],
    [
      "unknown subject",
      {
        issuer: "https://login-staging.sabilulquran.or.id/realms/sq-staff-staging",
        subject: "unknown",
      },
    ],
  ])("denies %s instead of joining by email or NIP", async (_label, identity) => {
    const { service, auth } = buildHarness({ identity, accountRows: [] });
    await expect(service.complete(callback(), context, bound)).rejects.toMatchObject({
      code: "OIDC_ACCOUNT_NOT_MAPPED",
      statusCode: 403,
    });
    expect(auth.createSessionForAccountId).not.toHaveBeenCalled();
  });

  it("denies a suspended HCIS-local account before Application Access", async () => {
    const { service, applicationAccess, auth } = buildHarness({
      accountRows: [{ ...mappedAccount, status: "suspended" as const }],
    });
    await expect(service.complete(callback(), context, bound)).rejects.toMatchObject({
      code: "ACCOUNT_INACTIVE",
      statusCode: 403,
    });
    expect(applicationAccess.isAllowed).not.toHaveBeenCalled();
    expect(auth.createSessionForAccountId).not.toHaveBeenCalled();
  });

  it("denies a new session when HCIS Application Access is absent or revoked", async () => {
    const { service, auth } = buildHarness({ allowed: false });
    await expect(service.complete(callback(), context, bound)).rejects.toMatchObject({
      code: "HCIS_ACCESS_DENIED",
      statusCode: 403,
    });
    expect(auth.createSessionForAccountId).not.toHaveBeenCalled();
  });

  it("fails closed when the Application Access machine call cannot be verified", async () => {
    const { service, auth } = buildHarness({ accessError: true });
    await expect(service.complete(callback(), context, bound)).rejects.toMatchObject({
      code: "APPLICATION_ACCESS_UNAVAILABLE",
      statusCode: 503,
    });
    expect(auth.createSessionForAccountId).not.toHaveBeenCalled();
  });

  it("denies a callback without state before OIDC validation", async () => {
    const { service, provider } = buildHarness();
    await expect(
      service.complete(
        new URL("https://hcis-staging.sabilulquran.or.id/auth/callback?code=opaque"),
        context,
        bound,
      ),
    ).rejects.toMatchObject({ code: "OIDC_CALLBACK_INVALID", statusCode: 401 });
    expect(provider.completeAuthorization).not.toHaveBeenCalled();
  });

  it("rejects a callback this browser did not start and leaves the transaction unused (SEC-05)", async () => {
    const { service, query, provider } = buildHarness();
    const seen: string[] = [];
    await expect(service.complete(callback(), context, (stateHash) => {
      seen.push(stateHash);
      return false;
    })).rejects.toMatchObject({ code: "OIDC_CALLBACK_UNBOUND", statusCode: 401 });
    expect(seen).toEqual([service.hashState("state-1")]);
    expect(query.mock.calls.some(([sql]) => String(sql).includes("DELETE FROM auth_oidc_transactions"))).toBe(false);
    expect(provider.completeAuthorization).not.toHaveBeenCalled();
  });
  it("records why a callback was refused, without any request value (AUTH-012 Rev 2)", async () => {
    const missingState = buildHarness();
    await expect(missingState.service.complete(
      new URL("https://hcis-staging.sabilulquran.or.id/auth/callback?code=opaque"),
      context,
      bound,
    )).rejects.toMatchObject({ code: "OIDC_CALLBACK_INVALID" });
    expect(refusalReasons(missingState.query)).toEqual(["MISSING_STATE"]);

    const unbound = buildHarness();
    await expect(unbound.service.complete(callback(), context, () => false))
      .rejects.toMatchObject({ code: "OIDC_CALLBACK_UNBOUND" });
    expect(refusalReasons(unbound.query)).toEqual(["UNBOUND_BROWSER"]);

    const providerRejects = buildHarness({ providerRejects: true });
    await expect(providerRejects.service.complete(callback(), context, bound))
      .rejects.toMatchObject({ code: "OIDC_CALLBACK_INVALID", statusCode: 401 });
    expect(refusalReasons(providerRejects.query)).toEqual(["PROVIDER_REJECTED"]);
  });

  it("refuses an expired or already used transaction before OIDC validation", async () => {
    // The Akun SQ sign-in page outlives the 10-minute transaction: Keycloak accepts the
    // sign-in, but the row is gone by the time the callback arrives.
    const { service, query, provider, auth } = buildHarness({ transactionMissing: true });
    await expect(service.complete(callback(), context, bound))
      .rejects.toMatchObject({ code: "OIDC_CALLBACK_INVALID", statusCode: 401 });
    expect(provider.completeAuthorization).not.toHaveBeenCalled();
    expect(auth.createSessionForAccountId).not.toHaveBeenCalled();
    expect(refusalReasons(query)).toEqual(["TRANSACTION_NOT_FOUND"]);
  });

  it("writes no callback refusal on a successful sign-in", async () => {
    const { service, query } = buildHarness();
    await service.complete(callback(), context, bound);
    expect(refusalReasons(query)).toEqual([]);
  });
});
