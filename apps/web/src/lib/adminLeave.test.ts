// LEAVE-012: the helpers the term rule screen builds its form from. The API checks every rule
// again; these only keep the form from offering what it would refuse.
import { describe, expect, it } from "vitest";

import { annualQuotaDaysPerTerm, describeAnnualQuotaRule, nextAnnualQuotaStartDates } from "./adminLeave";

describe("LEAVE-012 term rule form", () => {
  it("offers only future 1 January and 1 July dates, skipping those already taken", () => {
    expect(nextAnnualQuotaStartDates("2026-12-11")).toEqual(["2027-01-01", "2027-07-01", "2028-01-01", "2028-07-01"]);
    expect(nextAnnualQuotaStartDates("2027-01-01", ["2027-07-01"], 2)).toEqual(["2028-01-01", "2028-07-01"]);
  });

  it("divides the 12-day annual right over the terms", () => {
    expect(annualQuotaDaysPerTerm("SEMESTER")).toBe(6);
    expect(annualQuotaDaysPerTerm("QUARTER")).toBe(3);
  });

  it("names the terms of a rule", () => {
    expect(describeAnnualQuotaRule({ scheme: "SEMESTER", periodLimitDays: 6 })).toBe(
      "6 hari kerja per semester (Januari-Juni, Juli-Desember)",
    );
    expect(describeAnnualQuotaRule({ scheme: "QUARTER", periodLimitDays: 3 })).toContain("per tiga bulan");
  });
});
