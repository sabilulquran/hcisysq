// LEAVE-011: the Cuti Tahunan ledger's pure rules — which periods a year has, what is posted
// when it is read, and how its entries add up. No database.
import { describe, expect, it } from "vitest";

import {
  annualLedgerPeriods,
  annualLedgerUsedDaysByQuarter,
  applyAnnualLedgerPostings,
  planAnnualLedgerPosting,
  summarizeAnnualLedger,
  type AnnualLedgerTotals,
} from "../src/modules/leave/domain/annual-leave-ledger.js";
import { calculateAnnualLeaveYearView } from "../src/modules/leave/domain/annual-leave-policy.js";

const STARTED = "2020-01-06";

describe("LEAVE-011 quota periods of a year", () => {
  it("is four quarters of 3 days without a semester rule", () => {
    const periods = annualLedgerPeriods(2099, null);
    expect(periods.map((period) => [period.key, period.allocationDays, period.startOn, period.endOn])).toEqual([
      ["JAN_MAR", 3, "2099-01-01", "2099-03-31"],
      ["APR_JUN", 3, "2099-04-01", "2099-06-30"],
      ["JUL_SEP", 3, "2099-07-01", "2099-09-30"],
      ["OCT_DEC", 3, "2099-10-01", "2099-12-31"],
    ]);
  });

  it("is two semesters of 6 days once the rule applies from 1 January", () => {
    const periods = annualLedgerPeriods(2099, "2099-01-01");
    expect(periods.map((period) => [period.key, period.allocationDays, period.quarters])).toEqual([
      ["JAN_JUN", 6, ["JAN_MAR", "APR_JUN"]],
      ["JUL_DEC", 6, ["JUL_SEP", "OCT_DEC"]],
    ]);
  });

  it("keeps the quarters of a half year the rule does not reach yet", () => {
    expect(annualLedgerPeriods(2099, "2099-07-01").map((period) => period.key))
      .toEqual(["JAN_MAR", "APR_JUN", "JUL_DEC"]);
    expect(annualLedgerPeriods(2098, "2099-01-01").map((period) => period.key))
      .toEqual(["JAN_MAR", "APR_JUN", "JUL_SEP", "OCT_DEC"]);
  });

  it("reads a half year in which the rule starts as one 6-day semester, the cap LEAVE-003 R2 puts on it", () => {
    expect(annualLedgerPeriods(2099, "2099-04-01").map((period) => [period.key, period.allocationDays]))
      .toEqual([["JAN_JUN", 6], ["JUL_DEC", 6]]);
  });
});

