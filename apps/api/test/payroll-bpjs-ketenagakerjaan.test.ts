import { describe, expect, it } from "vitest";

import { EMPLOYER_OTHER_LABELS, findEmployerBorne } from "../src/modules/documents/income.js";
import {
  bpjsTkLines,
  calculateEmployeePayroll,
  EMPTY_PERIOD_INPUTS,
  type BpjsKetenagakerjaanPolicy,
  type CompensationProfile,
  type EmployeePayrollResult,
  type PayrollPolicy,
  type PeriodInputs,
} from "../src/modules/payroll/engine.js";
import { presentPayslip } from "../src/modules/payroll/payslip-layout.js";
import { parseBpjsKetenagakerjaanPolicy, resolvePolicy, validatePolicyPayload } from "../src/modules/payroll/policy.js";
import { a1LinesOf, pensionContributionOf } from "../src/modules/payroll/pph21-annual.js";
import { buildPph21Report, employerRiskPremium, reportableGross } from "../src/modules/payroll/pph21.js";
import { employerCostSummary } from "../src/modules/payroll/reports.js";

/**
 * PAY-006 (docs/domain/payroll-bpjs-ketenagakerjaan.md). Synthetic policy and people only: no
 * production salary, employee or payslip data belongs in a fixture (AGENTS.md section 8). The
 * rates in TK_POLICY are the statutory ones the specification proposes; the JP cap is invented.
 */
const scale = (base: number) => Array.from({ length: 28 }, (_, mkg) => base + mkg * 100_000);

const BASE_POLICY: PayrollPolicy = {
  salaryScale: { S1: scale(2_000_000), SLTA: scale(1_500_000) },
  unitBasicMultipliers: { "unit-taman": 0.5 },
  knownUnitRefs: ["unit-taman", "unit-pusat"],
  workPatternBasicMultipliers: { HALF_DAY: 0.6 },
  teaching: { monthlyHourLimit: 96, overRatePerHour: 10_000, shortRatePerHour: 10_000, weeksPerMonth: 4 },
  performance: {
    defaultBase: 100_000,
    baseByPosition: { "pos-ga": 150_000 },
    annualShare: 0.6,
    monthlyShare: 0.4,
    unratedBelowOneYear: { annualRate: 0, monthlyRate: 1 },
  },
  family: { spouseRate: 0.05, childRate: 0.02 },
  functionalAllowance: {
    byPosition: { "func-guru": 400_000 },
    concurrentStructuralFactor: 0.7,
    excludedUnits: [],
    positionsWithoutAllowance: [],
  },
  positionalAllowance: {
    byPosition: { "pos-ga": 600_000 },
    unitMultipliers: { "unit-taman": 0.5 },
    positionsWithoutAllowance: [],
  },
  overtime: { monthlyHourDivisor: 173 },
  bpjsKesehatan: {
    contributionRate: 0.05,
    extraFamilyRate: 0.01,
    floor: 2_878_646,
    ceiling: 12_000_000,
    coveredChildren: 3,
    fixedAllowanceComponents: ["BASIC", "SPOUSE", "CHILD", "FUNC", "POS", "PERF", "SPECIAL_QUAL"],
  },
  contract: { transportPerAttendance: 15_000, teachingFeePerHour: 15_400 },
  earlyService: { months: 2, netRate: 0.8 },
};

const TK_POLICY: BpjsKetenagakerjaanPolicy = {
  jht: { employerRate: 0.037, employeeRate: 0.02 },
  jkk: { riskClass: "SANGAT_RENDAH", rate: 0.0024 },
  jkm: { rate: 0.003 },
  jp: { employerRate: 0.02, employeeRate: 0.01, wageCap: 4_000_000 },
  wageFloor: null,
};

const WITH_TK: PayrollPolicy = { ...BASE_POLICY, bpjsKetenagakerjaan: TK_POLICY };

