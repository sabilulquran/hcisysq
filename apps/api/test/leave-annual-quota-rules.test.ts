// LEAVE-012: the Cuti Tahunan term rule as versions of policy data. Pure domain, no database.
import { describe, expect, it } from "vitest";

import { annualLedgerPeriods, planAnnualLedgerPosting } from "../src/modules/leave/domain/annual-leave-ledger.js";
import {
  AnnualLeavePolicyError,
  annualLeaveQuotaRuleFor,
  annualLeaveQuotaRulesFromSemesterDate,
  calculateAnnualLeaveYearView,
  DEFAULT_ANNUAL_LEAVE_QUOTA_RULES,
  normalizeAnnualLeaveQuotaRules,
  type AnnualLeaveQuotaRule,
} from "../src/modules/leave/domain/annual-leave-policy.js";
import {
  AnnualLeaveRequestPolicyError,
  validateAnnualLeaveRequest,
} from "../src/modules/leave/domain/annual-leave-request.js";
import { evaluateAnnualConversionOffer } from "../src/modules/leave/domain/attendance-resolution.js";

/** What migration 0194 seeds, plus a later version HC might add: back to three-month terms from July 2029. */
const RULES: AnnualLeaveQuotaRule[] = [
  { effectiveFrom: "1900-01-01", scheme: "QUARTER", periodLimitDays: 3 },
  { effectiveFrom: "2027-01-01", scheme: "SEMESTER", periodLimitDays: 6 },
  { effectiveFrom: "2029-07-01", scheme: "QUARTER", periodLimitDays: 3 },
];

