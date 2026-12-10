/**
 * LEAVE-011 (docs/domain/leave-balance-ledger.md): the Cuti Tahunan balance as a ledger.
 *
 * The balance of a quota period is the sum of its entries:
 *
 *   ACCRUAL         + the period's right (LEAVE-012 term rule: 3 a quarter, 6 a semester), once eligible
 *   OPENING         - days a request used before the ledger existed (migration 0192)
 *   USAGE           - days a request uses while it is in review or approved
 *   USAGE_REVERSAL  + the same days back when it is rejected, cancelled or postponed
 *   ADJUSTMENT      +/- a correction HC posts with a reason
 *   EXPIRY          - what is left when the period closes (no carry-forward, LEAVE-003)
 *
 * USAGE and USAGE_REVERSAL are written by a database trigger on leave_requests. ACCRUAL and
 * EXPIRY are planned here and posted when the ledger is read, as the difference between what
 * the period should hold and what it holds, so posting twice posts nothing.
 *
 * Pure: no database, no clock.
 */
import {
  annualLeaveEligibilityDate,
  annualLeavePeriodLabel,
  annualLeavePeriodMonthRange,
  annualLeaveQuartersInPeriod,
  annualLeaveQuotaRulesWithin,
  ANNUAL_LEAVE_QUARTER_KEYS,
  toAnnualLeaveQuotaRules,
  type AnnualLeavePeriodKey,
  type AnnualLeaveQuarterKey,
  type AnnualLeaveQuotaRules,
  type AnnualLeaveQuotaRulesInput,
  type AnnualLeaveQuotaScheme,
  type AnnualLeaveSemesterKey,
} from "./annual-leave-policy.js";

export const LEAVE_LEDGER_ENTRY_TYPES = [
  "OPENING",
  "ACCRUAL",
  "USAGE",
  "USAGE_REVERSAL",
  "ADJUSTMENT",
  "EXPIRY",
] as const;
export type LeaveLedgerEntryType = (typeof LEAVE_LEDGER_ENTRY_TYPES)[number];

/**
 * The entries that stand for days used or credited. The period limit (LEAVE-003) is read from
 * these; ACCRUAL and EXPIRY are the right and the close of a period, which the policy already
 * knows from the calendar.
 */
export const LEAVE_LEDGER_CONSUMPTION_TYPES: readonly LeaveLedgerEntryType[] = [
  "OPENING",
  "USAGE",
  "USAGE_REVERSAL",
  "ADJUSTMENT",
];

/** Largest correction one adjustment may post, either way: one year's right. */
export const LEAVE_LEDGER_MAX_ADJUSTMENT_DAYS = 12;

export interface AnnualLedgerPeriod {
  key: AnnualLeavePeriodKey;
  label: string;
  scheme: AnnualLeaveQuotaScheme;
  quarters: readonly AnnualLeaveQuarterKey[];
  /** The quarter an ACCRUAL, EXPIRY or ADJUSTMENT of this period is booked under. */
  bookingQuarter: AnnualLeaveQuarterKey;
  startOn: string;
  endOn: string;
  allocationDays: number;
}

/** Totals of one year's entries, by quarter and entry type. */
export type AnnualLedgerTotals = Partial<
  Record<AnnualLeaveQuarterKey, Partial<Record<LeaveLedgerEntryType, number>>>
>;

export interface AnnualLedgerPosting {
  entryType: "ACCRUAL" | "EXPIRY";
  periodKey: AnnualLeavePeriodKey;
  quarterKey: AnnualLeaveQuarterKey;
  days: number;
  effectiveOn: string;
}

export type AnnualLedgerPeriodStatus = "not_eligible" | "upcoming" | "current" | "closed";

export interface AnnualLedgerPeriodBalance {
  key: AnnualLeavePeriodKey;
  label: string;
  status: AnnualLedgerPeriodStatus;
  accruedDays: number;
  /** Days used, net of the ones given back: OPENING, USAGE and USAGE_REVERSAL, as a positive number. */
  usedDays: number;
  adjustedDays: number;
  /** Days that lapsed when the period closed, as a positive number. */
  expiredDays: number;
  balanceDays: number;
}

export interface AnnualLedgerBalance {
  year: number;
  /** Sum of every entry of the year. */
  balanceDays: number;
  periods: AnnualLedgerPeriodBalance[];
}

const SEMESTERS: Record<AnnualLeaveSemesterKey, readonly AnnualLeaveQuarterKey[]> = {
  JAN_JUN: ["JAN_MAR", "APR_JUN"],
  JUL_DEC: ["JUL_SEP", "OCT_DEC"],
};

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function periodOf(
  year: number,
  key: AnnualLeavePeriodKey,
  scheme: AnnualLeaveQuotaScheme,
  rules: AnnualLeaveQuotaRules,
): AnnualLedgerPeriod {
  const { startMonth, endMonth } = annualLeavePeriodMonthRange(key);
  const quarters = annualLeaveQuartersInPeriod(key);
  const startOn = `${year}-${pad(startMonth)}-01`;
  const endOn = `${year}-${pad(endMonth)}-${pad(lastDayOfMonth(year, endMonth))}`;
  return {
    key,
    label: annualLeavePeriodLabel(key),
    scheme,
    quarters,
    bookingQuarter: quarters[0]!,
    startOn,
    endOn,
    allocationDays: Math.min(
      ...annualLeaveQuotaRulesWithin(startOn, endOn, rules)
        .filter((rule) => rule.scheme === scheme)
        .map((rule) => rule.periodLimitDays),
    ),
  };
}

