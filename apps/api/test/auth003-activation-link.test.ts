import type { Pool } from "pg";
import { describe, expect, it } from "vitest";

import {
  ActivationLinkService,
  activationLinkMessage,
} from "../src/modules/auth/activation-link.js";
import {
  StaffActivationRejectedError,
  StaffActivationUnavailableError,
  type StaffActivationLinkMaker,
} from "../src/modules/auth/sq-hub-staff-activation.js";
import type { AuthPrincipal } from "../src/modules/auth/service.js";

// AUTH-003-WA. Synthetic accounts and numbers only.

const ACTOR = { id: "11111111-1111-4111-8111-111111111111" } as AuthPrincipal;
const ACCOUNT_ID = "22222222-2222-4222-8222-222222222222";

function account(overrides: Record<string, unknown> = {}) {
  return {
    id: ACCOUNT_ID,
    principalType: "EMPLOYEE",
    status: "invited",
    identitySubject: "33333333-3333-4333-8333-333333333333",
    employeeId: "44444444-4444-4444-8444-444444444444",
    employeeNumber: "2019070101",
    fullName: "Pegawai Contoh",
    phone: "0812-3456-7890",
    employeeStatus: "active",
    ...overrides,
  };
}

function fixture(options: {
  row?: Record<string, unknown> | null;
  hub?: Partial<StaffActivationLinkMaker>;
  withoutHub?: boolean;
} = {}) {
  const audited: Array<{ action: string; payload: Record<string, unknown> }> = [];
  const pool = {
    query: async (text: string, values: unknown[]) => {
      if (text.includes("FROM accounts a")) {
        const row = options.row === undefined ? account() : options.row;
        return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
      }
      if (text.includes("access_audit_events")) {
        audited.push({
          action: "account.activation.link.issued",
          payload: JSON.parse(String(values[3])) as Record<string, unknown>,
        });
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`unexpected query: ${text.slice(0, 40)}`);
    },
  } as unknown as Pool;

  const hub: StaffActivationLinkMaker = {
    requestLink: async () => ({
      url: "https://hub.sabilulquran.or.id/aktivasi#t=rahasia-token-yang-panjang-sekali",
      expiresAt: new Date(Date.now() + 12 * 3600_000).toISOString(),
      expiresInHours: 12,
    }),
    contactStatus: async () => [],
    ...options.hub,
  };

  const service = new ActivationLinkService(
    pool,
    options.withoutHub ? null : hub,
    "https://hcis.sabilulquran.or.id",
  );
  return { service, audited };
}

describe("AUTH-003-WA membuat tautan aktivasi", () => {
  it("meminta tautan ke Akun SQ dan menyiapkan pesan untuk disalin HC", async () => {
    const { service } = fixture();
    const result = await service.create(ACCOUNT_ID, ACTOR);

    expect(result.url).toContain("/aktivasi#t=");
    expect(result.expiresInHours).toBe(12);
    // The hours in the message come from the same value as the link's, never typed by hand.
    expect(result.message).toContain("berlaku 12 jam");
    expect(result.message).toContain(result.url);
    expect(result.message).toContain("2019070101");
    expect(result.maskedPhone).not.toContain("3456");
  });

  it("tidak pernah menuliskan tautannya ke audit", async () => {
    const { service, audited } = fixture();
    const result = await service.create(ACCOUNT_ID, ACTOR);
    expect(audited).toHaveLength(1);
    expect(audited[0]?.action).toBe("account.activation.link.issued");
    expect(JSON.stringify(audited[0]?.payload)).not.toContain("rahasia");
    expect(JSON.stringify(audited[0]?.payload)).not.toContain(result.url);
    expect(JSON.stringify(audited[0]?.payload)).not.toContain("81234567890");
  });

  it("menolak akun yang Akun SQ-nya belum disiapkan", async () => {
    const { service } = fixture({ row: account({ identitySubject: null }) });
    await expect(service.create(ACCOUNT_ID, ACTOR)).rejects.toMatchObject({
      code: "AKUN_SQ_NOT_PREPARED",
      statusCode: 409,
    });
  });

  it("menolak akun tanpa nomor WhatsApp, karena tautan ini hanya boleh ke nomor pegawai sendiri", async () => {
    const { service } = fixture({ row: account({ phone: null }) });
    await expect(service.create(ACCOUNT_ID, ACTOR)).rejects.toMatchObject({
      code: "EMPLOYEE_PHONE_MISSING",
    });
  });

  it("menolak akun bukan pegawai, akun yang sudah aktif, dan pegawai yang tidak aktif", async () => {
    for (const [row, code] of [
      [account({ principalType: "FOUNDATION_BOARD" }), "ACTIVATION_LINK_EMPLOYEE_ONLY"],
      [account({ status: "active" }), "ACCOUNT_NOT_INVITED"],
      [account({ employeeStatus: "resigned" }), "EMPLOYEE_NOT_ACTIVE"],
      [account({ employeeNumber: null }), "EMPLOYEE_NUMBER_MISSING"],
    ] as const) {
      const { service } = fixture({ row: row as Record<string, unknown> });
      await expect(service.create(ACCOUNT_ID, ACTOR)).rejects.toMatchObject({ code });
    }
  });

  it("menolak akun yang tidak ada", async () => {
    const { service } = fixture({ row: null });
    await expect(service.create(ACCOUNT_ID, ACTOR)).rejects.toMatchObject({
      code: "ACCOUNT_NOT_FOUND",
      statusCode: 404,
    });
  });

  it("menerjemahkan penolakan Akun SQ menjadi kalimat yang bisa ditindaklanjuti HC", async () => {
    const { service } = fixture({
      hub: {
        requestLink: async () => {
          throw new StaffActivationRejectedError(409, "PASSWORD_ALREADY_SET");
        },
      },
    });
    await expect(service.create(ACCOUNT_ID, ACTOR)).rejects.toMatchObject({
      code: "PASSWORD_ALREADY_SET",
      statusCode: 409,
    });
  });

  it("mengatakan Akun SQ sedang tidak terjangkau, bukan menyalahkan datanya", async () => {
    const { service } = fixture({
      hub: {
        requestLink: async () => {
          throw new StaffActivationUnavailableError("network");
        },
      },
    });
    await expect(service.create(ACCOUNT_ID, ACTOR)).rejects.toMatchObject({
      code: "SQ_HUB_UNAVAILABLE",
      statusCode: 503,
    });
  });

  it("menolak ketika HCIS belum tersambung ke Akun SQ", async () => {
    const { service } = fixture({ withoutHub: true });
    await expect(service.create(ACCOUNT_ID, ACTOR)).rejects.toMatchObject({
      code: "ACTIVATION_LINK_UNCONFIGURED",
      statusCode: 503,
    });
  });

  it("pesannya memperingatkan agar tautan tidak diteruskan", () => {
    const message = activationLinkMessage({
      fullName: "Pegawai Contoh",
      employeeNumber: "2019070101",
      url: "https://hub.sabilulquran.or.id/aktivasi#t=abc",
      expiresInHours: 12,
      origin: null,
    });
    expect(message).toContain("Jangan diteruskan");
    expect(message).toContain("satu kali");
  });
});
