import { describe, expect, it } from "vitest";

import { perluSorot } from "@/components/sorotHasil";

/**
 * UI-TOAST-001, sisi kotak hasil. Lihat laporan pemakai 20 Desember 2026: tautan aktivasi dibuat,
 * tetapi kotaknya muncul di atas layar yang sudah digulir jauh, jadi ia tidak tahu harus melihat
 * ke mana — dan nyaris menekan tombolnya lagi.
 */
describe("UI-TOAST-001 kotak hasil mendatangi pemakai ketika ada kejadian baru", () => {
  it("tidak menyorot apa pun ketika tidak ada hasil", () => {
    expect(perluSorot(null, null)).toBe(false);
    expect(perluSorot("akun-1|token-1", null)).toBe(false);
  });

  it("menyorot hasil pertama", () => {
    expect(perluSorot(null, "akun-1|token-1")).toBe(true);
  });

  it("menyorot lagi ketika tombol yang sama ditekan ulang", () => {
    // Inti laporan pemakai: tekanan kedua menggugurkan tautan pertama, jadi wajib terlihat.
    expect(perluSorot("akun-1|token-1", "akun-1|token-2")).toBe(true);
  });

  it("tidak merenggut pandangan pada render ulang hasil yang sama", () => {
    // Pencarian, paging, dan muat ulang daftar merender halaman lagi; itu bukan kejadian baru.
    expect(perluSorot("akun-1|token-1", "akun-1|token-1")).toBe(false);
  });
});