/**
 * The quota periods of one year, each quarter in exactly one of them.
 *
 * A half year is one semester period when a semester version of the term rule (LEAVE-012)
 * governs any day of it, and its two quarters otherwise. That keeps a year wholly under one rule
 * exactly as LEAVE-003 reads it. A half year in which the rule changes (an effective date that is
 * not 1 January or 1 July) is read as one semester, which is also the cap LEAVE-003 R2 puts on
 * that half; requests dated before the change keep their quarter key and still count against it.
 * A period's right is the day limit of its versions, the smallest when two meet in it.
 *
 * `rules` may still be the single LEAVE-003 R2 switch date (or `null`).
 */
export function annualLedgerPeriods(
  year: number,
  rulesInput: AnnualLeaveQuotaRulesInput,
): AnnualLedgerPeriod[] {
  const rules = toAnnualLeaveQuotaRules(rulesInput);
  const periods: AnnualLedgerPeriod[] = [];
  for (const [semester, quarters] of Object.entries(SEMESTERS) as Array<
    [AnnualLeaveSemesterKey, readonly AnnualLeaveQuarterKey[]]
  >) {
    const { startMonth, endMonth } = annualLeavePeriodMonthRange(semester);
    const semesterRuled = annualLeaveQuotaRulesWithin(
      `${year}-${pad(startMonth)}-01`,
      `${year}-${pad(endMonth)}-${pad(lastDayOfMonth(year, endMonth))}`,
      rules,
    ).some((rule) => rule.scheme === "SEMESTER");
    if (semesterRuled) {
      periods.push(periodOf(year, semester, "SEMESTER", rules));
    } else {
      for (const quarter of quarters) periods.push(periodOf(year, quarter, "QUARTER", rules));
    }
  }
  return periods;
}

/** The period of `year` a booking under `quarter` belongs to. */
export function annualLedgerPeriodOfQuarter(
  periods: readonly AnnualLedgerPeriod[],
  quarter: AnnualLeaveQuarterKey,
): AnnualLedgerPeriod {
  const period = periods.find((candidate) => candidate.quarters.includes(quarter));
  if (!period) throw new Error(`No quota period holds ${quarter}`);
  return period;
}

function sumOf(
  totals: AnnualLedgerTotals,
  quarters: readonly AnnualLeaveQuarterKey[],
  types: readonly LeaveLedgerEntryType[],
): number {
  let total = 0;
  for (const quarter of quarters) {
    const byType = totals[quarter];
    if (!byType) continue;
    for (const type of types) total += byType[type] ?? 0;
  }
  return total;
}

/** `-value` without the negative zero JSON would print as 0 but a strict comparison would not. */
function negate(value: number): number {
  return value === 0 ? 0 : -value;
}

const ALL_TYPES = LEAVE_LEDGER_ENTRY_TYPES;
const NON_EXPIRY_TYPES = LEAVE_LEDGER_ENTRY_TYPES.filter((type) => type !== "EXPIRY");

/**
 * What to post so the year's ledger holds each period's right and closes each ended period.
 *
 * - ACCRUAL: a period the employee is eligible for holds its full right, usable from the later
 *   of its start and the eligibility date (LEAVE-004 "Annual right versus current availability");
 *   one they are not eligible for holds none. Posted for the whole year once the year has begun.
 * - EXPIRY: a period that ended before `today` holds nothing it did not use. Posted as the
 *   difference, so a request decided after the close (a late rejection gives days back, a late
 *   ATT-004 conversion takes some) moves the expiry instead of leaving a balance behind.
 */
