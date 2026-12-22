// AUTH-003-WA §Dialog hasil — penjaga atas dua cacat papan ketik yang halaman ini pernah punya.
//
// Repo ini tidak memakai jsdom, jadi yang diuji adalah sumbernya. Itu lemah, dan disebut apa
// adanya: uji ini menjaga agar penjagaannya tidak terhapus diam-diam, bukan membuktikan ia
// bekerja. Pembuktiannya ada pada pemeriksaan manual di peramban, dicatat di PR.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const DIALOG = readFileSync(new URL("./DialogHasilAktivasi.tsx", import.meta.url), "utf8");
const AKSES = readFileSync(new URL("../../pages/AdminAccessPage.tsx", import.meta.url), "utf8");
const PANTAU = readFileSync(new URL("../../pages/AdminActivationMonitorPage.tsx", import.meta.url), "utf8");

describe("dialog hasil aktivasi", () => {
  it("menjebak fokus, karena Tab keluar bisa menekan tombol yang menggugurkan tautan hidup", () => {
    expect(DIALOG).toContain('aria-modal="true"');
    expect(DIALOG).toMatch(/event\.key !== "Tab"/);
    expect(DIALOG).toContain("preventDefault");
  });

  it("mengembalikan fokus lewat pemilih, bukan hanya activeElement yang sudah jadi body", () => {
    // Tombolnya disabled selama permintaan berjalan, jadi activeElement saat dialog dipasang
    // adalah <body>, dan memfokuskannya kembali tidak melakukan apa pun.
    expect(DIALOG).toContain("aktif !== document.body");
    expect(DIALOG).toContain("kembaliKe");
    expect(AKSES).toContain("data-aksi-akun");
    expect(PANTAU).toContain("data-aksi-akun");
    expect(AKSES).toMatch(/kembaliKe=\{`\[data-aksi-akun=/);
    expect(PANTAU).toMatch(/kembaliKe=\{`\[data-aksi-akun=/);
  });

  it("membuang tautan dari state saat dialog ditutup", () => {
    // Tautan itu kredensial hidup; membiarkannya di state SPA berarti ia tinggal berjam-jam di
    // tab yang dibiarkan terbuka, terbaca lewat React DevTools atau heap snapshot.
    expect(AKSES).toMatch(/setHasilTautan\(null\);[\s\S]{0,400}setActivationLink\(null\);/);
  });

  it("tidak pernah menumpuk dua dialog hasil", () => {
    expect(AKSES).toContain("{invitationResult && !hasilTautan ? (");
    expect(AKSES).toMatch(/setInvitationResult\(null\);[\s\S]{0,300}setHasilTautan\(\{/);
    expect(AKSES).toMatch(/setHasilTautan\(null\);[\s\S]{0,200}setInvitationResult\(\{/);
  });
});
