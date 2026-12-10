// EMP-015: what an employment action was previewed against, and the changes that fail it.
// Pure domain; synthetic ids only.

import { describe, expect, it } from "vitest";

import { buildActionBasis, diffActionBasis } from "../src/modules/employment/domain/action-basis.js";
import type { DecisionDocumentRef, EmploymentHistory } from "../src/modules/employment/domain/model.js";

const EMPLOYEE = "10000000-0000-4000-8000-000000000001";
const EMPLOYMENT = "40000000-0000-4000-8000-000000000001";
const UNIT = "20000000-0000-4000-8000-000000000002";
const POSITION = "20000000-0000-4000-8000-00000000000a";
const SK = "30000000-0000-4000-8000-000000000005";
const BASELINE = "50000000-0000-4000-8000-000000000001";
const TRANSFER = "50000000-0000-4000-8000-000000000002";

function history(options: { version?: number; transfer?: boolean } = {}): EmploymentHistory {
  return {
    employeeId: EMPLOYEE,
    employments: [{
      id: EMPLOYMENT, employeeId: EMPLOYEE, legalEntityKey: null, staffType: "PENDIDIK", startedOn: "2026-07-01",
      startBasis: "RECORDED", serviceStartOn: "2026-07-01", endedOn: null, endBasis: null, endPrecision: null,
      endReason: null, voided: false, version: options.version ?? 3,
    }],
    terms: [],
    placements: [],
    actions: [
      {
        id: BASELINE, employmentId: EMPLOYMENT, actionType: "BASELINE", effectiveOn: null, state: "RECORDED",
        reversesActionId: null, recordedAt: "2026-10-01T00:00:00.000Z", rowChanges: [],
      },
      ...(options.transfer
        ? [{
            id: TRANSFER, employmentId: EMPLOYMENT, actionType: "TRANSFER" as const, effectiveOn: "2027-03-01",
            state: "RECORDED" as const, reversesActionId: null, recordedAt: "2027-02-20T03:00:00.000Z", rowChanges: [],
          }]
        : []),
    ],
  };
}

const SK_MUTASI: DecisionDocumentRef = {
  id: SK, kind: "SURAT_KEPUTUSAN", pkType: null, skType: "SK_MUTASI", employeeId: null,
  contractFrom: null, contractTo: null, category: null,
};

function basis(options: {
  status?: string | null;
  version?: number;
  transfer?: boolean;
  unitName?: string | null;
  positionName?: string | null;
  document?: DecisionDocumentRef | null;
} = {}) {
  const document = options.document === undefined ? SK_MUTASI : options.document;
  return buildActionBasis({
    employeeStatus: options.status === undefined ? "active" : options.status,
    history: history({ ...(options.version === undefined ? {} : { version: options.version }), transfer: options.transfer ?? false }),
    unit: { id: UNIT, name: options.unitName === undefined ? "SDIT Contoh" : options.unitName },
    position: { id: POSITION, name: options.positionName === undefined ? "Wali Kelas" : options.positionName },
    documentIds: [SK],
    documents: document ? [document] : [],
  });
}

describe("EMP-015 action basis", () => {
  it("names the subject's status, employments, latest action, destination and documents", () => {
    expect(basis()).toEqual({
      employeeStatus: "active",
      employments: [{ id: EMPLOYMENT, version: 3 }],
      latestActionId: BASELINE,
      unit: { id: UNIT, name: "SDIT Contoh" },
      position: { id: POSITION, name: "Wali Kelas" },
      documents: [{ id: SK, terms: "SURAT_KEPUTUSAN||SK_MUTASI||||" }],
    });
  });

  it("finds nothing to report when the data is as it was previewed", () => {
    expect(diffActionBasis(basis(), basis(), history())).toEqual([]);
  });

  it("names an action another HC officer recorded in between", () => {
    const changes = diffActionBasis(basis(), basis({ transfer: true, version: 4 }), history({ transfer: true, version: 4 }));
    expect(changes).toEqual([
      { code: "EMPLOYMENT_CHANGED", message: "Riwayat kepegawaian berubah sejak pratinjau: Mutasi per 1 Maret 2027." },
    ]);
  });

  it("notices a version bump even without a new action", () => {
    const changes = diffActionBasis(basis(), basis({ version: 4 }), history({ version: 4 }));
    expect(changes.map((change) => change.code)).toEqual(["EMPLOYMENT_CHANGED"]);
    expect(changes[0]!.message).toBe("Riwayat kepegawaian berubah sejak pratinjau.");
  });

  it("names an employee who left in between", () => {
    const changes = diffActionBasis(basis(), basis({ status: "resigned" }), history());
    expect(changes).toEqual([
      { code: "EMPLOYEE_STATUS_CHANGED", message: "Status pegawai berubah dari aktif menjadi keluar." },
    ]);
  });

  it("names a destination unit renamed or removed, and a position removed", () => {
    expect(diffActionBasis(basis(), basis({ unitName: "SDIT Contoh 2" }), history())).toEqual([
      { code: "UNIT_CHANGED", message: "Unit tujuan berubah nama dari SDIT Contoh menjadi SDIT Contoh 2." },
    ]);
    expect(diffActionBasis(basis(), basis({ unitName: null, positionName: null }), history())).toEqual([
      { code: "UNIT_REMOVED", message: "Unit tujuan SDIT Contoh sudah tidak ada." },
      { code: "POSITION_REMOVED", message: "Jabatan tujuan Wali Kelas sudah tidak ada." },
    ]);
  });

  it("does not count a name re-typed with other case or spacing as a change", () => {
    expect(diffActionBasis(basis(), basis({ unitName: "  SDIT   contoh ", positionName: "WALI KELAS" }), history())).toEqual([]);
  });

  it("names a basis document corrected in between", () => {
    const corrected = { ...SK_MUTASI, skType: "SK_PROMOSI" as const };
    expect(diffActionBasis(basis(), basis({ document: corrected }), history()).map((change) => change.code)).toEqual([
      "DOCUMENT_CHANGED",
    ]);
  });

  it("reports every change at once", () => {
    const changes = diffActionBasis(
      basis(),
      basis({ status: "resigned", transfer: true, version: 4, unitName: null }),
      history({ transfer: true, version: 4 }),
    );
    expect(changes.map((change) => change.code)).toEqual(["EMPLOYEE_STATUS_CHANGED", "EMPLOYMENT_CHANGED", "UNIT_REMOVED"]);
  });
});
