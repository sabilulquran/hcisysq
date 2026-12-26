// ORG-017 Paket 1: apa yang "Jabatan Saya" boleh tahu dan tampilkan. Struktur sintetis, nama
// karangan; tidak ada data pegawai sungguhan di berkas ini.
import { describe, expect, it } from "vitest";

import type { OrganizationSnapshot } from "../src/modules/organization/index.js";
import {
  buildMyPositionStructure,
  employeeIdsOf,
  MY_POSITION_PEOPLE_CAP,
  toMyPositionView,
} from "../src/modules/organization/my-position.js";

const FROM = "2026-01-01";
const DATE = "2026-12-26";

const people = {
  ketua: "employee-ketua",
  kepalaSekolah: "employee-kepala",
  waka: "employee-waka",
  guru: "employee-guru",
  guruLain: "employee-guru-lain",
  tataUsaha: "employee-tu",
};

const names = new Map<string, string>([
  [people.ketua, "Hasan Basri"],
  [people.kepalaSekolah, "Nurul Hidayah"],
  [people.waka, "Ahmad Fauzi"],
  [people.guru, "Siti Aminah"],
  [people.guruLain, "Dewi Lestari"],
  [people.tataUsaha, "Rahmat Hakim"],
]);

function node(stableKey: string, name: string, parentNodeKey: string | null) {
  return {
    id: `row-${stableKey}`, stableKey, name, nodeType: "unit", parentNodeKey, active: true,
    effectiveFrom: FROM, effectiveTo: null, visualRankOffset: 0, integrationCode: null,
  };
}

function position(stableKey: string, nodeKey: string, title: string, parentPositionKey: string | null) {
  return {
    id: `row-${stableKey}`, stableKey, nodeKey, title, parentPositionKey, singleIncumbent: true,
    vacancyPolicy: "CLIMB_TO_PARENT" as const, active: true, effectiveFrom: FROM, effectiveTo: null,
    visualRankOffset: 0,
  };
}

function membership(employeeId: string, nodeKey: string) {
  return {
    id: `membership-${employeeId}-${nodeKey}`, employeeId, nodeKey, jobProfileKey: null, isPrimary: true,
    effectiveFrom: FROM, effectiveTo: null,
  };
}

function incumbency(positionKey: string, employeeId: string | null, kind: "PRIMARY" | "ACTING" = "PRIMARY") {
  return {
    id: `incumbency-${positionKey}-${kind}`, positionKey, employeeId, kind,
    effectiveFrom: FROM, effectiveTo: null, reason: null,
  };
}

function leader(nodeKey: string, targetPositionKey: string) {
  return {
    id: `leader-${nodeKey}`, subjectKind: "NODE" as const, subjectKey: nodeKey,
    bindingType: "LEADER" as const, targetPositionKey, vacancyPolicy: "CLIMB_TO_PARENT" as const,
    effectiveFrom: FROM, effectiveTo: null,
  };
}

/**
 * Yayasan › SDIT › Tata Usaha. Ketua memimpin yayasan, kepala sekolah memimpin SDIT dan melapor
 * ke ketua, waka melapor ke kepala sekolah. Dua guru adalah anggota SDIT tanpa jabatan.
 */
function foundation(overrides: Partial<OrganizationSnapshot> = {}): OrganizationSnapshot {
  return {
    changeSet: {
      id: "change-set", name: "Bagan sintetis", effectiveOn: FROM, status: "PUBLISHED", baseChangeSetId: null,
      validationReport: { valid: true, issues: [] }, createdByAccountId: "admin", createdAt: `${FROM}T00:00:00Z`,
      validatedAt: `${FROM}T00:00:00Z`, publishedAt: `${FROM}T00:00:00Z`, revision: 1,
    },
    nodes: [
      node("node-yayasan", "Yayasan Sabilul Qur'an", null),
      node("node-sdit", "SDIT Sabilul Qur'an", "node-yayasan"),
      node("node-tu", "Tata Usaha SDIT", "node-sdit"),
    ],
    jobProfiles: [],
    positions: [
      position("pos-ketua", "node-yayasan", "Ketua Yayasan", null),
      position("pos-kepala", "node-sdit", "Kepala Sekolah", "pos-ketua"),
      position("pos-waka", "node-sdit", "Wakil Kepala Kurikulum", "pos-kepala"),
      position("pos-tu", "node-tu", "Kepala Tata Usaha", "pos-kepala"),
    ],
    memberships: [
      membership(people.ketua, "node-yayasan"),
      membership(people.kepalaSekolah, "node-sdit"),
      membership(people.waka, "node-sdit"),
      membership(people.guru, "node-sdit"),
      membership(people.guruLain, "node-sdit"),
      membership(people.tataUsaha, "node-tu"),
    ],
    incumbencies: [
      incumbency("pos-ketua", people.ketua),
      incumbency("pos-kepala", people.kepalaSekolah),
      incumbency("pos-waka", people.waka),
      incumbency("pos-tu", people.tataUsaha),
    ],
    authorityBindings: [
      leader("node-yayasan", "pos-ketua"),
      leader("node-sdit", "pos-kepala"),
    ],
    reportingOverrides: [],
    ...overrides,
  } as OrganizationSnapshot;
}

