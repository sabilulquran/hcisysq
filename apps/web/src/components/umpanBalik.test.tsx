import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Toast } from "@/components/Toast";
import { lamaTampilToast, peranToast, toastBerikutnya, toastSesudahDikosongkan } from "@/components/umpanBalik";

/**
 * UI-TOAST-001. Yang diuji di sini adalah cacat yang dilaporkan pemakai pada 20 Desember 2026:
 * menekan "Buat tautan aktivasi (untuk WhatsApp)" dari baris bawah daftar pegawai tidak
 * memperlihatkan apa pun, karena pemberitahuannya ditaruh di puncak halaman.
 */
describe("UI-TOAST-001 pemberitahuan terlihat tanpa menggulir", () => {
  it("melayang di atas halaman, bukan ikut mengalir di puncaknya", () => {
    const html = renderToStaticMarkup(
      <Toast toast={{ id: 1, nada: "berhasil", pesan: "Tautan aktivasi dibuat." }} onTutup={() => undefined} />,
    );
    // `fixed` inilah mekanisme perbaikannya: posisinya diukur dari jendela, bukan dari isi
    // halaman, jadi sejauh apa pun pemakai menggulir, toast tetap di layar.
    expect(html).toMatch(/class="[^"]*\bfixed\b[^"]*"/);
    // Di atas bilah navigasi bawah (z-40) dan panel samping (z-50), supaya tidak tertutup.
    expect(html).toContain("z-[70]");
    expect(html).toContain("Tautan aktivasi dibuat.");
    expect(html).toContain('aria-label="Tutup pemberitahuan"');
  });

  it("belum memunculkan kotak apa pun sebelum ada kabar", () => {
    const html = renderToStaticMarkup(<Toast toast={null} onTutup={() => undefined} />);
    expect(html).not.toContain("fixed");
    expect(html).not.toContain("Tutup pemberitahuan");
  });
});

describe("UI-TOAST-001 terbaca pembaca layar", () => {
  it("galat memotong pembacaan, kabar berhasil menunggu gilirannya", () => {
    expect(peranToast("galat")).toBe("alert");
    expect(peranToast("berhasil")).toBe("status");
  });

  it("menyiapkan kedua wilayah hidupnya sebelum ada kabar apa pun", () => {
    // Wilayah hidup yang disisipkan bersama teksnya kerap tidak diumumkan sama sekali, jadi
    // keduanya sudah terpasang kosong sejak halaman dibuka.
    const html = renderToStaticMarkup(<Toast toast={null} onTutup={() => undefined} />);
    expect(html).toContain('role="status"></div>');
    expect(html).toContain('role="alert"></div>');
  });

  it("menaruh galat di wilayah alert dan membiarkan wilayah status kosong", () => {
    const html = renderToStaticMarkup(
      <Toast toast={{ id: 9, nada: "galat", pesan: "Tautan aktivasi gagal dibuat." }} onTutup={() => undefined} />,
    );
    expect(html).toContain('role="alert"><span>Tautan aktivasi gagal dibuat.</span></div>');
    expect(html).toContain('role="status"></div>');
  });

  it("menaruh kabar berhasil di wilayah status dan membiarkan wilayah alert kosong", () => {
    const html = renderToStaticMarkup(
      <Toast toast={{ id: 9, nada: "berhasil", pesan: "Pesan aktivasi disalin." }} onTutup={() => undefined} />,
    );
    expect(html).toContain('role="status"><span>Pesan aktivasi disalin.</span></div>');
    expect(html).toContain('role="alert"></div>');
  });

  it("tidak membacakan teks yang sama dua kali", () => {
    // Teks di kotak yang terlihat disembunyikan dari pembaca layar; yang diumumkan hanya
    // wilayah hidupnya.
    const html = renderToStaticMarkup(
      <Toast toast={{ id: 9, nada: "berhasil", pesan: "Pesan aktivasi disalin." }} onTutup={() => undefined} />,
    );
    expect(html).toMatch(/<p aria-hidden="true"[^>]*>Pesan aktivasi disalin\.<\/p>/);
  });
});

