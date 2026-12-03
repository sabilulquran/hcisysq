/**
 * Menambahkan catatan pintasan formulir ke ledger yang sudah ada.
 *
 *   node apps/web/uji/catat-laporan-pintasan.mjs
 */
import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = dirname(fileURLToPath(import.meta.url));
const LEDGER = join(DIR, "bukti", "ledger.jsonl");
const bukti = JSON.parse(readFileSync(join(DIR, "bukti", "pintasan-formulir-375px.json"), "utf8"));

const laporan = {
  waktu: new Date().toISOString(),
  jenis: "laporan-pintasan-formulir",
  judul: "Pintasan ke formulir yang berada jauh di bawah halaman",

  latar: "Daftar 'aksi utama di bawah layar' berasal dari heuristik regex dan BUKAN 12 defect. Simpan konfigurasi, Terbitkan, dan Mulai ulang mesin memang muncul setelah konteks atau formulir, jadi dibiarkan. Hanya dua yang benar-benar sulit ditemukan yang diperbaiki.",

  perubahan: [
    {
      rute: "/app/training",
      cara: "Tautan 'Catat pelatihan dari pihak luar' di bawah paragraf pembuka, menuju #catat-pelatihan-luar pada formulir yang sudah ada.",
      bukanPerubahan: "Tidak ada formulir baru; tombol kirim tidak dipindah atau digandakan.",
    },
    {
      rute: "/admin/trip-advances",
      cara: "Tautan 'Ke Tarif uang harian' di kepala halaman, menuju #tarif-uang-harian.",
      izin: "Hanya dirender bila hasPermission(session, 'trip_per_diem.manage') — guard yang sama dengan formulir tarif di bawahnya.",
      batasVerifikasi: "Penyembunyian bagi pengguna tanpa izin terbukti dari kode, belum diuji di browser karena sesi uji memegang seluruh izin.",
    },
  ],

  bukti375: bukti.halaman.map((h) => ({
    rute: h.rute,
    pintasanTerlihatDiLayarAwal: h.awal.pintasanDiLayarAwal,
    tinggiPintasan: h.awal.tinggiPintasan,
    ySasaranSebelum: h.awal.yAwalSasaran,
    atasSasaranSetelahLompat: h.sesudah.atasSetelahLompat,
    sasaranMasukLayar: h.sesudah.sasaranDiLayar,
    hash: h.sesudah.hash,
    jumlahTombolKirim: `${h.awal.jumlahTombolKirim} -> ${h.sesudah.jumlahTombolKirim}`,
    halamanMeluap: h.awal.halamanMeluap,
  })),

  gate: { typecheck: "lulus", lint: "0 error, 68 warning lama", test: "801 lulus / 108 berkas", build: "lulus" },

  berkasPaketIni: [
    "apps/web/src/pages/EmployeeTrainingPage.tsx",
    "apps/web/src/pages/AdminTripAdvancesPage.tsx",
  ],
  catatanPaket: "Dua berkas ini bersih: tidak tercampur perubahan sesi lain, jadi dapat ditahap terpisah dari berkas campuran di worktree.",
};

appendFileSync(LEDGER, JSON.stringify(laporan) + "\n");
console.log("laporan pintasan ditambahkan; baris ledger:", readFileSync(LEDGER, "utf8").trim().split("\n").length);
