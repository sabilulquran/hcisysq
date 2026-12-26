import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  ancestorPathOf,
  flattenVisibleBranches,
  OrganizationChart,
} from "@/components/organization/OrganizationChart";
import type { OrganizationNode, OrganizationPosition } from "@/lib/organizationDesigner";
import { buildOrganizationTree, selectableOrganizationParents } from "@/lib/organizationTree";

const baseNode: OrganizationNode = {
  id: "node-root-id",
  stableKey: "foundation",
  name: "Foundation Management",
  nodeType: "FOUNDATION",
  parentNodeKey: null,
  active: true,
  effectiveFrom: "2027-01-01",
  effectiveTo: null,
  visualRankOffset: 0,
  integrationCode: null,
  memberCount: 2,
  leaderPositionKey: "director",
};

const vacantPosition: OrganizationPosition = {
  id: "position-id",
  stableKey: "director",
  nodeKey: "foundation",
  title: "Director",
  parentPositionKey: null,
  singleIncumbent: true,
  vacancyPolicy: "CLIMB_TO_PARENT",
  active: true,
  effectiveFrom: "2027-01-01",
  effectiveTo: null,
  visualRankOffset: 0,
  primaryIncumbent: null,
  actingIncumbent: null,
};

function childNode(
  stableKey: string,
  name: string,
  visualRankOffset = 0,
): OrganizationNode {
  return {
    ...baseNode,
    id: `${stableKey}-id`,
    stableKey,
    name,
    nodeType: "SCHOOL",
    parentNodeKey: baseNode.stableKey,
    visualRankOffset,
    memberCount: 25,
    leaderPositionKey: null,
  };
}

function renderChart(nodes: OrganizationNode[], positions: OrganizationPosition[]) {
  return renderToStaticMarkup(
    <OrganizationChart
      nodes={nodes}
      positions={positions}
      selection={null}
      onSelect={() => undefined}
      canEdit
      onStart={() => undefined}
    />,
  );
}

/** ORG-017 Paket 2: tampilan pegawai — komponen yang sama, hanya untuk dilihat. */
function renderEmployeeChart(
  nodes: OrganizationNode[],
  positions: OrganizationPosition[],
  me: { nodeKey: string | null; positionKey: string | null },
) {
  return renderToStaticMarkup(
    <OrganizationChart
      nodes={nodes}
      positions={positions}
      selection={null}
      onSelect={() => undefined}
      canEdit={false}
      onStart={() => undefined}
      readOnly
      me={me}
      asOf="2026-12-26"
    />,
  );
}

