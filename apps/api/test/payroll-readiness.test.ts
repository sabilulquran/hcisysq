// PAY-005 readiness check: which findings block opening a period and which only warn.
// Pure function over synthetic facts; no database, no real employee data.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { CATEGORY_BY_TERM, profileOf, type ProfileRow } from "../src/modules/payroll/calculation.js";
import { resolvePolicy, type Pph21TerPolicy } from "../src/modules/payroll/policy.js";
import {
  accountDigits,
  assessPayrollReadiness,
  CALCULATION_OWNED_BLOCKING,
  holderMatchesEmployee,
  PAYROLL_TERMS,
  READINESS_ONLY_BLOCKING,
  readinessAuditPayload,
  readinessCalculationBlockers,
  readinessToCsvRows,
  type ReadinessEmploymentFacts,
  type ReadinessInput,
} from "../src/modules/payroll/readiness.js";

const UNIT_A = "a0000000-0000-4000-8000-000000000001";
const UNIT_B = "a0000000-0000-4000-8000-000000000002";

const POLICY_PAYLOADS: Record<string, unknown> = {
  SALARY_SCALE: { scale: { S1: Array.from({ length: 28 }, (_, mkg) => 2_000_000 + mkg * 100_000) } },
  BASIC_MULTIPLIER: { units: {}, knownUnitRefs: [UNIT_A, UNIT_B], workPatterns: { FULL: 1 } },
  TEACHING_HOURS: { monthlyHourLimit: 96, overRatePerHour: 10_000, shortRatePerHour: 10_000, weeksPerMonth: 4 },
  PERFORMANCE: {
    defaultBase: 100_000, baseByPosition: {}, annualShare: 0.6, monthlyShare: 0.4,
    unratedBelowOneYear: { annualRate: 0, monthlyRate: 0 },
  },
  FAMILY: { spouseRate: 0.05, childRate: 0.02 },
  FUNCTIONAL_ALLOWANCE: { byPosition: {}, concurrentStructuralFactor: 0.7, excludedUnits: [], positionsWithoutAllowance: [] },
  POSITIONAL_ALLOWANCE: { byPosition: {}, unitMultipliers: {}, positionsWithoutAllowance: [] },
  OVERTIME: { monthlyHourDivisor: 173 },
  BPJS_KESEHATAN: {
    contributionRate: 0.05, extraFamilyRate: 0.01, floor: 2_878_646, ceiling: 12_000_000,
    coveredChildren: 3, fixedAllowanceComponents: ["BASIC"],
  },
  CONTRACT_RATES: { transportPerAttendance: 15_000, teachingFeePerHour: 15_400 },
  EARLY_SERVICE: { months: 2, netRate: 0.8 },
};

const resolved = resolvePolicy(
  Object.entries(POLICY_PAYLOADS).map(([policyKey, payload], index) => ({ id: `policy-${index}`, policyKey, payload })),
);
if (!resolved.ok) throw new Error("synthetic policy must resolve");
const POLICY = resolved.policy;

const TER: Pph21TerPolicy = {
  source: "sintetis",
  objectCode: "21-100-01",
  ptkpCategory: { "TK/0": "A", "K/0": "A", "K/1": "B" },
  categories: {
    A: [{ upTo: null, rate: 0.01 }],
    B: [{ upTo: null, rate: 0.01 }],
    C: [{ upTo: null, rate: 0.01 }],
  },
} as Pph21TerPolicy;

const PERIOD = { periodStart: "2027-01-01", periodEnd: "2027-01-31", payDate: "2027-01-25" };

let sequence = 0;

