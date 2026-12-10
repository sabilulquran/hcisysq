// ORG-004 D-R8: kesiapan persetujuan per pegawai/alur memisahkan calon dari bagan, kelayakan calon,
// dan mode sumber approval. Data sintetis saja; tidak ada basis data.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import type {
  AccountEligibilityResult,
  AuthorityEligibilityResult,
  AuthorityEligibilityValidator,
  OrganizationRolloutMode,
  OrganizationSnapshot,
} from "../src/modules/organization/domain.js";
import { OrganizationResolutionError } from "../src/modules/organization/domain.js";
import { OrganizationAuthorityResolver } from "../src/modules/organization/resolver.js";
import { OrganizationRolloutService } from "../src/modules/organization/rollout.js";
import {
  APPROVAL_READINESS_CATEGORY_ORDER,
  buildApprovalReadiness,
  classifyResolutionError,
  LOAN_CONDITIONAL_SEATS,
  summarizeApprovalReadiness,
  WORKFLOW_APPROVAL_PROFILES,
  type ApprovalReadinessEmployee,
  type ApprovalReadinessInput,
} from "../src/modules/organization/approval-readiness.js";
import type { ApprovalSeatMapping } from "../src/modules/organization/approval-seats.js";
import {
  ORGANIZATION_WORKFLOW_AUTHORITY_REQUIREMENTS,
  ORGANIZATION_WORKFLOW_KEYS,
} from "../src/modules/organization/workflow-keys.js";
import { LOAN_BASE_SEAT_KEYS, LOAN_THRESHOLD_SEAT_KEY } from "../src/modules/loans/approval-seats.js";
import {
  buildOrganizationPeopleView,
  computeOrganizationReadiness,
} from "../src/modules/organization/read-model.js";

const AS_OF = "2026-12-03";

// Bagan sintetis, bentuknya mengikuti unit yayasan yang diukur (semua CLIMB_TO_PARENT):
//   Yayasan
//   └── Bidang Pendidikan          kursi KABID (penyetuju unit)
//       └── Taman Tahfizh          kursi KEPALA (pemimpin)
//           └── Guru               pemohon duduk di sini
//   Unit Tanpa Pemimpin            tidak ada binding sama sekali
//   Keuangan                       kursi KEUANGAN, KETUA (akun organ), BENDAHARA (akun organ)
const N = { yayasan: "n-yayasan", bidang: "n-bidang", unit: "n-unit", guru: "n-guru", orphan: "n-orphan", keuangan: "n-keu" };
const P = { kabid: "p-kabid", kepala: "p-kepala", keuangan: "p-keuangan", ketua: "p-ketua", bendahara: "p-bendahara", pembina: "p-pembina" };

type Policy = "CLIMB_TO_PARENT" | "REQUIRE_ACTING_OR_BLOCK" | "BLOCK";

function node(stableKey: string, name: string, parentNodeKey: string | null) {
  return {
    id: `${stableKey}-id`, stableKey, name, nodeType: "UNIT", parentNodeKey, active: true,
    effectiveFrom: "2026-01-01", effectiveTo: null, visualRankOffset: 0, integrationCode: null,
  };
}
function position(stableKey: string, nodeKey: string, title: string, parentPositionKey: string | null,
  extra: { vacancyPolicy?: Policy; holderSource?: "EMPLOYEE" | "ACCOUNT" } = {}) {
  return {
    id: `${stableKey}-id`, stableKey, nodeKey, title, parentPositionKey, singleIncumbent: true,
    vacancyPolicy: extra.vacancyPolicy ?? "CLIMB_TO_PARENT", active: true, effectiveFrom: "2026-01-01",
    effectiveTo: null, visualRankOffset: 0, holderSource: extra.holderSource ?? "EMPLOYEE",
  };
}
function membership(employeeId: string, nodeKey: string) {
  return { id: `m-${employeeId}`, nodeKey, employeeId, isPrimary: true, jobProfileKey: null, effectiveFrom: "2026-01-01", effectiveTo: null };
}
function incumbency(positionKey: string, principal: { employeeId?: string; accountId?: string }, kind: "PRIMARY" | "ACTING" = "PRIMARY", effectiveFrom = "2026-07-01") {
  return {
    id: `i-${positionKey}-${kind}`, positionKey, employeeId: principal.employeeId ?? null, accountId: principal.accountId ?? null,
    kind, effectiveFrom, effectiveTo: kind === "ACTING" ? "2026-12-31" : null, reason: null, isPrimaryStructural: false,
  };
}
function binding(subjectKey: string, bindingType: "LEADER" | "UNIT_APPROVER", target: string, vacancyPolicy: Policy = "CLIMB_TO_PARENT") {
  return {
    id: `b-${subjectKey}-${bindingType}`, subjectKind: "NODE" as const, subjectKey, bindingType,
    targetPositionKey: target, vacancyPolicy, effectiveFrom: "2026-01-01", effectiveTo: null,
  };
}