describe("Organization Designer chart", () => {
  it("keeps the selected node available as the default parent when adding a child", () => {
    const child = childNode("sdit", "SDIT");

    expect(selectableOrganizationParents([baseNode, child], "child", baseNode.stableKey))
      .toContainEqual(baseNode);
    expect(selectableOrganizationParents([baseNode, child], "edit", baseNode.stableKey))
      .not.toContainEqual(baseNode);
  });

  it("shows the required guided empty state", () => {
    const html = renderToStaticMarkup(
      <OrganizationChart
        nodes={[]}
        positions={[]}
        selection={null}
        onSelect={() => undefined}
        canEdit={false}
        onStart={() => undefined}
      />,
    );

    // ORG-008-1 §3 kamus istilah: the guided empty state speaks the operator's language.
    expect(html).toContain("Belum ada struktur");
    expect(html).toContain("Mulai perubahan struktur");
  });

  it("keeps structural parentage unchanged when a child has a visual offset", () => {
    const child: OrganizationNode = {
      ...baseNode,
      id: "bureau-id",
      stableKey: "quran-bureau",
      name: "Al-Qur'an Bureau",
      nodeType: "DIVISION",
      parentNodeKey: "foundation",
      visualRankOffset: 1,
      leaderPositionKey: null,
    };

    const tree = buildOrganizationTree([baseNode, child], [vacantPosition]);

    expect(tree).toHaveLength(1);
    expect(tree[0].children[0].stableKey).toBe("quran-bureau");
    expect(tree[0].children[0].visualRankOffset).toBe(1);
    expect(tree[0].positions[0].stableKey).toBe("director");
  });

  it("renders siblings horizontally as same-rank peers", () => {
    const first = childNode("sdit", "SDIT");
    const second = childNode("smpit", "SMPIT");
    const html = renderChart([baseNode, first, second], [vacantPosition]);

    expect(html).toContain('data-sibling-parent="foundation"');
    expect(html).toContain('data-layout-axis="horizontal"');
    expect(html).toMatch(/data-node-key="sdit"[^>]*data-structural-depth="1"[^>]*data-visual-band="1"/);
    expect(html).toMatch(/data-node-key="smpit"[^>]*data-structural-depth="1"[^>]*data-visual-band="1"/);
  });

  it("renders a child below its parent with a visible structural connector", () => {
    const child = childNode("sdit", "SDIT");
    const html = renderChart([baseNode, child], [vacantPosition]);

    expect(html).toContain('data-child-level-of="foundation"');
    expect(html).toMatch(/data-connector-kind="node"[^>]*data-connector-from="foundation"[^>]*data-connector-to="sdit"/);
    expect(html).toMatch(/data-node-key="foundation"[^>]*data-structural-depth="0"/);
    expect(html).toMatch(/data-node-key="sdit"[^>]*data-structural-depth="1"/);
  });

  it("uses node visual offset as a real lower layout band", () => {
    const bureau = childNode("quran-bureau", "Al-Qur'an Bureau", 1);
    const html = renderChart([baseNode, bureau], [vacantPosition]);

    expect(html).toMatch(/data-node-key="quran-bureau"[^>]*data-structural-depth="1"[^>]*data-visual-band="2"[^>]*data-visual-rank-offset="1"/);
    expect(html).toContain('style="height:76px"');
  });

  it("uses position visual offset as a real lower layout band", () => {
    const vicePrincipal: OrganizationPosition = {
      ...vacantPosition,
      id: "vice-id",
      stableKey: "vice-principal",
      title: "Vice Principal",
      parentPositionKey: "director",
      visualRankOffset: 2,
    };
    const html = renderChart([baseNode], [vacantPosition, vicePrincipal]);

    expect(html).toMatch(/data-position-key="vice-principal"[^>]*data-parent-position-key="director"[^>]*data-structural-depth="1"[^>]*data-visual-band="3"/);
    expect(html).toContain('style="height:96px"');
    expect(html).toMatch(/data-connector-kind="position"[^>]*data-connector-from="director"[^>]*data-connector-to="vice-principal"/);
  });

  it("keeps connectors attached to the structural parent after a visual-only change", () => {
    const normal = childNode("quran-bureau", "Al-Qur'an Bureau", 0);
    const offset = { ...normal, visualRankOffset: 2 };
    const normalTree = buildOrganizationTree([baseNode, normal], [vacantPosition]);
    const offsetTree = buildOrganizationTree([baseNode, offset], [vacantPosition]);
    const html = renderChart([baseNode, offset], [vacantPosition]);

    expect(offsetTree[0].children[0].parentNodeKey).toBe(normalTree[0].children[0].parentNodeKey);
    expect(offsetTree[0].children[0].structuralDepth).toBe(normalTree[0].children[0].structuralDepth);
    expect(offsetTree[0].children[0].visualDepth).toBe(normalTree[0].children[0].visualDepth + 2);
    expect(vacantPosition.vacancyPolicy).toBe("CLIMB_TO_PARENT");
    expect(html).toMatch(/data-connector-from="foundation"[^>]*data-connector-to="quran-bureau"/);
  });

  it("renders a real vacancy separately from visual-rank presentation", () => {
    const html = renderToStaticMarkup(
      <OrganizationChart
        nodes={[baseNode]}
        positions={[{ ...vacantPosition, visualRankOffset: 2 }]}
        selection={{ kind: "position", key: "director" }}
        onSelect={() => undefined}
        canEdit
        onStart={() => undefined}
      />,
    );

    expect(html).toContain("Kosong · belum ada pejabat");
    expect(html).toContain("Tampilan: turun 2 tingkat");
  });
});

describe("Kepala HCM review: Bagan separates anggota from pejabat", () => {
  it("shows a unit with no members but a filled seat without reading as empty", () => {
    const seated: OrganizationPosition = {
      ...vacantPosition,
      primaryIncumbent: {
        employeeId: "employee-director", employeeName: "Direktur Sintetis",
        effectiveFrom: "2027-01-01", effectiveTo: null,
      },
    };
    const html = renderChart([{ ...baseNode, memberCount: 0 }], [seated]);
    const text = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

    expect(text).toContain("0 anggota · 1 dari 1 jabatan terisi");
    expect(text).toContain("Pejabat dihitung per jabatan, bukan sebagai anggota");
    expect(text).not.toContain("Kosong · belum ada pejabat");
  });

  it("keeps the vacant count honest when nobody holds the seat", () => {
    const html = renderChart([baseNode], [vacantPosition]);
    const text = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

    expect(text).toContain("2 anggota · 0 dari 1 jabatan terisi");
    expect(text).not.toContain("Pejabat dihitung per jabatan");
  });
});