/** A complete, ready salaried employee; each test breaks exactly one thing. */
function employee(overrides: {
  facts?: Partial<ReadinessEmploymentFacts>;
  profile?: Partial<NonNullable<ReadinessEmploymentFacts["profile"]>> | null;
  engine?: Partial<ProfileRow>;
} = {}): ReadinessEmploymentFacts {
  sequence += 1;
  const employmentId = `e0000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`;
  const employeeId = `f0000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`;
  const base: ReadinessEmploymentFacts = {
    employmentId,
    employeeId,
    employeeNumber: `UJI-${String(sequence).padStart(4, "0")}`,
    fullName: `Pegawai Uji ${String.fromCharCode(64 + (sequence % 26) + 1)}`,
    unitId: UNIT_A,
    unitName: "Unit Uji A",
    staffType: "KEPENDIDIKAN",
    serviceStartDate: "2020-07-01",
    serviceEndDate: null,
    endBasis: null,
    termCategory: "TETAP",
    termEffectiveTo: null,
    latestTermCategory: "TETAP",
    latestTermEffectiveTo: null,
    profile: {
      effectiveFrom: "2026-11-01",
      unitRef: UNIT_A,
      teachingHoursPerWeek: null,
      annualPerformanceRate: 1,
      monthlyPerformanceRate: 1,
      bpjsSegment: "PPU_YAYASAN",
      bpjsActiveFrom: "2020-08-01",
      bankName: "Bank Uji",
      bankAccountNumber: `90${String(sequence).padStart(8, "0")}`,
      bankAccountName: "",
      ptkpStatus: "TK/0",
      pph21Excluded: false,
    },
    engineProfile: null,
    placement: { legacyUnitId: UNIT_A, effectiveFrom: "2026-10-01", recorded: false },
    hasNik: true,
  };
  const facts: ReadinessEmploymentFacts = { ...base, ...overrides.facts };
  facts.profile =
    overrides.profile === null
      ? null
      : { ...base.profile!, bankAccountName: facts.fullName, ...overrides.profile };
  const row: ProfileRow = {
    id: `p-${sequence}`,
    employmentId,
    education: "S1",
    workPattern: null,
    unitRef: facts.profile?.unitRef ?? null,
    functionalPositionRef: null,
    structuralPositionRef: null,
    teachingHoursPerWeek: null,
    pjMediaRatePerContent: null,
    spouseCount: 0,
    childCount: 0,
    registeredDependants: 0,
    specialQualificationTarget: null,
    annualPerformanceRate: "1",
    monthlyPerformanceRate: "1",
    bpjsSegment: facts.profile?.bpjsSegment ?? "BELUM_TERDAFTAR",
    bpjsActiveFrom: facts.profile?.bpjsActiveFrom ?? null,
    bpjsExtraFamilyOverride: null,
    bankAccountNumber: facts.profile?.bankAccountNumber ?? null,
    bankAccountName: facts.profile?.bankAccountName ?? null,
    ptkpStatus: facts.profile?.ptkpStatus ?? null,
    pph21Excluded: facts.profile?.pph21Excluded ?? false,
    ...overrides.engine,
  };
  if (overrides.facts?.engineProfile === undefined) {
    facts.engineProfile = facts.profile
      ? profileOf(
          {
            employmentId,
            employeeId: facts.employeeId,
            serviceStartDate: facts.serviceStartDate,
            serviceEndDate: facts.serviceEndDate,
            termCategory: facts.termCategory,
            endBasis: facts.endBasis,
          },
          row,
        )
      : null;
  }
  return facts;
}

function input(employments: ReadinessEmploymentFacts[], overrides: Partial<ReadinessInput> = {}): ReadinessInput {
  return {
    period: PERIOD,
    policy: { ok: true, policy: POLICY, performanceLinkOn: false },
    pph21: { settingsValid: true, employerBorne: false, nonPermanentDaily: false, terPolicy: TER },
    employments,
    employeesWithoutEmployment: [],
    ...overrides,
  };
}

function codesOf(facts: ReadinessEmploymentFacts, extra: Partial<ReadinessInput> = {}) {
  const report = assessPayrollReadiness(input([facts], extra));
  const row = report.rows[0];
  return {
    report,
    blocking: row?.findings.filter((finding) => finding.severity === "BLOCKING").map((finding) => finding.code) ?? [],
    warning: row?.findings.filter((finding) => finding.severity === "WARNING").map((finding) => finding.code) ?? [],
  };
}

