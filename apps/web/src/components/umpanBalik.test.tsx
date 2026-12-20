import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Toast } from "@/components/Toast";
import { lamaTampilToast, peranToast, toastBerikutnya } from "@/components/umpanBalik";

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

  it("tidak menyisakan apa pun ketika tidak ada kabar", () => {
    expect(renderToStaticMarkup(<Toast toast={null} onTutup={() => undefined} />)).toBe("");
  });
});

describe("UI-TOAST-001 terbaca pembaca layar", () => {
  it("galat memotong pembacaan, kabar berhasil menunggu gilirannya", () => {
    expect(peranToast("galat")).toBe("alert");
    expect(peranToast("berhasil")).toBe("status");
  });

  it("memakai peran itu pada simpul yang benar-benar dirender", () => {
    const galat = renderToStaticMarkup(
      <Toast toast={{ id: 9, nada: "galat", pesan: "Tautan aktivasi gagal dibuat." }} onTutup={() => undefined} />,
    );
    expect(galat).toContain('role="alert"');
    const berhasil = renderToStaticMarkup(
      <Toast toast={{ id: 9, nada: "berhasil", pesan: "Pesan aktivasi disalin." }} onTutup={() => undefined} />,
    );
    expect(berhasil).toContain('role="status"');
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
