import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { employeeServices } from "@/lib/employeeServices";
import type { MyPositionPlacement } from "@/lib/myPosition";
import {
  ApproverPreview,
  AssessmentMeasures,
  PlacementSection,
  PositionChain,
} from "@/pages/EmployeeMyPositionPage";

// ORG-017 Paket 1. Nama orang di berkas ini karangan; tidak ada data pegawai sungguhan.

const seat = (positionTitle: string | null, name: string | null, extra: Partial<MyPositionPlacement["chain"][number]> = {}) => ({
  unitName: "SDIT Sabilul Qur'an",
  positionTitle,
  name,
  acting: false,
  filled: name !== null,
  heldByAccount: false,
  isMe: false,
  isDirectManager: false,
  ...extra,
});

const placement = (overrides: Partial<MyPositionPlacement> = {}): MyPositionPlacement => ({
  placed: true,
  unit: { name: "SDIT Sabilul Qur'an", path: ["Yayasan Sabilul Qur'an", "SDIT Sabilul Qur'an"] },
  position: { title: "Wakil Kepala Kurikulum" },
  chain: [
    seat("Ketua Yayasan", "Hasan Basri"),
    seat("Kepala Sekolah", "Nurul Hidayah", { isDirectManager: true }),
    seat("Wakil Kepala Kurikulum", "Ahmad Fauzi", { isMe: true }),
  ],
  directManager: { unitName: "SDIT Sabilul Qur'an", positionTitle: "Kepala Sekolah", name: "Nurul Hidayah", acting: false, filled: true, heldByAccount: false },
  reports: [],
  reportsTotal: 0,
  peers: [],
  peersTotal: 0,
  ...overrides,
});

describe("ORG-017 rantai jabatan", () => {
  it("menandai saya dan atasan langsung, dan menyebut unitnya", () => {
    const html = renderToStaticMarkup(<PositionChain chain={placement().chain} />);
    expect(html).toContain("Anda");
    expect(html).toContain("Atasan langsung");
    expect(html).toContain("Ketua Yayasan");
    expect(html).toContain("Nurul Hidayah");
  });

  it("kursi kosong tetap tampil sebagai kursi, bukan dihilangkan", () => {
    const html = renderToStaticMarkup(<PositionChain chain={[seat("Kepala Sekolah", null)]} />);
    expect(html).toContain("Kepala Sekolah");
    expect(html).toContain("Belum ada pejabat");
  });

  it("membedakan kursi pengurus yayasan dari kursi yang namanya tidak terbaca", () => {
    const organ = renderToStaticMarkup(
      <PositionChain chain={[seat("Ketua Yayasan", null, { filled: true, heldByAccount: true })]} />,
    );
    expect(organ).toContain("Dijabat pengurus yayasan");

    const unnamed = renderToStaticMarkup(
      <PositionChain chain={[seat("Ketua Yayasan", null, { filled: true })]} />,
    );
    expect(unnamed).toContain("Nama pejabat tidak tersedia");
    expect(unnamed).not.toContain("Dijabat pengurus yayasan");
  });

  it("pelaksana tugas disebut Plt", () => {
    const html = renderToStaticMarkup(<PositionChain chain={[seat("Kepala Sekolah", "Dewi Lestari", { acting: true })]} />);
    expect(html).toContain("Dewi Lestari · Plt");
  });

  it("pegawai tanpa jabatan disebut anggota unitnya, bukan kursi kosong", () => {
    const html = renderToStaticMarkup(<PositionChain chain={[seat(null, "Siti Aminah", { isMe: true })]} />);
    expect(html).toContain("Anggota SDIT Sabilul Qur&#x27;an");
    expect(html).not.toContain("Belum ada pejabat");
  });
});

describe("ORG-017 aturan tampil dan sembunyi (§4)", () => {
  it("tanpa rubrik, bagian Ukuran penilaian tidak dirender sama sekali", () => {
    expect(renderToStaticMarkup(<AssessmentMeasures indicators={null} />)).toBe("");
    expect(renderToStaticMarkup(<AssessmentMeasures indicators={{ indicators: [] }} />)).toBe("");
  });

  it("tanpa rantai penyetuju, bagiannya tidak dirender sama sekali", () => {
    expect(renderToStaticMarkup(<ApproverPreview chain={null} />)).toBe("");
    expect(renderToStaticMarkup(<ApproverPreview chain={[]} />)).toBe("");
  });

  it("tidak pernah menampilkan teks contoh visi, misi, atau uraian jabatan", () => {
    const html = renderToStaticMarkup(<PlacementSection placement={placement()} />);
    for (const forbidden of ["Visi", "Misi", "Uraian jabatan", "belum diisi", "Contoh"]) {
      expect(html).not.toContain(forbidden);
    }
  });

  it("rubrik tampil dengan bobotnya", () => {
    const html = renderToStaticMarkup(
      <AssessmentMeasures indicators={{ indicators: [{ label: "Hasil kerja", description: "Mutu tugas pokok.", weight: 30 }] }} />,
    );
    expect(html).toContain("Hasil kerja");
    expect(html).toContain("30%");
  });

  it("penyetuju tampil berurutan dengan sebutan rungnya", () => {
    const html = renderToStaticMarkup(
      <ApproverPreview chain={[{ name: "Nurul Hidayah", sources: ["DIRECT_MANAGER"] }, { name: "Hasan Basri", sources: ["UNIT_APPROVER"] }]} />,
    );
    expect(html.indexOf("Nurul Hidayah")).toBeLessThan(html.indexOf("Hasan Basri"));
    expect(html).toContain("Atasan langsung");
    expect(html).toContain("Penyetuju unit");
  });
});

describe("ORG-017 pegawai yang belum ada di bagan", () => {
  it("tetap mendapat halaman, dengan keterangan dan tanpa rantai kosong", () => {
    const html = renderToStaticMarkup(<PlacementSection placement={placement({ placed: false, chain: [], position: null, unit: null, directManager: null })} />);
    expect(html).toContain("belum tercatat pada bagan organisasi");
    expect(html).toContain("Hubungi Human Capital");
  });

  it("bawahan dan rekan yang dipotong menyebut sisanya", () => {
    const html = renderToStaticMarkup(<PlacementSection placement={placement({
      reports: [{ unitName: "SDIT Sabilul Qur'an", positionTitle: null, name: "Dewi Lestari", acting: false, filled: true, heldByAccount: false }],
      reportsTotal: 51,
    })} />);
    expect(html).toContain("50 orang lainnya tidak ditampilkan");
  });
});

describe("ORG-017 penemuan layanan", () => {
  it("Jabatan Saya ada di katalog Semua Layanan dan menunjuk rutenya", () => {
    const service = employeeServices.find((item) => item.key === "my-position");
    expect(service?.href).toBe("/app/my-position");
    expect(service?.stage).toBe("available");
  });
});
