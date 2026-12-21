// AUTH-MON-001: kalimat yang dibaca HC di daftar pantauan aktivasi.
//
// Nilainya bukan pada formatnya, melainkan pada apa yang dikatakan kepada orang yang harus
// bertindak. "Belum pernah dikirimi" dan "sudah lewat masa berlakunya" menuntut langkah yang
// berbeda, dan akun lama yang aktif sebelum pencatatan ada tidak boleh dikarang tanggalnya.

import { describe, expect, it } from "vitest";

import {
  hariMenggantung,
  jalurTerakhir,
  lencanaBaruAktif,
  ringkasanKeadaan,
  type ActivationMonitorRow,
} from "@/lib/accountActivation";

/** Waktu acuan tetap, supaya "masih hidup" tidak bergantung pada kapan uji dijalankan. */
const SEKARANG = new Date("2026-12-21T09:00:00.000Z");

function baris(patch: Partial<ActivationMonitorRow> = {}): ActivationMonitorRow {
  return {
    accountId: "00000000-0000-4000-8000-00000000000a",
    employeeNumber: "19990001",
    employeeName: "Pegawai Uji",
    unitName: "Unit Uji",
    status: "invited",
    state: "never_sent",
    akunSqPrepared: false,
    invitedAt: null,
    emailStatus: null,
    whatsappStatus: null,
    linkIssuedAt: null,
    linkExpiresAt: null,
    lastSentAt: null,
    activatedAt: null,
    ...patch,
  };
}

describe("AUTH-MON-001 kalimat keadaan", () => {
  it("menyebut langkah berikutnya untuk yang belum pernah dikirimi", () => {
    const kalimat = ringkasanKeadaan(baris(), SEKARANG);
    expect(kalimat).toContain("Belum pernah dikirimi");
    expect(kalimat).toContain("Kirim aktivasi");
  });

  it("membedakan kedaluwarsa dari belum pernah dikirimi", () => {
    const kedaluwarsa = ringkasanKeadaan(baris({ state: "expired" }), SEKARANG);
    expect(kedaluwarsa).not.toContain("Belum pernah");
    expect(kedaluwarsa).toContain("tidak berlaku lagi");
    // Dua jalan keluar, karena keduanya memang tersedia bagi HC.
    expect(kedaluwarsa).toContain("Kirim ulang");
    expect(kedaluwarsa).toContain("tautan WhatsApp baru");
  });

  it("tidak mengarang tanggal untuk akun yang aktif sebelum pencatatan ada", () => {
    const tanpaCatatan = ringkasanKeadaan(baris({ state: "active", status: "active" }), SEKARANG);
    expect(tanpaCatatan).toContain("tidak tercatat");
    const adaCatatan = ringkasanKeadaan(
      baris({ state: "active", status: "active", activatedAt: "2026-12-21T01:22:45.000Z" }),
      SEKARANG,
    );
    expect(adaCatatan).toContain("Aktif sejak");
    expect(adaCatatan).not.toContain("tidak tercatat");
  });

  it("menyebut sampai kapan tautan WhatsApp-nya berlaku, bila ada", () => {
    const kalimat = ringkasanKeadaan(
      baris({ state: "waiting", linkExpiresAt: "2026-12-21T15:33:00.000Z" }),
      SEKARANG,
    );
    expect(kalimat).toContain("berlaku sampai");
  });

  it("tidak menyebut tautan yang sudah mati sebagai masih berlaku", () => {
    // HC mengirim tautan WhatsApp 1 Des (mati 2 Des), lalu undangan baru 20 Des. Keadaannya
    // "menunggu" karena undangannya, bukan karena tautannya: tanggal tautan itu tidak boleh
    // dikutip, karena pegawainya tidak akan bisa membukanya.
    const kalimat = ringkasanKeadaan(
      baris({ state: "waiting", linkIssuedAt: "2026-12-01T03:00:00.000Z", linkExpiresAt: "2026-12-02T03:00:00.000Z", invitedAt: "2026-12-20T03:00:00.000Z" }),
      SEKARANG,
    );
    expect(kalimat).toBe("Menunggu dibuka. Undangannya masih berlaku.");
  });

  it("tidak pernah memuat tautannya sendiri -- tautan itu kredensial", () => {
    for (const keadaan of ["active", "waiting", "expired", "never_sent", "blocked"] as const) {
      const kalimat = ringkasanKeadaan(baris({ state: keadaan, status: keadaan === "blocked" ? "suspended" : "invited" }), SEKARANG);
      expect(kalimat).not.toContain("http");
      expect(kalimat).not.toContain("#t=");
    }
  });
});