function snapshot(overrides: Partial<OrganizationSnapshot> = {}): OrganizationSnapshot {
  return {
    changeSet: {
      id: "cs-1", name: "Bagan sintetis", effectiveOn: "2026-01-01", status: "PUBLISHED", baseChangeSetId: null,
      validationReport: { valid: true, issues: [], checkedAt: "" }, createdByAccountId: "actor",
      createdAt: "2026-01-01T00:00:00Z", validatedAt: "2026-01-01T00:00:00Z", publishedAt: "2026-01-01T00:00:00Z", revision: 0,
    },
    nodes: [
      node(N.yayasan, "Yayasan Sintetis", null), node(N.bidang, "Bidang Pendidikan", N.yayasan),
      node(N.unit, "Taman Tahfizh", N.bidang), node(N.guru, "Guru", N.unit),
      node(N.orphan, "Unit Tanpa Pemimpin", null), node(N.keuangan, "Keuangan", N.yayasan),
    ],
    jobProfiles: [],
    positions: [
      position(P.kabid, N.bidang, "Kepala Bidang Pendidikan", null),
      position(P.kepala, N.unit, "Kepala Taman Tahfizh", P.kabid),
      position(P.keuangan, N.keuangan, "Kepala Keuangan", null),
      position(P.ketua, N.yayasan, "Ketua Yayasan", null, { holderSource: "ACCOUNT" }),
      position(P.bendahara, N.yayasan, "Bendahara Yayasan", null, { holderSource: "ACCOUNT" }),
      position(P.pembina, N.yayasan, "Pembina", null),
    ],
    memberships: [
      membership("e-guru", N.guru), membership("e-kepala", N.unit), membership("e-kabid", N.bidang),
      membership("e-orphan", N.orphan), membership("e-plt", N.unit), membership("e-keu", N.keuangan),
    ],
    incumbencies: [
      incumbency(P.kabid, { employeeId: "e-kabid" }),
      incumbency(P.kepala, { employeeId: "e-kepala" }),
      incumbency(P.keuangan, { employeeId: "e-keu" }),
      incumbency(P.ketua, { accountId: "acc-ketua" }),
      incumbency(P.bendahara, { accountId: "acc-bendahara" }),
    ],
    authorityBindings: [
      binding(N.unit, "LEADER", P.kepala),
      binding(N.unit, "UNIT_APPROVER", P.kabid),
      binding(N.bidang, "LEADER", P.kabid),
      binding(N.bidang, "UNIT_APPROVER", P.kabid),
      binding(N.keuangan, "LEADER", P.keuangan),
      binding(N.keuangan, "UNIT_APPROVER", P.keuangan),
    ],
    reportingOverrides: [],
    ...overrides,
  } as OrganizationSnapshot;
}

const NAMES: Record<string, string> = {
  "e-guru": "Guru Sintetis", "e-kepala": "Kepala Sintetis", "e-kabid": "Kabid Sintetis",
  "e-orphan": "Pegawai Unit Tanpa Pemimpin", "e-plt": "Plt Sintetis", "e-keu": "Keuangan Sintetis",
  "e-nounit": "Pegawai Tanpa Unit",
};

/** Status akun per pegawai: default aktif. */
function people(accounts: Record<string, string | null> = {}) {
  return new Map(Object.entries(NAMES).map(([id, fullName]) => [
    id, { fullName, accountStatus: id in accounts ? accounts[id]! : "active" },
  ]));
}

/** Validator yang berlaku seperti `PostgresOrganizationRepository.validate`, dari peta keadaan. */
function validator(state: {
  accounts?: Record<string, string | null>;
  inactiveEmployees?: string[];
  missingCapability?: string[];
  organ?: Record<string, AccountEligibilityResult>;
}): AuthorityEligibilityValidator {
  return {
    validate: async (employeeId): Promise<AuthorityEligibilityResult> => {
      if (state.inactiveEmployees?.includes(employeeId)) return { eligible: false, reason: "EMPLOYEE_NOT_ACTIVE" };
      const account = state.accounts && employeeId in state.accounts ? state.accounts[employeeId] : "active";
      if (account !== "active") return { eligible: false, reason: "ACCOUNT_NOT_ACTIVE" };
      if (state.missingCapability?.includes(employeeId)) return { eligible: false, reason: "CAPABILITY_MISSING" };
      return { eligible: true, reason: null };
    },
    validateAccount: async (accountId) => state.organ?.[accountId] ?? { kind: "ACCOUNT" },
  };
}

function employee(id: string, legacy: { dm?: string | null; ua?: string | null } = {}): ApprovalReadinessEmployee {
  return {
    id, employeeNumber: `SYN-${id}`, fullName: NAMES[id] ?? id,
    legacyDirectManagerEmployeeId: legacy.dm ?? null, legacyUnitApproverEmployeeId: legacy.ua ?? null,
  };
}

function run(input: Partial<ApprovalReadinessInput> & { accounts?: Record<string, string | null> } = {}) {
  const accounts = input.accounts ?? {};
  return buildApprovalReadiness({
    workflowKey: "leave.annual",
    asOf: AS_OF,
    snapshot: snapshot(),
    employees: [employee("e-guru")],
    eligibility: validator({ accounts }),
    people: people(accounts),
    modes: new Map(),
    ...input,
  });
}

