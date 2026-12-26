// ORG-017 Paket 2: apa yang bagan organisasi versi pegawai boleh memuat. Struktur sintetis, nama
// karangan; tidak ada data pegawai sungguhan di berkas ini.
import { describe, expect, it } from "vitest";

import type { OrganizationSnapshot } from "../src/modules/organization/index.js";
import {
  buildMyChartView,
  chartEmployeeIds,
  MY_CHART_UNIT_CAP,
} from "../src/modules/organization/my-chart.js";

const FROM = "2026-01-01";
const DATE = "2026-12-26";

const people = {
  ketua: "employee-ketua",
  kepala: "employee-kepala",
  waka: "employee-waka",
  guru: "employee-guru",
  tataUsaha: "employee-tu",
};

const names = new Map<string, string>([
  [people.ketua, "Hasan Basri"],
  [people.kepala, "Nurul Hidayah"],
  [people.waka, "Ahmad Fauzi"],
  [people.guru, "Siti Aminah"],
  [people.tataUsaha, "Rahmat Hakim"],
]);

function node(stableKey: string, name: string, parentNodeKey: string | null, visualRankOffset = 0) {
  return {
    id: `row-${stableKey}`, stableKey, name, nodeType: "unit", parentNodeKey, active: true,
    effectiveFrom: FROM, effectiveTo: null, visualRankOffset, integrationCode: null,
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

/** Yayasan › SDIT › Tata Usaha; satu kursi kosong dan satu Plt supaya keduanya ikut diuji. */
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
      node("node-tu", "Tata Usaha SDIT", "node-sdit", 1),
    ],
    jobProfiles: [],
    positions: [
      position("pos-ketua", "node-yayasan", "Ketua Yayasan", null),
      position("pos-kepala", "node-sdit", "Kepala Sekolah", "pos-ketua"),
      position("pos-waka", "node-sdit", "Wakil Kepala Kurikulum", "pos-kepala"),
      position("pos-tu", "node-tu", "Kepala Tata Usaha", "pos-kepala"),
      position("pos-bendahara", "node-yayasan", "Bendahara Yayasan", "pos-ketua"),
    ],
    memberships: [
      membership(people.ketua, "node-yayasan"),
      membership(people.kepala, "node-sdit"),
      membership(people.waka, "node-sdit"),
      membership(people.guru, "node-sdit"),
      membership(people.tataUsaha, "node-tu"),
    ],
    incumbencies: [
      incumbency("pos-ketua", people.ketua),
      incumbency("pos-kepala", people.kepala),
      incumbency("pos-waka", people.waka, "ACTING"),
      incumbency("pos-tu", people.tataUsaha),
      // pos-bendahara sengaja kosong.
    ],
    authorityBindings: [
      leader("node-yayasan", "pos-ketua"),
      leader("node-sdit", "pos-kepala"),
    ],
    reportingOverrides: [],
    ...overrides,
  } as OrganizationSnapshot;
}

const build = (employeeId: string, snapshot = foundation()) =>
  buildMyChartView({ snapshot, employeeId, asOf: DATE, names });