const PROFILE: CompensationProfile = {
  employmentId: "employment-1",
  category: "PERMANENT",
  education: "S1",
  serviceStartDate: "2016-07-01",
  serviceEndDate: null,
  spouseCount: 0,
  childCount: 0,
  registeredDependants: 0,
  workPattern: null,
  unitRef: null,
  teachingHoursPerWeek: null,
  functionalPositionRef: null,
  structuralPositionRef: null,
  specialQualificationTarget: null,
  annualPerformanceRate: null,
  monthlyPerformanceRate: null,
  bpjs: { segment: "BELUM_TERDAFTAR", activeFrom: null, extraFamilyMembersOverride: null },
  bankAccountNumber: "0000000001",
  bankAccountName: "Pegawai Uji",
};

const PARTICIPANT = { bpjsTk: { activeFrom: "2020-01-01", pensionActive: true } } as const;

function run(policy: PayrollPolicy, profile: Partial<CompensationProfile> = {}, inputs: Partial<PeriodInputs> = {}) {
  return calculateEmployeePayroll({
    profile: { ...PROFILE, ...profile },
    inputs: { ...EMPTY_PERIOD_INPUTS, ...inputs },
    payDate: "2026-09-25",
    periodStart: "2026-09-01",
    periodEnd: "2026-09-30",
    policy,
  });
}

const amountOf = (result: EmployeePayrollResult, code: string) =>
  result.lines.filter((line) => line.code === code).reduce((total, line) => total + line.amount, 0);

/**
 * Regression set. `expected` was produced by the engine on origin/main before PAY-006
 * (commit 12139ac4), run on exactly these inputs, and is pinned here as literals: whatever this
 * change does, the figures of someone without BPJS Ketenagakerjaan must stay these.
 */
const REGRESSION: Array<{
  name: string;
  profile: Partial<CompensationProfile>;
  inputs: Partial<PeriodInputs>;
  expected: { gross: number; deductions: number; net: number; payable: number; employerCost: number; lines: string };
}> = [
  {
    name: "tetap tanpa BPJS",
    profile: {},
    inputs: {},
    expected: { gross: 3_000_000, deductions: 0, net: 3_000_000, payable: 3_000_000, employerCost: 0, lines: "BASIC:3000000" },
  },
  {
    name: "tetap BPJS Kesehatan, keluarga, jabatan",
    profile: {
      spouseCount: 1,
      childCount: 4,
      registeredDependants: 6,
      functionalPositionRef: "func-guru",
      structuralPositionRef: "pos-ga",
      annualPerformanceRate: 1,
      monthlyPerformanceRate: 0.9,
      bpjs: { segment: "PPU_YAYASAN", activeFrom: "2020-01-01", extraFamilyMembersOverride: null },
    },
    inputs: { overtimeHours: 3, arrears: 125_000 },
    expected: {
      gross: 4_811_724,
      deductions: 308_980,
      net: 4_502_744,
      payable: 4_502_744,
      employerCost: 0,
      lines:
        "BASIC:3000000 PERF:144000 SPOUSE:150000 CHILD:240000 FUNC:280000 POS:600000 OVERTIME:52024 BPJS_KES_ALLOW:220700 ARREARS:125000 BPJS_KES:220700 BPJS_KES_EXTRA:88280",
    },
  },
  {
    name: "masa kerja awal 80%",
    profile: {
      serviceStartDate: "2026-08-01",
      bpjs: { segment: "PPU_YAYASAN", activeFrom: "2026-08-01", extraFamilyMembersOverride: null },
    },
    inputs: { loanDeduction: 100_000, loanOutstanding: 500_000 },
    expected: {
      gross: 2_183_932,
      deductions: 243_932,
      net: 1_940_000,
      payable: 1_552_000,
      employerCost: 0,
      lines: "BASIC:2000000 PERF:40000 BPJS_KES_ALLOW:143932 LOAN:100000 BPJS_KES:143932",
    },
  },
  {
    name: "prorata dan penggantian biaya",
    profile: { serviceEndDate: "2026-09-15", unitRef: "unit-taman", teachingHoursPerWeek: 20 },
    inputs: { prorationFactor: 0.5, reimbursement: 75_000, adjustment: -20_000 },
    expected: {
      gross: 1_575_000,
      deductions: 180_000,
      net: 1_395_000,
      payable: 735_000,
      employerCost: 0,
      lines: "BASIC:1500000 TEACH_OVER:0 REIMBURSE:75000 TEACH_SHORT:160000 ADJUST_DEDUCT:20000",
    },
  },
  {
    name: "half day, kualifikasi khusus",
    profile: { education: "SLTA", workPattern: "HALF_DAY", specialQualificationTarget: 2_500_000 },
    inputs: { childEducationDeduction: 150_000 },
    expected: {
      gross: 2_500_000,
      deductions: 150_000,
      net: 2_350_000,
      payable: 2_350_000,
      employerCost: 0,
      lines: "BASIC:1500000 SPECIAL_QUAL:1000000 CHILD_EDU:150000",
    },
  },
  {
    name: "honorer",
    profile: { category: "HONORARIUM", education: null },
    inputs: { contractAttendanceDays: 18, contractTeachingHours: 40, otherIncome: 50_000 },
    expected: {
      gross: 936_000,
      deductions: 0,
      net: 936_000,
      payable: 936_000,
      employerCost: 0,
      lines: "TRANSPORT:270000 TEACH_FEE:616000 OTHER_INCOME:50000",
    },
  },
];