const view = (employeeId: string, snapshot = foundation(), directManager?: { employeeId: string | null; positionKey: string | null }) =>
  toMyPositionView(
    buildMyPositionStructure({ snapshot, employeeId, asOf: DATE, ...(directManager ? { directManager } : {}) }),
    names,
  );

describe("ORG-017-A rantai ke atas", () => {
  it("pemegang jabatan melihat jalurnya dari puncak sampai dirinya", () => {
    const result = view(people.waka);
    expect(result.placed).toBe(true);
    expect(result.position).toEqual({ title: "Wakil Kepala Kurikulum" });
    expect(result.chain.map((step) => [step.positionTitle, step.name, step.isMe])).toEqual([
      ["Ketua Yayasan", "Hasan Basri", false],
      ["Kepala Sekolah", "Nurul Hidayah", false],
      ["Wakil Kepala Kurikulum", "Ahmad Fauzi", true],
    ]);
    expect(result.directManager?.name).toBe("Nurul Hidayah");
  });

  it("pegawai tanpa jabatan tetap mendapat unit, rantai, dan atasannya", () => {
    const result = view(people.guru);
    expect(result.placed).toBe(true);
    expect(result.position).toBeNull();
    expect(result.unit).toEqual({ name: "SDIT Sabilul Qur'an", path: ["Yayasan Sabilul Qur'an", "SDIT Sabilul Qur'an"] });
    expect(result.chain.map((step) => [step.positionTitle, step.name, step.isMe])).toEqual([
      ["Ketua Yayasan", "Hasan Basri", false],
      ["Kepala Sekolah", "Nurul Hidayah", false],
      [null, "Siti Aminah", true],
    ]);
    expect(result.directManager?.name).toBe("Nurul Hidayah");
  });

  it("unit tanpa pemimpin sendiri memanjat ke pemimpin unit induk", () => {
    // Tata Usaha tidak punya binding LEADER; kepala tata usaha naik lewat jabatan induknya.
    expect(view(people.tataUsaha).chain.map((step) => step.positionTitle)).toEqual([
      "Ketua Yayasan", "Kepala Sekolah", "Kepala Tata Usaha",
    ]);
  });

  it("tanda atasan langsung mengikuti resolver, bukan tebakan bagan", () => {
    const result = view(people.waka, foundation(), { employeeId: people.ketua, positionKey: "pos-ketua" });
    expect(result.directManager?.name).toBe("Hasan Basri");
    expect(result.chain.filter((step) => step.isDirectManager)).toHaveLength(1);
  });

  it("pegawai yang tidak ada di bagan tidak mendapat rantai sama sekali", () => {
    const result = view("employee-tidak-terdaftar");
    expect(result).toEqual({
      placed: false, unit: null, position: null, chain: [], directManager: null,
      reports: [], reportsTotal: 0, peers: [], peersTotal: 0,
    });
  });
});

describe("ORG-017-B bawahan dan rekan setingkat", () => {
  it("kepala sekolah melihat jabatan di bawahnya dan anggota unit yang dipimpinnya", () => {
    const result = view(people.kepalaSekolah);
    expect(result.reports.map((item) => [item.positionTitle, item.name])).toEqual([
      ["Kepala Tata Usaha", "Rahmat Hakim"],
      ["Wakil Kepala Kurikulum", "Ahmad Fauzi"],
      [null, "Dewi Lestari"],
      [null, "Siti Aminah"],
    ]);
  });

  it("rekan setingkat adalah jabatan dengan induk yang sama", () => {
    expect(view(people.waka).peers.map((item) => item.positionTitle)).toEqual(["Kepala Tata Usaha"]);
  });

  it("tanpa jabatan, rekan setingkat adalah anggota unit lain yang juga tanpa jabatan", () => {
    expect(view(people.guru).peers.map((item) => item.name)).toEqual(["Dewi Lestari"]);
  });

  it("daftar orang dipotong pada batas dan jumlah sebenarnya tetap dilaporkan", () => {
    const extra = Array.from({ length: MY_POSITION_PEOPLE_CAP + 5 }, (_, index) => `employee-extra-${index}`);
    const snapshot = foundation();
    snapshot.memberships = [...snapshot.memberships, ...extra.map((id) => membership(id, "node-sdit"))];
    const result = view(people.kepalaSekolah, snapshot);
    expect(result.reports).toHaveLength(MY_POSITION_PEOPLE_CAP);
    expect(result.reportsTotal).toBe(MY_POSITION_PEOPLE_CAP + 5 + 4);
  });
});