describe("ORG-004 D-R8 calon dari bagan terpisah dari kelayakan akun", () => {
  it("struktur terisi + akun calon invited: calon disebut lengkap, kategorinya akun, bukan 'tidak bisa ditentukan'", async () => {
    const accounts = { "e-kepala": "invited" };
    const [row] = await run({ accounts, eligibility: validator({ accounts }) });
    const manager = row!.rungs.find((rung) => rung.rung === "DIRECT_MANAGER")!;
    expect(manager.category).toBe("CANDIDATE_ACCOUNT_NOT_ACTIVE");
    expect(manager.code).toBe("APPROVER_ACCOUNT_NOT_READY");
    expect(manager.candidate).toMatchObject({
      employeeId: "e-kepala", name: "Kepala Sintetis", positionTitle: "Kepala Taman Tahfizh",
      unitName: "Taman Tahfizh", incumbentKind: "PRIMARY", effectiveFrom: "2026-07-01", effectiveTo: null,
      accountStatus: "invited",
    });
    // Langkah penyetuju unit dinilai sendiri dan tetap siap.
    expect(row!.rungs.find((rung) => rung.rung === "UNIT_APPROVER")!.category).toBe("READY");
    expect(row!.category).toBe("CANDIDATE_ACCOUNT_NOT_ACTIVE");
  });

  it("calon tanpa akun sama sekali dilaporkan dengan status akun null, tetap dengan namanya", async () => {
    const accounts = { "e-kepala": null };
    const [row] = await run({ accounts, eligibility: validator({ accounts }) });
    const manager = row!.rungs.find((rung) => rung.rung === "DIRECT_MANAGER")!;
    expect(manager.category).toBe("CANDIDATE_ACCOUNT_NOT_ACTIVE");
    expect(manager.candidate).toMatchObject({ name: "Kepala Sintetis", accountStatus: null });
  });

  it("akun aktif + izin kurang: kategori izin, status akun tetap 'active'", async () => {
    const [row] = await run({ eligibility: validator({ missingCapability: ["e-kepala"] }) });
    const manager = row!.rungs.find((rung) => rung.rung === "DIRECT_MANAGER")!;
    expect(manager.category).toBe("CANDIDATE_CAPABILITY_MISSING");
    expect(manager.candidate).toMatchObject({ employeeId: "e-kepala", accountStatus: "active" });
  });

  it("D-R5 tetap: calon invited tidak dilewati ke kursi induk walau CLIMB_TO_PARENT", async () => {
    const accounts = { "e-kepala": "invited" };
    const [row] = await run({ accounts, eligibility: validator({ accounts }) });
    const manager = row!.rungs.find((rung) => rung.rung === "DIRECT_MANAGER")!;
    expect(manager.candidate?.employeeId).toBe("e-kepala");
    expect(manager.candidate?.employeeId).not.toBe("e-kabid");
  });

  it("Plt aktif menyelamatkan kursi yang pejabat tetapnya belum berakun aktif", async () => {
    const accounts = { "e-kepala": "invited" };
    const snap = snapshot({
      incumbencies: [...snapshot().incumbencies, incumbency(P.kepala, { employeeId: "e-plt" }, "ACTING", "2026-11-01")],
    });
    const [row] = await run({ snapshot: snap, accounts, eligibility: validator({ accounts }) });
    const manager = row!.rungs.find((rung) => rung.rung === "DIRECT_MANAGER")!;
    expect(manager.category).toBe("READY");
    expect(manager.candidate).toMatchObject({
      employeeId: "e-plt", incumbentKind: "ACTING", effectiveFrom: "2026-11-01", effectiveTo: "2026-12-31",
    });
  });
});

