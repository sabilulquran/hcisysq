import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { employeeServices } from "@/lib/employeeServices";
import {
  toChartNodes,
  toChartPositions,
  type EmployeeOrganizationChart,
} from "@/lib/employeeOrganizationChart";
import { ChartLegend } from "@/pages/EmployeeOrganizationPage";

// ORG-017 Paket 2. Nama orang di berkas ini karangan; tidak ada data pegawai sungguhan.

const chart = (overrides: Partial<EmployeeOrganizationChart> = {}): EmployeeOrganizationChart => ({
  asOf: "2026-12-26",
  published: true,
  units: [
    { key: "u1", name: "Yayasan Sabilul Qur'an", parentKey: null, nodeType: "FOUNDATION", memberCount: 4, leaderPositionKey: "p1", visualRankOffset: 0 },
    { key: "u2", name: "SDIT Sabilul Qur'an", parentKey: "u1", nodeType: "UNIT", memberCount: 25, leaderPositionKey: "p2", visualRankOffset: 1 },
  ],
  positions: [
    { key: "p1", unitKey: "u1", title: "Ketua Yayasan", parentPositionKey: null, holderName: "Hasan Basri", filled: true, acting: false, visualRankOffset: 0 },
    { key: "p2", unitKey: "u2", title: "Kepala Sekolah", parentPositionKey: "p1", holderName: "Nurul Hidayah", filled: true, acting: true, visualRankOffset: 0 },
    { key: "p3", unitKey: "u1", title: "Bendahara", parentPositionKey: "p1", holderName: null, filled: false, acting: false, visualRankOffset: 0 },
    { key: "p4", unitKey: "u1", title: "Ketua Pengurus", parentPositionKey: null, holderName: null, filled: true, acting: false, visualRankOffset: 0 },
  ],
  me: { unitKey: "u2", positionKey: "p2" },
  truncated: false,
  ...overrides,
});

describe("ORG-017 Paket 2: jawaban API dibawa ke bentuk bagan", () => {
  it("membawa induk, jumlah anggota, kursi pemimpin, dan pergeseran tampilan apa adanya", () => {
    const nodes = toChartNodes(chart());
    expect(nodes.map((node) => [node.stableKey, node.parentNodeKey, node.memberCount, node.leaderPositionKey, node.visualRankOffset])).toEqual([
      ["u1", null, 4, "p1", 0],
      ["u2", "u1", 25, "p2", 1],
    ]);
  });

  it("menempatkan pejabat tetap dan Plt pada kolomnya masing-masing", () => {
    const positions = toChartPositions(chart());
    const tetap = positions.find((item) => item.stableKey === "p1")!;
    const plt = positions.find((item) => item.stableKey === "p2")!;

    expect(tetap.primaryIncumbent?.employeeName).toBe("Hasan Basri");
    expect(tetap.actingIncumbent).toBeNull();
    expect(plt.actingIncumbent?.employeeName).toBe("Nurul Hidayah");
    expect(plt.primaryIncumbent).toBeNull();
  });

  it("membiarkan kursi kosong tetap kosong, dan kursi pengurus tetap terbaca terisi", () => {
    const positions = toChartPositions(chart());
    const kosong = positions.find((item) => item.stableKey === "p3")!;
    const pengurus = positions.find((item) => item.stableKey === "p4")!;

    expect(kosong.primaryIncumbent).toBeNull();
    expect(kosong.actingIncumbent).toBeNull();
    expect(pengurus.primaryIncumbent?.employeeName).toBe("Dijabat pengurus yayasan");
  });

  it("tidak pernah membawa id pegawai, karena API memang tidak mengirimkannya", () => {
    const serialized = JSON.stringify(toChartPositions(chart()));
    expect(serialized).toContain('"employeeId":""');
    expect(serialized).not.toContain("employee-");
  });
});

describe("ORG-017 Paket 2: keterangan dan pintu masuk", () => {
  it("menjelaskan arti kursi kosong, Plt, dan anggota tanpa mengandalkan warna saja", () => {
    const html = renderToStaticMarkup(<ChartLegend />);
    expect(html).toContain("Jabatan terisi");
    expect(html).toContain("Jabatan kosong");
    expect(html).toContain("Plt = pelaksana tugas");
  });

  it("punya kartu sendiri pada katalog layanan pegawai", () => {
    const entry = employeeServices.find((item) => item.key === "organization-chart");
    expect(entry).toMatchObject({ label: "Bagan Organisasi", href: "/app/organization", stage: "available" });
    expect(entry?.featureIds).toContain("ORG-017");
  });
});