const figures = (result: EmployeePayrollResult) => ({
  gross: result.gross,
  deductions: result.deductions,
  net: result.net,
  payable: result.payable,
  employerCost: result.employerCost,
  lines: result.lines.map((line) => `${line.code}:${line.amount}`).join(" "),
});

describe("PAY-006 regression: no BPJS Ketenagakerjaan, no change", () => {
  for (const sample of REGRESSION) {
    it(`${sample.name}: same figures as before PAY-006 without a policy`, () => {
      const result = run(BASE_POLICY, sample.profile, sample.inputs);
      expect(figures(result)).toEqual(sample.expected);
      expect(result.blockers).toEqual([]);
    });

    it(`${sample.name}: same figures with the policy on but no participation`, () => {
      expect(figures(run(WITH_TK, sample.profile, sample.inputs))).toEqual(sample.expected);
      expect(figures(run({ ...BASE_POLICY, bpjsKetenagakerjaan: null }, sample.profile, sample.inputs))).toEqual(
        sample.expected,
      );
      // Participation that starts after the pay date is not participation yet.
      expect(
        figures(
          run(WITH_TK, { ...sample.profile, bpjsTk: { activeFrom: "2026-10-01", pensionActive: true } }, sample.inputs),
        ),
      ).toEqual(sample.expected);
    });
  }

  it("leaves an honorarium worker untouched even when marked a participant (DRAFT B3)", () => {
    const honorer = REGRESSION.find((sample) => sample.name === "honorer")!;
    expect(figures(run(WITH_TK, { ...honorer.profile, ...PARTICIPANT }, honorer.inputs))).toEqual(honorer.expected);
  });

  it("returns the very result object shape: no extra key on the result of a non-participant", () => {
    const without = run(BASE_POLICY);
    const withPolicy = run(WITH_TK);
    expect(withPolicy).toEqual(without);
  });
});