describe("UI-TOAST-001 tidak hilang sebelum sempat dibaca", () => {
  it("tidak pernah menghilangkan galat sendiri", () => {
    expect(lamaTampilToast("galat", "Tautan aktivasi gagal dibuat.")).toBeNull();
    expect(lamaTampilToast("galat", "Papan klip ditolak peramban. Pilih dan salin pesan aktivasi secara manual.")).toBeNull();
  });

  it("menahan kabar panjang lebih lama daripada kabar pendek", () => {
    // Pesan terpanjang di alur akun; tenggat yang dipukul rata akan memotongnya di tengah.
    const panjang =
      "Akun Organ Yayasan disiapkan. Aktivasinya lewat Akun SQ: identitas Akun SQ dipetakan oleh Admin Platform, lalu status diubah menjadi Aktif.";
    const pendek = "Tautan aktivasi disalin.";
    expect(lamaTampilToast("berhasil", panjang)!).toBeGreaterThan(lamaTampilToast("berhasil", pendek)!);
    expect(lamaTampilToast("berhasil", panjang)!).toBeGreaterThanOrEqual(7_000);
    // Kabar pendek pun tidak boleh berkelebat.
    expect(lamaTampilToast("berhasil", pendek)!).toBeGreaterThanOrEqual(6_000);
    expect(lamaTampilToast("berhasil", panjang)!).toBeLessThanOrEqual(20_000);
  });
});

describe("UI-TOAST-001 tekanan kedua terlihat seperti tekanan kedua", () => {
  it("memberi nomor baru walau teksnya sama persis", () => {
    // Inti laporan pemakai: tombol yang ditekan lagi harus terlihat bekerja lagi. Nomor yang
    // berubah membuat React mengganti simpulnya, sehingga hitungan mundurnya diulang dan
    // pembaca layar mengumumkannya lagi.
    const pertama = toastBerikutnya(0, "berhasil", "Pesan aktivasi disalin. Tempelkan ke WhatsApp pegawai itu sendiri.");
    const kedua = toastBerikutnya(pertama.id, "berhasil", "Pesan aktivasi disalin. Tempelkan ke WhatsApp pegawai itu sendiri.");
    expect(kedua.pesan).toBe(pertama.pesan);
    expect(kedua.id).not.toBe(pertama.id);
  });

  it("terus naik meski kabar sempat dikosongkan di antara dua tindakan", () => {
    // Tiap tindakan memanggil hapusKabar() dulu; nomornya tetap tidak boleh mengulang dari awal.
    const pertama = toastBerikutnya(0, "berhasil", "Peran berhasil ditambahkan.");
    const kedua = toastBerikutnya(pertama.id, "galat", "Peran gagal disimpan.");
    const ketiga = toastBerikutnya(kedua.id, "berhasil", "Peran berhasil ditambahkan.");
    expect(new Set([pertama.id, kedua.id, ketiga.id]).size).toBe(3);
  });
});

/**
 * Dua saluran lama (`notice` dan `error`) kini satu toast. Puluhan penangan menulis
 * `setNotice("Tersimpan."); setError(null);` — kalau baris kedua menghapus apa pun yang sedang
 * tampil, kabar berhasil tidak pernah terlihat, persis cacat yang hendak diperbaiki.
 */
describe("UI-TOAST-001 mengosongkan satu saluran", () => {
  const berhasil = { id: 7, nada: "berhasil" as const, pesan: "Tersimpan." };
  const galat = { id: 8, nada: "galat" as const, pesan: "Gagal menyimpan." };

  it("tidak menghapus kabar berhasil ketika saluran galat dikosongkan", () => {
    expect(toastSesudahDikosongkan(berhasil, "galat")).toBe(berhasil);
  });

  it("tidak menghapus kabar galat ketika saluran berhasil dikosongkan", () => {
    expect(toastSesudahDikosongkan(galat, "berhasil")).toBe(galat);
  });

  it("menghapus kabar yang saluranNya memang dikosongkan", () => {
    expect(toastSesudahDikosongkan(berhasil, "berhasil")).toBeNull();
    expect(toastSesudahDikosongkan(galat, "galat")).toBeNull();
  });

  it("aman ketika tidak ada kabar yang tampil", () => {
    expect(toastSesudahDikosongkan(null, "galat")).toBeNull();
  });
});
