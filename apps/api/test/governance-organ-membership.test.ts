import { afterEach, describe, expect, it, vi } from "vitest";

// ORG-010 amendment 2026-12-24 (DRAFT), ORG-010-Q: the SQ Hub organ-membership client.
const ISSUER = "https://login.example.test/realms/sq-staff";

vi.mock("openid-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("openid-client")>();
  return {
    ...actual,
    discovery: vi.fn(
      async () =>
        new actual.Configuration(
          { issuer: ISSUER, token_endpoint: `${ISSUER}/protocol/openid-connect/token` },
          "hcis-api",
          "synthetic-machine-secret",
        ),
    ),
    clientCredentialsGrant: vi.fn(async () => ({ access_token: "synthetic-machine-token", expires_in: 300 })),
  };
});

import * as oidc from "openid-client";

import {
  ApplicationAccessError,
  deriveOrganMembershipUrl,
  SqHubApplicationAccessClient,
} from "../src/modules/auth/application-access.js";

const ACCESS_CHECK_URL = "https://hub.example.test/internal/v1/application-access/check";
const MEMBERSHIP_URL = "https://hub.example.test/internal/v1/organ-membership/check";
const IDENTITY = { issuer: ISSUER, subject: "synthetic-subject" };

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const client = () => new SqHubApplicationAccessClient(ISSUER, "hcis-api", "synthetic-machine-secret", ACCESS_CHECK_URL);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(oidc.clientCredentialsGrant).mockClear();
});

describe("ORG-010-Q organ-membership URL", () => {
  it("sits next to the configured access check on SQ Hub", () => {
    expect(deriveOrganMembershipUrl(ACCESS_CHECK_URL)).toBe(MEMBERSHIP_URL);
    expect(deriveOrganMembershipUrl("http://127.0.0.1:3100/internal/v1/application-access/check?x=1")).toBe(
      "http://127.0.0.1:3100/internal/v1/organ-membership/check",
    );
  });

  it("refuses to guess for an unexpected path", () => {
    expect(deriveOrganMembershipUrl("https://hub.example.test/access")).toBeNull();
    expect(deriveOrganMembershipUrl("not a url")).toBeNull();
  });
});

describe("ORG-010-Q SQ Hub organ-membership client", () => {
  it.each([
    [{ member: true, organ: "pembina" }],
    [{ member: true, organ: "pengurus" }],
    [{ member: true, organ: "pengawas" }],
    [{ member: false, organ: null }],
  ])("posts only issuer and subject with the shared machine token and returns %j", async (answer) => {
    const fetchMock = vi.fn(async () => jsonResponse(answer));
    vi.stubGlobal("fetch", fetchMock);
    const hub = client();

    expect(await hub.checkOrganMembership({ ...IDENTITY, idToken: "synthetic.id.token" } as never)).toEqual(answer);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(MEMBERSHIP_URL);
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer synthetic-machine-token");
    expect(JSON.parse(init.body as string)).toEqual({ identity: IDENTITY });
    expect(init.body as string).not.toContain("synthetic.id.token");
  });

  it("shares one machine token with the access check", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url === MEMBERSHIP_URL
      ? jsonResponse({ member: false, organ: null })
      : jsonResponse({ allowed: true, applicationKey: "hcis", decision: "active_grant" })));
    const hub = client();
    await hub.isAllowed(IDENTITY);
    await hub.checkOrganMembership(IDENTITY);
    expect(oidc.clientCredentialsGrant).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an HTTP error", () => jsonResponse({ code: "FORBIDDEN_CLIENT" }, 403)],
    ["a missing route", () => jsonResponse({ code: "NOT_FOUND" }, 404)],
    ["a non-JSON body", () => new Response("<html>", { status: 200 })],
    ["member as a string", () => jsonResponse({ member: "true", organ: "pengurus" })],
    ["a member without an organ", () => jsonResponse({ member: true, organ: null })],
    ["a non-member with an organ", () => jsonResponse({ member: false, organ: "pembina" })],
    ["an unknown organ", () => jsonResponse({ member: true, organ: "dewan" })],
    ["an extra field", () => jsonResponse({ member: true, organ: "pembina", grantedBy: "x" })],
    ["a missing field", () => jsonResponse({ member: false })],
  ])("treats %s as unavailable (ApplicationAccessError), never as membership", async (_label, respond) => {
    vi.stubGlobal("fetch", vi.fn(async () => respond()));
    await expect(client().checkOrganMembership(IDENTITY)).rejects.toBeInstanceOf(ApplicationAccessError);
  });

  it("treats a network failure as unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    await expect(client().checkOrganMembership(IDENTITY)).rejects.toBeInstanceOf(ApplicationAccessError);
  });

  it("does not call SQ Hub when no membership URL can be derived", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const hub = new SqHubApplicationAccessClient(ISSUER, "hcis-api", "secret", "https://hub.example.test/access", null);
    await expect(hub.checkOrganMembership(IDENTITY)).rejects.toBeInstanceOf(ApplicationAccessError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("ORG-010-Q access decision code (revision 2026-12-24, DRAFT)", () => {
  it.each(["active_grant", "NO_GRANT", "GRANT_REVOKED", "APPLICATION_INACTIVE", "UNKNOWN_APPLICATION"] as const)(
    "returns SQ Hub's decision %s with the answer, from the same request isAllowed makes",
    async (decision) => {
      const allowed = decision === "active_grant";
      const fetchMock = vi.fn(async () => jsonResponse({ allowed, applicationKey: "hcis", decision }));
      vi.stubGlobal("fetch", fetchMock);
      await expect(client().checkAccess(IDENTITY)).resolves.toEqual({ allowed, decision });
      await expect(client().isAllowed({ ...IDENTITY } as Parameters<SqHubApplicationAccessClient["isAllowed"]>[0])).resolves.toBe(allowed);
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe(ACCESS_CHECK_URL);
      expect(JSON.parse(String(init.body))).toEqual({ identity: IDENTITY, applicationKey: "hcis" });
    },
  );

  it("never reads an unknown decision code as an answer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ allowed: false, applicationKey: "hcis", decision: "SOMETHING_NEW" })));
    await expect(client().checkAccess(IDENTITY)).rejects.toBeInstanceOf(ApplicationAccessError);
  });
});
