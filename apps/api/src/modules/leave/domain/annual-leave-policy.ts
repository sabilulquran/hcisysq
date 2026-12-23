export const ANNUAL_LEAVE_ENTITLEMENT_DAYS = 12;
export const ANNUAL_LEAVE_ELIGIBILITY_MONTHS = 12;
export const ANNUAL_LEAVE_MINIMUM_NOTICE_DAYS = 7;

/** LEAVE-003-B: usage limit of one three-month period (the rule in force until LEAVE-003 R2 starts). */
export const ANNUAL_LEAVE_QUARTER_LIMIT_DAYS = 3;
/** LEAVE-003 R2: usage limit of one calendar semester (Jan-Jun, Jul-Dec). */
export const ANNUAL_LEAVE_SEMESTER_LIMIT_DAYS = 6;
/**
 * The quarter limit under its original name. Kept because the annual entitlement itself does not
 * change (12 working days a year, administered as 4x3 or 2x6); callers written before LEAVE-003 R2
 * mean the quarter limit when they say "the period limit".
 */
export const ANNUAL_LEAVE_PERIOD_LIMIT_DAYS = ANNUAL_LEAVE_QUARTER_LIMIT_DAYS;

export type LeaveEntitlementGroup = "education" | "non_education";

/**
 * LEAVE-003 R2 (2026-11-25): which quota scheme governs a leave date.
 *
 * `QUARTER` is the original rule: 3 working days in each of Jan-Mar, Apr-Jun, Jul-Sep, Oct-Dec.
 * `SEMESTER` is its successor: 6 working days in each of Jan-Jun and Jul-Dec. The annual right is
 * 12 working days under both.
 */
export type AnnualLeaveQuotaScheme = "QUARTER" | "SEMESTER";

/**
 * LEAVE-012: one version of the Cuti Tahunan term rule, read from `leave_annual_quota_rules`
 * (migration 0194) instead of being written into the code. A version applies to every leave date
 * from `effectiveFrom` until the next version starts; the layout of its terms comes from `scheme`
 * and the days usable in each term from `periodLimitDays`.
 */
export interface AnnualLeaveQuotaRule {
  effectiveFrom: string;
  scheme: AnnualLeaveQuotaScheme;
  periodLimitDays: number;
}

/** Every version, oldest first; the first one starts at ANNUAL_LEAVE_QUOTA_RULES_BEGINNING. */
export type AnnualLeaveQuotaRules = readonly AnnualLeaveQuotaRule[];

/**
 * What the older call sites hand over: the rules themselves, or the single date the semester
 * scheme starts (LEAVE-003 R2, `null` for "never"). Both mean the same thing to every function below.
 */
export type AnnualLeaveQuotaRulesInput = AnnualLeaveQuotaRules | string | null | undefined;

export const ANNUAL_LEAVE_QUOTA_RULES_BEGINNING = "1900-01-01";

export type AnnualLeaveQuarterKey = "JAN_MAR" | "APR_JUN" | "JUL_SEP" | "OCT_DEC";
export type AnnualLeaveSemesterKey = "JAN_JUN" | "JUL_DEC";
/** Every key a stored request may carry. Quarter keys stay readable forever (LEAVE-003 R2 §4). */
export type AnnualLeavePeriodKey = AnnualLeaveQuarterKey | AnnualLeaveSemesterKey;

export type AnnualLeavePeriodStatus =
  | "not_eligible"
  | "upcoming"
  | "current"
  | "closed";

export interface AnnualLeavePeriodView {
  key: AnnualLeavePeriodKey;
  label: string;
  allocationDays: number;
  usedDays: number;
  remainingDays: number;
  usableFrom: string | null;
  status: AnnualLeavePeriodStatus;
}

export interface AnnualLeaveYearView {
  annualEntitlementDays: number;
  eligibilityMonths: number;
  eligibleFrom: string;
  eligible: boolean;
  referenceDate: string;
  year: number;
  availableNowDays: number;
  quotaScheme: AnnualLeaveQuotaScheme;
  /** LEAVE-003 R2: the day the semester scheme starts applying, by leave date. */
  semesterEffectiveFrom: string | null;
  currentPeriodKey: AnnualLeavePeriodKey;
  currentPeriodLimitDays: number;
  eligiblePeriodAllocationDaysInYear: number;
  carryForwardEnabled: false;
  periods: AnnualLeavePeriodView[];
}

