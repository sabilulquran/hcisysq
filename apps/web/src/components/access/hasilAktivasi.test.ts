// AUTH-003-WA §Dialog hasil — apa yang dikatakan dialog hasil aktivasi.
//
// Repo ini tidak memakai jsdom, jadi yang diuji adalah teksnya sebagai fungsi murni. Cukup:
// yang salah pada keluhan owner bukan tata letaknya saja, melainkan juga kalimat yang
// menjanjikan sesuatu yang belum tentu terjadi.

import { describe, expect, it } from "vitest";

import { isiDialogTautan, isiDialogUndangan } from "@/components/access/hasilAktivasi";

const BESOK = "2026-12-23T03:00:00.000Z";

describe("AUTH-003-WA hasil tombol tautan WhatsApp", () => {
  it("pada jalur terkirim tidak memuat tautan, dan mengatakan mengapa", () => {
    const isi = isiDialogTautan("Pegawai Contoh", {
      delivery: "sent", maskedPhone: "+62812•••••890", expiresAt: BESOK,
    });
    expect(isi.nada).toBe("berhasil");
    expect(isi.judul).toContain("terkirim");
    const semua = isi.kalimat.join(" ");
    expect(semua).toContain("+62812•••••890");
    // Tanpa kalimat ini HC akan mencari kotak salin yang dulu selalu muncul.
    expect(semua).toContain("kredensial");
    expect(isi.langkah).toContain("Tidak ada yang perlu Anda salin");
  });

  it("menyebut tautan sebelumnya gugur, karena itu yang membingungkan saat tombol ditekan dua kali", () => {
    const isi = isiDialogTautan("Pegawai Contoh", {
      delivery: "sent", maskedPhone: "+62812•••••890", expiresAt: BESOK,
    });
    expect(isi.kalimat.join(" ")).toContain("sudah tidak berlaku");
  });

  it("pada jalur cadangan mengatakan alasannya lebih dulu, bukan menyuruh menyalin begitu saja", () => {
    const isi = isiDialogTautan("Pegawai Contoh", {
      delivery: "manual",
      maskedPhone: "+62812•••••890",
      expiresAt: BESOK,
      url: "https://hub.sabilulquran.or.id/aktivasi#t=rahasia",
      message: "pesan",
      reason: "Kirim menolak pesannya, jadi pegawai ini belum menerima apa pun.",
    });
    expect(isi.nada).toBe("perhatian");
    expect(isi.kalimat[0]).toContain("belum menerima apa pun");
    expect(isi.langkah).toContain("Salin pesan");
    // Tautannya tidak pernah masuk kalimat dialog; ia hanya ada di kotak salin.
    expect(JSON.stringify(isi)).not.toContain("rahasia");
  });
});

describe("AUTH-002-INVITE hasil tombol Kirim aktivasi", () => {
  const dasar = { nama: "Pegawai Contoh", maskedEmail: "su•••@gm•••.com", emailLinkHours: 24, hubAccess: "ok" };

  it("membedakan diterima server surat dari sampai ke penerima", () => {
    // Keluhan owner 22 Des 2026: surel aktivasi dijawab 250 OK oleh server surat kita, tetapi
    // tidak pernah sampai. Layar yang menyebut keduanya sama membuat HC menunggu sia-sia.
    const isi = isiDialogUndangan({ ...dasar, emailStatus: "sent" });
    const semua = isi.kalimat.join(" ");
    expect(semua).toContain("diserahkan ke server surat");
    expect(semua).toContain("belum tentu sampai");
    // Dan jalur yang pasti sampai disebut di tempat yang sama.
    expect(isi.langkah).toContain("WhatsApp");
  });

  it("menyebut kegagalan sebagai kegagalan, dan tidak menjanjikan login yang tak bisa terjadi", () => {
    const isi = isiDialogUndangan({ ...dasar, emailStatus: "failed" });
    expect(isi.nada).toBe("gagal");
    expect(isi.judul).toContain("GAGAL");
    const semua = isi.kalimat.join(" ");
    // "Coba kirim ulang nanti" mengirim HC ke pengulangan yang menempuh jalur sama.
    expect(semua).not.toContain("Coba kirim ulang");
    expect(isi.langkah).toContain("Admin Platform");
    // Jalan pintas yang paling menggoda, dan yang paling tidak menolong.
    expect(semua).toContain("tidak memberinya kata sandi");
  });

  it("memperlakukan status yang dilewati seperti hasil biasa, bukan kegagalan", () => {
    expect(isiDialogUndangan({ ...dasar, emailStatus: "skipped" }).nada).not.toBe("gagal");
  });

  it("memperingatkan lebih dulu ketika akses HCIS orang itu pernah dicabut", () => {
    // Surel boleh terkirim rapi; orangnya tetap tidak bisa masuk sampai aksesnya dikembalikan.
    const isi = isiDialogUndangan({ ...dasar, emailStatus: "sent", hubAccess: "revoked" });
    expect(isi.nada).toBe("perhatian");
    expect(isi.kalimat[0]).toContain("Admin SQ");
    expect(isiDialogUndangan({ ...dasar, emailStatus: "not_needed", hubAccess: "revoked" }).kalimat[0])
      .toContain("Admin SQ");
  });
});
