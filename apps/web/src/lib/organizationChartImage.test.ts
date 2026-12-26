// ORG-017 Paket 2: gambar bagan yang diunduh. Murni teks SVG, jadi dapat diperiksa apa adanya.
import { describe, expect, it } from "vitest";

import {
  chartImageFileName,
  escapeXml,
  fitText,
  initialsOfName,
  organizationChartSvg,
} from "@/lib/organizationChartImage";
import type { OrganizationLayoutPosition, OrganizationTreeNode } from "@/lib/organizationTree";

function seat(title: string, holder: string | null, acting = false): OrganizationLayoutPosition {
  const incumbent = holder
    ? { employeeId: "", employeeName: holder, effectiveFrom: "2026-01-01", effectiveTo: null }
    : null;
  return {
    id: title, stableKey: title, nodeKey: "unit", title, parentPositionKey: null, singleIncumbent: true,
    vacancyPolicy: "CLIMB_TO_PARENT", active: true, effectiveFrom: "2026-01-01", effectiveTo: null,
    visualRankOffset: 0, structuralDepth: 0, visualDepth: 0,
    primaryIncumbent: acting ? null : incumbent,
    actingIncumbent: acting ? incumbent : null,
  };
}

function unit(
  name: string,
  children: OrganizationTreeNode[] = [],
  positions: OrganizationLayoutPosition[] = [],
): OrganizationTreeNode {
  return {
    id: name, stableKey: name, name, nodeType: "UNIT", parentNodeKey: null, active: true,
    effectiveFrom: "2026-01-01", effectiveTo: null, visualRankOffset: 0, integrationCode: null,
    memberCount: 3, leaderPositionKey: null,
    children, positions, structuralDepth: 0, visualDepth: 0,
  };
}

describe("ORG-017-G1 teks aman", () => {
  it("melarikan karakter yang akan merusak SVG", () => {
    expect(escapeXml(`Yayasan <b> & "Sabilul" 'Qur'an`)).toBe("Yayasan &lt;b&gt; &amp; &quot;Sabilul&quot; &apos;Qur&apos;an");
  });

  it("memendekkan nama yang tidak muat, karena SVG tidak memotong sendiri", () => {
    const long = "Bidang Pendidikan Dasar dan Menengah Yayasan Sabilul Qur'an Cirebon";
    const fitted = fitText(long, 196, 11);
    expect(fitted.length).toBeLessThan(long.length);
    expect(fitted.endsWith("…")).toBe(true);
    expect(fitText("Pendek", 196, 11)).toBe("Pendek");
  });

  it("mengambil inisial dari kata pertama dan terakhir", () => {
    expect(initialsOfName("Yayasan Sabilul Qur'an")).toBe("YQ");
    expect(initialsOfName("SDIT")).toBe("S");
    expect(initialsOfName("   ")).toBe("?");
  });
});

describe("ORG-017-G2 gambar bagan", () => {
  const tree = [unit("Yayasan", [unit("SDIT", [], [seat("Kepala Sekolah", "Nurul Hidayah")]), unit("SMPIT")], [seat("Ketua Yayasan", null)])];

  it("menggambar setiap unit, jabatan, dan pejabatnya", () => {
    const svg = organizationChartSvg(tree, { title: "Bagan organisasi", subtitle: "Keadaan 2026-12-26" });
    for (const text of ["Yayasan", "SDIT", "SMPIT", "Kepala Sekolah", "Nurul Hidayah", "Ketua Yayasan", "Keadaan 2026-12-26"]) {
      expect(svg).toContain(text);
    }
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg.endsWith("</svg>")).toBe(true);
  });

  it("menarik satu garis siku dari induk ke tiap anak", () => {
    const svg = organizationChartSvg(tree, { title: "Bagan organisasi" });
    const elbows = svg.match(/<path d="M [\d.]+ [\d.]+ V [\d.]+ H [\d.]+ V [\d.]+"/g) ?? [];
    expect(elbows).toHaveLength(2);
  });

  it("menandai kursi kosong, bukan membiarkannya terbaca terisi", () => {
    const svg = organizationChartSvg(tree, { title: "Bagan organisasi" });
    expect(svg).toContain("Belum ada pejabat");
    expect(svg).toContain("stroke-dasharray");
  });

  it("menulis Plt pada kursi pelaksana tugas", () => {
    const svg = organizationChartSvg([unit("SDIT", [], [seat("Kepala Sekolah", "Ahmad Fauzi", true)])], { title: "Bagan" });
    expect(svg).toContain("Ahmad Fauzi · Plt");
  });

  it("tidak pernah membocorkan nama berkas yang aneh", () => {
    expect(chartImageFileName("Bagan organisasi Yayasan Sabilul Qur'an", "2026-12-26"))
      .toBe("bagan-organisasi-yayasan-sabilul-qur-an-2026-12-26");
  });

  it("tetap memberi berkas yang sah ketika belum ada struktur", () => {
    const svg = organizationChartSvg([], { title: "Bagan" });
    expect(svg).toContain("Belum ada struktur untuk digambar.");
    expect(svg.startsWith("<svg")).toBe(true);
  });
});