describe("AUTH-MON-001 jalur terakhir", () => {
  it("memilih yang paling akhir, bukan yang kebetulan ada", () => {
    // HC sering mengirim undangan dulu, lalu tautan WhatsApp ketika surelnya tidak sampai.
    const tautanLebihBaru = baris({
      invitedAt: "2026-12-17T10:00:00.000Z",
      linkIssuedAt: "2026-12-20T03:33:00.000Z",
      emailStatus: "sent",
    });
    expect(jalurTerakhir(tautanLebihBaru)).toContain("Tautan WhatsApp");

    const undanganLebihBaru = baris({
      invitedAt: "2026-12-20T10:00:00.000Z",
      linkIssuedAt: "2026-12-17T03:33:00.000Z",
      emailStatus: "sent",
      whatsappStatus: "not_allowlisted",
    });
    const kalimat = jalurTerakhir(undanganLebihBaru);
    expect(kalimat).toContain("Undangan Akun SQ");
    expect(kalimat).toContain("surel sent");
    expect(kalimat).toContain("WhatsApp not_allowlisted");
  });

  it("mengatakan belum ada apa-apa ketika memang belum ada", () => {
    expect(jalurTerakhir(baris())).toBe("—");
  });
});

describe("AUTH-MON-001 lama menggantung", () => {
  it("menghitung hari penuh sejak kiriman terakhir", () => {
    const row = baris({ lastSentAt: "2026-12-14T00:00:00.000Z" });
    expect(hariMenggantung(row, new Date("2026-12-21T06:00:00.000Z"))).toBe(7);
  });

  it("kosong ketika belum pernah dikirimi, bukan nol", () => {
    // Nol akan terbaca "baru saja dikirim", yang justru kebalikan dari keadaannya.
    expect(hariMenggantung(baris(), new Date("2026-12-21T06:00:00.000Z"))).toBeNull();
  });
});

describe("AUTH-MON-001 lencana baru aktif", () => {
  const info = { recentlyActive: 2, latestActivatedAt: "2026-12-21T01:22:45.000Z", days: 7 };

  it("menyala ketika ada yang aktif dan belum pernah dilihat", () => {
    expect(lencanaBaruAktif(info, null)).toBe("2 baru aktif");
  });

  it("padam setelah aktivasi terbarunya dilihat", () => {
    expect(lencanaBaruAktif(info, "2026-12-21T01:22:45.000Z")).toBeNull();
  });

  it("menyala lagi pada aktivasi berikutnya", () => {
    // Inilah sebabnya yang disimpan waktu, bukan "pernah membuka halaman": orang kedua yang
    // aktif tidak boleh lewat tanpa terlihat hanya karena yang pertama sudah dilihat.
    const berikutnya = { ...info, recentlyActive: 3, latestActivatedAt: "2026-12-22T02:00:00.000Z" };
    expect(lencanaBaruAktif(berikutnya, "2026-12-21T01:22:45.000Z")).toBe("3 baru aktif");
  });

  it("diam ketika tidak ada yang aktif, dan ketika datanya gagal dimuat", () => {
    expect(lencanaBaruAktif({ ...info, recentlyActive: 0, latestActivatedAt: null }, null)).toBeNull();
    expect(lencanaBaruAktif(null, null)).toBeNull();
  });
});
