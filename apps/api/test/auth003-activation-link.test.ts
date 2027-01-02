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
import {
  WhatsAppRejectedError,
  WhatsAppRetryableError,
  type WhatsAppMessage,
  type WhatsAppSender,
} from "../src/modules/notifications/whatsapp.js";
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

/** Kirim tiruan: mencatat yang diserahkan kepadanya, dan boleh disuruh gagal. */
function pengirim(mode: "ok" | "dry" | "rejected" | "unavailable" = "ok") {
  const dikirim: WhatsAppMessage[] = [];
  const sender: WhatsAppSender = {
    name: "kirim",
    async send(message) {
      dikirim.push(message);
      if (mode === "rejected") throw new WhatsAppRejectedError("invalid_number");
      if (mode === "unavailable") throw new WhatsAppRetryableError("timeout");
      return { id: "kirim_1", dryRun: mode === "dry" };
    },
  };
  return { sender, dikirim };
}

function fixture(options: {
  row?: Record<string, unknown> | null;
  hub?: Partial<StaffActivationLinkMaker>;
  withoutHub?: boolean;
  wa?: "ok" | "dry" | "rejected" | "unavailable" | "none";
  allowlist?: ReadonlySet<string> | null;
  auditUpdateGagal?: boolean;
  pengirimSendiri?: WhatsAppSender;
} = {}) {
  const audited: Array<{ action: string; payload: Record<string, unknown> }> = [];
  const pool = {
    query: async (text: string, values: unknown[]) => {
      if (text.includes("FROM accounts a")) {
        const row = options.row === undefined ? account() : options.row;
        return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
      }
      if (text.includes("INSERT INTO access_audit_events")) {
        audited.push({
          action: "account.activation.link.issued",
          payload: JSON.parse(String(values[3])) as Record<string, unknown>,
        });
        return { rows: [], rowCount: 1 };
      }
      if (text.includes("UPDATE access_audit_events")) {
        if (options.auditUpdateGagal) throw new Error("db down");
        // Tambahan sesudah pengiriman: terkirim atau tidak, dan kalau tidak, mengapa.
        Object.assign(audited[audited.length - 1]!.payload, JSON.parse(String(values[1])));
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

  const kirim = pengirim(options.wa === "none" ? "ok" : options.wa ?? "ok");
  const service = new ActivationLinkService(
    pool,
    options.withoutHub ? null : hub,
    "https://hcis.sabilulquran.or.id",
    options.wa === "none"
      ? null
      : {
          sender: options.pengirimSendiri ?? kirim.sender,
          allowlist: options.allowlist === undefined ? null : options.allowlist,
        },
  );
  return { service, audited, dikirim: kirim.dikirim };
}

function fixtureDenganPengirim(sender: WhatsAppSender) {
  return fixture({ pengirimSendiri: sender });
}

describe("AUTH-003-WA membuat tautan aktivasi", () => {
  it("menyerahkan sendiri ke Kirim, dan tidak mengembalikan tautannya", async () => {
    // Inti keputusan owner 22 Des 2026. Pada jalur berhasil tidak ada manusia yang pernah
    // memegang tautannya: HCIS menerimanya dari Akun SQ, menyerahkannya ke Kirim, dan selesai.
    const { service, dikirim } = fixture();
    const result = await service.create(ACCOUNT_ID, ACTOR);

    expect(result.delivery).toBe("handed_to_kirim");
    expect(result.url).toBeUndefined();
    expect(result.message).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain("rahasia");
    expect(result.expiresInHours).toBe(12);
    expect(result.maskedPhone).not.toContain("3456");

    expect(dikirim).toHaveLength(1);
    expect(dikirim[0]!.to).toBe("+6281234567890");
    expect(dikirim[0]!.text).toContain("/aktivasi#t=");
    // Jamnya berasal dari jawaban Akun SQ, bukan angka yang diketik di sini.
    expect(dikirim[0]!.text).toContain("berlaku 12 jam");
    expect(dikirim[0]!.text).toContain("2019070101");
    // Ref Kirim tidak memuat data pribadi.
    expect(dikirim[0]!.ref).not.toContain("2019070101");
    expect(dikirim[0]!.ref).not.toContain("81234567890");
  });

  it("satu tekanan tombol, satu pesan, satu pegawai", async () => {
    // Owner melarang kiriman massal. Tidak ada jalan di sini yang mengirim ke lebih dari satu.
    const { service, dikirim } = fixture();
    await service.create(ACCOUNT_ID, ACTOR);
    expect(dikirim).toHaveLength(1);
  });

  it("tidak menyuruh pegawai membuka email, karena tautannya sudah ada di pesan itu", async () => {
    const { service, dikirim } = fixture();
    await service.create(ACCOUNT_ID, ACTOR);
    const teks = dikirim[0]!.text;
    // Tidak ada satu pun langkah bernomor yang menyuruh membuka email: langkah pertama adalah
    // tautan di pesan ini sendiri.
    const langkah = teks.split("\n").filter((baris) => /^\s*\d+\./.test(baris));
    expect(langkah.length).toBeGreaterThan(0);
    expect(langkah.filter((baris) => /email/i.test(baris))).toEqual([]);
    expect(langkah[0]).toContain("tautan ini");
    // ACT-PAR-001: dulu pesannya berbunyi "abaikan saja" tentang surel. Itu benar ketika surelnya
    // adalah undangan lama yang basi; sejak pengiriman paralel, surel dengan tautan yang masih
    // hidup berangkat pada saat yang sama, jadi menyuruh mengabaikannya meniadakan jalan kedua.
    expect(teks).not.toMatch(/abaikan/i);
    expect(teks).toMatch(/pakai salah satu saja/i);
    expect(teks).toMatch(/yang Anda buka lebih dulu yang berlaku/i);
  });

  it("memakai kunci idempoten yang diturunkan dari tautannya", async () => {
    // Percobaan ulang atas tautan yang sama tidak menggandakan pesan; tautan baru -- yang
    // menggugurkan tautan lama -- selalu terkirim.
    const { service, dikirim } = fixture();
    await service.create(ACCOUNT_ID, ACTOR);
    const kunci = dikirim[0]!.idempotencyKey;
    expect(kunci).toMatch(/^[0-9a-f]{32}$/);
    expect(kunci).not.toContain("rahasia");
  });

  it("menyiapkan pesan untuk disalin HC hanya ketika pengiriman gagal", async () => {
    const { service } = fixture({ wa: "rejected" });
    const result = await service.create(ACCOUNT_ID, ACTOR);

    expect(result.delivery).toBe("manual");
    expect(result.url).toContain("/aktivasi#t=");
    expect(result.message).toContain(result.url!);
    expect(result.message).toContain("berlaku 12 jam");
    expect(result.reasonCode).toBe("WHATSAPP_REJECTED");
    // Alasannya dikatakan apa adanya: pegawai belum menerima apa pun.
    expect(result.reason).toContain("belum menerima apa pun");
  });

  it("menawarkan salin manual ketika Kirim tidak dapat dihubungi", async () => {
    const { service } = fixture({ wa: "unavailable" });
    const result = await service.create(ACCOUNT_ID, ACTOR);
    expect(result.delivery).toBe("manual");
    expect(result.reasonCode).toBe("WHATSAPP_UNAVAILABLE");
    expect(result.url).toBeDefined();
  });

  it("tidak menyebut kiriman percobaan sebagai terkirim", async () => {
    // Adapter `log` tidak mengirim apa pun. Menyebutnya terkirim akan membuat HC menunggu
    // sesuatu yang tidak pernah datang.
    const { service } = fixture({ wa: "dry" });
    const result = await service.create(ACCOUNT_ID, ACTOR);
    expect(result.delivery).toBe("manual");
    expect(result.reasonCode).toBe("WHATSAPP_DRY_RUN");
  });

  it("tidak mengirim ke nomor di luar daftar yang diizinkan", async () => {
    const { service, dikirim } = fixture({ allowlist: new Set(["9999999999"]) });
    const result = await service.create(ACCOUNT_ID, ACTOR);
    expect(dikirim).toHaveLength(0);
    expect(result.delivery).toBe("manual");
    expect(result.reasonCode).toBe("WHATSAPP_NOT_ALLOWLISTED");
  });

  it("tidak pernah menyebut diterima Kirim sebagai sampai ke pegawai", async () => {
    // Kirim menjawab 202 (masuk antrean), bukan konfirmasi pengiriman, dan membuang pesan yang
    // tidak terkirim sampai kedaluwarsa tanpa memberi tahu siapa pun. Nilai `sent` akan
    // berbohong, dan bohong itulah yang membuat HC berhenti mencari.
    const { service } = fixture();
    expect((await service.create(ACCOUNT_ID, ACTOR)).delivery).toBe("handed_to_kirim");
  });

  it("menjadikan galat tak terduga dari Kirim sebagai salin manual, bukan 500", async () => {
    // Tautannya sudah dibuat dan sudah menggugurkan tautan sebelumnya. Melempar di sini membuat
    // HC kehilangan satu-satunya salinan tautan yang masih hidup. Jalur nyatanya: pembacaan
    // token menjawab 200 dengan badan non-JSON dan melempar SyntaxError telanjang.
    const kacau: WhatsAppSender = {
      name: "kirim",
      async send() { throw new SyntaxError("Unexpected token < in JSON at position 0"); },
    };
    const { service } = fixtureDenganPengirim(kacau);
    const result = await service.create(ACCOUNT_ID, ACTOR);
    expect(result.delivery).toBe("manual");
    expect(result.reasonCode).toBe("WHATSAPP_UNAVAILABLE");
    expect(result.url).toContain("/aktivasi#t=");
  });

  it("tetap menjawab meskipun pencatatan audit sesudah pengiriman gagal", async () => {
    // Pesannya sudah berangkat. Menjawab 500 akan membuat HC menekan tombol lagi, dan tekanan
    // kedua menggugurkan tautan yang baru saja diterima pegawai.
    const { service } = fixture({ auditUpdateGagal: true });
    expect((await service.create(ACCOUNT_ID, ACTOR)).delivery).toBe("handed_to_kirim");
  });

  it("mengirim ketika daftar yang diizinkan memuat NIP pegawai", async () => {
    const { service, dikirim } = fixture({ allowlist: new Set(["2019070101"]) });
    expect((await service.create(ACCOUNT_ID, ACTOR)).delivery).toBe("handed_to_kirim");
    expect(dikirim).toHaveLength(1);
  });

  it("mencatat terkirim atau tidak, tanpa pernah mencatat tautannya", async () => {
    const { service, audited } = fixture({ wa: "rejected" });
    const result = await service.create(ACCOUNT_ID, ACTOR);
    expect(audited[0]?.payload.delivery).toBe("manual");
    expect(audited[0]?.payload.reasonCode).toBe("WHATSAPP_REJECTED");
    expect(JSON.stringify(audited[0]?.payload)).not.toContain("rahasia");
    expect(JSON.stringify(audited[0]?.payload)).not.toContain(result.url!);
  });

  it("tidak pernah menuliskan tautannya ke audit", async () => {
    const { service, audited } = fixture();
    await service.create(ACCOUNT_ID, ACTOR);
    expect(audited).toHaveLength(1);
    expect(audited[0]?.action).toBe("account.activation.link.issued");
    expect(audited[0]?.payload.delivery).toBe("handed_to_kirim");
    expect(JSON.stringify(audited[0]?.payload)).not.toContain("rahasia");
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