export interface AnnualLeaveYearInput {
  employmentStartedOn: string;
  referenceDate: string;
  /**
   * Usage is always accumulated per **quarter**, whichever scheme governs the request that used it:
   * a quarter never straddles a semester, so a semester's usage is the sum of its two quarters and
   * every working day is counted exactly once (LEAVE-003 R2 §3).
   */
  usedDaysByQuarter?: Partial<Record<AnnualLeaveQuarterKey, number>>;
  /**
   * LEAVE-012: the term rule versions, or (LEAVE-003 R2) the ISO date the semester scheme starts
   * applying; `null`/absent keeps the quarter scheme.
   */
  semesterEffectiveFrom?: AnnualLeaveQuotaRulesInput;
  /** LEAVE-012: the term rule versions. Takes precedence over `semesterEffectiveFrom`. */
  quotaRules?: AnnualLeaveQuotaRules;
  /**
   * LEAVE-012: overrides the rule derived from `referenceDate`, with its day limit. A request is
   * read under the rule of its start date, so its end date is read under that same rule.
   */
  quotaRule?: AnnualLeaveQuotaRule;
  /**
   * Overrides the scheme derived from `referenceDate`. A request is governed by the scheme of its
   * **start** date, so both ends of its range must be read under that one scheme even when the
   * effective date falls inside the range.
   */
  quotaScheme?: AnnualLeaveQuotaScheme;
}

interface IsoDateParts {
  year: number;
  month: number;
  day: number;
}

interface PeriodDefinition {
  key: AnnualLeavePeriodKey;
  label: string;
  startMonth: number;
  endMonth: number;
}

const QUARTERS: readonly PeriodDefinition[] = [
  { key: "JAN_MAR", label: "Januari-Maret", startMonth: 1, endMonth: 3 },
  { key: "APR_JUN", label: "April-Juni", startMonth: 4, endMonth: 6 },
  { key: "JUL_SEP", label: "Juli-September", startMonth: 7, endMonth: 9 },
  { key: "OCT_DEC", label: "Oktober-Desember", startMonth: 10, endMonth: 12 },
];

const SEMESTERS: readonly PeriodDefinition[] = [
  { key: "JAN_JUN", label: "Januari-Juni", startMonth: 1, endMonth: 6 },
  { key: "JUL_DEC", label: "Juli-Desember", startMonth: 7, endMonth: 12 },
];

export const ANNUAL_LEAVE_QUARTER_KEYS = QUARTERS.map(
  (period) => period.key as AnnualLeaveQuarterKey,
);
export const ANNUAL_LEAVE_SEMESTER_KEYS = SEMESTERS.map(
  (period) => period.key as AnnualLeaveSemesterKey,
);
export const ANNUAL_LEAVE_PERIOD_KEYS: readonly AnnualLeavePeriodKey[] = [
  ...ANNUAL_LEAVE_QUARTER_KEYS,
  ...ANNUAL_LEAVE_SEMESTER_KEYS,
];

const QUARTERS_IN_SEMESTER: Record<AnnualLeaveSemesterKey, readonly AnnualLeaveQuarterKey[]> = {
  JAN_JUN: ["JAN_MAR", "APR_JUN"],
  JUL_DEC: ["JUL_SEP", "OCT_DEC"],
};

const SEMESTER_OF_QUARTER: Record<AnnualLeaveQuarterKey, AnnualLeaveSemesterKey> = {
  JAN_MAR: "JAN_JUN",
  APR_JUN: "JAN_JUN",
  JUL_SEP: "JUL_DEC",
  OCT_DEC: "JUL_DEC",
};

export class AnnualLeavePolicyError extends Error {
  constructor(
    readonly code:
      | "INVALID_DATE"
      | "INVALID_USAGE"
      | "UNSUPPORTED_ENTITLEMENT_GROUP",
    message: string,
  ) {
    super(message);
    this.name = "AnnualLeavePolicyError";
  }
}

function parseIsoDate(value: string): IsoDateParts {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    throw new AnnualLeavePolicyError("INVALID_DATE", `Tanggal tidak valid: ${value}`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() + 1 !== month ||
    date.getUTCDate() !== day
  ) {
    throw new AnnualLeavePolicyError("INVALID_DATE", `Tanggal tidak valid: ${value}`);
  }

  return { year, month, day };
}

