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
