import { describe, expect, it } from "vitest";

import { compareMasterSnapshots, masterDataDriftMessage } from "../src/modules/payroll/master-snapshot.js";

// PAY-005 R10 (docs/domain/payroll-readiness.md): the comparison the submission runs.
describe("PAY-005 R10 master-data comparison", () => {
  const stored = { employment: "e1", term: "t1", profile: "p1" };

  it("finds nothing when every digest is the same", () => {
    expect(compareMasterSnapshots([{ stored, current: { ...stored } }])).toEqual({
      changed: 0, employment: 0, term: 0, profile: 0, unrecorded: 0,
    });
  });

  it("counts each part once per employment, and the employment once", () => {
    expect(
      compareMasterSnapshots([
        { stored, current: { employment: "e2", term: "t1", profile: "p2" } },
        { stored, current: { employment: "e1", term: "t2", profile: "p1" } },
        { stored, current: { ...stored } },
      ]),
    ).toEqual({ changed: 2, employment: 1, term: 1, profile: 1, unrecorded: 0 });
  });

  it("sees a profile or a term that appeared or went away", () => {
    expect(
      compareMasterSnapshots([
        { stored: { ...stored, profile: null }, current: { ...stored } },
        { stored, current: { ...stored, term: null } },
      ]),
    ).toEqual({ changed: 2, employment: 0, term: 1, profile: 1, unrecorded: 0 });
  });

  it("fails closed on a result without a snapshot or an employment no longer on record", () => {
    expect(
      compareMasterSnapshots([
        { stored: null, current: { ...stored } },
        { stored, current: null },
      ]),
    ).toEqual({ changed: 2, employment: 0, term: 0, profile: 0, unrecorded: 2 });
  });

  it("words the refusal in counts only", () => {
    const message = masterDataDriftMessage({ changed: 3, employment: 1, term: 0, profile: 2, unrecorded: 1 });
    expect(message).toBe(
      "Data induk 3 pegawai berubah sesudah perhitungan terakhir (data kepegawaian 1, profil kompensasi 2, belum tercatat 1). Hitung ulang periode lebih dulu.",
    );
  });
});
