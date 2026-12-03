/**
 * Menambahkan catatan "strip gulir yang menyembunyikan tujuan" ke ledger yang ada.
 *
 *   node apps/web/uji/catat-laporan-strip.mjs
 */
import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = dirname(fileURLToPath(import.meta.url));
const LEDGER = join(DIR, "bukti", "ledger.jsonl");
const baca = (f) => JSON.parse(readFileSync(join(DIR, "bukti", f), "utf8"));
const sesudah320 = baca("strip-tersembunyi-320px.json");
const sesudah1440 = baca("strip-tersembunyi-1440px.json");

/** Angka sebelum perbaikan, dari pengukuran 320px putaran pertama. */
const SEBELUM = {
  "/admin/reports": { strip: "Pilih laporan", scroll: 714, client: 286, tersembunyi: 3 },
  "/admin/attendance/reports": { strip: "Tabel laporan", scroll: 607, client: 286, tersembunyi: 4 },
  "/admin/committees": { strip: "Bagian Kepanitiaan", scroll: 295, client: 288, tersembunyi: 1 },
  "/admin/employee-cards": { strip: "Bagian Kartu Pegawai", scroll: 308, client: 288, tersembunyi: 1 },
  "/admin/attendance/adms": { strip: "Bagian Manajemen ADMS", scroll: 938, client: 288, tersembunyi: 5 },
  "/admin/help": { strip: "Bagian Pusat Bantuan", scroll: 288, client: 288, tersembunyi: 0 },
};

const perKandidat = sesudah320.kandidat.map((k) => {
  const s = SEBELUM[k.rute];
  const desktop = sesudah1440.kandidat.find((x) => x.rute === k.rute)?.sasaran ?? null;
  return {
    rute: k.rute,
    strip: s?.strip ?? k.nama,
    terbukti: Boolean(s && s.tersembunyi > 0),
    sebelum320: s ? `${s.scroll}/${s.client}, ${s.tersembunyi} tujuan di luar layar` : null,
    sesudah320: k.pemilih
      ? `strip disembunyikan di bawah sm; pemilih ${k.pemilih.tinggi}px memuat ${k.pemilih.jumlahTujuan} tujuan`
      : k.sasaran
        ? `${k.sasaran.scrollWidth}/${k.sasaran.clientWidth}, ${k.sasaran.butirTersembunyi} tersembunyi (tidak diubah)`
        : "tidak terukur",
    desktop1440: desktop ? `${desktop.scrollWidth}/${desktop.clientWidth}, ${desktop.butirTersembunyi} tersembunyi` : "tidak terukur",
    perbaikan: s && s.tersembunyi > 0
      ? "PemilihBagian untuk layar sempit; deret di layar lebar tidak diubah"
      : "tidak diubah",
  };
});

const laporan = {
  waktu: new Date().toISOString(),
  jenis: "laporan-strip-gulir",
  judul: "Kelompok navigasi yang menyembunyikan tujuan di balik gulir mendatar",
  latar: "Detektor jumlah baris tidak menangkap pola ini: strip yang menggulir selalu terbaca satu baris. Yang dipakai di sini adalah perbandingan scrollWidth terhadap clientWidth ditambah pemeriksaan apakah tujuan terakhir berada di dalam kotak strip.",
  koreksiPath: "AdminHrReportsPage dipasang di /admin/reports, bukan /admin/hr-reports; pengukuran pertama memakai path yang salah sehingga stripnya terbaca 'tidak ditemukan'.",
  perKandidat,
  tidakDisentuh: {
    "/admin/help (Bagian Pusat Bantuan)": "tidak bergejala: 288/288 di 320px, 343/343 di 375px, nol tujuan tersembunyi",
    "chip topik EmployeeHelp": "kontrol penyaring, bukan navigasi",
    "area tabel overflow-x-auto": "memang perlu digulir ke samping",
    "temuan 1px /admin/reports dan /app/help": "false positive sr-only; tidak diubah",
  },
  gate: { typecheck: "lulus", lint: "0 error, 68 warning lama", test: "801 lulus / 108 berkas", build: "lulus" },
  deltaTambahanUntukDraft: [
    "apps/web/src/components/attendance/adms/AdmsManagementNav.tsx",
    "apps/web/src/pages/AdminHrReportsPage.tsx",
    "apps/web/src/pages/AdminAttendanceReportsPage.tsx",
    "apps/web/src/pages/AdminCommitteesPage.tsx",
    "apps/web/src/pages/AdminEmployeeCardsPage.tsx",
  ],
  catatanDelta: "Kelima berkas ini bersih dari perubahan sesi lain. Tidak termasuk: apps/web/uji/** (skrip dan bukti), WizardSteps.tsx, AdminEmployeeCardPrintPage.tsx, dan berkas PR #432.",
  git: "Belum dijalankan: perintah penahapan memerlukan persetujuan interaktif yang tidak tersedia di sesi ini.",
};

appendFileSync(LEDGER, JSON.stringify(laporan) + "\n");
console.log("laporan strip ditambahkan; baris ledger:", readFileSync(LEDGER, "utf8").trim().split("\n").length);
for (const k of perKandidat) console.log(` ${k.rute.padEnd(28)} terbukti=${k.terbukti} ${k.sebelum320 ?? "-"} -> ${k.sesudah320}`);
