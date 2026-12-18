import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
    clientCredentialsGrant: vi.fn(async () => ({ access_token: "synthetic-machine-token" })),
  };
});

import * as oidc from "openid-client";

import { ApplicationAccessError, SqHubApplicationAccessClient } from "../src/modules/auth/application-access.js";

const ACCESS_CHECK_URL = "https://hub.example.test/internal/v1/application-access/check";

describe("SQ Hub application access check", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends only issuer and subject, never the held ID token", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ allowed: true, applicationKey: "hcis", decision: "active_grant" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = new SqHubApplicationAccessClient(
      ISSUER,
      "hcis-api",
      "synthetic-machine-secret",
      ACCESS_CHECK_URL,
    );
    const allowed = await client.isAllowed({
      issuer: ISSUER,
      subject: "synthetic-subject",
      idToken: "synthetic.id.token",
    });

    expect(allowed).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(ACCESS_CHECK_URL);
    expect(JSON.parse(init.body as string)).toEqual({
      identity: { issuer: ISSUER, subject: "synthetic-subject" },
      applicationKey: "hcis",
    });
    expect(init.body as string).not.toContain("synthetic.id.token");
  });
});

/**
 * Titipan owner: the machine token is cached, and a refused request must not throw it away.
 *
 * 401 means the credential itself is no longer accepted, so the next call mints a fresh one.
 * 403 means it was read and understood and this client simply may not ask: a new token would be
 * identical and refused the same way, so dropping the cache would turn one misconfiguration on
 * SQ Hub into a token request per sign-in, against the Keycloak every application depends on.
 */
describe("the machine token of the SQ Hub client", () => {
  beforeEach(() => {
    vi.mocked(oidc.clientCredentialsGrant).mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function clientAnswering(status: number) {
    const body = status === 200
      ? JSON.stringify({ allowed: true, applicationKey: "hcis", decision: "active_grant" })
      : JSON.stringify({ error: "refused" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(body, {
      status,
      headers: { "Content-Type": "application/json" },
    })));
    return new SqHubApplicationAccessClient(ISSUER, "hcis-api", "synthetic-machine-secret", ACCESS_CHECK_URL);
  }

  const identity = { issuer: ISSUER, subject: "synthetic-subject" };
  const grants = () => vi.mocked(oidc.clientCredentialsGrant).mock.calls.length;

  it("asks Keycloak once and reuses the token for the next check", async () => {
    const client = clientAnswering(200);
    expect(await client.isAllowed(identity)).toBe(true);
    expect(await client.isAllowed(identity)).toBe(true);
    expect(grants()).toBe(1);
  });

  it("keeps the token when SQ Hub answers 403", async () => {
    const client = clientAnswering(403);
    await expect(client.isAllowed(identity)).rejects.toBeInstanceOf(ApplicationAccessError);
    await expect(client.isAllowed(identity)).rejects.toBeInstanceOf(ApplicationAccessError);
    expect(grants()).toBe(1);
  });

  it("drops the token when SQ Hub answers 401", async () => {
    const client = clientAnswering(401);
    await expect(client.isAllowed(identity)).rejects.toBeInstanceOf(ApplicationAccessError);
    await expect(client.isAllowed(identity)).rejects.toBeInstanceOf(ApplicationAccessError);
    expect(grants()).toBe(2);
  });

  it("follows the same rule on the launcher read", async () => {
    const forbidden = clientAnswering(403);
    await expect(forbidden.listLauncherApplications(identity)).rejects.toBeInstanceOf(ApplicationAccessError);
    await expect(forbidden.listLauncherApplications(identity)).rejects.toBeInstanceOf(ApplicationAccessError);
    expect(grants()).toBe(1);

    vi.mocked(oidc.clientCredentialsGrant).mockClear();
    const rejected = clientAnswering(401);
    await expect(rejected.listLauncherApplications(identity)).rejects.toBeInstanceOf(ApplicationAccessError);
    await expect(rejected.listLauncherApplications(identity)).rejects.toBeInstanceOf(ApplicationAccessError);
    expect(grants()).toBe(2);
  });
});