// ORG-017 Paket 2 (keputusan owner 26 Des 2026): satu bagan yang sama dipakai layar admin dan
// pegawai, dengan alat yang benar-benar bekerja dan tanpa halaman yang ikut melebar ke samping.
describe("ORG-017 Paket 2: bagan bersama", () => {
  const sdit = childNode("sdit", "SDIT");
  const smpit = childNode("smpit", "SMPIT");
  const seated: OrganizationPosition = {
    ...vacantPosition,
    primaryIncumbent: {
      employeeId: "", employeeName: "Nurul Hidayah", effectiveFrom: "2027-01-01", effectiveTo: null,
    },
  };

  it("tidak lagi memaksa lebar kartu 22rem, jadi halaman tidak melebar ke samping", () => {
    const html = renderChart([baseNode, sdit, smpit], [vacantPosition]);
    expect(html).not.toContain("w-[22rem]");
    expect(html).not.toContain("min-w-max");
  });

  it("menarik siku yang berhenti di anak terluar, bukan menjulur melewatinya", () => {
    const third = childNode("mts", "MTs");
    const html = renderChart([baseNode, sdit, smpit, third], [vacantPosition]);
    const left = html.match(/data-elbow="left"/g) ?? [];
    const right = html.match(/data-elbow="right"/g) ?? [];
    // Tiga anak: yang pertama tanpa potongan kiri, yang terakhir tanpa potongan kanan.
    expect(left).toHaveLength(2);
    expect(right).toHaveLength(2);
  });

  it("menyusun pohon sebagai tree WAI-ARIA yang dapat dijelajahi papan ketik", () => {
    const html = renderChart([baseNode, sdit], [vacantPosition]);
    expect(html).toContain('role="tree"');
    expect(html).toContain('role="treeitem"');
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-expanded="true"');
    // Satu unit saja yang dijangkau Tab; sisanya lewat tombol panah.
    expect((html.match(/role="treeitem" aria-expanded="true" aria-selected[^>]*tabindex="0"/g) ?? []).length).toBeLessThanOrEqual(1);
  });

  it("menandai unit dan jabatan pembacanya sendiri", () => {
    const html = renderEmployeeChart([baseNode, sdit], [seated], { nodeKey: "foundation", positionKey: "director" });
    expect(html).toContain("Unit saya");
    expect(html).toContain("Anda");
    expect(html).toContain('data-me-node="true"');
    expect(html).toContain('data-me-position="true"');
  });

  it("menawarkan Temukan saya dan Jalur saya saja hanya bila pembacanya diketahui", () => {
    const withMe = renderEmployeeChart([baseNode, sdit], [seated], { nodeKey: "foundation", positionKey: null });
    expect(withMe).toContain("Temukan saya");
    expect(withMe).toContain("Jalur saya saja");

    const withoutMe = renderChart([baseNode, sdit], [seated]);
    expect(withoutMe).not.toContain("Temukan saya");
    expect(withoutMe).not.toContain("Jalur saya saja");
  });

  it("menawarkan unduh gambar di kedua tampilan", () => {
    expect(renderChart([baseNode], [seated])).toContain("Unduh gambar");
    expect(renderEmployeeChart([baseNode], [seated], { nodeKey: null, positionKey: null })).toContain("Unduh gambar");
  });

  it("tidak menawarkan tombol yang mengubah apa pun pada tampilan pegawai yang kosong", () => {
    const html = renderEmployeeChart([], [], { nodeKey: null, positionKey: null });
    expect(html).toContain("Bagan organisasi belum terbit");
    expect(html).not.toContain("Tambah unit pertama");
    expect(html).not.toContain("Mulai perubahan struktur");
  });

  it("menyembunyikan pengatur perbesaran pada ponsel, karena di sana yang tampil daftar", () => {
    const html = renderChart([baseNode], [seated]);
    expect(html).toContain('class="hidden items-center gap-1 md:inline-flex"');
    expect(html).toContain("Pas layar");
  });

  it("daftar ponsel memakai lipatan dan penanda yang sama dengan bagan", () => {
    const html = renderChart([baseNode, sdit], [seated]);
    const mobile = html.slice(html.indexOf('data-chart-view="mobile"'), html.indexOf('data-chart-view="desktop"'));
    // Dua pohon dengan peran yang sama: daftar ponsel dan bagan laptop.
    expect((html.match(/role="tree" aria-label="Bagan organisasi"/g) ?? [])).toHaveLength(2);
    expect(mobile).toContain('role="treeitem"');
    expect(mobile).toContain("SDIT");
    // Tidak ada lagi <details open> yang mengabaikan keadaan lipatan bersama.
    expect(mobile).not.toContain("<details");
  });
});

describe("ORG-017 Paket 2: penolong murni", () => {
  it("menyebut unit saya dan setiap unit di atasnya", () => {
    const deep = { ...childNode("tu", "Tata Usaha"), parentNodeKey: "sdit" };
    const path = ancestorPathOf([baseNode, childNode("sdit", "SDIT"), deep], "tu");
    expect([...path]).toEqual(["tu", "sdit", "foundation"]);
    expect(ancestorPathOf([baseNode], null).size).toBe(0);
  });

  it("membaca pohon dalam urutan baca, hanya yang sedang terbuka", () => {
    const tree = buildOrganizationTree([baseNode, childNode("sdit", "SDIT")], [vacantPosition]);
    const open = flattenVisibleBranches(tree, () => true).map((row) => row.key);
    const closed = flattenVisibleBranches(tree, (key) => key !== "foundation").map((row) => row.key);
    expect(open).toEqual(["foundation", "sdit"]);
    expect(closed).toEqual(["foundation"]);
  });
});