describe("ORG-004 D-R8 alasan struktural spesifik", () => {
  it("posisi benar-benar kosong dengan BLOCK: SEAT_EMPTY tanpa calon", async () => {
    const snap = snapshot({
      incumbencies: snapshot().incumbencies.filter((item) => item.positionKey !== P.kepala),
      authorityBindings: snapshot().authorityBindings.map((item) =>
        item.subjectKey === N.unit && item.bindingType === "LEADER" ? { ...item, vacancyPolicy: "BLOCK" as const } : item),
    });
    const [row] = await run({ snapshot: snap });
    const manager = row!.rungs.find((rung) => rung.rung === "DIRECT_MANAGER")!;
    expect(manager).toMatchObject({ category: "SEAT_EMPTY", code: "AUTHORITY_VACANT", candidate: null });
  });

  it("kursi kosong dengan CLIMB_TO_PARENT memanjat ke induk dan itu bukan pelewatan pejabat", async () => {
    const snap = snapshot({ incumbencies: snapshot().incumbencies.filter((item) => item.positionKey !== P.kepala) });
    const [row] = await run({ snapshot: snap });
    const manager = row!.rungs.find((rung) => rung.rung === "DIRECT_MANAGER")!;
    expect(manager.category).toBe("READY");
    expect(manager.candidate?.employeeId).toBe("e-kabid");
    expect(manager.skippedSeats).toEqual([]);
  });

  it("pejabat yang sudah bukan pegawai aktif dipanjat, tetapi pelewatannya tidak diam", async () => {
    const [row] = await run({ eligibility: validator({ inactiveEmployees: ["e-kepala"] }) });
    const manager = row!.rungs.find((rung) => rung.rung === "DIRECT_MANAGER")!;
    expect(manager.candidate?.employeeId).toBe("e-kabid");
    expect(manager.skippedSeats).toEqual([{ positionKey: P.kepala, positionTitle: "Kepala Taman Tahfizh", holder: "EMPLOYEE" }]);
    const summary = summarizeApprovalReadiness({ workflowKey: "leave.annual", asOf: AS_OF, changeSetId: "cs-1", rows: [row!] });
    expect(summary.withSkippedSeats).toBe(1);
  });

  it("unit tanpa binding pemimpin sampai puncak: SEAT_EMPTY (AUTHORITY_NOT_CONFIGURED)", async () => {
    const [row] = await run({ employees: [employee("e-orphan")] });
    expect(row!.rungs.find((rung) => rung.rung === "DIRECT_MANAGER")).toMatchObject({ category: "SEAT_EMPTY", code: "AUTHORITY_NOT_CONFIGURED" });
  });

  it("pegawai tanpa penempatan: NO_PLACEMENT, dan tanpa bagan terbit juga NO_PLACEMENT", async () => {
    const [row] = await run({ employees: [employee("e-nounit")] });
    expect(row!.category).toBe("NO_PLACEMENT");
    expect(row!.unitName).toBeNull();
    const [none] = await run({ snapshot: null });
    expect(none!.rungs[0]).toMatchObject({ category: "NO_PLACEMENT", code: "NO_STRUCTURE" });
  });

  it("kategori AUTHORITY_NOT_CONFIGURED dibaca dari detail terstruktur, bukan dari kalimat pesan", () => {
    // Kalimatnya sengaja ditukar: kategori hanya mengikuti `details.configuration`.
    const conflict = new OrganizationResolutionError("AUTHORITY_NOT_CONFIGURED", "Structural leader is not configured.", { configuration: "CONFLICT" });
    const missing = new OrganizationResolutionError("AUTHORITY_NOT_CONFIGURED", "Multiple authority bindings are effective for one subject.", { configuration: "MISSING" });
    expect(classifyResolutionError(conflict).category).toBe("CHAIN_NOT_MAPPED");
    expect(classifyResolutionError(missing).category).toBe("SEAT_EMPTY");
    // Pelempar tanpa tanda tidak pernah diaku sebagai kursi kosong.
    const unmarked = new OrganizationResolutionError("AUTHORITY_NOT_CONFIGURED", "Structural leader is not configured.");
    expect(classifyResolutionError(unmarked).category).toBe("CHAIN_NOT_MAPPED");
    expect(classifyResolutionError(new OrganizationResolutionError("AUTHORITY_CYCLE", "cycle")).category).toBe("CHAIN_NOT_MAPPED");
    expect(classifyResolutionError(new Error("boom")).category).toBe("CHAIN_NOT_MAPPED");
  });

  it("ikatan pemimpin ganda pada bagan sungguhan: resolver menandai CONFLICT dan kategorinya rantai bertentangan", async () => {
    const base = snapshot();
    const duplicate = { ...binding(N.unit, "LEADER", P.kabid), id: "b-unit-leader-dup" };
    const [row] = await run({ snapshot: { ...base, authorityBindings: [...base.authorityBindings, duplicate] } as OrganizationSnapshot });
    expect(row!.rungs.find((rung) => rung.rung === "DIRECT_MANAGER")).toMatchObject({ category: "CHAIN_NOT_MAPPED", code: "AUTHORITY_NOT_CONFIGURED" });
  });

  it("setiap lemparan AUTHORITY_NOT_CONFIGURED di resolver membawa details.configuration", () => {
    const source = readFileSync(new URL("../src/modules/organization/resolver.ts", import.meta.url), "utf8");
    const throws = source.split("new OrganizationResolutionError(").slice(1)
      .map((chunk) => chunk.slice(0, chunk.indexOf(");")))
      .filter((call) => call.includes("\"AUTHORITY_NOT_CONFIGURED\""));
    expect(throws.length).toBeGreaterThan(0);
    for (const call of throws) expect(call).toMatch(/configuration: "(CONFLICT|MISSING)"/);
  });
});