describe("PAY-006 contributions", () => {
  it("levies the six lines on basic salary plus fixed allowances", () => {
    const result = run(WITH_TK, PARTICIPANT);
    // Wage Rp3.000.000 (S1, MKG 10, no allowance); JP under the cap.
    expect(amountOf(result, "BPJS_TK_JHT_EE")).toBe(60_000);
    expect(amountOf(result, "BPJS_TK_JP_EE")).toBe(30_000);
    expect(amountOf(result, "BPJS_TK_JHT_ER")).toBe(111_000);
    expect(amountOf(result, "BPJS_TK_JKK")).toBe(7_200);
    expect(amountOf(result, "BPJS_TK_JKM")).toBe(9_000);
    expect(amountOf(result, "BPJS_TK_JP_ER")).toBe(60_000);
    expect(result.gross).toBe(3_000_000);
    expect(result.deductions).toBe(90_000);
    expect(result.net).toBe(2_910_000);
    expect(result.payable).toBe(2_910_000);
    expect(result.employerCost).toBe(187_200);
    expect(result.blockers).toEqual([]);
  });

  it("counts fixed allowances but not overtime or arrears in the wage", () => {
    const result = run(
      WITH_TK,
      { ...PARTICIPANT, spouseCount: 1, functionalPositionRef: "func-guru" },
      { overtimeHours: 4, arrears: 500_000 },
    );
    // 3.000.000 + spouse 150.000 + functional 400.000 = 3.550.000.
    expect(amountOf(result, "BPJS_TK_JHT_EE")).toBe(71_000);
    expect(amountOf(result, "BPJS_TK_JKM")).toBe(10_650);
  });

  it("caps the JP wage and leaves JHT, JKK and JKM uncapped", () => {
    const result = run(WITH_TK, { ...PARTICIPANT, serviceStartDate: "2000-01-01" });
    // MKG 26: wage 4.600.000, above the synthetic cap of 4.000.000.
    expect(amountOf(result, "BPJS_TK_JHT_EE")).toBe(92_000);
    expect(amountOf(result, "BPJS_TK_JP_EE")).toBe(40_000);
    expect(amountOf(result, "BPJS_TK_JP_ER")).toBe(80_000);
    expect(amountOf(result, "BPJS_TK_JKK")).toBe(11_040);
  });

  it("raises a wage below the policy floor to the floor", () => {
    const result = run({ ...BASE_POLICY, bpjsKetenagakerjaan: { ...TK_POLICY, wageFloor: 3_500_000 } }, PARTICIPANT);
    expect(amountOf(result, "BPJS_TK_JHT_EE")).toBe(70_000);
  });

  it("leaves JP out when pension is off, and keeps JHT, JKK and JKM", () => {
    const result = run(WITH_TK, { bpjsTk: { activeFrom: "2020-01-01", pensionActive: false } });
    expect(amountOf(result, "BPJS_TK_JP_EE")).toBe(0);
    expect(amountOf(result, "BPJS_TK_JP_ER")).toBe(0);
    expect(result.lines.some((line) => line.code === "BPJS_TK_JP_EE" || line.code === "BPJS_TK_JP_ER")).toBe(false);
    expect(amountOf(result, "BPJS_TK_JHT_EE")).toBe(60_000);
  });

  it("follows the JKK rate of the risk class the policy holds", () => {
    const result = run(
      { ...BASE_POLICY, bpjsKetenagakerjaan: { ...TK_POLICY, jkk: { riskClass: "SEDANG", rate: 0.0089 } } },
      PARTICIPANT,
    );
    expect(amountOf(result, "BPJS_TK_JKK")).toBe(26_700);
  });

  it("rounds each line half away from zero", () => {
    const lines = bpjsTkLines(1_234_567, TK_POLICY, true);
    // 1.234.567 × 0.0024 = 2.962,96 → 2.963; × 0.003 = 3.703,70 → 3.704; × 0.02 = 24.691,34 → 24.691.
    expect(lines.find((line) => line.code === "BPJS_TK_JKK")?.amount).toBe(2_963);
    expect(lines.find((line) => line.code === "BPJS_TK_JKM")?.amount).toBe(3_704);
    expect(lines.find((line) => line.code === "BPJS_TK_JHT_EE")?.amount).toBe(24_691);
  });

  it("takes the employee share in full outside the early-service factor (DRAFT B4)", () => {
    const result = run(WITH_TK, { serviceStartDate: "2026-08-01", bpjsTk: { activeFrom: "2026-08-01", pensionActive: true } });
    // Wage 2.000.000 + PERF 40.000 = 2.040.000; employee share 40.800 + 20.400 = 61.200.
    expect(result.payFactor).toBe(0.8);
    expect(result.net).toBe(2_040_000 - 61_200);
    // ROUNDUP((net + share) × 0.8) − share = 1.632.000 − 61.200.
    expect(result.payable).toBe(1_570_800);
  });

  it("takes the employee share in full outside proration too, with a reimbursement beside it", () => {
    const result = run(
      WITH_TK,
      { ...PARTICIPANT, serviceEndDate: "2026-09-15" },
      { prorationFactor: 0.5, reimbursement: 75_000 },
    );
    // Wage 3.000.000; share 90.000; net 3.075.000 − 90.000 = 2.985.000.
    // ROUNDUP((2.985.000 − 75.000 + 90.000) × 0.5) + 75.000 − 90.000 = 1.485.000.
    expect(result.payable).toBe(1_485_000);
  });
});