describe("PAY-005 readiness: the population follows the calculation", () => {
  it("knows exactly the term categories the calculation pays", () => {
    expect([...PAYROLL_TERMS].sort()).toEqual(Object.keys(CATEGORY_BY_TERM).sort());
  });

  it("reports a complete employee as ready and lets the period open", () => {
    const { report, blocking, warning } = codesOf(employee());
    expect(blocking).toEqual([]);
    expect(warning).toEqual([]);
    expect(report.rows[0]?.status).toBe("READY");
    expect(report.canOpen).toBe(true);
    expect(report.summary).toMatchObject({ employeeCount: 1, inPayrollCount: 1, ready: 1, blocking: 0 });
  });

  it("leaves an intern off the report rather than calling them ready", () => {
    const report = assessPayrollReadiness(input([employee({ facts: { termCategory: "MAGANG", latestTermCategory: "MAGANG" } })]));
    expect(report.rows).toEqual([]);
    expect(report.canOpen).toBe(true);
  });

  it("blocks an expired contract on a still-open employment, which the calculation would silently skip", () => {
    const { blocking } = codesOf(
      employee({ facts: { termCategory: null, latestTermCategory: "KONTRAK", latestTermEffectiveTo: "2027-01-10" } }),
    );
    expect(blocking).toEqual(["TERM_LAPSED"]);
  });

  it("only warns when the person left before the pay date", () => {
    const { blocking, warning } = codesOf(
      employee({
        facts: {
          termCategory: null,
          latestTermCategory: "TETAP",
          latestTermEffectiveTo: "2027-01-10",
          serviceEndDate: "2027-01-10",
          endBasis: "RECORDED",
        },
      }),
    );
    expect(blocking).toEqual([]);
    expect(warning).toEqual(["LEFT_BEFORE_PAY_DATE"]);
  });

  it("warns about an unclassified term, which payroll leaves out by design", () => {
    const { blocking, warning, report } = codesOf(
      employee({ facts: { termCategory: "BELUM_DIKLASIFIKASIKAN", latestTermCategory: "BELUM_DIKLASIFIKASIKAN" } }),
    );
    expect(blocking).toEqual([]);
    expect(warning).toEqual(["TERM_UNCLASSIFIED"]);
    expect(report.rows[0]?.inPayroll).toBe(false);
  });

  it("warns about an active employee without any employment record", () => {
    const report = assessPayrollReadiness(
      input([], {
        employeesWithoutEmployment: [
          { employeeId: "f0000000-0000-4000-8000-999999999999", employeeNumber: "UJI-9999", fullName: "Pegawai Uji Z", unitId: null, unitName: null },
        ],
      }),
    );
    expect(report.rows[0]?.findings.map((finding) => finding.code)).toEqual(["NO_EMPLOYMENT_RECORD"]);
    expect(report.canOpen).toBe(true);
  });

  it("blocks an end date nobody resolved", () => {
    expect(codesOf(employee({ facts: { endBasis: "UNKNOWN" } })).blocking).toContain("SERVICE_END_UNRESOLVED");
  });

  it("only warns about an unresolved end outside the calculation, so a departed baseline row never holds a period", () => {
    // The EMP-005 baseline import gives a departed employee with no end date
    // end_basis UNKNOWN and no ended_on, so the row falls in every month's population.
    for (const facts of [
      { termCategory: "BELUM_DIKLASIFIKASIKAN", latestTermCategory: "BELUM_DIKLASIFIKASIKAN" },
      { termCategory: null, latestTermCategory: "KONTRAK", latestTermEffectiveTo: "2026-06-30" },
      { termCategory: null, latestTermCategory: null },
    ]) {
      const { blocking, warning, report } = codesOf(employee({ facts: { ...facts, endBasis: "UNKNOWN" } }));
      expect(blocking).toEqual([]);
      expect(warning).toEqual(["SERVICE_END_UNRESOLVED"]);
      expect(report.canOpen).toBe(true);
    }
  });

  it("names a new hire who starts after the pay date instead of calling the term missing", () => {
    const { blocking, warning } = codesOf(
      employee({ facts: { termCategory: null, latestTermCategory: null, serviceStartDate: "2027-01-28" } }),
    );
    expect(blocking).toEqual([]);
    expect(warning).toEqual(["STARTS_AFTER_PAY_DATE"]);
  });
});