describe("ORG-004 D-R8 mode sumber approval adalah sumbu tersendiri", () => {
  const modes = (mode: OrganizationRolloutMode) => new Map([["e-guru", mode]]);

  it("pemohon tanpa kolom atasan lama: LEGACY menolak, STRUCTURE siap — dari bagan yang sama", async () => {
    const legacyRow = (await run({ modes: modes("LEGACY"), employees: [employee("e-guru", { ua: "e-kabid" })] }))[0]!;
    expect(legacyRow.category).toBe("READY");
    expect(legacyRow.legacy.blocker).toBe("DIRECT_MANAGER_MISSING");
    expect(legacyRow.authoritativeSource).toBe("LEGACY");
    expect(legacyRow.readyUnderCurrentSource).toBe(false);

    const shadowRow = (await run({ modes: modes("SHADOW"), employees: [employee("e-guru", { ua: "e-kabid" })] }))[0]!;
    expect(shadowRow.authoritativeSource).toBe("LEGACY");
    expect(shadowRow.readyUnderCurrentSource).toBe(false);

    const structureRow = (await run({ modes: modes("STRUCTURE"), employees: [employee("e-guru", { ua: "e-kabid" })] }))[0]!;
    expect(structureRow.authoritativeSource).toBe("STRUCTURE");
    expect(structureRow.readyUnderCurrentSource).toBe(true);
  });

  it("LEGACY dengan kolom terisi tetapi akun penyetuju invited: APPROVER_ACCOUNT_NOT_READY", async () => {
    const accounts = { "e-kabid": "invited" };
    const [row] = await run({
      accounts, eligibility: validator({ accounts }), employees: [employee("e-guru", { dm: "e-kepala", ua: "e-kabid" })],
    });
    expect(row!.legacy.blocker).toBe("APPROVER_ACCOUNT_NOT_READY");
    expect(row!.legacy.unitApprover).toMatchObject({ employeeId: "e-kabid", accountStatus: "invited", use: "REQUIRED" });
  });

  it("LEGACY: penyetuju yang sudah keluar tetapi akunnya masih aktif menjawab APPROVER_NOT_ACTIVE, seperti runtime cuti", async () => {
    const roster = people();
    roster.set("e-kepala", { ...roster.get("e-kepala")!, approverActive: false });
    const [row] = await run({
      people: roster, employees: [employee("e-guru", { dm: "e-kepala", ua: "e-kabid" })],
    });
    expect(row!.legacy.blocker).toBe("APPROVER_NOT_ACTIVE");
    expect(row!.readyUnderCurrentSource).toBe(false);
  });

  it("LEGACY PERF/TRAINING tanpa atasan lama tidak ditolak: HC menugaskan penilai", async () => {
    for (const workflowKey of ["PERF", "TRAINING"] as const) {
      const [row] = await run({ workflowKey, employees: [employee("e-guru")] });
      expect(row!.legacy).toMatchObject({ blocker: null, assignedByHc: true });
    }
    const [annual] = await run({ employees: [employee("e-guru")] });
    expect(annual!.legacy).toMatchObject({ blocker: "DIRECT_MANAGER_MISSING", assignedByHc: false });
  });

  it("alur yang tidak membaca kolom penyetuju unit tidak menuntutnya pada LEGACY", async () => {
    const [row] = await run({ workflowKey: "OVERTIME", employees: [employee("e-guru", { dm: "e-kepala" })] });
    expect(row!.legacy.unitApprover.use).toBe("UNUSED");
    expect(row!.legacy.blocker).toBeNull();
  });
});

describe("ORG-004 D-R9 LINE_ONLY untuk alur yang hanya memakai atasan langsung", () => {
  // Bagan tanpa satu pun ikatan penyetuju unit: Cuti Tahunan tertolak, Lembur tidak.
  const withoutUnitApprovers = () => {
    const base = snapshot();
    return { ...base, authorityBindings: base.authorityBindings.filter((item) => item.bindingType !== "UNIT_APPROVER") } as OrganizationSnapshot;
  };

  it("penyetuju unit yang kosong tidak menolak OVERTIME/PERF/TRAINING, dan tidak muncul sebagai langkah", async () => {
    for (const workflowKey of ["OVERTIME", "PERF", "TRAINING"] as const) {
      const [row] = await run({ workflowKey, snapshot: withoutUnitApprovers() });
      expect(row!.category, workflowKey).toBe("READY");
      expect(row!.rungs.map((rung) => rung.rung), workflowKey).toEqual(["DIRECT_MANAGER"]);
    }
    const [annual] = await run({ snapshot: withoutUnitApprovers() });
    expect(annual!.rungs.find((rung) => rung.rung === "UNIT_APPROVER")!.category).toBe("SEAT_EMPTY");
  });

  it("resolver: LINE_ONLY memberi satu langkah atasan langsung; pintas tata kelola tetap berlaku", async () => {
    const resolver = new OrganizationAuthorityResolver(
      { loadEffectiveSnapshot: async () => withoutUnitApprovers() }, { eligibilityValidator: validator({}) },
    );
    const result = await resolver.resolveLineAuthorities(
      { requesterEmployeeId: "e-guru", effectiveDate: AS_OF, workflowKey: "OVERTIME" }, "LINE_ONLY",
    );
    expect(result.authorities.map((item) => [item.employeeId, item.source])).toEqual([["e-kepala", "DIRECT_MANAGER"]]);
    await expect(resolver.resolveLineAuthorities(
      { requesterEmployeeId: "e-guru", effectiveDate: AS_OF, workflowKey: "leave.annual" }, "LINE_AND_UNIT",
    )).rejects.toMatchObject({ code: "AUTHORITY_NOT_CONFIGURED" });
  });

  it("SHADOW LINE_ONLY: data lama tanpa penyetuju unit cocok dengan bagan, tidak lagi selalu 'jumlah berbeda'", async () => {
    const repository = { loadEffectiveSnapshot: async () => snapshot(), resolveRolloutSetting: async () => ({ mode: "SHADOW" as const, nodeKey: null }) };
    const rollout = new OrganizationRolloutService(
      repository as never, new OrganizationAuthorityResolver(repository, { eligibilityValidator: validator({}) }),
    );
    const result = await rollout.resolveAuthorities({
      workflowKey: "OVERTIME", requesterEmployeeId: "e-guru", effectiveDate: AS_OF,
      legacy: { directManagerEmployeeId: "e-kepala", unitApproverEmployeeId: "e-kabid" },
      authorityRequirement: "LINE_ONLY",
    });
    expect(result.authorities.map((item) => item.employeeId)).toEqual(["e-kepala"]);
    expect(result.shadow).toMatchObject({ matches: true, mismatchReasons: [] });
  });
});