describe("LEAVE-012 term rule versions", () => {
  it("reads the stored rows oldest first and covers every date", () => {
    expect(normalizeAnnualLeaveQuotaRules([])).toEqual(DEFAULT_ANNUAL_LEAVE_QUOTA_RULES);
    const shuffled = normalizeAnnualLeaveQuotaRules([RULES[2]!, RULES[0]!, RULES[1]!]);
    expect(shuffled.map((rule) => rule.effectiveFrom)).toEqual(["1900-01-01", "2027-01-01", "2029-07-01"]);
    // A table that starts later is read as the three-month rule until its first version.
    const late = normalizeAnnualLeaveQuotaRules([RULES[1]!]);
    expect(late[0]).toEqual(DEFAULT_ANNUAL_LEAVE_QUOTA_RULES[0]);
    expect(annualLeaveQuotaRuleFor("2026-12-31", late).scheme).toBe("QUARTER");
  });

  it("refuses a version whose terms do not add up to the 12-day annual right", () => {
    expect(() =>
      normalizeAnnualLeaveQuotaRules([{ effectiveFrom: "2030-01-01", scheme: "QUARTER", periodLimitDays: 4 }]),
    ).toThrow(AnnualLeavePolicyError);
    expect(() =>
      normalizeAnnualLeaveQuotaRules([{ effectiveFrom: "2030-01-01", scheme: "SEMESTER", periodLimitDays: 7 }]),
    ).toThrow(AnnualLeavePolicyError);
    expect(() =>
      normalizeAnnualLeaveQuotaRules([{ effectiveFrom: "2030-01-01", scheme: "SEMESTER", periodLimitDays: 5 }]),
    ).toThrow(AnnualLeavePolicyError);
    expect(() =>
      normalizeAnnualLeaveQuotaRules([{ effectiveFrom: "2030-02-30", scheme: "SEMESTER", periodLimitDays: 6 }]),
    ).toThrow(AnnualLeavePolicyError);
  });

  it("matches LEAVE-003 R2 exactly when the seed reproduces the environment date", () => {
    expect(annualLeaveQuotaRulesFromSemesterDate("2027-01-01")).toEqual(RULES.slice(0, 2));
    expect(annualLeaveQuotaRulesFromSemesterDate(null)).toEqual(DEFAULT_ANNUAL_LEAVE_QUOTA_RULES);
  });

  it("picks the version of the leave date, and its day limit", () => {
    expect(annualLeaveQuotaRuleFor("2026-12-31", RULES)).toMatchObject({ scheme: "QUARTER", periodLimitDays: 3 });
    expect(annualLeaveQuotaRuleFor("2027-01-01", RULES)).toMatchObject({ scheme: "SEMESTER", periodLimitDays: 6 });
    expect(annualLeaveQuotaRuleFor("2029-06-30", RULES)).toMatchObject({ scheme: "SEMESTER", periodLimitDays: 6 });
    expect(annualLeaveQuotaRuleFor("2029-07-01", RULES)).toMatchObject({ scheme: "QUARTER", periodLimitDays: 3 });
  });

  it("DRAFT Q-7: caps a half year by the semester only where a semester version touches it", () => {
    // 2026 is wholly under the three-month rule. An HC credit left January-March at -2 and a debit
    // left April-June at 4: January may use 5 days (3 - -2). Before LEAVE-012 the environment date
    // also put the 6-day semester cap on this half year, which would have left 4.
    const january2026 = calculateAnnualLeaveYearView({
      employmentStartedOn: "2020-01-06",
      referenceDate: "2026-01-12",
      usedDaysByQuarter: { JAN_MAR: -2, APR_JUN: 4 },
      quotaRules: RULES,
    });
    expect(january2026).toMatchObject({ quotaScheme: "QUARTER", currentPeriodLimitDays: 3, availableNowDays: 5 });
    // A half year a semester version does touch keeps the cap, so the two rules cannot add up.
    const touched = calculateAnnualLeaveYearView({
      employmentStartedOn: "2020-01-06",
      referenceDate: "2026-01-12",
      usedDaysByQuarter: { JAN_MAR: -2, APR_JUN: 4 },
      quotaRules: [RULES[0]!, { effectiveFrom: "2026-04-01", scheme: "SEMESTER", periodLimitDays: 6 }],
    });
    expect(touched).toMatchObject({ quotaScheme: "QUARTER", availableNowDays: 4 });
  });

  it("shows the employee the limit of the version, not a constant", () => {
    const august = calculateAnnualLeaveYearView({
      employmentStartedOn: "2020-01-06",
      referenceDate: "2029-08-06",
      usedDaysByQuarter: { JUL_SEP: 1 },
      quotaRules: RULES,
    });
    expect(august).toMatchObject({
      quotaScheme: "QUARTER",
      currentPeriodKey: "JUL_SEP",
      currentPeriodLimitDays: 3,
      availableNowDays: 2,
    });
    // Read with only the old switch date, the same day would still be a six-day semester.
    expect(
      calculateAnnualLeaveYearView({
        employmentStartedOn: "2020-01-06",
        referenceDate: "2029-08-06",
        semesterEffectiveFrom: "2027-01-01",
      }).currentPeriodLimitDays,
    ).toBe(6);
  });

  it("refuses a request over the version's limit, and offers attendance conversion within it", () => {
    const base = {
      entitlementGroup: "non_education" as const,
      employmentStartedOn: "2020-01-06",
      submittedOn: "2029-07-20",
      semesterEffectiveFrom: RULES,
    };
    expect(
      validateAnnualLeaveRequest({ ...base, leaveStartOn: "2029-08-06", leaveEndOn: "2029-08-08", requestedWorkingDays: 3 }),
    ).toMatchObject({ quotaScheme: "QUARTER", periodLimitDays: 3, availableDaysAfterRequest: 0 });
    try {
      validateAnnualLeaveRequest({ ...base, leaveStartOn: "2029-08-06", leaveEndOn: "2029-08-09", requestedWorkingDays: 4 });
      expect.unreachable("four days are over the three-day limit");
    } catch (error) {
      expect(error).toBeInstanceOf(AnnualLeaveRequestPolicyError);
      expect((error as AnnualLeaveRequestPolicyError).code).toBe("PERIOD_LIMIT_EXCEEDED");
    }

    expect(
      evaluateAnnualConversionOffer({
        entitlementGroup: "non_education",
        employmentStartedOn: "2020-01-06",
        unresolvedDates: ["2029-08-06"],
        usedDaysInPeriod: 0,
        semesterEffectiveFrom: RULES,
      }),
    ).toMatchObject({ quotaScheme: "QUARTER", periodLimitDays: 3 });
  });

  it("gives the ledger the right of each version's terms", () => {
    expect(
      annualLedgerPeriods(2029, RULES).map((period) => [period.key, period.allocationDays]),
    ).toEqual([
      ["JAN_JUN", 6],
      ["JUL_SEP", 3],
      ["OCT_DEC", 3],
    ]);
    expect(
      annualLedgerPeriods(2026, RULES).map((period) => [period.key, period.allocationDays]),
    ).toEqual([
      ["JAN_MAR", 3],
      ["APR_JUN", 3],
      ["JUL_SEP", 3],
      ["OCT_DEC", 3],
    ]);
    // A version added after the rights of the year were posted moves the right by the difference.
    const postings = planAnnualLedgerPosting({
      year: 2029,
      today: "2029-07-02",
      employmentStartedOn: "2020-01-06",
      semesterEffectiveFrom: RULES,
      totals: {
        JAN_MAR: { ACCRUAL: 6, EXPIRY: -6 },
        JUL_SEP: { ACCRUAL: 6 },
      },
    });
    expect(postings.filter((posting) => posting.entryType === "ACCRUAL")).toEqual([
      expect.objectContaining({ periodKey: "JUL_SEP", days: -3 }),
      expect.objectContaining({ periodKey: "OCT_DEC", days: 3 }),
    ]);
  });
});

/**
 * LEAVE-012 §1, owner decision 17 December 2026: the 6-6 rule starts with the semester already
 * running (1 July 2026, the first half-year boundary at or before that day), not in 2027. 2026 is
 * then the first year that holds both rules, which is what these pin.
 */