describe("PAY-005 readiness: blocking findings", () => {
  it("blocks a missing compensation profile", () => {
    expect(codesOf(employee({ profile: null })).blocking).toEqual(["PROFILE_MISSING"]);
  });

  it("blocks a missing start of service", () => {
    expect(codesOf(employee({ facts: { serviceStartDate: null } })).blocking).toContain("SERVICE_START_MISSING");
  });

  it("blocks a missing or malformed bank account", () => {
    expect(codesOf(employee({ profile: { bankAccountNumber: null } })).blocking).toEqual(["BANK_ACCOUNT_MISSING"]);
    expect(codesOf(employee({ profile: { bankAccountNumber: "12AB3456" } })).blocking).toEqual(["BANK_ACCOUNT_INVALID"]);
    expect(codesOf(employee({ profile: { bankAccountNumber: "123" } })).blocking).toEqual(["BANK_ACCOUNT_INVALID"]);
  });

  it("blocks one account number shared by two people, but not by one person's two employments", () => {
    const first = employee({ profile: { bankAccountNumber: "9000-0000-77" } });
    const second = employee({ profile: { bankAccountNumber: "9000000077" } });
    const shared = assessPayrollReadiness(input([first, second]));
    expect(shared.rows.map((row) => row.findings.map((finding) => finding.code))).toEqual([
      ["BANK_ACCOUNT_SHARED"],
      ["BANK_ACCOUNT_SHARED"],
    ]);

    const sameOwner = employee({ facts: { employeeId: first.employeeId }, profile: { bankAccountNumber: "9000000077" } });
    const own = assessPayrollReadiness(input([first, sameOwner]));
    expect(own.rows.flatMap((row) => row.findings)).toEqual([]);
  });

  it("blocks a missing, unknown or conflicting PTKP status", () => {
    expect(codesOf(employee({ profile: { ptkpStatus: null } })).blocking).toEqual(["PTKP_MISSING"]);
    expect(codesOf(employee({ profile: { ptkpStatus: "K/3" } })).blocking).toEqual(["PTKP_UNKNOWN"]);
    // Without a TER table the standard TK/K 0-3 statuses are accepted.
    expect(codesOf(employee({ profile: { ptkpStatus: "k / 3" } }), { pph21: { settingsValid: true, employerBorne: false, nonPermanentDaily: false, terPolicy: null } }).blocking).toEqual([]);

    const first = employee({ profile: { ptkpStatus: "TK/0" } });
    const second = employee({ facts: { employeeId: first.employeeId }, profile: { ptkpStatus: "K/1" } });
    const report = assessPayrollReadiness(input([first, second]));
    expect(report.rows.every((row) => row.findings.some((finding) => finding.code === "PTKP_CONFLICT"))).toBe(true);
  });

  it("judges PTKP per person, as the PPh21 report does", () => {
    // The status may sit on either of a person's profiles.
    const first = employee({ profile: { ptkpStatus: "TK/0" } });
    const second = employee({ facts: { employeeId: first.employeeId }, profile: { ptkpStatus: null } });
    const report = assessPayrollReadiness(input([first, second]));
    expect(report.rows.flatMap((row) => row.findings.map((finding) => finding.code))).not.toContain("PTKP_MISSING");

    // An exclusion on one profile excludes the person.
    const excluded = employee({ profile: { ptkpStatus: null, pph21Excluded: true } });
    const other = employee({ facts: { employeeId: excluded.employeeId }, profile: { ptkpStatus: null } });
    const both = assessPayrollReadiness(input([excluded, other]));
    expect(both.rows.flatMap((row) => row.findings.map((finding) => finding.code))).not.toContain("PTKP_MISSING");
  });

  it("asks no PTKP of an honorarium worker taxed on daily TER, but still of one with a salaried employment too", () => {
    const daily = { pph21: { settingsValid: true, employerBorne: false, nonPermanentDaily: true, terPolicy: TER } };
    const honorer = employee({ facts: { termCategory: "KONTRAK_HONORER", latestTermCategory: "KONTRAK_HONORER" }, profile: { ptkpStatus: null } });
    expect(codesOf(honorer, daily).blocking).not.toContain("PTKP_MISSING");
    expect(codesOf(honorer).blocking).toContain("PTKP_MISSING");

    const salaried = employee({ facts: { employeeId: honorer.employeeId }, profile: { ptkpStatus: null } });
    const mixed = assessPayrollReadiness(input([honorer, salaried], daily));
    expect(mixed.rows.every((row) => row.findings.some((finding) => finding.code === "PTKP_MISSING"))).toBe(true);
  });

  it("skips PTKP and NIK for someone excluded from PPh21 reporting", () => {
    const { blocking, warning } = codesOf(employee({ profile: { ptkpStatus: null, pph21Excluded: true }, facts: { hasNik: false } }));
    expect(blocking).toEqual([]);
    expect(warning).toEqual([]);
  });

  it("blocks a BPJS membership with the foundation that has no start date", () => {
    expect(codesOf(employee({ profile: { bpjsActiveFrom: null } })).blocking).toEqual(["BPJS_ACTIVE_DATE_MISSING"]);
  });

  it("reports the engine's own structural blockers under the engine's code", () => {
    expect(codesOf(employee({ engine: { education: null } })).blocking).toEqual(["EDUCATION_NOT_MAPPED"]);
    expect(codesOf(employee({ facts: { serviceStartDate: "1990-01-01" } })).blocking).toEqual(["MKG_OUT_OF_SCALE"]);
    expect(codesOf(employee({ engine: { unitRef: "a0000000-0000-4000-8000-0000000000ff" } })).blocking).toEqual(["UNIT_NOT_MAPPED"]);
    expect(codesOf(employee({ engine: { workPattern: "HALF_DAY" } })).blocking).toEqual(["WORK_PATTERN_NOT_MAPPED"]);
    expect(codesOf(employee({ engine: { structuralPositionRef: "b0000000-0000-4000-8000-000000000001" } })).blocking).toEqual([
      "POSITION_NOT_MAPPED",
    ]);
  });

  it("blocks every employee-independent policy gap at period level", () => {
    const report = assessPayrollReadiness(
      input([employee()], {
        policy: { ok: false, problems: [{ policyKey: "SALARY_SCALE", code: "MISSING", message: "x" }] },
        pph21: { settingsValid: false, employerBorne: true, nonPermanentDaily: false, terPolicy: null },
      }),
    );
    expect(report.periodFindings.map((finding) => [finding.code, finding.severity])).toEqual([
      ["POLICY_MISSING", "BLOCKING"],
      ["PPH21_SETTINGS_INVALID", "BLOCKING"],
      ["PPH21_TER_REQUIRED", "BLOCKING"],
    ]);
    expect(report.canOpen).toBe(false);
    // Without a policy the engine is not run, so no engine finding is invented.
    expect(report.rows[0]?.status).toBe("READY");
  });
});

