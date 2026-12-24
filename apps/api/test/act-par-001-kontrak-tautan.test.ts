import { describe, expect, it } from "vitest";

import { linkResponseSchema } from "../src/modules/auth/sq-hub-staff-activation.js";

/**
 * ACT-PAR-001 — penjagaan terpenting di sisi HCIS.
 *
 * Ketika permintaan tautan dijawab, SQ Hub **sudah** menerbitkan pasangan tautannya dan **sudah**
 * mengirim surelnya. Jadi bentuk `email` yang tidak terduga tidak boleh menggagalkan seluruh
 * jawaban: kegagalan parse di sini menjadi `SQ_HUB_UNAVAILABLE` di layar, HC menekan tombol lagi,
 * dan tekanan kedua menggugurkan tautan yang baru saja diterima pegawai.
 *
 * Keduanya dirilis terpisah dan urutannya tidak dijamin, jadi bentuk-bentuk di bawah ini bukan
 * karangan: `null` alih-alih tidak ada, kunci yang dibuang serializer, status yang ditambah nanti.
 */
const DASAR = {
  url: "https://hub.sabilulquran.or.id/aktivasi#t=rahasia",
  expiresAt: "2026-12-25T00:00:00.000Z",
  expiresInHours: 12,
};

describe("ACT-PAR-001 kontrak tautan tidak pernah gugur karena pasangan surelnya", () => {
  const bentukAneh: Array<[string, unknown]> = [
    ["email null", null],
    ["maskedEmail hilang", { status: "sent" }],
    ["status yang belum dikenal", { status: "queued", maskedEmail: "pe\u2022\u2022\u2022\u2022@contoh.test" }],
    ["maskedEmail bukan string", { status: "sent", maskedEmail: 42 }],
    ["bukan objek", "sent"],
    ["maskedEmail terlalu panjang", { status: "sent", maskedEmail: `${"a".repeat(260)}@contoh.test` }],
  ];

  for (const [nama, email] of bentukAneh) {
    it(`menerima jawaban dengan ${nama}, dan membuang pasangannya saja`, () => {
      const hasil = linkResponseSchema.safeParse({ ...DASAR, email });
      expect(hasil.success).toBe(true);
      expect(hasil.success && hasil.data.url).toBe(DASAR.url);
      expect(hasil.success && hasil.data.email).toBeUndefined();
    });
  }

  it("tetap menolak jawaban yang tautannya sendiri rusak", () => {
    // Penjagaannya tidak boleh ikut longgar: tanpa tautan, tidak ada yang bisa dikerjakan.
    expect(linkResponseSchema.safeParse({ ...DASAR, url: "bukan-url" }).success).toBe(false);
    expect(linkResponseSchema.safeParse({ expiresAt: DASAR.expiresAt, expiresInHours: 12 }).success).toBe(false);
  });

  it("meneruskan pasangan yang bentuknya benar", () => {
    const hasil = linkResponseSchema.safeParse({
      ...DASAR, email: { status: "sent", maskedEmail: "pe\u2022\u2022\u2022\u2022@contoh.test" },
    });
    expect(hasil.success && hasil.data.email).toEqual({ status: "sent", maskedEmail: "pe\u2022\u2022\u2022\u2022@contoh.test" });
  });

  it("membuang alamat yang tidak bertanda samar, tanpa menggagalkan jawabannya", () => {
    // Satu bug penyamaran di SQ Hub tidak boleh menjadi alamat utuh di layar HC.
    const hasil = linkResponseSchema.safeParse({
      ...DASAR, email: { status: "sent", maskedEmail: "pegawai.utuh@contoh.test" },
    });
    expect(hasil.success).toBe(true);
    expect(hasil.success && hasil.data.email).toEqual({ status: "sent", maskedEmail: null });
  });
});