describe("PAY-006 policy", () => {
  const payload = {
    source: "PP 44/2015, PP 45/2015, PP 46/2015 (uji)",
    jht: { employerRate: 0.037, employeeRate: 0.02 },
    jkk: { riskClass: "SANGAT_RENDAH", rate: 0.0024 },
    jkm: { rate: 0.003 },
    jp: { employerRate: 0.02, employeeRate: 0.01, wageCap: 4_000_000 },
    wageFloor: null,
  };

  it("reads a full payload into the engine policy", () => {
    expect(parseBpjsKetenagakerjaanPolicy(payload)).toEqual({ ok: true, policy: TK_POLICY });
    expect(validatePolicyPayload("BPJS_KETENAGAKERJAAN", payload)).toEqual({ ok: true });
  });

  it("reads a switched-off version as no policy, with nothing else required", () => {
    expect(parseBpjsKetenagakerjaanPolicy({ source: "dimatikan", enabled: false })).toEqual({ ok: true, policy: null });
  });

  it("refuses a switched-on version missing a programme, a risk class outside PP 44/2015, or a rate above 20%", () => {
    const withoutJp: Record<string, unknown> = { ...payload };
    delete withoutJp.jp;
    expect(validatePolicyPayload("BPJS_KETENAGAKERJAAN", withoutJp).ok).toBe(false);
    expect(validatePolicyPayload("BPJS_KETENAGAKERJAAN", { ...payload, jkk: { riskClass: "X", rate: 0.0024 } }).ok).toBe(false);
    expect(validatePolicyPayload("BPJS_KETENAGAKERJAAN", { ...payload, jkm: { rate: 0.3 } }).ok).toBe(false);
  });

  it("refuses a misspelt key instead of reading it as absent", () => {
    expect(validatePolicyPayload("BPJS_KETENAGAKERJAAN", { ...payload, wagefloor: 3_000_000 }).ok).toBe(false);
    expect(
      validatePolicyPayload("BPJS_KETENAGAKERJAAN", { ...payload, jp: { ...payload.jp, wage_cap: 1 } }).ok,
    ).toBe(false);
  });

  const statutory = [
    { id: "v-scale", policyKey: "SALARY_SCALE", payload: { scale: { S1: [2_000_000] } } },
    { id: "v-mult", policyKey: "BASIC_MULTIPLIER", payload: { units: {}, knownUnitRefs: [], workPatterns: {} } },
    {
      id: "v-teach",
      policyKey: "TEACHING_HOURS",
      payload: { monthlyHourLimit: 96, overRatePerHour: 10_000, shortRatePerHour: 10_000, weeksPerMonth: 4 },
    },
    {
      id: "v-perf",
      policyKey: "PERFORMANCE",
      payload: {
        defaultBase: 100_000,
        baseByPosition: {},
        annualShare: 0.6,
        monthlyShare: 0.4,
        unratedBelowOneYear: { annualRate: 0, monthlyRate: 0 },
      },
    },
    { id: "v-family", policyKey: "FAMILY", payload: { spouseRate: 0.05, childRate: 0.02 } },
    {
      id: "v-func",
      policyKey: "FUNCTIONAL_ALLOWANCE",
      payload: { byPosition: {}, concurrentStructuralFactor: 0.7, excludedUnits: [], positionsWithoutAllowance: [] },
    },
    {
      id: "v-pos",
      policyKey: "POSITIONAL_ALLOWANCE",
      payload: { byPosition: {}, unitMultipliers: {}, positionsWithoutAllowance: [] },
    },
    { id: "v-ot", policyKey: "OVERTIME", payload: { monthlyHourDivisor: 173 } },
    {
      id: "v-kes",
      policyKey: "BPJS_KESEHATAN",
      payload: {
        contributionRate: 0.05,
        extraFamilyRate: 0.01,
        floor: 2_000_000,
        ceiling: 12_000_000,
        coveredChildren: 3,
        fixedAllowanceComponents: ["BASIC"],
      },
    },
    { id: "v-contract", policyKey: "CONTRACT_RATES", payload: { transportPerAttendance: 15_000, teachingFeePerHour: 15_400 } },
    { id: "v-early", policyKey: "EARLY_SERVICE", payload: { months: 2, netRate: 0.8 } },
  ];

  it("is optional: without a version the policy and its version ids are exactly as before", () => {
    const resolved = resolvePolicy(statutory);
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect("bpjsKetenagakerjaan" in resolved.policy).toBe(false);
    expect(resolved.versionIds).toEqual(statutory.map((row) => row.id));
  });

  it("adds the version id and the policy when switched on, and nothing when switched off", () => {
    const on = resolvePolicy([...statutory, { id: "v-tk", policyKey: "BPJS_KETENAGAKERJAAN", payload }]);
    expect(on.ok && on.policy.bpjsKetenagakerjaan).toEqual(TK_POLICY);
    expect(on.ok && on.versionIds.includes("v-tk")).toBe(true);
    const off = resolvePolicy([
      ...statutory,
      { id: "v-tk-off", policyKey: "BPJS_KETENAGAKERJAAN", payload: { source: "dimatikan", enabled: false } },
    ]);
    expect(off.ok && "bpjsKetenagakerjaan" in off.policy).toBe(false);
    expect(off.ok && off.versionIds.includes("v-tk-off")).toBe(false);
  });

  it("fails closed on an unreadable version rather than dropping the contributions", () => {
    const resolved = resolvePolicy([
      ...statutory,
      { id: "v-tk", policyKey: "BPJS_KETENAGAKERJAAN", payload: { source: "rusak", enabled: true } },
    ]);
    expect(resolved.ok).toBe(false);
    expect(!resolved.ok && resolved.problems[0]).toMatchObject({ policyKey: "BPJS_KETENAGAKERJAAN", code: "INVALID" });
  });
});

