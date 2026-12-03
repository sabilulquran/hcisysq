// Navigasi bagian: strip untuk layar lebar, pemilih untuk layar sempit.
//
// Invarian yang dijaga sama untuk kedua bentuk: seluruh tujuan dapat ditemukan tanpa
// menggeser layar, tujuan yang tidak diizinkan tidak pernah dirender, dan bagian yang
// sedang dibuka disebut namanya — bukan hanya ditandai warna.

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DeviceDetailNavigation } from "@/components/attendance/device-admin/DeviceDetailShell";
import { PemilihBagian, SectionTabs } from "@/components/navigation/SectionNav";
import type { AuthSession } from "@/types/hcis";

const sesi = (permissions: string[]): AuthSession => ({
  principal: { id: "uji", email: "uji@uji.invalid", principalType: "EMPLOYEE" },
  expiresAt: "2099-01-01T00:00:00Z",
  authorization: { organizationPermissions: permissions },
});

describe("navigasi bagian perangkat", () => {
  const render = (section: Parameters<typeof DeviceDetailNavigation>[0]["section"], izin: string[]) =>
    renderToStaticMarkup(
      <DeviceDetailNavigation baseHref="/admin/attendance/devices/uji" section={section} session={sesi(izin)} />,
    );

  const izinPenuh = [
    "attendance.devices.read",
    "attendance.devices.configure",
    "attendance.devices.operate",
    "attendance.devices.export",
  ];

  it("memberi pemilih di layar sempit dan strip di layar lebar, tanpa gulir mendatar", () => {
    const html = render("maintenance", izinPenuh);
    expect(html).toContain("<details");
    expect(html).toContain("sm:hidden");
    expect(html).toContain("hidden flex-wrap");
    // Gulir mendatar ditolak pada audit 30 Nov temuan 1: tujuan paling kanan tidak terlihat.
    expect(html).not.toContain("overflow-x-auto");
  });

  it("menyebut bagian yang sedang dibuka pada tombol pemilih", () => {
    const html = render("maintenance", izinPenuh);
    const ringkasan = html.slice(html.indexOf("<summary"), html.indexOf("</summary>"));
    expect(ringkasan).toContain("Maintenance");
    expect(ringkasan).toContain("Bagian mesin fingerprint: Maintenance");
  });

  it("merender setiap tujuan yang diizinkan sebagai tautan sungguhan", () => {
    const html = render("maintenance", izinPenuh);
    for (const suffix of ["", "/users", "/data", "/transactions", "/settings", "/maintenance"]) {
      expect(html).toContain(`href="/admin/attendance/devices/uji${suffix}"`);
    }
  });

  it("tetap menyembunyikan tujuan yang tidak boleh dibuka sesi ini", () => {
    const terbatas = render("overview", ["attendance.devices.read"]);
    expect(terbatas).toContain("<details");
    expect(terbatas).not.toContain("/biometrics");
    expect(terbatas).not.toContain("/settings");
    expect(terbatas).not.toContain("/operations");
    expect(terbatas).not.toContain("/diagnostics");
  });
});

describe("pemilih bagian bersama", () => {
  const butir = [
    { key: "satu", label: "Bagian satu" },
    { key: "dua", label: "Bagian dua" },
  ];

  it("memakai kata depan yang sesuai, sehingga penyaring tidak disebut bagian", () => {
    const html = renderToStaticMarkup(
      <PemilihBagian label="Status perbaikan absen" prefiks="Status" active="dua" items={butir} onSelect={() => {}} />,
    );
    expect(html).toContain("Status: ");
    expect(html).toContain("Status perbaikan absen: Bagian dua");
    expect(html).not.toContain("Bagian: ");
  });

  it("merender pilihan keadaan sebagai tombol, bukan tautan", () => {
    const html = renderToStaticMarkup(
      <SectionTabs label="Bagian uji" active="satu" items={butir} onSelect={() => {}} />,
    );
    expect(html).toContain("<button");
    expect(html).not.toContain("<a href");
    // Keduanya tetap ada di DOM: tidak ada pilihan yang hilang di layar sempit.
    expect(html).toContain("Bagian satu");
    expect(html).toContain("Bagian dua");
  });
});