describe("LEAVE-011 posting rights and expiry", () => {
  it("posts every eligible period's right once the year has begun, and nothing the second time", () => {
    const postings = planAnnualLedgerPosting({
      year: 2099, today: "2099-02-10", employmentStartedOn: STARTED, semesterEffectiveFrom: null, totals: {},
    });
    expect(postings).toEqual([
      { entryType: "ACCRUAL", periodKey: "JAN_MAR", quarterKey: "JAN_MAR", days: 3, effectiveOn: "2099-01-01" },
      { entryType: "ACCRUAL", periodKey: "APR_JUN", quarterKey: "APR_JUN", days: 3, effectiveOn: "2099-04-01" },
      { entryType: "ACCRUAL", periodKey: "JUL_SEP", quarterKey: "JUL_SEP", days: 3, effectiveOn: "2099-07-01" },
      { entryType: "ACCRUAL", periodKey: "OCT_DEC", quarterKey: "OCT_DEC", days: 3, effectiveOn: "2099-10-01" },
    ]);
    const after = applyAnnualLedgerPostings({}, postings);
    expect(planAnnualLedgerPosting({
      year: 2099, today: "2099-02-10", employmentStartedOn: STARTED, semesterEffectiveFrom: null, totals: after,
    })).toEqual([]);
  });

  it("posts nothing for a year that has not begun", () => {
    expect(planAnnualLedgerPosting({
      year: 2100, today: "2099-12-20", employmentStartedOn: STARTED, semesterEffectiveFrom: null, totals: {},
    })).toEqual([]);
  });

  it("grants no right for a period wholly before eligibility, and the full right usable from the eligibility date", () => {
    // Starts 15 October 2098: eligible from 15 October 2099.
    const postings = planAnnualLedgerPosting({
      year: 2099, today: "2099-02-10", employmentStartedOn: "2098-10-15", semesterEffectiveFrom: null, totals: {},
    });
    expect(postings).toEqual([
      { entryType: "ACCRUAL", periodKey: "OCT_DEC", quarterKey: "OCT_DEC", days: 3, effectiveOn: "2099-10-15" },
    ]);
  });

  it("takes a right back when a corrected start date makes the period ineligible", () => {
    const totals: AnnualLedgerTotals = { OCT_DEC: { ACCRUAL: 3 } };
    expect(planAnnualLedgerPosting({
      year: 2099, today: "2099-02-10", employmentStartedOn: "2099-01-02", semesterEffectiveFrom: null, totals,
    })).toEqual([
      { entryType: "ACCRUAL", periodKey: "OCT_DEC", quarterKey: "OCT_DEC", days: -3, effectiveOn: "2099-02-10" },
    ]);
  });

  it("lets what is left of a closed period lapse, and follows a decision made after the close", () => {
    // 1 day used in January; on 2 April the quarter has closed with 2 left.
    let totals: AnnualLedgerTotals = { JAN_MAR: { ACCRUAL: 3, USAGE: -1 }, APR_JUN: { ACCRUAL: 3 }, JUL_SEP: { ACCRUAL: 3 }, OCT_DEC: { ACCRUAL: 3 } };
    const first = planAnnualLedgerPosting({
      year: 2099, today: "2099-04-02", employmentStartedOn: STARTED, semesterEffectiveFrom: null, totals,
    });
    expect(first).toEqual([
      { entryType: "EXPIRY", periodKey: "JAN_MAR", quarterKey: "JAN_MAR", days: -2, effectiveOn: "2099-03-31" },
    ]);
    totals = applyAnnualLedgerPostings(totals, first);
    expect(summarizeAnnualLedger({
      year: 2099, today: "2099-04-02", employmentStartedOn: STARTED, semesterEffectiveFrom: null, totals,
    }).periods[0]).toMatchObject({ key: "JAN_MAR", status: "closed", balanceDays: 0, expiredDays: 2 });

    // An ATT-004 conversion books 1 more January day after the close: 1 lapsed day was used after all.
    totals = applyAnnualLedgerPostings(totals, []);
    totals.JAN_MAR!.USAGE = -2;
    const second = planAnnualLedgerPosting({
      year: 2099, today: "2099-04-20", employmentStartedOn: STARTED, semesterEffectiveFrom: null, totals,
    });
    expect(second).toEqual([
      { entryType: "EXPIRY", periodKey: "JAN_MAR", quarterKey: "JAN_MAR", days: 1, effectiveOn: "2099-04-20" },
    ]);
    totals = applyAnnualLedgerPostings(totals, second);
    expect(summarizeAnnualLedger({
      year: 2099, today: "2099-04-20", employmentStartedOn: STARTED, semesterEffectiveFrom: null, totals,
    }).periods[0]).toMatchObject({ balanceDays: 0, usedDays: 2, expiredDays: 1 });
  });

  it("never lapses a period that is overdrawn", () => {
    const totals: AnnualLedgerTotals = { JAN_MAR: { ACCRUAL: 3, OPENING: -3, ADJUSTMENT: -1 }, APR_JUN: { ACCRUAL: 3 }, JUL_SEP: { ACCRUAL: 3 }, OCT_DEC: { ACCRUAL: 3 } };
    expect(planAnnualLedgerPosting({
      year: 2099, today: "2099-04-02", employmentStartedOn: STARTED, semesterEffectiveFrom: null, totals,
    })).toEqual([]);
  });
});

describe("LEAVE-011 balance and the period limit", () => {
  it("adds every entry up, and gives the policy the days used net of credits", () => {
    const totals: AnnualLedgerTotals = {
      JAN_MAR: { ACCRUAL: 6, OPENING: -2, USAGE: -3, USAGE_REVERSAL: 1, ADJUSTMENT: 2 },
      APR_JUN: { USAGE: -1 },
      JUL_SEP: { ACCRUAL: 6 },
    };
    const balance = summarizeAnnualLedger({
      year: 2099, today: "2099-02-10", employmentStartedOn: STARTED, semesterEffectiveFrom: "2099-01-01", totals,
    });
    expect(balance.periods).toEqual([
      { key: "JAN_JUN", label: "Januari-Juni", status: "current", accruedDays: 6, usedDays: 5, adjustedDays: 2, expiredDays: 0, balanceDays: 3 },
      { key: "JUL_DEC", label: "Juli-Desember", status: "upcoming", accruedDays: 6, usedDays: 0, adjustedDays: 0, expiredDays: 0, balanceDays: 6 },
    ]);
    expect(balance.balanceDays).toBe(9);
    // JAN_MAR: 2 + 3 - 1 used, 2 credited -> 2 net; APR_JUN: 1.
    expect(annualLedgerUsedDaysByQuarter(totals)).toEqual({ JAN_MAR: 2, APR_JUN: 1 });
    // The policy's availability and the ledger's balance agree on the current period.
    const view = calculateAnnualLeaveYearView({
      employmentStartedOn: STARTED, referenceDate: "2099-02-10", semesterEffectiveFrom: "2099-01-01",
      usedDaysByQuarter: annualLedgerUsedDaysByQuarter(totals),
    });
    expect(view.availableNowDays).toBe(balance.periods[0]!.balanceDays);
  });

  it("lets a credit raise the period above its limit, and reads it as negative usage", () => {
    const used = annualLedgerUsedDaysByQuarter({ JAN_MAR: { ADJUSTMENT: 2 } });
    expect(used).toEqual({ JAN_MAR: -2 });
    const view = calculateAnnualLeaveYearView({
      employmentStartedOn: STARTED, referenceDate: "2099-02-10", semesterEffectiveFrom: null, usedDaysByQuarter: used,
    });
    expect(view.availableNowDays).toBe(5);
  });
});
