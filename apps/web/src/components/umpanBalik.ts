/**
 * UI-TOAST-001 — umpan balik tindakan yang terlihat tanpa menggulir.
 *
 * Sebelum ini, panel Akun & Akses menaruh pemberitahuan di puncak halaman. Pada daftar pegawai
 * yang panjang, pemakai yang sudah menggulir ke bawah tidak melihat apa pun terjadi setelah
 * menekan tombol, lalu menyimpulkan tombolnya rusak dan menekannya lagi. Pada AUTH-003-WA tiap
 * tekanan menggugurkan tautan aktivasi sebelumnya, jadi "tidak terlihat" itu bukan soal rasa.
 *
 * Berkas ini hanya memuat keputusannya, tanpa JSX, supaya bisa diuji apa adanya.
 */

export type NadaToast = "berhasil" | "galat";

export type Toast = {
  /** Naik tiap kali pesan ditampilkan, termasuk ketika teksnya persis sama. */
  id: number;
  nada: NadaToast;
  pesan: string;
};

/**
 * `alert` memotong pembacaan yang sedang berjalan, `status` menunggu gilirannya. Galat pantas
 * memotong; kabar berhasil tidak.
 */
export function peranToast(nada: NadaToast): "status" | "alert" {
  return nada === "galat" ? "alert" : "status";
}

/** Dibaca pelan-pelan: sekitar tiga kata sedetik, sudah termasuk jeda menemukan toast-nya. */
const MS_PER_KATA = 350;
const MINIMUM_MS = 6_000;
const MAKSIMUM_MS = 20_000;

/**
 * Berapa lama toast bertahan sebelum hilang sendiri, atau `null` bila tidak pernah.
 *
 * Galat tidak pernah hilang sendiri: pemakai harus sempat membacanya dan menutupnya sendiri.
 * Kabar berhasil hilang, tetapi lamanya mengikuti panjang pesan — beberapa pesan di alur akun
 * panjangnya tiga baris dan akan terpotong oleh tenggat yang dipukul rata.
 */
export function lamaTampilToast(nada: NadaToast, pesan: string): number | null {
  if (nada === "galat") return null;
  const kata = pesan.trim().split(/\s+/).filter(Boolean).length;
  return Math.min(MAKSIMUM_MS, Math.max(MINIMUM_MS, kata * MS_PER_KATA));
}

/**
 * Toast berikutnya selalu ber-`id` baru, walau teksnya sama dengan yang baru saja tampil.
 *
 * Inilah inti perbaikannya: menekan "Salin pesan" dua kali harus terlihat dua kali. Dengan `id`
 * baru, React mengganti simpulnya, sehingga hitungan mundurnya diulang dan pembaca layar
 * mengumumkannya lagi. `nomorTerakhir` disimpan di luar state toast supaya nomornya tetap naik
 * meski toast sempat dikosongkan di antara dua tindakan.
 */
export function toastBerikutnya(nomorTerakhir: number, nada: NadaToast, pesan: string): Toast {
  return { id: nomorTerakhir + 1, nada, pesan };
}

/**
 * Mengosongkan satu saluran tidak boleh menghapus kabar saluran lain. Banyak penangan menulis
 * `setNotice("Tersimpan."); setError(null);` — dulu itu dua state terpisah, sekarang satu toast,
 * jadi tanpa penjagaan ini baris kedua menghapus kabar berhasil sebelum sempat terbaca.
 */
export function toastSesudahDikosongkan(sekarang: Toast | null, nada: NadaToast): Toast | null {
  if (sekarang === null) return null;
  return sekarang.nada === nada ? null : sekarang;
}