describe("PAY-006 PPh21", () => {
  const participant = run(WITH_TK, PARTICIPANT);
  const source = {
    employmentId: "employment-1",
    employeeId: "employee-1",
    employeeNumber: "UJI-1",
    fullName: "Pegawai Uji",
    ptkpStatus: "TK/0",
    excluded: false,
    exclusionReason: null,
    payFactor: participant.payFactor,
    blockerCount: 0,
    serviceEndDate: null,
    hasContinuingEmployment: false,
    termCategory: "TETAP",
    earnings: participant.lines.filter((line) => line.category === "EARNING"),
    deductions: participant.lines.filter((line) => line.category === "DEDUCTION"),
    employerCosts: participant.lines.filter((line) => line.category === "EMPLOYER_COST"),
  };

  it("adds JKK and JKM, not the yayasan's JHT and JP, to the taxable gross (B6)", () => {
    expect(employerRiskPremium(source)).toBe(16_200);
    expect(reportableGross(source)).toBe(3_016_200);
    // The employee's own JHT and JP do not reduce the monthly TER gross.
    expect(reportableGross({ ...source, employerCosts: [] })).toBe(3_000_000);
  });

  it("names the premium on the monthly report", () => {
    const report = buildPph21Report({
      period: { periodMonth: "2026-09-01", periodStart: "2026-09-01", periodEnd: "2026-09-30" },
      policy: {
        source: "uji",
        objectCode: "21-100-01",
        ptkpCategory: { "TK/0": "A" },
        categories: {
          A: [{ upTo: 3_000_000, rate: 0 }, { upTo: null, rate: 0.01 }],
          B: [{ upTo: null, rate: 0.01 }],
          C: [{ upTo: null, rate: 0.01 }],
        },
      },
      rows: [source],
    });
    // 3.016.200 is above the synthetic 0% layer: the premium moves the layer, as the law intends.
    expect(report.rows[0]).toMatchObject({ gross: 3_016_200, rate: 0.01, tax: 30_162, employerRiskPremium: 16_200 });
    expect(report.totals.employerRiskPremium).toBe(16_200);
  });

  it("puts JKK and JKM on 1721-A1 line 5 and keeps the lines summing to the gross", () => {
    const lines = a1LinesOf(source);
    expect(lines.insurancePremium).toBe(16_200);
    expect(Object.values(lines).reduce((total, value) => total + value, 0)).toBe(reportableGross(source));
  });

  it("deducts the employee's JHT and JP in the annual calculation, whole, even when the policy lists none (B7)", () => {
    expect(pensionContributionOf(source.deductions, [])).toBe(90_000);
    // Outside the pay factor: the engine took them in full.
    expect(pensionContributionOf(source.deductions, [], 0.8)).toBe(90_000);
    // Listing them as well does not count them twice.
    expect(pensionContributionOf(source.deductions, ["BPJS_TK_JHT_EE", "BPJS_TK_JP_EE"], 0.8)).toBe(90_000);
    // Another configured component is still scaled as before.
    expect(pensionContributionOf([{ code: "DPLK", amount: 100_000 }], ["DPLK"], 0.8)).toBe(80_000);
  });
});

