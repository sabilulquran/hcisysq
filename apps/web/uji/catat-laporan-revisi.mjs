/**
 * Menambahkan satu catatan laporan revisi ke ledger yang sudah ada.
 * Tidak membuat berkas laporan baru dan tidak mengubah baris lama.
 *
 *   node apps/web/uji/catat-laporan-revisi.mjs
 */
import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = dirname(fileURLToPath(import.meta.url));
const LEDGER = join(DIR, "bukti", "ledger.jsonl");
const baca = (f) => {
  try { return JSON.parse(readFileSync(join(DIR, "bukti", f), "utf8")); } catch { return null; }
};
const pilihan = (f) => (baca(f)?.langkah ?? [])
  .filter((l) => l.nama?.startsWith("pilih"))
  .map((l) => ({ pilih: l.nama, param: l.paramStatus, sesuai: l.paramSesuai, ringkas: l.sesudah?.ringkas }));

const laporan = {
  waktu: new Date().toISOString(),
  jenis: "laporan-revisi",
  judul: "Revisi Koreksi 44px dan DocumentRegister Back",

  keputusan44px: {
    masalah: "Lima chip penyaring status tingginya 34px dan tetap dua baris di 320px.",
    keputusan: "Di bawah 640px kelimanya menjadi satu pemilih <details> setinggi 44px berlabel 'Status: <aktif>'. Deret chip di layar lebar tidak diubah.",
    alasanTanpaParamUrl: "Penyaring status tidak pernah menulis URL, sebelum maupun sesudah perubahan ini (changeFilter hanya keadaan React). Menambah parameter URL baru akan mengubah perilaku, jadi sengaja tidak dilakukan; yang dibuktikan adalah parameter API dan hasil daftarnya.",
    terukur: { tinggiPemilih320: 44, navTerlihat320: false, tinggiChipDesktop: 34, barisChipDesktop: 1, halamanMeluap: false },
  },

  buktiStatusKoreksi: {
    fixture: "submitted=27 approved=15 rejected=12 cancelled=6 (total 60)",
    px320: pilihan("status-koreksi-320px.json"),
    px1440: pilihan("status-koreksi-1440px.json"),
    kesimpulan: "Parameter status dan hasil tersaring identik di 320px dan 1440px.",
  },

  buktiJenisSurat: {
    langkah: (baca("jenis-surat-320px.json")?.langkah ?? []).map((l) => ({
      langkah: l.nama, url: l.url, aktif: l.aktifChip, tinggiPemilih: l.tinggiPemilih,
      urlPulih: l.urlPulih, jenisPulih: l.jenisPulih, hasilPulih: l.hasilPulih,
    })),
    batas: "Register kosong pada fixture ini, jadi pemulihan HASIL hanya terbukti terhadap daftar kosong; URL dan jenis terbukti pulih.",
  },

  gate: { typecheck: "lulus", lint: "0 error, 68 warning lama", test: "801 lulus / 108 berkas", build: "lulus" },

  commit: {
    status: "TIDAK DILAKUKAN",
    sebab: "Penahapan dan commit memerlukan persetujuan interaktif; sesi ini non-interaktif sehingga ditolak sistem izin. Tidak dicari jalan pintas.",
    headSaatIni: "af25dd1c",
    paketReview: [
      "patch-navigasi-ponsel-2026-12-01.diff (13 berkas terlacak)",
      "SectionNav-baru-2026-12-01.tsx (berkas baru)",
      "SectionNav-test-baru-2026-12-01.tsx (berkas baru)",
    ],
    siapDiCommit: [
      "apps/web/src/components/navigation/SectionNav.tsx (baru)",
      "apps/web/src/components/navigation/SectionNav.test.tsx (baru)",
      "apps/web/src/components/attendance/device-admin/DeviceDetailShell.tsx",
      "apps/web/src/components/attendance/workforce/AttendanceWorkforceShell.tsx",
      "apps/web/src/components/documents/DocumentRegister.tsx",
      "apps/web/src/pages/AdminAttendanceCorrectionsPage.tsx",
      "apps/web/src/pages/AdminAttendanceOvertimePage.tsx",
      "apps/web/src/pages/AdminEmployeeDetailPage.tsx",
      "apps/web/src/pages/AdminEmployeeDocumentsPage.tsx",
      "apps/web/src/pages/AdminLettersPage.tsx",
      "apps/web/src/pages/AdminOrganizationPage.tsx",
      "apps/web/src/pages/AdminPayrollReferencePage.tsx",
      "apps/web/src/pages/AdminTrainingPage.tsx",
      "apps/web/src/pages/EmployeePerformancePage.tsx",
      "apps/web/src/pages/EmployeeDetailPopups.test.tsx",
    ],
    sengajaTidakDimasukkan: {
      "components/wizard/WizardSteps.tsx": "PR #433",
      "pages/EmployeeSpecialLeavePage.tsx": "PR #433",
      "pages/EmployeeWorkArrangementsPage.tsx": "PR #433",
      "pages/AdminEmployeeCardPrintPage.tsx": "patch CardPrint lama, asal belum jelas",
      "layouts/AppShell.tsx": "PR #432",
      "components/attendance/EmployeeAttendanceNavigation.tsx": "PR #432",
      "pages/EmployeeMobileAttendancePage.tsx": "PR #432",
      "pages/EmployeeShiftSwapPage.tsx": "PR #432",
      "pages/EmployeeAttendanceLayout.test.tsx": "PR #432",
      "AttendanceDiscovery.test.tsx": "berisi perubahan #432; test pemilih dipindah ke SectionNav.test.tsx supaya berkas ini tetap milik #432",
      "pages/EmployeeTeamOvertimePage.tsx": "bercampur perubahan sesi lain; perbaikan tab 320px tertinggal di worktree",
      "apps/web/uji/**": "fixture, skrip, sesi, dan bukti mentah",
    },
  },

  ci: "belum dijalankan: tidak ada commit dan tidak ada push",
};

appendFileSync(LEDGER, JSON.stringify(laporan) + "\n");
console.log("laporan ditambahkan; baris ledger:", readFileSync(LEDGER, "utf8").trim().split("\n").length);