describe("PAY-005 readiness: warnings never block", () => {
  it("warns about a missing TER table only while PPh21 is not borne by the foundation", () => {
    const report = assessPayrollReadiness(input([employee()], { pph21: { settingsValid: true, employerBorne: false, nonPermanentDaily: false, terPolicy: null } }));
    expect(report.periodFindings.map((finding) => [finding.code, finding.severity])).toEqual([["PPH21_TER_MISSING", "WARNING"]]);
    expect(report.canOpen).toBe(true);
  });

  it("warns about contract dates", () => {
    expect(codesOf(employee({ facts: { termCategory: "KONTRAK", termEffectiveTo: null } })).warning).toEqual(["CONTRACT_END_MISSING"]);
    expect(
      codesOf(employee({ facts: { termCategory: "KONTRAK_HONORER", termEffectiveTo: "2027-01-28" } })).warning,
    ).toEqual(["CONTRACT_ENDS_IN_PERIOD"]);
  });

  it("warns about placement and a profile older than the latest move", () => {
    expect(codesOf(employee({ facts: { placement: null } })).warning).toEqual(["PLACEMENT_MISSING"]);
    expect(
      codesOf(employee({ facts: { placement: { legacyUnitId: UNIT_B, effectiveFrom: "2026-12-01", recorded: true } } })).warning,
    ).toEqual(["PROFILE_UNIT_DIFFERS", "PROFILE_OLDER_THAN_PLACEMENT"]);
  });

  it("warns about bank name and an account held under another name", () => {
    expect(codesOf(employee({ profile: { bankName: null } })).warning).toEqual(["BANK_NAME_MISSING"]);
    expect(codesOf(employee({ profile: { bankAccountName: "Nama Lain Sama Sekali" } })).warning).toEqual(["BANK_HOLDER_DIFFERS"]);
  });

  it("warns about NIK, BPJS registration and its start date", () => {
    expect(codesOf(employee({ facts: { hasNik: false } })).warning).toEqual(["TAX_IDENTITY_MISSING"]);
    expect(codesOf(employee({ profile: { bpjsSegment: "BELUM_TERDAFTAR", bpjsActiveFrom: null } })).warning).toEqual([
      "BPJS_NOT_REGISTERED",
    ]);
    expect(codesOf(employee({ profile: { bpjsActiveFrom: "2027-02-01" } })).warning).toEqual(["BPJS_STARTS_AFTER_PAY_DATE"]);
  });

  it("does not ask an honorarium worker for BPJS, teaching hours or performance", () => {
    const { blocking, warning } = codesOf(
      employee({
        facts: { termCategory: "LEPAS", staffType: "PENDIDIK" },
        profile: { bpjsSegment: "BELUM_TERDAFTAR", bpjsActiveFrom: null, annualPerformanceRate: null, monthlyPerformanceRate: null },
      }),
    );
    expect(blocking).toEqual([]);
    expect(warning).toEqual([]);
  });

  it("hands the engine the rate stored on the profile, which it used to ignore", () => {
    const facts = employee({ engine: { pjMediaRatePerContent: "40000" } });
    expect(facts.engineProfile?.pjMediaRatePerContent).toBe(40_000);
    expect(employee().engineProfile?.pjMediaRatePerContent).toBeNull();
  });

  it("warns, before the period exists, about a rate per content with no count to type yet", () => {
    // PAY-003 section 5.6: the count is a period input, so there is nothing to check here and
    // nothing to fix yet either. It warns here and blocks inside the period.
    const { blocking, warning } = codesOf(
      employee({
        facts: { termCategory: "LEPAS", staffType: "KEPENDIDIKAN" },
        engine: { pjMediaRatePerContent: "40000" },
      }),
    );
    expect(blocking).toEqual([]);
    expect(warning).toEqual(["PJ_MEDIA_COUNT_MISSING"]);
  });

  it("says nothing about Pj. Media for someone with no rate per content", () => {
    expect(codesOf(employee({ facts: { termCategory: "LEPAS" } })).warning).toEqual([]);
  });

  it("warns about a teacher without teaching hours and a senior without performance rates", () => {
    expect(codesOf(employee({ facts: { staffType: "PENDIDIK" } })).warning).toEqual(["TEACHING_HOURS_MISSING"]);
    expect(
      codesOf(
        employee({
          profile: { annualPerformanceRate: null, monthlyPerformanceRate: null },
          engine: { annualPerformanceRate: null, monthlyPerformanceRate: null },
        }),
      ).warning,
    ).toEqual(["PERFORMANCE_RATE_MISSING"]);
    // With the PERF-001 link on, reviews supply the rates, so an empty profile is not a gap.
    expect(
      codesOf(
        employee({
          profile: { annualPerformanceRate: null, monthlyPerformanceRate: null },
          engine: { annualPerformanceRate: null, monthlyPerformanceRate: null },
        }),
        { policy: { ok: true, policy: POLICY, performanceLinkOn: true } },
      ).warning,
    ).toEqual([]);
  });

  it("warns about a leaver inside the period, which a period input clears", () => {
    const { blocking, warning } = codesOf(
      employee({ facts: { serviceEndDate: "2027-01-28", endBasis: "RECORDED" } }),
    );
    expect(blocking).toEqual([]);
    expect(warning).toEqual(["LEAVING_WITHOUT_PRORATION"]);
  });
});

