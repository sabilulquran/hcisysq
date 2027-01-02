// The WhatsApp port HCIS hands messages to (Kirim SQ on SQ Hub, ADR-0011) and its retry schedule.
// Used by account activation (AUTH-003) and the reminder engine (NOTIF-003).

import { describe, expect, it, vi } from "vitest";

import { kirimSettings, loadConfig } from "../src/config/env.js";
import {
  ClientCredentialsTokenProvider,
  createWhatsAppSender,
  KirimWhatsAppSender,
  whatsappAllowlist,
  LogWhatsAppSender,
  maskWhatsAppNumber,
  normalizeWhatsAppNumber,
  retryDelayMs,
  WhatsAppRejectedError,
  WhatsAppRetryableError,
  type FetchLike,
} from "../src/modules/notifications/whatsapp.js";

const MINUTE = 60_000;

describe("WhatsApp port (Kirim SQ)", () => {
  it("retries after 1, 5 and 30 minutes, then gives up", () => {
    expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([MINUTE, 5 * MINUTE, 30 * MINUTE, null]);
  });

  it("normalizes Indonesian numbers and masks them for logs", () => {
    expect(normalizeWhatsAppNumber("0812-3456-7890")).toBe("+6281234567890");
    expect(normalizeWhatsAppNumber("+62 812 3456 7890")).toBe("+6281234567890");
    expect(normalizeWhatsAppNumber("021-555-1234")).toBeNull();
    expect(normalizeWhatsAppNumber(null)).toBeNull();
    expect(maskWhatsAppNumber("+6281234567890")).toBe("+62812•••••890");
  });

  it("log adapter makes no network call and reports a dry run", async () => {
    const fetchSpy = vi.fn<FetchLike>();
    const entries: unknown[] = [];
    const sender = createWhatsAppSender({ WHATSAPP_ADAPTER: "log", KIRIM_AUDIENCE: "sq-hub-kirim" } as never, {
      fetch: fetchSpy, log: (entry) => entries.push(entry),
    });
    expect(sender).toBeInstanceOf(LogWhatsAppSender);
    const result = await sender.send({
      device: "hcis", to: "+6281234567890", text: "rahasia", expiresAt: "2026-11-10T02:00:00Z", ref: "akt:m1:invited", idempotencyKey: "k1",
    });
    expect(result.dryRun).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(JSON.stringify(entries)).not.toContain("rahasia");
    expect(JSON.stringify(entries)).not.toContain("81234567890");
  });

  function kirim(responses: Array<() => Response | Promise<Response>>) {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith("/token")) return Response.json({ access_token: `t${calls.length}`, expires_in: 300 });
      const next = responses.shift();
      if (!next) throw new Error("unexpected call");
      return next();
    };
    const tokens = new ClientCredentialsTokenProvider(
      { tokenUrl: "https://sso.example/token", clientId: "hcis-kirim", clientSecret: "s", audience: "sq-hub-kirim" }, fetchImpl,
    );
    return { calls, sender: new KirimWhatsAppSender("http://127.0.0.1:3302/", tokens, fetchImpl) };
  }

  const message = {
    device: "hcis", to: "+6281234567890", text: "Halo", expiresAt: "2026-11-10T02:00:00.000Z",
    ref: "akt:m1:invited", idempotencyKey: "akt:m1:e1:invited:1",
  };

  it("kirim adapter posts the Kirim SQ contract with the idempotency key", async () => {
    const { calls, sender } = kirim([() => Response.json({ id: "msg-1", status: "antre" }, { status: 202 })]);
    await expect(sender.send(message)).resolves.toEqual({ id: "msg-1", dryRun: false });
    const post = calls.find((call) => call.url.endsWith("/internal/kirim/messages"))!;
    expect(post.url).toBe("http://127.0.0.1:3302/internal/kirim/messages");
    const headers = post.init.headers as Record<string, string>;
    expect(headers["idempotency-key"]).toBe("akt:m1:e1:invited:1");
    expect(headers.authorization).toMatch(/^Bearer t/);
    expect(JSON.parse(post.init.body as string)).toEqual({
      device: "hcis", jenis: "notifikasi", to: "+6281234567890", text: "Halo", prioritas: "normal",
      kedaluwarsa: "2026-11-10T02:00:00.000Z", ref: "akt:m1:invited",
    });
  });

  it("kirim adapter leaves the device out when none is configured, so Kirim SQ uses the HCIS card", async () => {
    const { calls, sender } = kirim([() => Response.json({ id: "msg-2", status: "antre" }, { status: 202 })]);
    await sender.send({ ...message, device: undefined });
    const post = calls.find((call) => call.url.endsWith("/internal/kirim/messages"))!;
    expect(JSON.parse(post.init.body as string)).not.toHaveProperty("device");
  });

  it("KIRIM-IMPL-003: the kirim adapter uses the SQ Hub machine client, issuer and origin HCIS already has", async () => {
    const base = { NODE_ENV: "test", DATABASE_URL: "postgres://x@127.0.0.1/db" };
    const hub = {
      OIDC_ISSUER: "https://login.example/realms/sq-staff/",
      SQ_HUB_APPLICATION_ACCESS_URL: "http://127.0.0.1:3302/internal/v1/application-access/check",
      SQ_HUB_MACHINE_CLIENT_ID: "hcis-api",
      SQ_HUB_MACHINE_CLIENT_SECRET: "machine-secret",
    };
    const config = loadConfig({ ...base, ...hub, WHATSAPP_ADAPTER: "kirim" });
    expect(kirimSettings(config)).toEqual({
      baseUrl: "http://127.0.0.1:3302",
      tokenUrl: "https://login.example/realms/sq-staff/protocol/openid-connect/token",
      clientId: "hcis-api",
      clientSecret: "machine-secret",
    });
    const calls: string[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push(url);
      if (url.endsWith("/token")) {
        expect(new URLSearchParams(init.body as string).get("client_id")).toBe("hcis-api");
        return Response.json({ access_token: "t", expires_in: 300 });
      }
      return Response.json({ id: "msg-3", status: "antre" }, { status: 202 });
    };
    await createWhatsAppSender(config, { fetch: fetchImpl }).send({ ...message, device: undefined });
    expect(calls).toEqual(["https://login.example/realms/sq-staff/protocol/openid-connect/token", "http://127.0.0.1:3302/internal/kirim/messages"]);
    // A half-set explicit client never silently falls back to the machine client.
    expect(() => loadConfig({ ...base, ...hub, WHATSAPP_ADAPTER: "kirim", KIRIM_CLIENT_ID: "lain" })).toThrow(/KIRIM_CLIENT_SECRET is required/);
    expect(() => loadConfig({ ...base, ...hub, WHATSAPP_ADAPTER: "kirim", KIRIM_CLIENT_SECRET: "lain" })).toThrow(/KIRIM_CLIENT_ID is required/);
  });

  it("real WhatsApp is limited to the allowlist until one switch lifts it", () => {
    const base = { NODE_ENV: "test", DATABASE_URL: "postgres://x@127.0.0.1/db" };
    const defaults = loadConfig(base);
    expect(defaults.WHATSAPP_RECIPIENT_MODE).toBe("allowlist");
    expect(whatsappAllowlist(defaults)).toEqual(new Set());
    const listed = loadConfig({ ...base, WHATSAPP_ALLOWLIST: "202001011990010001, 202001011990010002 ,202001011990010001" });
    expect(whatsappAllowlist(listed)).toEqual(new Set(["202001011990010001", "202001011990010002"]));
    expect(() => loadConfig({ ...base, WHATSAPP_ALLOWLIST: "+62 812 3456 7890" })).toThrow(/NIPs/);
    expect(whatsappAllowlist(loadConfig({ ...base, WHATSAPP_RECIPIENT_MODE: "all", WHATSAPP_ALLOWLIST: "202001011990010001" }))).toBeNull();
  });

  it("kirim adapter re-authenticates once on 401 and classifies failures", async () => {
    const reauth = kirim([
      () => new Response("", { status: 401 }),
      () => Response.json({ id: "msg-2" }, { status: 202 }),
    ]);
    await expect(reauth.sender.send(message)).resolves.toMatchObject({ id: "msg-2" });
    expect(reauth.calls.filter((call) => call.url.endsWith("/token"))).toHaveLength(2);

    await expect(kirim([() => new Response("", { status: 503 })]).sender.send(message)).rejects.toBeInstanceOf(WhatsAppRetryableError);
    await expect(kirim([() => Response.json({ error: { code: "invalid_request" } }, { status: 400 })]).sender.send(message))
      .rejects.toMatchObject({ code: "invalid_request" });
    await expect(kirim([() => { throw new TypeError("fetch failed"); }]).sender.send(message))
      .rejects.toBeInstanceOf(WhatsAppRetryableError);
    await expect(kirim([() => new Response("", { status: 422 })]).sender.send(message)).rejects.toBeInstanceOf(WhatsAppRejectedError);
  });

  it("refuses WHATSAPP_ADAPTER=kirim without credentials and defaults to log", () => {
    const base = { NODE_ENV: "test", DATABASE_URL: "postgres://x@127.0.0.1/db" };
    expect(loadConfig(base).WHATSAPP_ADAPTER).toBe("log");
    expect(loadConfig(base).KIRIM_DEVICE_HCIS).toBeUndefined();
    expect(() => loadConfig({ ...base, WHATSAPP_ADAPTER: "kirim" })).toThrow(/KIRIM_BASE_URL is required/);
    const full = loadConfig({
      ...base, WHATSAPP_ADAPTER: "kirim", KIRIM_BASE_URL: "http://127.0.0.1:3302", KIRIM_TOKEN_URL: "https://sso.example/token",
      KIRIM_CLIENT_ID: "hcis-kirim", KIRIM_CLIENT_SECRET: "s",
    });
    expect(createWhatsAppSender(full)).toBeInstanceOf(KirimWhatsAppSender);
  });
});
