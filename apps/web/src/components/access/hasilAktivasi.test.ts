// AUTH-003-WA §Dialog hasil — apa yang dikatakan dialog hasil aktivasi.
//
// Repo ini tidak memakai jsdom, jadi yang diuji adalah teksnya sebagai fungsi murni. Cukup:
// yang salah pada keluhan owner bukan tata letaknya saja, melainkan juga kalimat yang
// menjanjikan sesuatu yang belum tentu terjadi.

import { describe, expect, it } from "vitest";

import { isiDialogTautan, isiDialogUndangan } from "@/components/access/hasilAktivasi";

const BESOK = "2026-12-23T03:00:00.000Z";

describe("AUTH-003-WA hasil tombol tautan WhatsApp", () => {
  it("tidak menyebut diterima Kirim sebagai sampai ke pegawai", () => {
    // Aturan yang sama dengan jalur surel: Kirim menerima antrean, dan membuang pesan yang tidak
    // terkirim tanpa memberi tahu siapa pun. Menyebutnya "terkirim" membuat HC berhenti mencari.
    const isi = isiDialogTautan("Pegawai Contoh", {
      delivery: "handed_to_kirim", maskedPhone: "+62812•••••890", expiresAt: BESOK,
    });
    expect(isi.judul).not.toContain("terkirim");
    expect(isi.judul).toContain("diserahkan ke Kirim");
    expect(isi.kalimat.join(" ")).toContain("belum berarti sampai");
    // Dan HC diberi tahu bahwa menekan tombolnya lagi bukan tindakan tanpa akibat.
    expect(isi.langkah).toContain("menggugurkan tautan sebelumnya");
  });

  it("pada jalur yang diserahkan tidak memuat tautan, dan mengatakan mengapa", () => {
    const isi = isiDialogTautan("Pegawai Contoh", {
      delivery: "handed_to_kirim", maskedPhone: "+62812•••••890", expiresAt: BESOK,
    });
    expect(isi.nada).toBe("berhasil");
    const semua = isi.kalimat.join(" ");
    expect(semua).toContain("+62812•••••890");
    // Tanpa kalimat ini HC akan mencari kotak salin yang dulu selalu muncul.
    expect(semua).toContain("kredensial");
    expect(isi.langkah).toContain("Tidak ada yang perlu Anda salin");
  });

  it("menyebut tautan sebelumnya gugur, karena itu yang membingungkan saat tombol ditekan dua kali", () => {
    const isi = isiDialogTautan("Pegawai Contoh", {
      delivery: "handed_to_kirim", maskedPhone: "+62812•••••890", expiresAt: BESOK,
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

describe("AUTH-002-INVITE status WhatsApp pada dialog undangan", () => {
  const dasar = { nama: "Pegawai Contoh", maskedEmail: "su•••@gm•••.com", emailLinkHours: 24, hubAccess: "ok", emailStatus: "sent" };

  it("menyebut pemberitahuan WhatsApp yang gagal, bukan diam saja", () => {
    // Tanpa ini dialognya bernada "berhasil" sementara saluran yang paling bisa diandalkan
    // justru gagal, dan HC baru tahu nanti dari baris akunnya.
    const isi = isiDialogUndangan({ ...dasar, whatsappStatus: "failed", maskedPhone: "+62812•••••890" });
    expect(isi.kalimat.join(" ")).toContain("WhatsApp GAGAL");
    // Dan nadanya ikut: centang hijau di samping kalimat itu adalah konflasi yang sama.
    expect(isi.nada).toBe("perhatian");
  });

  it("menyebut pemberitahuan WhatsApp yang berhasil sebagai diserahkan, bukan sampai", () => {
    const isi = isiDialogUndangan({ ...dasar, whatsappStatus: "sent", maskedPhone: "+62812•••••890" });
    const semua = isi.kalimat.join(" ");
    expect(semua).toContain("diserahkan ke Kirim");
    expect(semua).toContain("+62812•••••890");
  });

  it("diam ketika jawabannya memang tidak membawa status WhatsApp", () => {
    const isi = isiDialogUndangan({ ...dasar });
    expect(isi.kalimat.join(" ")).not.toContain("WhatsApp");
  });
});

// ACT-PAR-001 — keputusan owner 24 Des 2026: keduanya dikirim, dan yang dipakai lebih dulu
// mematikan pasangannya. Yang dijaga di sini: dialognya tidak pernah diam tentang surelnya,
// dan tidak pernah mengarang ketika SQ Hub belum mengenal pengiriman paralel.
describe("ACT-PAR-001 pasangan surel pada dialog tautan", () => {
  const dasar = { delivery: "handed_to_kirim" as const, maskedPhone: "+62812•••••890", expiresAt: BESOK };

  it("menyebut surel yang ikut dikirim, dan bahwa salah satunya akan mati", () => {
    const isi = isiDialogTautan("Pegawai Contoh", {
      ...dasar, email: { status: "sent", maskedEmail: "pe••••@contoh.test" },
    });
    const teks = isi.kalimat.join(" ");
    expect(teks).toContain("pe••••@contoh.test");
    expect(teks).toMatch(/dipakai lebih dulu/i);
    expect(isi.nada).toBe("berhasil");
  });

  it("mengatakan terus terang ketika surelnya gagal, tanpa mengubah nada menjadi gagal", () => {
    // Tautan WhatsApp-nya tetap terbit dan terkirim; yang hilang hanya jalan keduanya.
    const isi = isiDialogTautan("Pegawai Contoh", {
      ...dasar, email: { status: "failed", maskedEmail: "pe••••@contoh.test" },
    });
    expect(isi.kalimat.join(" ")).toMatch(/tidak terkirim/i);
    expect(isi.nada).toBe("berhasil");
  });

  it("tidak mengarang apa pun ketika SQ Hub belum mengenal pengiriman paralel", () => {
    // `unknown` bukan "tidak terkirim": keduanya dirilis terpisah, jadi keadaan ini nyata.
    const isi = isiDialogTautan("Pegawai Contoh", { ...dasar, email: { status: "unknown", maskedEmail: null } });
    const teks = isi.kalimat.join(" ");
    expect(teks).not.toMatch(/surel/i);
    expect(isiDialogTautan("Pegawai Contoh", dasar).kalimat.join(" ")).not.toMatch(/surel/i);
  });

  it("mengatakan ketika akunnya memang tidak punya alamat surel", () => {
    const isi = isiDialogTautan("Pegawai Contoh", {
      ...dasar, email: { status: "not_applicable", maskedEmail: null },
    });
    expect(isi.kalimat.join(" ")).toMatch(/tidak punya alamat surel/i);
  });

  it("diam, bukan mengarang, pada status yang belum dikenal", () => {
    // Dulu status tak dikenal jatuh ke kalimat "akun ini tidak punya alamat surel" -- sebuah
    // pernyataan tentang data pegawai yang bisa membuat HC pergi menyunting berkas yang lengkap.
    const isi = isiDialogTautan("Pegawai Contoh", {
      ...dasar, email: { status: "queued" as never, maskedEmail: "pe\u2022\u2022\u2022\u2022@contoh.test" },
    });
    expect(isi.kalimat.join(" ")).not.toMatch(/surel/i);
  });

  it("tidak menenangkan HC tentang WhatsApp ketika WhatsApp pun belum terkirim", () => {
    // Kirim SQ mati **dan** surelnya gagal: nol pesan sampai ke pegawai, dan satu-satunya salinan
    // kredensialnya ada di layar HC. Kalimat lama berbunyi "hanya WhatsApp yang menjadi jalannya".
    const isi = isiDialogTautan("Pegawai Contoh", {
      delivery: "manual", maskedPhone: "+62812\u2022\u2022\u2022\u2022\u2022890", expiresAt: BESOK,
      url: "https://hub.contoh.test/aktivasi#t=x", message: "pesan", reason: "Kirim sedang tidak dapat dihubungi.",
      email: { status: "failed", maskedEmail: "pe\u2022\u2022\u2022\u2022@contoh.test" },
    });
    const teks = isi.kalimat.join(" ");
    expect(teks).toMatch(/tidak terkirim/i);
    expect(teks).not.toMatch(/hanya WhatsApp yang menjadi jalannya/i);
    expect(teks).not.toMatch(/hanya WhatsApp yang dikirim/i);
  });

  it("mempersempit klaim pencabutan hanya ketika SQ Hub terbukti mengenal pengiriman paralel", () => {
    // SQ Hub yang belum dirilis masih mencabut semua saluran, dan itulah yang terbaca `unknown`.
    const tahu = isiDialogTautan("Pegawai Contoh", { ...dasar, email: { status: "sent", maskedEmail: null } });
    expect(tahu.kalimat.join(" ")).toContain("Tautan WhatsApp lain");
    const belum = isiDialogTautan("Pegawai Contoh", dasar);
    expect(belum.kalimat.join(" ")).toContain("Tautan lain");
    expect(belum.kalimat.join(" ")).not.toContain("Tautan WhatsApp lain");
  });

  it("menyebut pasangan surelnya pada cabang manual juga", () => {
    // Cabang `manual` dulu tidak pernah diuji sama sekali: menghapus kalimat surelnya di sana
    // akan meninggalkan seluruh berkas uji ini hijau.
    const isi = isiDialogTautan("Pegawai Contoh", {
      delivery: "manual", maskedPhone: "+62812\u2022\u2022\u2022\u2022\u2022890", expiresAt: BESOK,
      url: "https://hub.contoh.test/aktivasi#t=x", message: "pesan", reason: "Kirim sedang tidak dapat dihubungi.",
      email: { status: "sent", maskedEmail: "pe\u2022\u2022\u2022\u2022@contoh.test" },
    });
    expect(isi.kalimat.join(" ")).toContain("pe\u2022\u2022\u2022\u2022@contoh.test");
  });
});
