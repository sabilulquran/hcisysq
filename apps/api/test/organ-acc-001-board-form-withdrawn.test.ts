// ORGAN-ACC-001 — formulir "Siapkan akun Organ Yayasan" di HCIS dicabut (keputusan owner
// 22 Des 2026). Ia membuat baris `accounts` tanpa Akun SQ dan tanpa surel, lalu menjawab 201;
// dua kali owner terjebak olehnya, yang kedua pada alamat kepegawaian: tekanan pertama membuat
// baris mati, tekanan kedua ditolak "Email tersebut sudah memiliki akun."
//
// Yang dijaga di sini: rutenya tidak pernah lagi menulis baris, dan penolakannya menyebut jalur
// yang benar. Pool-nya tiruan, dan setiap INSERT yang sampai ke sana adalah kegagalan.

import Fastify from "fastify";
import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { registerAccountActivationAdminRoutes } from "../src/modules/auth/admin-account-activation-routes.js";
import type { ApiConfig } from "../src/config/env.js";

const izin: { boleh: boolean } = { boleh: true };

vi.mock("../src/modules/auth/authorization.js", async (original) => ({
  ...(await original<typeof import("../src/modules/auth/authorization.js")>()),
  requirePermissionsFromCookie: vi.fn(async () => {
    if (!izin.boleh) {
      const { AuthError } = await import("../src/modules/auth/service.js");
      throw new AuthError(403, "FORBIDDEN", "Tidak berwenang.");
    }
    return {
      id: "00000000-0000-4000-8000-0000000000aa",
      email: "admin@example.invalid",
      principalType: "SUPER_ADMIN",
    };
  }),
}));

vi.mock("../src/config/env.js", async (original) => ({
  ...(await original<typeof import("../src/config/env.js")>()),
  getOidcRuntimeConfig: () => ({
    issuer: "https://login.example.test/realms/sq-staff",
    machineClientId: "synthetic-client",
    machineClientSecret: "synthetic-secret",
  }),
}));

const CONFIG = {
  AUTH_MODE: "oidc",
  AUTH_ENCRYPTION_KEY: "0".repeat(64),
  AUTH_SESSION_TTL_HOURS: 8,
  NODE_ENV: "test",
} as unknown as ApiConfig;

async function bangun() {
  const queries: string[] = [];
  const pool = {
    query: async (text: string) => {
      queries.push(text);
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;
  const server = Fastify();
  await registerAccountActivationAdminRoutes(server, pool, CONFIG);
  return { server, queries };
}

async function tekan(server: Awaited<ReturnType<typeof bangun>>["server"]) {
  return server.inject({
    method: "POST",
    url: "/admin/access/board-accounts",
    payload: { email: "contoh@uji.invalid" },
  });
}

describe("ORGAN-ACC-001 formulir akun Organ Yayasan", () => {
  it("menolak dengan 410 dan tidak menulis satu baris pun", async () => {
    izin.boleh = true;
    const { server, queries } = await bangun();
    const response = await tekan(server);

    expect(response.statusCode).toBe(410);
    expect(response.json().code).toBe("BOARD_ACCOUNT_FORM_WITHDRAWN");
    // Inti cacatnya: ia dulu menulis baris mati, lalu menulis audit. Rute ini tidak punya
    // alasan menyentuh basis data sama sekali, jadi yang ditegakkan adalah nol query -- bukan
    // ketiadaan kata "insert", yang akan lolos bila pemanggilnya memakai bentuk objek
    // `pool.query({ text, values })` dan menjadi "[object Object]".
    expect(queries).toEqual([]);
  });

  it("menyebut jalur yang benar, bukan sekadar menolak", async () => {
    // Penolakan yang tidak mengatakan ke mana harus pergi membuat owner mencoba lagi di tempat
    // yang sama — persis yang terjadi dua kali.
    izin.boleh = true;
    const { server } = await bangun();
    const pesan = (await tekan(server)).json().message as string;
    expect(pesan).toContain("SQ Hub");
    expect(pesan).toContain("Organ Yayasan");
    expect(pesan).toContain("Belum punya Akun SQ");
  });

  it('tidak pernah lagi menjawab "Email tersebut sudah memiliki akun"', async () => {
    // Kalimat itulah yang menyesatkan: benar secara teknis, menyesatkan secara total, karena
    // akun yang dimaksud adalah baris mati buatan tekanan sebelumnya.
    izin.boleh = true;
    const { server } = await bangun();
    expect((await tekan(server)).body).not.toContain("sudah memiliki akun");
  });

  it("tetap memeriksa izin lebih dulu", async () => {
    // 410 pun adalah keterangan; yang tidak berhak tidak perlu mendapatkannya.
    izin.boleh = false;
    const { server } = await bangun();
    expect((await tekan(server)).statusCode).toBe(403);
    izin.boleh = true;
  });
});
