/**
 * UI-TOAST-001 — penjaga sapuan pemberitahuan halaman admin.
 *
 * Owner menekan "Buat tautan aktivasi" dari tengah daftar pegawai yang panjang, pesannya muncul
 * sebagai spanduk di puncak halaman yang sudah jauh di atas layar, dan ia menyimpulkan tombolnya
 * rusak. Uji ini menjaga dua hal sekaligus: halaman yang sudah dipindahkan tidak boleh kembali
 * memakai spanduk, dan halaman yang masih memakainya tercatat terang-terangan di sini, bukan
 * tersembunyi di dalam kode.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR_HALAMAN = join(__dirname);

function baca(nama: string): string {
  return readFileSync(join(DIR_HALAMAN, nama), "utf8");
}

/** Halaman yang sudah memakai UI-TOAST-001. Cabut perbaikannya, uji ini merah. */
const SUDAH_DIPINDAH = [
  "AdminAccessPage.tsx",
  "AdminAdmsDeviceDataPage.tsx",
  "AdminAdmsDeviceDiagnosticsPage.tsx",
  "AdminAdmsDeviceMaintenancePage.tsx",
  "AdminAdmsDeviceOperationsPage.tsx",
  "AdminAdmsDevicePhysicalParityPage.tsx",
  "AdminAdmsDeviceSettingsPage.tsx",
  "AdminAdmsDeviceTransactionsPage.tsx",
  "AdminAdmsJobsPage.tsx",
  "AdminAnnouncementsPage.tsx",
  "AdminAttendanceCorrectionsPage.tsx",
  "AdminAttendanceOvertimePage.tsx",
  "AdminAttendanceRosterPage.tsx",
  "AdminEmployeeDetailPage.tsx",
  "AdminJobClassificationsPage.tsx",
  "AdminOrganizationPage.tsx",
  "AdminOrganizationPage.tsx",
  "AdminPayslipsPage.tsx",
];

/**
 * Halaman yang sengaja masih memakai spanduk, dengan alasannya. Daftar ini bukan izin permanen:
 * `docs/design/ui-guidelines.md` mewajibkan halaman di sini diperbaiki saat disentuh.
 */
const BELUM_DIPINDAH: Record<string, string> = {
  "AdminAdmsDeviceOverviewPage.tsx": "ringkasan baca-saja, pemberitahuannya menempel pada kartu yang bersangkutan",
  "AdminAdmsDevicePhysicalDeliveryPanel.tsx": "panel kecil, pesannya sudah berdiri tepat di atas tombolnya sendiri",
  "AdminAdmsDeviceUsersPage.tsx": "satu state error dipakai juga sebagai pesan validasi di dalam dialog ganti pegawai; memisahkannya perubahan perilaku, bukan pemindahan",
  "AdminAttendanceConfigPages.tsx": "belum disapu",
  "AdminAttendanceOvertimeRulesPage.tsx": "belum disapu",
  "AdminAttendancePlannerPage.tsx": "belum disapu",
  "AdminAttendanceShiftSwapsPage.tsx": "belum disapu",
  "AdminCommitteesPage.tsx": "belum disapu",
  "AdminDataChangeRequestsPage.tsx": "belum disapu",
  "AdminDocumentsPage.tsx": "belum disapu",
  "AdminEmployeeCardsPage.tsx": "belum disapu",
  "AdminHelpPage.tsx": "belum disapu",
  "AdminLeaveCriticalPeriodsPage.tsx": "belum disapu",
  "AdminLettersPage.tsx": "belum disapu",
  "AdminLoansPage.tsx": "belum disapu",
  "AdminPayrollPeriodPage.tsx": "belum disapu",
  "AdminPayrollReferencePage.tsx": "belum disapu",
  "AdminPerformancePage.tsx": "belum disapu",
  "AdminReimbursementsPage.tsx": "belum disapu",
  "AdminRewardsPage.tsx": "belum disapu",
  "AdminTrainingPage.tsx": "belum disapu",
  "AdminTripAdvancesPage.tsx": "belum disapu",
  "AdminTripsPage.tsx": "belum disapu",
  "AdminWorkArrangementsPage.tsx": "belum disapu",
};

const SPANDUK_LAMA = /\{(notice|error) \?/;

describe("UI-TOAST-001 pada halaman admin", () => {
  it.each(Array.from(new Set(SUDAH_DIPINDAH)))("%s memakai toast, bukan spanduk", (nama) => {
    const isi = baca(nama);
    expect(isi).toContain('from "@/components/useKabar"');
    expect(isi).toContain("useKabar()");
    expect(isi).toMatch(/<Toast toast=\{toast\} onTutup=\{hapusKabar\} \/>/);
    expect(isi).not.toMatch(SPANDUK_LAMA);
    // Tidak ada lagi sepasang state notice/error yang jadi asal spanduk itu.
    expect(isi).not.toContain("const [notice, setNotice] = useState<string | null>(null);");
  });

  it("tidak ada halaman admin baru yang memakai spanduk puncak halaman", () => {
    const masih = readdirSync(DIR_HALAMAN)
      .filter((nama) => nama.startsWith("Admin") && nama.endsWith(".tsx") && !nama.endsWith(".test.tsx"))
      .filter((nama) => SPANDUK_LAMA.test(baca(nama)) && baca(nama).includes("const [notice, setNotice] = useState<string | null>(null);"));
    expect(masih.sort()).toEqual(Object.keys(BELUM_DIPINDAH).sort());
  });

  it("kotak tautan aktivasi di detail pegawai menarik pandangan ke dirinya", () => {
    // Tombolnya berdiri jauh di bawah halaman, kotaknya di puncak: tanpa sorotan ini pemakai yang
    // sudah menggulir tidak melihat tautan yang baru saja ia buat, lalu menekan tombolnya lagi —
    // dan tekanan kedua menggugurkan tautan yang pertama.
    const isi = baca("AdminEmployeeDetailPage.tsx");
    expect(isi).toContain('from "@/components/sorotHasil"');
    expect(isi).toContain("useSorotHasil<HTMLElement>(activationLink ? activationLink.url : null)");
    expect(isi).toMatch(/<section ref=\{kotakTautan\} tabIndex=\{-1\}/);
  });

  it("setiap halaman yang ditinggalkan punya alasan tertulis", () => {
    for (const [nama, alasan] of Object.entries(BELUM_DIPINDAH)) {
      expect(alasan.length, nama).toBeGreaterThan(5);
    }
  });
});
