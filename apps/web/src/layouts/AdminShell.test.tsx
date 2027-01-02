import { FileText, LayoutDashboard, UsersRound, WalletCards } from "lucide-react";
import { describe, expect, it } from "vitest";

import { adminMobileItems } from "@/layouts/AdminShell";
import type { ShellNavItem } from "@/layouts/CoreShell";

/**
 * UX-NAV-001: bilah navigasi bawah administrasi. Daftar yang masuk ke sini sudah disaring izin
 * oleh `permittedGroups`, jadi uji ini memberi menu yang sudah tampil di sidebar dan memeriksa
 * mana yang naik ke bilah — bukan siapa boleh melihat apa.
 */

function item(key: string, label: string, href: string): ShellNavItem {
  return { key, label, href, icon: LayoutDashboard };
}

const hcLengkap: ShellNavItem[] = [
  item("overview", "Ringkasan", "/admin"),
  { ...item("employees", "Daftar Pegawai", "/admin/employees"), icon: UsersRound },
  item("attendance", "Ringkasan", "/admin/attendance"),
  item("leave", "Kebijakan Cuti", "/admin/leave"),
  { ...item("payslips", "Pengelolaan Slip Gaji", "/admin/payslips"), icon: WalletCards },
];

describe("UX-NAV-001 bilah bawah administrasi", () => {
  it("memberi akun HC empat tujuan utamanya", () => {
    const items = adminMobileItems(hcLengkap, "overview");

    expect(items.map((entry) => entry.shortLabel)).toEqual(["Ringkasan", "Pegawai", "Kehadiran", "Cuti"]);
    expect(items).toHaveLength(4);
  });

  it("menandai seluruh bagian Kehadiran, bukan hanya layar ringkasannya", () => {
    const items = adminMobileItems(hcLengkap, "attendance-adms");

    expect(items.find((entry) => entry.key === "attendance")?.active).toBe(true);
  });

  it("mengisi slot kosong dari menu yang memang boleh dibuka akun ini", () => {
    // Akun dengan izin sempit (dokumen, kepanitiaan, slip gaji): tanpa pengisian, bilahnya menyusut
    // jadi satu tab dan seluruh pekerjaan hariannya pindah ke balik lembar "Lainnya".
    const sempit: ShellNavItem[] = [
      item("overview", "Ringkasan", "/admin"),
      { ...item("documents", "Dokumen Kepegawaian", "/admin/documents"), icon: FileText },
      { ...item("committees", "Kepanitiaan", "/admin/committees"), icon: UsersRound },
      { ...item("payslips", "Pengelolaan Slip Gaji", "/admin/payslips"), icon: WalletCards },
    ];

    const items = adminMobileItems(sempit, "overview");

    expect(items.map((entry) => entry.shortLabel)).toEqual(["Ringkasan", "Dokumen", "Panitia", "Slip Gaji"]);
    expect(items.map((entry) => entry.href)).toEqual(["/admin", "/admin/documents", "/admin/committees", "/admin/payslips"]);
  });

  it("tidak pernah memunculkan tujuan di luar menu yang sudah disaring izin", () => {
    const hanyaLaporan: ShellNavItem[] = [
      item("overview", "Ringkasan", "/admin"),
      item("reports", "Laporan HR", "/admin/reports"),
    ];

    const items = adminMobileItems(hanyaLaporan, "reports");

    expect(items.map((entry) => entry.href)).toEqual(["/admin", "/admin/reports"]);
    expect(items.some((entry) => entry.href.startsWith("/admin/employees"))).toBe(false);
  });

  it("tidak mengulang tujuan yang sama di dua slot", () => {
    const items = adminMobileItems(hcLengkap, "overview");

    expect(new Set(items.map((entry) => entry.key)).size).toBe(items.length);
  });
});
