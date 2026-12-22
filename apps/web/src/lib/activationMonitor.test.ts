// AUTH-MON-001: kalimat yang dibaca HC di daftar pantauan aktivasi.
//
// Nilainya bukan pada formatnya, melainkan pada apa yang dikatakan kepada orang yang harus
// bertindak. "Belum pernah dikirimi" dan "sudah lewat masa berlakunya" menuntut langkah yang
// berbeda, dan akun lama yang aktif sebelum pencatatan ada tidak boleh dikarang tanggalnya.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { canAccessAdminPath } from "@/lib/authorization";
import type { AuthSession } from "@/types/hcis";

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

/**
 * AUTH-MON-001, keputusan owner 22 Des 2026 ("untuk kepala hcm aja").
 *
 * Diuji di sini karena satu baris di `authorization.ts` menentukan apakah Kepala HC punya pintu
 * sama sekali: sebelum ini jalurnya menuntut `access.manage`, izin yang juga membuka pengiriman
 * aktivasi dan pengelolaan akses, dan yang tidak dipegang Kepala HC.
 */
function sesi(permissions: string[]): AuthSession {
  return {
    principal: { id: "sintetis", email: "sintetis@example.invalid", principalType: "EMPLOYEE" },
    expiresAt: "2099-01-01T00:00:00Z",
    authorization: { organizationPermissions: permissions },
  } as AuthSession;
}

describe("siapa yang boleh membuka pantauan aktivasi", () => {
  it("membukanya dengan kunci bacanya sendiri, bukan dengan access.manage", () => {
    expect(canAccessAdminPath(sesi(["activation.monitor.read"]), "/admin/access/aktivasi")).toBe(true);
    // Administrator HC memegang keduanya (migrasi 0204), jadi ia tetap masuk.
    expect(canAccessAdminPath(sesi(["activation.monitor.read", "access.manage"]), "/admin/access/aktivasi")).toBe(true);
  });

  it("tidak membukanya untuk akun yang hanya memegang access.manage", () => {
    // Bukan sekadar kerapian: kalau layar lebih longgar daripada rutenya, menu akan menuntun orang
    // ke halaman yang menjawab 403 -- lebih buruk daripada tidak ada menu sama sekali.
    expect(canAccessAdminPath(sesi(["access.manage"]), "/admin/access/aktivasi")).toBe(false);
  });

  it("tidak membukanya untuk staf HC biasa", () => {
    expect(canAccessAdminPath(sesi(["employees.read.all"]), "/admin/access/aktivasi")).toBe(false);
    expect(canAccessAdminPath(sesi([]), "/admin/access/aktivasi")).toBe(false);
  });

  it("tidak melonggarkan Akun & Akses itu sendiri", () => {
    expect(canAccessAdminPath(sesi(["activation.monitor.read"]), "/admin/access")).toBe(false);
  });
});

/**
 * Kerangka admin dibaca sebagai teks: repo ini tidak memakai jsdom, dan yang perlu dijaga adalah
 * dua keputusan yang mudah hilang saat kerangka disentuh -- butir navigasinya ada, dan lencananya
 * menempel pada butir itu, bukan pada Akun & Akses yang tidak pernah dilihat Kepala HC.
 */
const adminShell = readFileSync(
  fileURLToPath(new URL("../layouts/AdminShell.tsx", import.meta.url)),
  "utf8",
);

describe("tempat Kepala HC melihat lencana baru aktif", () => {
  it("memberi pantauan aktivasi butir navigasinya sendiri", () => {
    expect(adminShell).toContain('href: "/admin/access/aktivasi"');
    expect(adminShell).toContain('key: "activation"');
  });

  it("menempelkan lencana pada butir pantauan, bukan pada Akun & Akses", () => {
    // Kepala HC tidak memegang access.manage, jadi butir "access" tidak tampil untuknya sama
    // sekali; lencana yang menempel ke sana tidak akan pernah muncul untuknya.
    const baris = adminShell.split("\n").find((item) => item.includes("badge: lencana"));
    expect(baris).toBeDefined();
    expect(baris).toContain('"activation"');
    expect(baris).not.toContain('"access"');
  });

  it("mengambil lencana dengan jalur yang dijaga kunci baca itu", () => {
    expect(adminShell).toContain('canAccessAdminPath(current, "/admin/access/aktivasi")');
  });
});