function formatIsoDate(parts: IsoDateParts): string {
  return [
    String(parts.year).padStart(4, "0"),
    String(parts.month).padStart(2, "0"),
    String(parts.day).padStart(2, "0"),
  ].join("-");
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function addMonthsClamped(parts: IsoDateParts, months: number): IsoDateParts {
  const zeroBasedTargetMonth = parts.year * 12 + (parts.month - 1) + months;
  const year = Math.floor(zeroBasedTargetMonth / 12);
  const month = (zeroBasedTargetMonth % 12) + 1;
  const day = Math.min(parts.day, daysInMonth(year, month));
  return { year, month, day };
}

function compareDates(a: IsoDateParts, b: IsoDateParts): number {
  if (a.year !== b.year) return a.year - b.year;
  if (a.month !== b.month) return a.month - b.month;
  return a.day - b.day;
}

function maxDate(a: IsoDateParts, b: IsoDateParts): IsoDateParts {
  return compareDates(a, b) >= 0 ? a : b;
}

function periodStart(year: number, period: PeriodDefinition): IsoDateParts {
  return { year, month: period.startMonth, day: 1 };
}

function periodEnd(year: number, period: PeriodDefinition): IsoDateParts {
  return {
    year,
    month: period.endMonth,
    day: daysInMonth(year, period.endMonth),
  };
}

function periodsOf(scheme: AnnualLeaveQuotaScheme): readonly PeriodDefinition[] {
  return scheme === "SEMESTER" ? SEMESTERS : QUARTERS;
}

function definitionForMonth(
  month: number,
  scheme: AnnualLeaveQuotaScheme,
): PeriodDefinition {
  const period = periodsOf(scheme).find(
    (candidate) => month >= candidate.startMonth && month <= candidate.endMonth,
  );
  if (!period) {
    throw new AnnualLeavePolicyError("INVALID_DATE", `Bulan tidak valid: ${month}`);
  }
  return period;
}

/**
 * LEAVE-011: usage is read from the balance ledger, net of what HC credited, so a quarter may hold
 * a negative figure (more credited than used). Only a value that is not a number is refused.
 */
function validateUsedDays(value: number, key: AnnualLeaveQuarterKey): number {
  if (!Number.isFinite(value)) {
    throw new AnnualLeavePolicyError(
      "INVALID_USAGE",
      `Pemakaian cuti periode ${key} tidak valid.`,
    );
  }
  return value;
}

/** The usage limit of one period under `scheme`. */
export function annualLeavePeriodLimitDays(scheme: AnnualLeaveQuotaScheme): number {
  return scheme === "SEMESTER"
    ? ANNUAL_LEAVE_SEMESTER_LIMIT_DAYS
    : ANNUAL_LEAVE_QUARTER_LIMIT_DAYS;
}

/** The rules in force before any version is stored: LEAVE-003-B, 3 working days per quarter. */
export const DEFAULT_ANNUAL_LEAVE_QUOTA_RULES: AnnualLeaveQuotaRules = [
  {
    effectiveFrom: ANNUAL_LEAVE_QUOTA_RULES_BEGINNING,
    scheme: "QUARTER",
    periodLimitDays: ANNUAL_LEAVE_QUARTER_LIMIT_DAYS,
  },
];

/** The number of terms a year holds under `scheme`. */
export function annualLeaveTermsPerYear(scheme: AnnualLeaveQuotaScheme): number {
  return periodsOf(scheme).length;
}

/**
 * Sorts and checks stored versions. An empty list means the LEAVE-003-B default; a list whose
 * first version starts later is read as the default until that version starts, so every leave date
 * has exactly one rule.
 */
export function normalizeAnnualLeaveQuotaRules(
  rows: readonly AnnualLeaveQuotaRule[],
): AnnualLeaveQuotaRules {
  const sorted = [...rows]
    .map((row) => {
      parseIsoDate(row.effectiveFrom);
      // LEAVE-012 DRAFT Q-6: the terms of a year always hold the whole annual right, no more.
      if (row.periodLimitDays * annualLeaveTermsPerYear(row.scheme) !== ANNUAL_LEAVE_ENTITLEMENT_DAYS) {
        throw new AnnualLeavePolicyError(
          "INVALID_USAGE",
          `Batas hari per termin tidak valid pada aturan ${row.effectiveFrom}.`,
        );
      }
      return { effectiveFrom: row.effectiveFrom, scheme: row.scheme, periodLimitDays: row.periodLimitDays };
    })
    .sort((left, right) => (left.effectiveFrom < right.effectiveFrom ? -1 : 1));
  if (sorted.length === 0) return DEFAULT_ANNUAL_LEAVE_QUOTA_RULES;
  return sorted[0]!.effectiveFrom > ANNUAL_LEAVE_QUOTA_RULES_BEGINNING
    ? [...DEFAULT_ANNUAL_LEAVE_QUOTA_RULES, ...sorted]
    : sorted;
}

/** LEAVE-003 R2 read as rules: three-month terms, then 6-day semesters from `semesterEffectiveFrom`. */
export function annualLeaveQuotaRulesFromSemesterDate(
  semesterEffectiveFrom: string | null | undefined,
): AnnualLeaveQuotaRules {
  if (!semesterEffectiveFrom) return DEFAULT_ANNUAL_LEAVE_QUOTA_RULES;
  return normalizeAnnualLeaveQuotaRules([
    {
      effectiveFrom: ANNUAL_LEAVE_QUOTA_RULES_BEGINNING,
      scheme: "QUARTER",
      periodLimitDays: ANNUAL_LEAVE_QUARTER_LIMIT_DAYS,
    },
    {
      effectiveFrom: semesterEffectiveFrom,
      scheme: "SEMESTER",
      periodLimitDays: ANNUAL_LEAVE_SEMESTER_LIMIT_DAYS,
    },
  ]);
}

export function toAnnualLeaveQuotaRules(input: AnnualLeaveQuotaRulesInput): AnnualLeaveQuotaRules {
  if (Array.isArray(input)) return input as AnnualLeaveQuotaRules;
  return annualLeaveQuotaRulesFromSemesterDate(input as string | null | undefined);
}

/** The version governing `leaveDate`. */
export function annualLeaveQuotaRuleFor(
  leaveDate: string,
  rulesInput: AnnualLeaveQuotaRulesInput,
): AnnualLeaveQuotaRule {
  parseIsoDate(leaveDate);
  const rules = toAnnualLeaveQuotaRules(rulesInput);
  let current = rules[0] ?? DEFAULT_ANNUAL_LEAVE_QUOTA_RULES[0]!;
  // Validated ISO calendar dates compare as text the way they compare as dates.
  for (const rule of rules) if (rule.effectiveFrom <= leaveDate) current = rule;
  return current;
}

/** Every version that governs at least one day of `[startOn, endOn]`. */
export function annualLeaveQuotaRulesWithin(
  startOn: string,
  endOn: string,
  rulesInput: AnnualLeaveQuotaRulesInput,
): AnnualLeaveQuotaRule[] {
  const rules = toAnnualLeaveQuotaRules(rulesInput);
  const first = annualLeaveQuotaRuleFor(startOn, rules);
  return [
    first,
    ...rules.filter((rule) => rule.effectiveFrom > startOn && rule.effectiveFrom <= endOn),
  ];
}

/** The first day a semester version governs, for screens that still speak of one switch date. */
export function annualLeaveSemesterEffectiveFrom(rulesInput: AnnualLeaveQuotaRulesInput): string | null {
  const rules = toAnnualLeaveQuotaRules(rulesInput);
  return rules.find((rule) => rule.scheme === "SEMESTER")?.effectiveFrom ?? null;
}

/**
 * LEAVE-003 R2: which scheme governs `leaveDate`.
 *
 * The rule follows the **leave date**, not the submission date, so a request already waiting for a
 * decision keeps the rule its dates were read under.
 */
export function annualLeaveQuotaScheme(
  leaveDate: string,
  rules: AnnualLeaveQuotaRulesInput,
): AnnualLeaveQuotaScheme {
  return annualLeaveQuotaRuleFor(leaveDate, rules).scheme;
}

/** The three-month bucket a leave date belongs to. Usage is always accumulated in these. */
export function annualLeaveQuarterForDate(value: string): AnnualLeaveQuarterKey {
  const parts = parseIsoDate(value);
  return definitionForMonth(parts.month, "QUARTER").key as AnnualLeaveQuarterKey;
}

/** The quota period a leave date belongs to under `scheme`. */
export function annualLeavePeriodForDate(
  value: string,
  scheme: AnnualLeaveQuotaScheme,
): AnnualLeavePeriodKey {
  const parts = parseIsoDate(value);
  return definitionForMonth(parts.month, scheme).key;
}

/** Human label of a period key, for messages and screens. */
export function annualLeavePeriodLabel(key: AnnualLeavePeriodKey): string {
  const period = [...QUARTERS, ...SEMESTERS].find((candidate) => candidate.key === key);
  if (!period) {
    throw new AnnualLeavePolicyError("INVALID_DATE", `Periode cuti tidak dikenal: ${key}`);
  }
  return period.label;
}

/** The calendar months a period spans, 1-based and inclusive. */
export function annualLeavePeriodMonthRange(
  key: AnnualLeavePeriodKey,
): { startMonth: number; endMonth: number } {
  const period = [...QUARTERS, ...SEMESTERS].find((candidate) => candidate.key === key);
  if (!period) {
    throw new AnnualLeavePolicyError("INVALID_DATE", `Periode cuti tidak dikenal: ${key}`);
  }
  return { startMonth: period.startMonth, endMonth: period.endMonth };
}

/** The quarters a period covers: itself for a quarter, both halves for a semester. */
export function annualLeaveQuartersInPeriod(
  key: AnnualLeavePeriodKey,
): readonly AnnualLeaveQuarterKey[] {
  return key in QUARTERS_IN_SEMESTER
    ? QUARTERS_IN_SEMESTER[key as AnnualLeaveSemesterKey]
    : [key as AnnualLeaveQuarterKey];
}

/**
 * Days already used inside a period. Reading a semester as the sum of its two quarters is what
 * reconciles requests recorded under the old rule with the new one: each day is counted once, and
 * nothing has to be rewritten in the database.
 */
export function annualLeaveUsedDaysInPeriod(
  usedDaysByQuarter: Partial<Record<AnnualLeaveQuarterKey, number>> | undefined,
  key: AnnualLeavePeriodKey,
): number {
  return annualLeaveQuartersInPeriod(key).reduce(
    (total, quarter) => total + validateUsedDays(usedDaysByQuarter?.[quarter] ?? 0, quarter),
    0,
  );
}

export function annualLeaveEligibilityDate(employmentStartedOn: string): string {
  const startedOn = parseIsoDate(employmentStartedOn);
  return formatIsoDate(addMonthsClamped(startedOn, ANNUAL_LEAVE_ELIGIBILITY_MONTHS));
}

/**
 * The day limit of the semester versions that govern any day of `semester` in `year`, or `null`
 * when only three-month versions do. A three-month term inside such a half year is also held to the
 * semester's remaining days (LEAVE-003 R2), so two rules meeting in one half year never add up to
 * more than the semester allows.
 */
function semesterLimitTouching(
  rules: AnnualLeaveQuotaRules,
  year: number,
  semester: AnnualLeaveSemesterKey,
): number | null {
  const definition = SEMESTERS.find((candidate) => candidate.key === semester)!;
  const limits = annualLeaveQuotaRulesWithin(
    formatIsoDate(periodStart(year, definition)),
    formatIsoDate(periodEnd(year, definition)),
    rules,
  )
    .filter((rule) => rule.scheme === "SEMESTER")
    .map((rule) => rule.periodLimitDays);
  return limits.length === 0 ? null : Math.min(...limits);
}

/** The version of `scheme` closest before `date`, else the first of that scheme, else its default. */
function latestRuleOfScheme(
  rules: AnnualLeaveQuotaRules,
  scheme: AnnualLeaveQuotaScheme,
  date: string,
): AnnualLeaveQuotaRule {
  const ofScheme = rules.filter((rule) => rule.scheme === scheme);
  const before = ofScheme.filter((rule) => rule.effectiveFrom <= date);
  return (
    before.at(-1) ??
    ofScheme[0] ?? {
      effectiveFrom: ANNUAL_LEAVE_QUOTA_RULES_BEGINNING,
      scheme,
      periodLimitDays: annualLeavePeriodLimitDays(scheme),
    }
  );
}

/** The three-month terms inside one half year. */
function quartersOfSemester(semester: PeriodDefinition): PeriodDefinition[] {
  return QUARTERS.filter(
    (quarter) =>
      quarter.startMonth >= semester.startMonth && quarter.endMonth <= semester.endMonth,
  );
}

interface YearPeriodPlan {
  definition: PeriodDefinition;
  scheme: AnnualLeaveQuotaScheme;
  limitDays: number;
}

/**
 * How one year divides into quota periods, **each half year under its own version**.
 *
 * Until LEAVE-012 the whole year was laid out with the scheme of the reference date, which is
 * right only while a version starts on 1 January. The owner moved the semester rule to 1 July
 * 2026 (LEAVE-012 §1, 17 December 2026), so 2026 holds both: Januari-Maret and April-Juni stay
 * three-month terms of 3 days, Juli-Desember is one semester of 6. Laying the year out this way
 * makes the summary screen agree with the ledger (`annualLedgerPeriods`), which already reads a
 * half year under the versions that touch it, instead of showing a closed first half of 2026 as
 * a 6-day semester it never was.
 *
 * The half year that holds the reference date keeps `referenceRule`, so a caller that overrides
 * the rule (a request read under the version of its own start date, ATT-004, LEAVE-008, or the
 * environment-date fallback whose date Q-2 does not constrain) still reads its own half under
 * exactly that version.
 */
function yearPeriodPlan(
  year: number,
  rules: AnnualLeaveQuotaRules,
  referenceRule: AnnualLeaveQuotaRule,
  referenceMonth: number,
): YearPeriodPlan[] {
  const plan: YearPeriodPlan[] = [];
  for (const semester of SEMESTERS) {
    const holdsReference =
      referenceMonth >= semester.startMonth && referenceMonth <= semester.endMonth;
    const limitsWithin = (period: PeriodDefinition, scheme: AnnualLeaveQuotaScheme): number[] =>
      annualLeaveQuotaRulesWithin(
        formatIsoDate(periodStart(year, period)),
        formatIsoDate(periodEnd(year, period)),
        rules,
      )
        .filter((rule) => rule.scheme === scheme)
        .map((rule) => rule.periodLimitDays);

    if (holdsReference ? referenceRule.scheme === "SEMESTER" : limitsWithin(semester, "SEMESTER").length > 0) {
      plan.push({
        definition: semester,
        scheme: "SEMESTER",
        limitDays: holdsReference
          ? referenceRule.periodLimitDays
          : Math.min(...limitsWithin(semester, "SEMESTER")),
      });
      continue;
    }

    for (const quarter of quartersOfSemester(semester)) {
      const limits = limitsWithin(quarter, "QUARTER");
      plan.push({
        definition: quarter,
        scheme: "QUARTER",
        limitDays: holdsReference
          ? referenceRule.periodLimitDays
          : limits.length > 0
            ? Math.min(...limits)
            : annualLeavePeriodLimitDays("QUARTER"),
      });
    }
  }
  return plan;
}

export function calculateAnnualLeaveYearView(
  input: AnnualLeaveYearInput,
): AnnualLeaveYearView {
  const startedOn = parseIsoDate(input.employmentStartedOn);
  const referenceDate = parseIsoDate(input.referenceDate);
  const eligibleFrom = addMonthsClamped(startedOn, ANNUAL_LEAVE_ELIGIBILITY_MONTHS);
  const rules = input.quotaRules ?? toAnnualLeaveQuotaRules(input.semesterEffectiveFrom);
  const semesterEffectiveFrom = annualLeaveSemesterEffectiveFrom(rules);
  const derivedRule = annualLeaveQuotaRuleFor(input.referenceDate, rules);
  const rule: AnnualLeaveQuotaRule =
    input.quotaRule ??
    (input.quotaScheme && input.quotaScheme !== derivedRule.scheme
      ? latestRuleOfScheme(rules, input.quotaScheme, input.referenceDate)
      : derivedRule);
  const scheme = rule.scheme;
  const allocationDays = rule.periodLimitDays;
  const currentPeriod = definitionForMonth(referenceDate.month, scheme);

  const periods = yearPeriodPlan(
    referenceDate.year,
    rules,
    rule,
    referenceDate.month,
  ).map<AnnualLeavePeriodView>(({ definition: period, scheme: periodScheme, limitDays }) => {
    const start = periodStart(referenceDate.year, period);
    const end = periodEnd(referenceDate.year, period);
    const canEverUsePeriod = compareDates(eligibleFrom, end) <= 0;
    const usableFrom = canEverUsePeriod ? maxDate(start, eligibleFrom) : null;
    const usedDays = annualLeaveUsedDaysInPeriod(input.usedDaysByQuarter, period.key);
    /**
     * LEAVE-003 R2: once a semester rule exists at all, its 6-day cap binds the whole half year,
     * including a date still read under the three-month rule.
     *
     * The scheme is chosen per request from that request's own start date, so with an effective
     * date inside a semester the two rules can meet in one half year: 6 days booked in May under
     * the semester rule, then 3 more booked in March under the three-month rule, which only ever
     * looked at its own quarter — 9 days in a 6-day semester, and 15 in a 12-day year. Reading the
     * containing semester here closes that without constraining which date the owner may name.
     *
     * It never restricts a year that is wholly under the three-month rule: 3 + 3 is the semester
     * cap already.
     */
    const containingSemesterLimit =
      periodScheme === "QUARTER"
        ? semesterLimitTouching(
            rules,
            referenceDate.year,
            SEMESTER_OF_QUARTER[period.key as AnnualLeaveQuarterKey],
          )
        : null;
    const semesterRemainingDays =
      containingSemesterLimit !== null
        ? Math.max(
            0,
            containingSemesterLimit -
              annualLeaveUsedDaysInPeriod(
                input.usedDaysByQuarter,
                SEMESTER_OF_QUARTER[period.key as AnnualLeaveQuarterKey],
              ),
          )
        : Number.POSITIVE_INFINITY;
    const remainingDays = Math.min(
      Math.max(0, limitDays - usedDays),
      semesterRemainingDays,
    );

    let status: AnnualLeavePeriodStatus;
    if (!usableFrom) {
      status = "not_eligible";
    } else if (compareDates(referenceDate, usableFrom) < 0) {
      status = "upcoming";
    } else if (compareDates(referenceDate, end) > 0) {
      status = "closed";
    } else {
      status = "current";
    }

    return {
      key: period.key,
      label: period.label,
      allocationDays: limitDays,
      usedDays,
      remainingDays,
      usableFrom: usableFrom ? formatIsoDate(usableFrom) : null,
      status,
    };
  });

  const currentPeriodView = periods.find((period) => period.key === currentPeriod.key);
  if (!currentPeriodView) {
    throw new AnnualLeavePolicyError("INVALID_DATE", "Periode cuti tidak ditemukan.");
  }

  const eligible = compareDates(referenceDate, eligibleFrom) >= 0;
  const availableNowDays =
    currentPeriodView.status === "current" ? currentPeriodView.remainingDays : 0;
  const eligiblePeriodAllocationDaysInYear = periods.reduce(
    (total, period) => total + (period.usableFrom ? period.allocationDays : 0),
    0,
  );

  return {
    annualEntitlementDays: ANNUAL_LEAVE_ENTITLEMENT_DAYS,
    eligibilityMonths: ANNUAL_LEAVE_ELIGIBILITY_MONTHS,
    eligibleFrom: formatIsoDate(eligibleFrom),
    eligible,
    referenceDate: formatIsoDate(referenceDate),
    year: referenceDate.year,
    availableNowDays,
    quotaScheme: scheme,
    semesterEffectiveFrom,
    currentPeriodKey: currentPeriod.key,
    currentPeriodLimitDays: allocationDays,
    eligiblePeriodAllocationDaysInYear,
    carryForwardEnabled: false,
    periods,
  };
}

export function assertAnnualLeaveEntitlementGroup(
  group: LeaveEntitlementGroup | null | undefined,
): asserts group is "non_education" {
  if (group !== "non_education") {
    throw new AnnualLeavePolicyError(
      "UNSUPPORTED_ENTITLEMENT_GROUP",
      "Cuti Tahunan individual hanya berlaku untuk kelompok tenaga non-pendidikan.",
    );
  }
}