describe("PAY-005 readiness: summary, audit and export", () => {
  it("sorts blocking rows first and summarizes per unit", () => {
    const ready = employee();
    const warned = employee({ facts: { hasNik: false, unitId: UNIT_B, unitName: "Unit Uji B" }, profile: { unitRef: UNIT_B } });
    const blocked = employee({ profile: null });
    const report = assessPayrollReadiness(input([ready, warned, blocked]));
    expect(report.rows.map((row) => row.status)).toEqual(["BLOCKING", "WARNING", "READY"]);
    expect(report.units).toEqual([
      { unitId: UNIT_A, unitName: "Unit Uji A", employeeCount: 2, ready: 1, blocking: 1, warningOnly: 0 },
      { unitId: UNIT_B, unitName: "Unit Uji B", employeeCount: 1, ready: 0, blocking: 0, warningOnly: 1 },
    ]);
    expect(report.canOpen).toBe(false);
  });

  it("audits counts and codes only, never a name, an account or a PTKP status", () => {
    const facts = employee({ profile: { ptkpStatus: null } });
    const payload = readinessAuditPayload(assessPayrollReadiness(input([facts])));
    const text = JSON.stringify(payload);
    expect(text).not.toContain(facts.fullName);
    expect(text).not.toContain(facts.profile!.bankAccountNumber!);
    expect(text).not.toContain(facts.employeeNumber);
    expect(payload).toMatchObject({ can_open: false, blocking_employee_count: 1, finding_codes: { PTKP_MISSING: 1 } });
  });

  it("exports one line per finding and one per ready employee", () => {
    const report = assessPayrollReadiness(input([employee(), employee({ profile: null, facts: { hasNik: false } })]));
    const rows = readinessToCsvRows(report);
    expect(rows[0]).toEqual(["NIP", "Nama", "Unit", "Kategori", "Status pegawai", "Tingkat", "Kode", "Temuan", "Diperbaiki di"]);
    expect(rows.slice(1).map((row) => [row[4], row[6]])).toEqual([
      ["Penghalang", "PROFILE_MISSING"],
      ["Siap", ""],
    ]);
  });
});