describe("ORG-017-C kursi kosong dan pelaksana tugas", () => {
  it("kursi kosong di rantai tampil sebagai kursi tanpa nama, bukan dilewati", () => {
    const snapshot = foundation();
    snapshot.incumbencies = snapshot.incumbencies.filter((item) => item.positionKey !== "pos-kepala");
    const result = view(people.waka, snapshot);
    expect(result.chain.map((step) => [step.positionTitle, step.name, step.filled])).toEqual([
      ["Ketua Yayasan", "Hasan Basri", true],
      ["Kepala Sekolah", null, false],
      ["Wakil Kepala Kurikulum", "Ahmad Fauzi", true],
    ]);
  });

  it("pelaksana tugas ditandai acting", () => {
    const snapshot = foundation();
    snapshot.incumbencies = [
      ...snapshot.incumbencies.filter((item) => item.positionKey !== "pos-kepala"),
      incumbency("pos-kepala", people.guruLain, "ACTING"),
    ];
    const step = view(people.waka, snapshot).chain.find((item) => item.positionTitle === "Kepala Sekolah");
    expect(step).toMatchObject({ name: "Dewi Lestari", acting: true, filled: true });
  });

  // Satu kursi boleh punya pejabat tetap dan Plt sekaligus (pejabatnya cuti panjang). Yang membuka
  // layar harus melihat dirinya sendiri di langkah "Anda", bukan pejabat tetapnya.
  it("pelaksana tugas melihat dirinya sendiri, bukan pejabat tetap kursi yang sama", () => {
    const snapshot = foundation();
    snapshot.incumbencies = [...snapshot.incumbencies, incumbency("pos-kepala", people.guruLain, "ACTING")];
    const result = view(people.guruLain, snapshot);
    const mine = result.chain.find((item) => item.isMe);

    expect(result.position).toEqual({ title: "Kepala Sekolah" });
    expect(mine).toMatchObject({ positionTitle: "Kepala Sekolah", name: "Dewi Lestari", acting: true });
    expect(result.chain.filter((item) => item.isMe)).toHaveLength(1);
  });

  it("membedakan kursi yang dipegang akun pengurus dari kursi yang namanya tidak terbaca", () => {
    const snapshot = foundation();
    snapshot.incumbencies = [
      ...snapshot.incumbencies.filter((item) => item.positionKey !== "pos-ketua"),
      incumbency("pos-ketua", null),
    ];
    const organ = view(people.kepalaSekolah, snapshot).chain.find((item) => item.positionTitle === "Ketua Yayasan");
    expect(organ).toMatchObject({ name: null, filled: true, heldByAccount: true });

    // Pejabatnya pegawai, tetapi namanya tidak ikut terambil (misalnya sudah dihapus).
    const unnamed = toMyPositionView(
      buildMyPositionStructure({ snapshot: foundation(), employeeId: people.kepalaSekolah, asOf: DATE }),
      new Map(),
    ).chain.find((item) => item.positionTitle === "Ketua Yayasan");
    expect(unnamed).toMatchObject({ name: null, filled: true, heldByAccount: false });
  });
});

describe("ORG-017-D batas data (P-02)", () => {
  it("jawaban publik tidak memuat satu pun id pegawai", () => {
    const structure = buildMyPositionStructure({ snapshot: foundation(), employeeId: people.kepalaSekolah, asOf: DATE });
    expect(employeeIdsOf(structure).length).toBeGreaterThan(0);
    const serialized = JSON.stringify(toMyPositionView(structure, names));
    for (const id of Object.values(people)) expect(serialized).not.toContain(id);
    expect(serialized).not.toContain("node-sdit");
    expect(serialized).not.toContain("pos-kepala");
  });

  it("nama yang tidak ditemukan tidak pernah menjadi id yang bocor", () => {
    const result = toMyPositionView(
      buildMyPositionStructure({ snapshot: foundation(), employeeId: people.waka, asOf: DATE }),
      new Map(),
    );
    expect(result.chain.every((step) => step.name === null)).toBe(true);
  });
});