describe("ORG-004 D-R8 penyetuju unit adalah pemohon (D-R6)", () => {
  it("garis+unit membuang rungnya; Cuti Tanpa Gaji tidak punya jalan keluar", async () => {
    const annual = (await run({ employees: [employee("e-kabid")] }))[0]!;
    // Kabid tidak punya atasan di bagan, jadi garisnya SEAT_EMPTY; rung unitnya dibuang, bukan masalah.
    expect(annual.rungs.find((rung) => rung.rung === "UNIT_APPROVER")).toMatchObject({ category: "READY", droppedAsSelf: true });

    const unpaid = (await run({ workflowKey: "leave.unpaid", employees: [employee("e-kabid")] }))[0]!;
    expect(unpaid.rungs).toHaveLength(1);
    expect(unpaid.rungs[0]).toMatchObject({ rung: "UNIT_APPROVER", category: "CHAIN_NOT_MAPPED", code: "UNIT_APPROVER_SELF" });
  });
});

describe("ORG-004 D-R8 kasbon memakai kursi persetujuan (LOAN-002)", () => {
  const mappings: ApprovalSeatMapping[] = [
    { seatKey: "KEPALA_KEUANGAN", positionKey: P.keuangan, seatLabel: "Kepala Keuangan" },
    { seatKey: "KETUA_YAYASAN", positionKey: P.ketua, seatLabel: "Ketua Yayasan" },
    { seatKey: "BENDAHARA_YAYASAN", positionKey: P.bendahara, seatLabel: "Bendahara Yayasan" },
    { seatKey: "PEMBINA", positionKey: P.pembina, seatLabel: "Pembina" },
  ];

  it("setiap kursi dinilai dengan sebabnya sendiri, dan kursi bersyarat tidak menentukan kategori", async () => {
    const accounts = { "e-keu": "invited" };
    const [row] = await run({
      workflowKey: "LOAN",
      accounts,
      // ORG-013-1a: kelayakan akun organ dinilai resolver lewat validator, seperti runtime kasbon.
      eligibility: validator({
        accounts,
        organ: {
          "acc-ketua": { kind: "INELIGIBLE", reason: "ACCOUNT_NOT_ACTIVE" },
          "acc-bendahara": { kind: "INELIGIBLE", reason: "CAPABILITY_MISSING" },
        },
      }),
      organAccounts: new Map([["acc-ketua", "invited"], ["acc-bendahara", "active"]]),
      seats: { mappings, conditionalSeats: LOAN_CONDITIONAL_SEATS },
    });
    const byRung = Object.fromEntries(row!.rungs.map((rung) => [rung.rung, rung]));
    expect(byRung.UNIT_APPROVER!.category).toBe("READY");
    expect(byRung.SEAT_KEPALA_KEUANGAN).toMatchObject({ category: "CANDIDATE_ACCOUNT_NOT_ACTIVE", candidate: { name: "Keuangan Sintetis", accountStatus: "invited" } });
    expect(byRung.SEAT_DIREKTUR).toMatchObject({ category: "CHAIN_NOT_MAPPED", code: "APPROVAL_SEAT_UNMAPPED" });
    // Akun organ: belum aktif dan belum berizin dipisah, dan namanya tidak disebut.
    expect(byRung.SEAT_KETUA_YAYASAN).toMatchObject({ category: "CANDIDATE_ACCOUNT_NOT_ACTIVE", candidate: { name: "Penyetuju Pengurus Yayasan", employeeId: null, accountStatus: "invited" } });
    expect(byRung.SEAT_BENDAHARA_YAYASAN).toMatchObject({ category: "CANDIDATE_CAPABILITY_MISSING", candidate: { accountStatus: "active" } });
    expect(byRung.SEAT_PEMBINA).toMatchObject({ category: "SEAT_EMPTY", conditional: true });
    // Kategori utama: rantai yang belum terpetakan (Direktur) lebih dasar dari akun yang belum aktif.
    expect(row!.category).toBe("CHAIN_NOT_MAPPED");
    // Kasbon tidak memakai pintas penyetuju tata kelola dan tidak punya rung atasan langsung.
    expect(row!.rungs.some((rung) => rung.rung === "DIRECT_MANAGER")).toBe(false);
  });

  it("kursi yang dipegang pemohon menolak, bukan dibuang", async () => {
    const [row] = await run({
      workflowKey: "LOAN", employees: [employee("e-keu")],
      organAccounts: new Map([["acc-ketua", "active"], ["acc-bendahara", "active"]]),
      seats: { mappings, conditionalSeats: LOAN_CONDITIONAL_SEATS },
    });
    expect(row!.rungs.find((rung) => rung.rung === "SEAT_KEPALA_KEUANGAN")).toMatchObject({ category: "CHAIN_NOT_MAPPED", code: "LOAN_APPROVAL_SEAT_SELF" });
  });

  // ORG-013-1a (integrasi #437 + #439): layar kesiapan kursi memakai resolver runtime, bukan
  // tebakan "pejabat PRIMARY", sehingga layar dan pengajuan kasbon tidak pernah berbeda jawaban.
  const keuanganWith = (incumbencies: ReturnType<typeof incumbency>[]) => {
    const base = snapshot();
    return snapshot({
      incumbencies: [...base.incumbencies.filter((item) => item.positionKey !== P.keuangan), ...incumbencies],
    });
  };
  const seatOf = async (snap: OrganizationSnapshot, accounts: Record<string, string | null>, inactiveEmployees: string[] = []) => {
    const [row] = await run({
      workflowKey: "LOAN", snapshot: snap, accounts,
      eligibility: validator({ accounts, inactiveEmployees }),
      organAccounts: new Map([["acc-ketua", "active"], ["acc-bendahara", "active"]]),
      seats: { mappings, conditionalSeats: LOAN_CONDITIONAL_SEATS },
    });
    return row!.rungs.find((rung) => rung.rung === "SEAT_KEPALA_KEUANGAN")!;
  };

  it("PRIMARY belum berakun aktif + Plt aktif: kursi READY lewat Plt, seperti runtime", async () => {
    const snap = keuanganWith([incumbency(P.keuangan, { employeeId: "e-keu" }), incumbency(P.keuangan, { employeeId: "e-plt" }, "ACTING")]);
    expect(await seatOf(snap, { "e-keu": "invited" })).toMatchObject({
      category: "READY", candidate: { employeeId: "e-plt", incumbentKind: "ACTING" },
    });
  });

  it("PRIMARY dan Plt sama-sama belum siap: tertahan dengan calon PRIMARY, bukan READY", async () => {
    const snap = keuanganWith([incumbency(P.keuangan, { employeeId: "e-keu" }), incumbency(P.keuangan, { employeeId: "e-plt" }, "ACTING")]);
    expect(await seatOf(snap, { "e-keu": "invited", "e-plt": "invited" })).toMatchObject({
      category: "CANDIDATE_ACCOUNT_NOT_ACTIVE", candidate: { employeeId: "e-keu" },
    });
  });

  it("pejabat yang bukan lagi pegawai aktif tetapi akunnya aktif: tidak pernah READY", async () => {
    const snap = keuanganWith([incumbency(P.keuangan, { employeeId: "e-keu" })]);
    expect((await seatOf(snap, {}, ["e-keu"])).category).not.toBe("READY");
  });

  it("dua PRIMARY pada satu kursi: data bentrok, tidak pernah READY", async () => {
    const snap = keuanganWith([
      incumbency(P.keuangan, { employeeId: "e-keu" }),
      { ...incumbency(P.keuangan, { employeeId: "e-kabid" }), id: "i-keu-dup" },
    ]);
    expect((await seatOf(snap, {})).category).not.toBe("READY");
  });

  it("kursi bersyarat yang sama dengan modul kasbon", () => {
    expect([...LOAN_CONDITIONAL_SEATS]).toEqual([LOAN_THRESHOLD_SEAT_KEY]);
    expect(LOAN_BASE_SEAT_KEYS).not.toContain(LOAN_THRESHOLD_SEAT_KEY);
  });
});