describe("PAY-006 slip and reports", () => {
  const participant = run(WITH_TK, PARTICIPANT);
  const layoutLines = participant.lines.map((line) => ({ ...line, componentCode: line.code }));

  it("lists the employee's JHT and JP as deductions on both layouts", () => {
    for (const employerBlock of [false, true]) {
      const shown = presentPayslip(participant, layoutLines, { employerBlock });
      expect(shown.deductions.map((line) => line.componentCode)).toEqual(["BPJS_TK_JHT_EE", "BPJS_TK_JP_EE"]);
      expect(shown.deductionTotal).toBe(90_000n);
    }
  });

  it("shows the yayasan's share in the block only on the block layout (B8)", () => {
    expect(presentPayslip(participant, layoutLines, { employerBlock: true }).employerBpjsTk).toBe(187_200n);
    expect(presentPayslip(participant, layoutLines, { employerBlock: false }).employerBpjsTk).toBe(0n);
  });

  it("keeps the income letter readable with the new block line", () => {
    expect(EMPLOYER_OTHER_LABELS).toContain("iuran bpjs ketenagakerjaan ditanggung yayasan");
    expect(
      findEmployerBorne([
        { label: "Iuran BPJS Kesehatan", value: "Rp150.000", section: "employer" },
        { label: "Iuran BPJS Ketenagakerjaan ditanggung yayasan", value: "Rp187.200", section: "employer" },
      ]),
    ).toBe(15_000_000n);
  });

  it("adds the yayasan's BPJS Ketenagakerjaan to the employer cost summary", () => {
    expect(
      employerCostSummary([
        { componentCode: "BPJS_KES_ALLOW", amount: "150000" },
        { componentCode: "BPJS_TK_JHT_ER", amount: "111000" },
        { componentCode: "BPJS_TK_JKK", amount: "7200" },
        { componentCode: "BPJS_TK_JKM", amount: "9000" },
        { componentCode: "BPJS_TK_JP_ER", amount: "60000" },
        { componentCode: "PPH21_EMPLOYER", amount: "25000" },
      ]),
    ).toEqual({ bpjsKesehatan: "150000", bpjsKetenagakerjaan: "187200", pph21: "25000", total: "362200" });
  });
});
