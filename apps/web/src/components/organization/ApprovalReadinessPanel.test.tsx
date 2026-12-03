import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ApprovalReadinessPage, ApprovalReadinessRow } from "@/lib/organizationReadModel";
import { ApprovalReadinessResult, accountStatusLabel, rungLabel } from "./ApprovalReadinessPanel";

const zero = {
  NO_PLACEMENT: 0,
  CHAIN_NOT_MAPPED: 0,
  SEAT_EMPTY: 0,
  CANDIDATE_ACCOUNT_NOT_ACTIVE: 0,
  CANDIDATE_CAPABILITY_MISSING: 0,
  READY: 0,
};

function row(overrides: Partial<ApprovalReadinessRow>): ApprovalReadinessRow {
  return {
    employeeId: "employee-1",
    employeeNumber: "SQ-001",
    fullName: "Pegawai Sintetis",
    unitName: "SD Sintetis",
    mode: "LEGACY",
    authoritativeSource: "LEGACY",
    governanceApplied: false,
    category: "CANDIDATE_ACCOUNT_NOT_ACTIVE",
    rungs: [],
    legacy: {
      directManager: { employeeId: null, name: null, accountStatus: null, use: "REQUIRED" },
      unitApprover: { employeeId: "head", name: "Kepala Sintetis", accountStatus: "invited", use: "REQUIRED" },
      blocker: "DIRECT_MANAGER_MISSING",
    },
    readyUnderCurrentSource: false,
    ...overrides,
  };
}

function page(): ApprovalReadinessPage {
  return {
    summary: {
      workflowKey: "leave.annual",
      asOf: "2026-12-03",
      changeSetId: "change-set-1",
      activeEmployees: 97,
      byPrimaryCategory: { ...zero, NO_PLACEMENT: 1, CANDIDATE_ACCOUNT_NOT_ACTIVE: 95, READY: 1 },
      withAnyRungInCategory: { ...zero, NO_PLACEMENT: 1, CANDIDATE_ACCOUNT_NOT_ACTIVE: 95, CANDIDATE_CAPABILITY_MISSING: 3, READY: 40 },
      byMode: { LEGACY: 97, SHADOW: 0, STRUCTURE: 0 },
      readyUnderCurrentSource: 2,
      legacyBlockers: { DIRECT_MANAGER_MISSING: 95 },
      candidatesAwaitingAccount: 12,
      withSkippedSeats: 0,
    },
    profile: {
      workflowKey: "leave.annual",
      label: "Cuti Tahunan",
      requirement: "LINE_AND_UNIT",
      legacy: { directManager: "REQUIRED", unitApprover: "REQUIRED" },
      notes: [],
    },
    pagination: { page: 1, pageSize: 25, total: 1 },
    items: [
      row({
        rungs: [
          {
            rung: "DIRECT_MANAGER",
            category: "CANDIDATE_ACCOUNT_NOT_ACTIVE",
            code: "AUTHORITY_INELIGIBLE",
            candidate: {
              employeeId: "head",
              accountId: "account-head",
              name: "Kepala Sintetis",
              positionKey: "SD.KEPALA",
              positionTitle: "Kepala Sekolah",
              unitName: "SD Sintetis",
              incumbentKind: "ACTING",
              effectiveFrom: "2026-07-01",
              effectiveTo: null,
              accountStatus: "invited",
            },
            conditional: false,
            droppedAsSelf: false,
            skippedSeats: [],
          },
        ],
      }),
    ],
  };
}

describe("ApprovalReadinessResult", () => {
  const html = renderToStaticMarkup(<ApprovalReadinessResult data={page()} onPageChange={() => undefined} />);

  it("states that the primary categories are disjoint and add up to the active employees", () => {
    expect(html).toContain("Jumlahnya 97 = 97 pegawai aktif");
  });

  it("keeps the overlapping per-rung counts apart and says not to add them", () => {
    expect(html).toContain("jangan dijumlahkan");
    expect(html).toContain("Atasan di bagan ada, izinnya belum cukup");
  });

  it("tells HCM that candidates waiting for an account are not an empty chart", () => {
    expect(html).toContain("12 orang yang ditunjuk bagan");
    expect(html).toContain("Ini bukan bagan yang kosong");
  });

  it("shows the structural candidate separately from the account status and the approval source", () => {
    expect(html).toContain("Kepala Sintetis · Kepala Sekolah · SD Sintetis · Plt");
    expect(html).toContain("akun diundang, belum aktif");
    expect(html).toContain("Data atasan lama (LEGACY)");
    expect(html).toContain("Pengajuan hari ini ditolak: kolom atasan langsung lama kosong");
  });

  it("labels rungs and account states in Indonesian", () => {
    expect(rungLabel("SEAT_PEMBINA")).toBe("Kursi Pembina");
    expect(accountStatusLabel(null)).toBe("belum punya akun HCIS");
  });
});