export function planAnnualLedgerPosting(input: {
  year: number;
  today: string;
  employmentStartedOn: string;
  /** LEAVE-012: the term rule versions; or, from older callers, the LEAVE-003 R2 switch date. */
  semesterEffectiveFrom: AnnualLeaveQuotaRulesInput;
  totals: AnnualLedgerTotals;
}): AnnualLedgerPosting[] {
  if (input.year > Number(input.today.slice(0, 4))) return [];
  const eligibleFrom = annualLeaveEligibilityDate(input.employmentStartedOn);
  const postings: AnnualLedgerPosting[] = [];

  for (const period of annualLedgerPeriods(input.year, input.semesterEffectiveFrom)) {
    const eligible = eligibleFrom <= period.endOn;
    const accrued = sumOf(input.totals, period.quarters, ["ACCRUAL"]);
    const accrualDelta = (eligible ? period.allocationDays : 0) - accrued;
    if (accrualDelta !== 0) {
      postings.push({
        entryType: "ACCRUAL",
        periodKey: period.key,
        quarterKey: period.bookingQuarter,
        days: accrualDelta,
        effectiveOn:
          accrualDelta > 0 && eligible
            ? (eligibleFrom > period.startOn ? eligibleFrom : period.startOn)
            : input.today,
      });
    }

    if (period.endOn < input.today) {
      const beforeExpiry = sumOf(input.totals, period.quarters, NON_EXPIRY_TYPES) + accrualDelta;
      const expired = sumOf(input.totals, period.quarters, ["EXPIRY"]);
      const expiryDelta = negate(Math.max(0, beforeExpiry)) - expired;
      if (expiryDelta !== 0) {
        postings.push({
          entryType: "EXPIRY",
          periodKey: period.key,
          quarterKey: period.bookingQuarter,
          days: expiryDelta,
          effectiveOn: expired === 0 ? period.endOn : input.today,
        });
      }
    }
  }
  return postings;
}

/** The totals after `postings` are applied. */
export function applyAnnualLedgerPostings(
  totals: AnnualLedgerTotals,
  postings: readonly AnnualLedgerPosting[],
): AnnualLedgerTotals {
  const next: AnnualLedgerTotals = {};
  for (const quarter of ANNUAL_LEAVE_QUARTER_KEYS) {
    if (totals[quarter]) next[quarter] = { ...totals[quarter] };
  }
  for (const posting of postings) {
    const byType = (next[posting.quarterKey] ??= {});
    byType[posting.entryType] = (byType[posting.entryType] ?? 0) + posting.days;
  }
  return next;
}

/**
 * Days used per quarter as the LEAVE-003 period limit reads them: what the consumption entries
 * took, net of what they gave back. Negative when HC credited more than was used.
 */
export function annualLedgerUsedDaysByQuarter(
  totals: AnnualLedgerTotals,
): Partial<Record<AnnualLeaveQuarterKey, number>> {
  const used: Partial<Record<AnnualLeaveQuarterKey, number>> = {};
  for (const quarter of ANNUAL_LEAVE_QUARTER_KEYS) {
    const value = negate(sumOf(totals, [quarter], LEAVE_LEDGER_CONSUMPTION_TYPES));
    if (value !== 0) used[quarter] = value;
  }
  return used;
}

/** The balance of each period of `year`, and of the year, from its entry totals. */
export function summarizeAnnualLedger(input: {
  year: number;
  today: string;
  employmentStartedOn: string;
  /** LEAVE-012: the term rule versions; or, from older callers, the LEAVE-003 R2 switch date. */
  semesterEffectiveFrom: AnnualLeaveQuotaRulesInput;
  totals: AnnualLedgerTotals;
}): AnnualLedgerBalance {
  const eligibleFrom = annualLeaveEligibilityDate(input.employmentStartedOn);
  const periods = annualLedgerPeriods(input.year, input.semesterEffectiveFrom).map((period) => {
    const usableFrom = eligibleFrom <= period.endOn
      ? (eligibleFrom > period.startOn ? eligibleFrom : period.startOn)
      : null;
    let status: AnnualLedgerPeriodStatus;
    if (usableFrom === null) status = "not_eligible";
    else if (input.today < usableFrom) status = "upcoming";
    else if (input.today > period.endOn) status = "closed";
    else status = "current";
    return {
      key: period.key,
      label: period.label,
      status,
      accruedDays: sumOf(input.totals, period.quarters, ["ACCRUAL"]),
      usedDays: negate(sumOf(input.totals, period.quarters, ["OPENING", "USAGE", "USAGE_REVERSAL"])),
      adjustedDays: sumOf(input.totals, period.quarters, ["ADJUSTMENT"]),
      expiredDays: negate(sumOf(input.totals, period.quarters, ["EXPIRY"])),
      balanceDays: sumOf(input.totals, period.quarters, ALL_TYPES),
    };
  });
  return {
    year: input.year,
    balanceDays: periods.reduce((total, period) => total + period.balanceDays, 0),
    periods,
  };
}

/**
 * LEAVE-011 (DRAFT L8, review #460): the years the ledger is read and corrected in — last year,
 * this year, next year. Reading a year posts its rights and expiries, so an open-ended `year`
 * would let any reader write rows for decades nobody manages in HCIS. Last year stays open so its
 * closing expiry is posted and a late correction can still be recorded.
 */
export function isAnnualLedgerYearOpen(year: number, today: string): boolean {
  const current = Number(today.slice(0, 4));
  return year >= current - 1 && year <= current + 1;
}

export const ANNUAL_LEDGER_YEAR_OUT_OF_RANGE = {
  code: "LEAVE_BALANCE_YEAR_OUT_OF_RANGE",
  message: "Ledger Cuti Tahunan hanya dibuka untuk tahun lalu, tahun berjalan, dan tahun depan.",
} as const;