describe("PAY-005 readiness helpers", () => {
  it("accepts separators in an account number and nothing else", () => {
    expect(accountDigits("123-456.789 0")).toBe("1234567890");
    expect(accountDigits("12a4")).toBeNull();
  });

  it("matches a holder name that carries a title, not a different person", () => {
    expect(holderMatchesEmployee("PEGAWAI UJI", "Pegawai Uji, S.Pd.")).toBe(true);
    expect(holderMatchesEmployee("Nama Lain", "Pegawai Uji")).toBe(false);
  });
});

describe("PAY-005 R8: the readiness-only blockers the calculation stores", () => {
  it("splits every blocking code between the calculation's own and the readiness check's", () => {
    // Every code readiness.ts can raise as blocking, read from its source, so a new blocking
    // rule has to be placed in one list or the other before this passes.
    const source = readFileSync(new URL("../src/modules/payroll/readiness.ts", import.meta.url), "utf8");
    const raised = new Set([...source.matchAll(/blocking\(\s*"([A-Z0-9_]+)"/g)].map((match) => match[1]!));
    for (const code of ["EDUCATION_NOT_MAPPED", "MKG_OUT_OF_SCALE", "UNIT_NOT_MAPPED", "WORK_PATTERN_NOT_MAPPED", "POSITION_NOT_MAPPED", "SERVICE_NOT_STARTED"]) {
      raised.add(code);
    }
    const only = new Set<string>(READINESS_ONLY_BLOCKING);
    const owned = new Set<string>(CALCULATION_OWNED_BLOCKING);
    expect([...only].filter((code) => owned.has(code))).toEqual([]);
    expect([...raised].sort()).toEqual([...only, ...owned].sort());
  });

  it("turns only the readiness-only blocking findings into blockers, per employment", () => {
    const missingAccount = employee({ profile: { bankAccountNumber: null } });
    const unknownPtkp = employee({ profile: { ptkpStatus: "X/9" } });
    const lapsed = employee({ facts: { termCategory: null, latestTermCategory: "KONTRAK", latestTermEffectiveTo: "2027-01-10" } });
    const noProfile = employee({ profile: null });
    const warningOnly = employee({ profile: { bankName: null } });
    const blockers = readinessCalculationBlockers(
      assessPayrollReadiness(input([missingAccount, unknownPtkp, lapsed, noProfile, warningOnly])),
    );
    const codes = (facts: ReadinessEmploymentFacts) => blockers.get(facts.employmentId)?.map((blocker) => blocker.code);
    expect(codes(missingAccount)).toEqual(["BANK_ACCOUNT_MISSING"]);
    expect(codes(unknownPtkp)).toEqual(["PTKP_UNKNOWN"]);
    expect(codes(lapsed)).toEqual(["TERM_LAPSED"]);
    // PROFILE_MISSING is the calculation's own blocker already; a warning is never one.
    expect(codes(noProfile)).toBeUndefined();
    expect(codes(warningOnly)).toBeUndefined();
    // The message is the finding's: no account number, NIK or PTKP value in it.
    expect(blockers.get(unknownPtkp.employmentId)![0]!.message).not.toContain("X/9");
  });
});
