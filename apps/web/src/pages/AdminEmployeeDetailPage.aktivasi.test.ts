import { describe, expect, it } from "vitest";

import { bolehBuatTautanKataSandiHcis } from "@/pages/AdminEmployeeDetailPage";

/**
 * AUTH-002-INVITE / AUTH-003-WA — layar detail pegawai pernah menawarkan tautan kata sandi HCIS
 * kepada setiap akun berstatus Disiapkan. Di production (mode Akun SQ) API selalu menolaknya,
 * jadi tombol itu hanya bisa berakhir dengan penolakan di depan penggunanya.
 */
describe("tautan kata sandi HCIS di layar detail pegawai", () => {
  const disiapkan = {
    accountStatus: "invited" as const,
    outsideHcis: false,
  };

  it("tidak ditawarkan di mode Akun SQ, berapa pun status akunnya", () => {
    expect(bolehBuatTautanKataSandiHcis({ ...disiapkan, activationMethod: "invitation" })).toBe(false);
  });

  it("masih ditawarkan di mode lokal untuk akun yang menunggu aktivasi", () => {
    expect(bolehBuatTautanKataSandiHcis({ ...disiapkan, activationMethod: "link" })).toBe(true);
  });

  it("tidak ditawarkan selama modenya belum diketahui", () => {
    // Halaman ini dirender sebelum jawaban datang -- tidak ada layar tunggu -- jadi bidangnya
    // kosong pada render pertama tiap pemuatan. Menawarkan jalur lama di situ berarti sekejap
    // menampilkan tombol dan janji "berlaku 24 jam" yang justru dibuang perbaikan ini.
    expect(bolehBuatTautanKataSandiHcis(disiapkan)).toBe(false);
  });

  it("tidak ditawarkan untuk akun yang sudah aktif atau data di luar pengelolaan HCIS", () => {
    expect(bolehBuatTautanKataSandiHcis({ ...disiapkan, accountStatus: "active", activationMethod: "link" })).toBe(false);
    expect(bolehBuatTautanKataSandiHcis({ ...disiapkan, accountStatus: null, activationMethod: "link" })).toBe(false);
    expect(bolehBuatTautanKataSandiHcis({ ...disiapkan, outsideHcis: true, activationMethod: "link" })).toBe(false);
  });
});