describe("ORG-004 D-R8 hitungan tidak dijumlahkan seolah saling lepas", () => {
  it("kategori utama selalu berjumlah sama dengan pegawai aktif; hitungan per-langkah boleh tumpang tindih", async () => {
    const accounts = { "e-kepala": "invited", "e-kabid": "invited" };
    const snap = snapshot({
      authorityBindings: snapshot().authorityBindings.map((item) =>
        item.subjectKey === N.orphan ? item : item),
    });
    const rows = await run({
      snapshot: snap, accounts, eligibility: validator({ accounts }),
      employees: [employee("e-guru"), employee("e-orphan"), employee("e-nounit"), employee("e-plt"), employee("e-keu")],
      modes: new Map([["e-keu", "STRUCTURE"]]),
    });
    const summary = summarizeApprovalReadiness({ workflowKey: "leave.annual", asOf: AS_OF, changeSetId: "cs-1", rows });
    const total = Object.values(summary.byPrimaryCategory).reduce((sum, value) => sum + value, 0);
    expect(total).toBe(summary.activeEmployees);
    expect(summary.activeEmployees).toBe(5);
    expect(summary.byPrimaryCategory.NO_PLACEMENT).toBe(1);
    // e-guru: kepala invited (garis) dan kabid invited (unit) — dua langkah, satu pegawai.
    expect(summary.withAnyRungInCategory.CANDIDATE_ACCOUNT_NOT_ACTIVE).toBeGreaterThanOrEqual(2);
    // Calon yang menunggu akun dihitung per orang, bukan per pegawai yang terdampak.
    expect(summary.candidatesAwaitingAccount).toBe(2);
    expect(summary.byMode).toEqual({ LEGACY: 4, SHADOW: 0, STRUCTURE: 1 });
    expect(Object.keys(summary.byPrimaryCategory)).toEqual([...APPROVAL_READINESS_CATEGORY_ORDER]);
  });
});