describe("LEAVE-012 the semester rule from the running semester (2026-07-01)", () => {
  const NOW_RULES: AnnualLeaveQuotaRule[] = [
    { effectiveFrom: "1900-01-01", scheme: "QUARTER", periodLimitDays: 3 },
    { effectiveFrom: "2026-07-01", scheme: "SEMESTER", periodLimitDays: 6 },
  ];
  const employee = { employmentStartedOn: "2015-09-01" };

  it("lays 2026 out under both rules: three-month terms until June, one semester from July", () => {
    const december = calculateAnnualLeaveYearView({
      ...employee,
      referenceDate: "2026-12-17",
      quotaRules: NOW_RULES,
    });
    expect(december).toMatchObject({
      quotaScheme: "SEMESTER",
      currentPeriodKey: "JUL_DEC",
      currentPeriodLimitDays: 6,
      availableNowDays: 6,
    });
    // The closed first half keeps the terms it was recorded under, so the screen never claims the
    // employee had a six-day semester in a half year that was governed by three-month terms.
    expect(december.periods.map((period) => [period.key, period.allocationDays])).toEqual([
      ["JAN_MAR", 3],
      ["APR_JUN", 3],
      ["JUL_DEC", 6],
    ]);
    // The year still holds exactly the 12-day annual right (DRAFT Q-6).
    expect(december.eligiblePeriodAllocationDaysInYear).toBe(12);
    // And it agrees with how the ledger divides the same year.
    expect(annualLedgerPeriods(2026, NOW_RULES).map((period) => [period.key, period.allocationDays])).toEqual(
      december.periods.map((period) => [period.key, period.allocationDays]),
    );
  });

  it("reads a leave date before 1 July 2026 under the three-month rule it was recorded with", () => {
    const march = calculateAnnualLeaveYearView({
      ...employee,
      referenceDate: "2026-03-10",
      quotaRules: NOW_RULES,
    });
    expect(march).toMatchObject({
      quotaScheme: "QUARTER",
      currentPeriodKey: "JAN_MAR",
      currentPeriodLimitDays: 3,
    });
  });

  it("gives nobody a day back and takes nobody's away: a semester reads both its quarters", () => {
    const used = calculateAnnualLeaveYearView({
      ...employee,
      referenceDate: "2026-12-17",
      // Three days used in Juli-September under the old terms still count, once.
      usedDaysByQuarter: { JUL_SEP: 3 },
      quotaRules: NOW_RULES,
    });
    expect(used.availableNowDays).toBe(3);
    // Under the three-month rule the same day held 3 days in Oktober-Desember, so the change can
    // only add: six minus what the half year already used is never less than three minus nothing.
    const asQuarters = calculateAnnualLeaveYearView({
      ...employee,
      referenceDate: "2026-12-17",
      usedDaysByQuarter: { JUL_SEP: 3 },
      quotaRules: [NOW_RULES[0]!],
    });
    expect(used.availableNowDays).toBeGreaterThanOrEqual(asQuarters.availableNowDays);
  });

  it("refuses a request over the semester limit and accepts one inside it", () => {
    const base = {
      entitlementGroup: "non_education" as const,
      employmentStartedOn: employee.employmentStartedOn,
      submittedOn: "2026-12-17",
      leaveStartOn: "2026-12-24",
      leaveEndOn: "2026-12-31",
      semesterEffectiveFrom: NOW_RULES,
    };
    expect(validateAnnualLeaveRequest({ ...base, requestedWorkingDays: 6 })).toMatchObject({
      periodKey: "JUL_DEC",
      periodLimitDays: 6,
      availableDaysBeforeRequest: 6,
      availableDaysAfterRequest: 0,
    });
    // Four days already used: the old rule would have refused two more in Oktober-Desember.
    expect(
      validateAnnualLeaveRequest({ ...base, requestedWorkingDays: 2, usedDaysByQuarter: { OCT_DEC: 4 } }),
    ).toMatchObject({ availableDaysBeforeRequest: 2, availableDaysAfterRequest: 0 });
    expect(() =>
      validateAnnualLeaveRequest({ ...base, requestedWorkingDays: 1, usedDaysByQuarter: { OCT_DEC: 6 } }),
    ).toThrow(AnnualLeaveRequestPolicyError);
  });

  it("posts no extra right when a half year that already accrued 3 + 3 becomes one semester", () => {
    // The two three-month rights of Juli-Desember 2026 add up to the semester's six, so reading
    // the ledger after the change posts nothing (spec Q-5).
    const postings = planAnnualLedgerPosting({
      year: 2026,
      today: "2026-12-17",
      employmentStartedOn: employee.employmentStartedOn,
      semesterEffectiveFrom: NOW_RULES,
      totals: {
        JAN_MAR: { ACCRUAL: 3, EXPIRY: -3 },
        APR_JUN: { ACCRUAL: 3, EXPIRY: -3 },
        JUL_SEP: { ACCRUAL: 3 },
        OCT_DEC: { ACCRUAL: 3 },
      },
    });
    expect(postings).toEqual([]);
  });
});