describe("ORG-017-K1 bentuk bagan untuk pegawai", () => {
  it("memberi seluruh pohon unit dan jabatan dengan induk yang utuh", () => {
    const chart = build(people.guru);
    const unitByName = new Map(chart.units.map((unit) => [unit.name, unit]));

    expect(chart.units).toHaveLength(3);
    expect(chart.positions).toHaveLength(5);
    expect(unitByName.get("Yayasan Sabilul Qur'an")!.parentKey).toBeNull();
    expect(unitByName.get("SDIT Sabilul Qur'an")!.parentKey).toBe(unitByName.get("Yayasan Sabilul Qur'an")!.key);
    expect(unitByName.get("Tata Usaha SDIT")!.parentKey).toBe(unitByName.get("SDIT Sabilul Qur'an")!.key);

    const titleByKey = new Map(chart.positions.map((item) => [item.key, item.title]));
    const kepala = chart.positions.find((item) => item.title === "Kepala Sekolah")!;
    expect(titleByKey.get(kepala.parentPositionKey!)).toBe("Ketua Yayasan");
  });

  it("menghitung anggota unit dan menandai kursi pemimpin", () => {
    const chart = build(people.guru);
    const sdit = chart.units.find((unit) => unit.name === "SDIT Sabilul Qur'an")!;
    const kepala = chart.positions.find((item) => item.title === "Kepala Sekolah")!;

    expect(sdit.memberCount).toBe(3);
    expect(sdit.leaderPositionKey).toBe(kepala.key);
    // Tata Usaha tidak punya ikatan pemimpin sendiri; ia tidak meminjam kursi induknya.
    expect(chart.units.find((unit) => unit.name === "Tata Usaha SDIT")!.leaderPositionKey).toBeNull();
  });

  it("menyebut pejabat, Plt, dan kursi kosong apa adanya", () => {
    const chart = build(people.guru);
    const waka = chart.positions.find((item) => item.title === "Wakil Kepala Kurikulum")!;
    const bendahara = chart.positions.find((item) => item.title === "Bendahara Yayasan")!;

    expect(waka).toMatchObject({ holderName: "Ahmad Fauzi", acting: true, filled: true });
    expect(bendahara).toMatchObject({ holderName: null, acting: false, filled: false });
  });

  it("membawa pergeseran tampilan apa adanya supaya bagan terbaca sama seperti di layar admin", () => {
    const chart = build(people.guru);
    expect(chart.units.find((unit) => unit.name === "Tata Usaha SDIT")!.visualRankOffset).toBe(1);
  });
});

describe("ORG-017-K2 penanda diri", () => {
  it("menunjuk unit dan jabatan saya ketika saya memegang jabatan", () => {
    const chart = build(people.kepala);
    const sdit = chart.units.find((unit) => unit.name === "SDIT Sabilul Qur'an")!;
    const kepala = chart.positions.find((item) => item.title === "Kepala Sekolah")!;

    expect(chart.me).toEqual({ unitKey: sdit.key, positionKey: kepala.key });
  });

  it("menunjuk unit saja ketika saya anggota tanpa jabatan", () => {
    const chart = build(people.guru);
    const sdit = chart.units.find((unit) => unit.name === "SDIT Sabilul Qur'an")!;

    expect(chart.me).toEqual({ unitKey: sdit.key, positionKey: null });
  });

  it("tidak menunjuk apa pun ketika saya belum tercatat di bagan", () => {
    const chart = build("employee-belum-tercatat");
    expect(chart.me).toEqual({ unitKey: null, positionKey: null });
    expect(chart.units.length).toBeGreaterThan(0);
  });
});

describe("ORG-017-K3 privasi", () => {
  it("tidak memuat satu pun id pegawai atau kunci internal bagan", () => {
    const body = JSON.stringify(build(people.guru));

    for (const id of Object.values(people)) expect(body).not.toContain(id);
    for (const key of ["node-yayasan", "node-sdit", "node-tu", "pos-ketua", "pos-kepala", "pos-waka"]) {
      expect(body).not.toContain(key);
    }
    expect(body).toContain("Nurul Hidayah");
  });

  it("memberi kunci sekali pakai yang berupa nomor urut, bukan kunci tetap", () => {
    const chart = build(people.guru);
    expect(chart.units.map((unit) => unit.key)).toEqual(["u1", "u2", "u3"]);
    expect(chart.positions.every((item) => /^p\d+$/.test(item.key))).toBe(true);
  });
});

describe("ORG-017-K4 batas keras", () => {
  it("memotong bagan yang kelewat besar dan mengakuinya", () => {
    const many = Array.from({ length: MY_CHART_UNIT_CAP + 5 }, (_, index) =>
      node(`node-extra-${index}`, `Unit ${String(index).padStart(4, "0")}`, null));
    const chart = buildMyChartView({
      snapshot: foundation({ nodes: many } as Partial<OrganizationSnapshot>),
      employeeId: people.guru,
      asOf: DATE,
      names,
    });

    expect(chart.units).toHaveLength(MY_CHART_UNIT_CAP);
    expect(chart.truncated).toBe(true);
  });

  it("tidak mengaku terpotong pada bagan sewajarnya", () => {
    expect(build(people.guru).truncated).toBe(false);
  });
});

describe("ORG-017-K5 pengambilan nama", () => {
  it("menyebut setiap pejabat yang namanya perlu diambil route, sekali saja", () => {
    const ids = chartEmployeeIds(foundation(), DATE);
    expect([...ids].sort()).toEqual([people.ketua, people.kepala, people.tataUsaha, people.waka].sort());
  });
});