describe("ORG-004 D-R8 profil alur mengikuti tabel requirement D-R3", () => {
  it("lengkap atas 13 kunci dan sama dengan requirement runtime", () => {
    expect(Object.keys(WORKFLOW_APPROVAL_PROFILES).sort()).toEqual([...ORGANIZATION_WORKFLOW_KEYS].sort());
    for (const key of ORGANIZATION_WORKFLOW_KEYS) {
      expect(WORKFLOW_APPROVAL_PROFILES[key].requirement).toBe(ORGANIZATION_WORKFLOW_AUTHORITY_REQUIREMENTS[key]);
    }
  });
});

describe("ORG-008-2 read model setelah D-R8", () => {
  it("'belum bisa ditentukan' tidak lagi menghitung calon yang hanya belum berakun aktif", async () => {
    const accounts = { "e-kepala": "invited" };
    const rows = await buildOrganizationPeopleView({
      snapshot: snapshot(),
      employees: ["e-guru", "e-nounit"].map((id) => ({
        id, employeeNumber: `SYN-${id}`, fullName: NAMES[id]!, legacyUnitId: null, legacyUnitName: null,
        legacyDirectManagerEmployeeId: null, legacyDirectManagerName: null,
        legacyUnitApproverEmployeeId: null, legacyUnitApproverName: null,
      })),
      eligibility: validator({ accounts }),
      asOf: AS_OF,
      includeLegacy: true,
    });
    const guru = rows.find((row) => row.employeeId === "e-guru")!;
    expect(guru.directManager).toBeNull();
    expect(guru.directManagerCandidate).toMatchObject({ employeeId: "e-kepala", positionTitle: "Kepala Taman Tahfizh" });
    const readiness = computeOrganizationReadiness({ rows, snapshot: snapshot(), asOf: AS_OF });
    expect(readiness.unresolvedManager).toBe(1);
    expect(readiness.managerCandidateNotReady).toEqual({ accountNotActive: 1, capabilityMissing: 0 });
    expect(readiness.withoutUnit).toBe(1);
  });
});

describe("ORG-016 rung atasan akademik pada diagnosis kesiapan", () => {
  const academic = (vacancyPolicy: Policy = "CLIMB_TO_PARENT") => ({
    id: "b-guru-academic", subjectKind: "NODE" as const, subjectKey: N.guru, bindingType: "ACADEMIC_SUPERVISOR" as const,
    targetPositionKey: "p-akademik", vacancyPolicy, effectiveFrom: "2026-01-01", effectiveTo: null,
  });
  const withAcademic = (holder: string | null, vacancyPolicy: Policy = "CLIMB_TO_PARENT") => {
    const base = snapshot();
    return snapshot({
      positions: [...base.positions, position("p-akademik", N.unit, "Koordinator Kurikulum", P.kepala, { vacancyPolicy })],
      incumbencies: holder ? [...base.incumbencies, incumbency("p-akademik", { employeeId: holder })] : base.incumbencies,
      authorityBindings: [...base.authorityBindings, academic(vacancyPolicy)],
    });
  };

  it("tanpa ikatan akademik tidak ada rung akademik; dengan ikatan, rung itu ada untuk cuti dan tidak untuk lembur", async () => {
    const [plain] = await run();
    expect(plain!.rungs.map((rung) => rung.rung)).toEqual(["DIRECT_MANAGER", "UNIT_APPROVER"]);

    const [leave] = await run({ snapshot: withAcademic("e-plt") });
    expect(leave!.rungs.map((rung) => rung.rung)).toEqual(["DIRECT_MANAGER", "ACADEMIC_SUPERVISOR", "UNIT_APPROVER"]);
    expect(leave!.rungs.find((rung) => rung.rung === "ACADEMIC_SUPERVISOR")).toMatchObject({ category: "READY" });

    const [overtime] = await run({ workflowKey: "OVERTIME", snapshot: withAcademic("e-plt") });
    expect(overtime!.rungs.map((rung) => rung.rung)).toEqual(["DIRECT_MANAGER"]);
  });

  it("kursi akademik kosong dengan BLOCK menahan pegawai itu, dan akun invited dilaporkan sebagai akun", async () => {
    const [blocked] = await run({ snapshot: withAcademic(null, "BLOCK") });
    expect(blocked!.rungs.find((rung) => rung.rung === "ACADEMIC_SUPERVISOR")!.category).toBe("SEAT_EMPTY");

    const accounts = { "e-plt": "invited" };
    const [invited] = await run({ snapshot: withAcademic("e-plt"), accounts, eligibility: validator({ accounts }) });
    expect(invited!.rungs.find((rung) => rung.rung === "ACADEMIC_SUPERVISOR")).toMatchObject({
      category: "CANDIDATE_ACCOUNT_NOT_ACTIVE", candidate: expect.objectContaining({ employeeId: "e-plt", accountStatus: "invited" }),
    });
  });
});
