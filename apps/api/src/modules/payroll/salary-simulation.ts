/**
 * PAY-007: what a salary-scale change or a percentage raise would cost, per employee and per
 * unit, before anyone changes a policy.
 *
 * It runs the PAY-003 engine twice on the population and profiles PAY-005 reads for a pay date:
 * once with the policy in force, once with that policy's salary scale changed by the scenario.
 * Everything else — multipliers, allowances, BPJS, the special-qualification top-up — follows
 * from the engine, so the simulation shows the knock-on effects the calculation would produce.
 * Nothing is written: no policy version, no period, no result.
 *
 * Specification: docs/domain/payroll-salary-simulation.md (PAY-007)
 */

import { quoteCsvCell } from "../../lib/csv.js";
import {
  calculateEmployeePayroll,
  EMPTY_PERIOD_INPUTS,
  yearsOfService,
  type EducationLevel,
  type EmployeePayrollResult,
  type EmploymentCategory,
  type PayrollPolicy,
  type Rupiah,
} from "./engine.js";
import type { ReadinessInput } from "./readiness.js";
import { asText, UTF8_BOM } from "./reports.js";

export const SIMULATION_EDUCATION_LEVELS = ["SD", "SMP", "SLTA", "D1_D2", "D3_D4", "S1", "S2_S3"] as const;

/** DRAFT S-3: a scenario between a 50% cut and a doubling; anything wider is a typo. */
export const SIMULATION_PERCENT_RANGE = { min: -50, max: 100 } as const;

export type SalarySimulationScenario =
  /** Every cell of the scale, or only the rows of the listed education levels, by this percent. */
  | { kind: "PERCENT"; percent: number; educations?: readonly EducationLevel[] | undefined }
  /** New rows for the listed education levels; rows not listed stay as they are. */
  | { kind: "SCALE"; scale: Partial<Record<EducationLevel, readonly number[]>> };

export type SimulationFigures = {
  basic: Rupiah;
  gross: Rupiah;
  /** Employee deductions the engine makes (BPJS shares, loans are not simulated). */
  deductions: Rupiah;
  /** What the employee would receive before PPh21, after the pay factor. */
  payable: Rupiah;
  /** Employer-paid contributions on top of gross (BPJS Ketenagakerjaan), before PPh21. */
  employerCost: Rupiah;
  /** gross + employerCost: what the month costs the yayasan before PPh21. */
  totalCost: Rupiah;
};

export type SalarySimulationRow = {
  employmentId: string;
  employeeId: string;
  employeeNumber: string;
  fullName: string;
  unitId: string | null;
  unitName: string | null;
  category: EmploymentCategory;
  education: EducationLevel | null;
  /** Masa kerja golongan on the pay date: the column of the scale the employee is paid from. */
  mkg: number;
  current: SimulationFigures;
  simulated: SimulationFigures;
  difference: SimulationFigures;
  /**
   * Engine findings that leave the figures complete (NOTE_CODES), today or under the scenario.
   * SPECIAL_QUALIFICATION_NEGATIVE matters most: the raise passes the person's special-qualification
   * target, so the real calculation would wait for a salary adjustment.
   */
  notes: string[];
};

export type SalarySimulationExcluded = {
  employmentId: string;
  employeeId: string;
  employeeNumber: string;
  fullName: string;
  unitId: string | null;
  unitName: string | null;
  /**
   * NOT_IN_PAYROLL: the calculation would not pay this employment (no profile in force, no
   * payroll term). BLOCKED: the engine refuses it, today or under the scenario.
   */
  reason: "NOT_IN_PAYROLL" | "BLOCKED";
  blockedIn: "CURRENT" | "SIMULATED" | "BOTH" | null;
  codes: string[];
};

export type SalarySimulationTotals = {
  employeeCount: number;
  /** Employees whose total cost changes. */
  affectedCount: number;
  current: SimulationFigures;
  simulated: SimulationFigures;
  difference: SimulationFigures;
  /** difference.totalCost / current.totalCost, or null when there is no current cost. */
  totalCostChange: number | null;
};

export type SalarySimulationUnit = SalarySimulationTotals & {
  unitId: string | null;
  unitName: string | null;
};

export type SalarySimulationReport = {
  period: { periodStart: string; periodEnd: string; payDate: string };
  scenario: SalarySimulationScenario;
  totals: SalarySimulationTotals;
  units: SalarySimulationUnit[];
  rows: SalarySimulationRow[];
  excluded: SalarySimulationExcluded[];
};

/** The policy with the scenario's scale; every other figure of the policy is untouched. */
export function applySalaryScenario(policy: PayrollPolicy, scenario: SalarySimulationScenario): PayrollPolicy {
  if (scenario.kind === "SCALE") {
    return { ...policy, salaryScale: { ...policy.salaryScale, ...scenario.scale } };
  }
  const factor = 1 + scenario.percent / 100;
  const only = scenario.educations && scenario.educations.length > 0 ? new Set(scenario.educations) : null;
  const salaryScale: Partial<Record<EducationLevel, readonly number[]>> = {};
  for (const [education, row] of Object.entries(policy.salaryScale) as [EducationLevel, readonly number[]][]) {
    // Not rounded: the legacy scale is not whole rupiah either, and BASIC rounds up only after the
    // unit and work-pattern multipliers (policy.ts SALARY_SCALE), exactly as the engine does.
    salaryScale[education] = only && !only.has(education) ? row : row.map((cell) => cell * factor);
  }
  return { ...policy, salaryScale };
}

/**
 * Engine findings raised after every figure is computed, about paying rather than about the
 * amount: an account still to record, a period input still to set. They do not make the standing
 * salary unknown, so the employee stays in the simulation with the finding noted (DRAFT S-4).
 */
export const NOTE_CODES: ReadonlySet<string> = new Set([
  "BANK_ACCOUNT_MISSING",
  "LEAVING_WITHOUT_PRORATION",
  "SPECIAL_QUALIFICATION_NEGATIVE",
  "LOAN_EXCEEDS_BALANCE",
]);

const ZERO: SimulationFigures = { basic: 0, gross: 0, deductions: 0, payable: 0, employerCost: 0, totalCost: 0 };
const FIGURE_KEYS = Object.keys(ZERO) as (keyof SimulationFigures)[];

function figuresOf(result: EmployeePayrollResult): SimulationFigures {
  const basic = result.lines.filter((line) => line.code === "BASIC").reduce((sum, line) => sum + line.amount, 0);
  return {
    basic,
    gross: result.gross,
    deductions: result.deductions,
    payable: result.payable,
    employerCost: result.employerCost,
    totalCost: result.gross + result.employerCost,
  };
}

function combine(left: SimulationFigures, right: SimulationFigures, sign: 1 | -1): SimulationFigures {
  const out = { ...ZERO };
  for (const key of FIGURE_KEYS) out[key] = left[key] + sign * right[key];
  return out;
}

function totalsOf(rows: readonly SalarySimulationRow[]): SalarySimulationTotals {
  let current = { ...ZERO };
  let simulated = { ...ZERO };
  for (const row of rows) {
    current = combine(current, row.current, 1);
    simulated = combine(simulated, row.simulated, 1);
  }
  const difference = combine(simulated, current, -1);
  return {
    employeeCount: rows.length,
    affectedCount: rows.filter((row) => row.difference.totalCost !== 0).length,
    current,
    simulated,
    difference,
    totalCostChange: current.totalCost === 0 ? null : difference.totalCost / current.totalCost,
  };
}

/**
 * The whole simulation for one pay date. `input` is what PAY-005 loads for the same pay date
 * (readiness-store.ts loadReadinessInput), so the population and profiles are the calculation's.
 * Period inputs are empty: overtime, loans, adjustments and other one-month figures are not part
 * of a standing salary (DRAFT S-1).
 */
export function simulateSalaryChange(
  input: Pick<ReadinessInput, "period" | "employments">,
  policy: PayrollPolicy,
  scenario: SalarySimulationScenario,
): SalarySimulationReport {
  const { periodStart, periodEnd, payDate } = input.period;
  const simulatedPolicy = applySalaryScenario(policy, scenario);
  const rows: SalarySimulationRow[] = [];
  const excluded: SalarySimulationExcluded[] = [];

  for (const facts of input.employments) {
    const who = {
      employmentId: facts.employmentId,
      employeeId: facts.employeeId,
      employeeNumber: facts.employeeNumber,
      fullName: facts.fullName,
      unitId: facts.unitId,
      unitName: facts.unitName,
    };
    const profile = facts.engineProfile;
    // The calculation leaves out an employment whose end is not known (calculation.ts
    // SERVICE_END_UNRESOLVED); the simulation does not guess a figure for it either.
    if (!profile || facts.endBasis === "UNKNOWN") {
      excluded.push({
        ...who,
        reason: profile ? "BLOCKED" : "NOT_IN_PAYROLL",
        blockedIn: profile ? "BOTH" : null,
        codes: profile ? ["SERVICE_END_UNRESOLVED"] : [],
      });
      continue;
    }
    const run = (activePolicy: PayrollPolicy) => calculateEmployeePayroll({
      profile,
      inputs: { ...EMPTY_PERIOD_INPUTS },
      payDate,
      periodStart,
      periodEnd,
      policy: activePolicy,
    });
    const current = run(policy);
    const simulated = run(simulatedPolicy);
    const stopping = (result: EmployeePayrollResult) => result.blockers.filter((blocker) => !NOTE_CODES.has(blocker.code));
    const currentStops = stopping(current);
    const simulatedStops = stopping(simulated);
    if (currentStops.length > 0 || simulatedStops.length > 0) {
      const codes = [...new Set([...currentStops, ...simulatedStops].map((blocker) => blocker.code))].sort();
      excluded.push({
        ...who,
        reason: "BLOCKED",
        blockedIn: currentStops.length > 0 && simulatedStops.length > 0
          ? "BOTH"
          : currentStops.length > 0 ? "CURRENT" : "SIMULATED",
        codes,
      });
      continue;
    }
    const notes = [...new Set([...current.blockers, ...simulated.blockers].map((blocker) => blocker.code))].sort();
    const currentFigures = figuresOf(current);
    const simulatedFigures = figuresOf(simulated);
    rows.push({
      ...who,
      category: profile.category,
      education: profile.education,
      mkg: yearsOfService(profile.serviceStartDate, payDate),
      current: currentFigures,
      simulated: simulatedFigures,
      difference: combine(simulatedFigures, currentFigures, -1),
      notes,
    });
  }

  const byUnit = new Map<string, SalarySimulationRow[]>();
  for (const row of rows) {
    const key = row.unitId ?? "";
    byUnit.set(key, [...(byUnit.get(key) ?? []), row]);
  }
  const units: SalarySimulationUnit[] = [...byUnit.values()]
    .map((unitRows) => ({ unitId: unitRows[0]!.unitId, unitName: unitRows[0]!.unitName, ...totalsOf(unitRows) }))
    .sort((left, right) => (left.unitName ?? "￿").localeCompare(right.unitName ?? "￿", "id"));

  const order = (left: { unitName: string | null; employeeNumber: string }, right: typeof left) =>
    (left.unitName ?? "￿").localeCompare(right.unitName ?? "￿", "id")
    || left.employeeNumber.localeCompare(right.employeeNumber, "id");

  return {
    period: { periodStart, periodEnd, payDate },
    scenario,
    totals: totalsOf(rows),
    units,
    rows: rows.sort(order),
    excluded: excluded.sort(order),
  };
}

export const SIMULATION_CATEGORY_LABELS: Record<EmploymentCategory, string> = {
  PERMANENT: "Tetap",
  PROBATION: "Masa percobaan",
  SALARIED_CONTRACT: "Kontrak bergaji",
  HONORARIUM: "Honorer",
};

const NOTE_LABELS: Record<string, string> = {
  BANK_ACCOUNT_MISSING: "Rekening belum terisi",
  LEAVING_WITHOUT_PRORATION: "Berhenti di tengah periode",
  SPECIAL_QUALIFICATION_NEGATIVE: "Melewati target kualifikasi khusus",
  LOAN_EXCEEDS_BALANCE: "Kasbon melebihi sisa",
};

export function simulationNoteLabel(code: string): string {
  return NOTE_LABELS[code] ?? code;
}

const EXCLUSION_LABELS: Record<SalarySimulationExcluded["reason"], string> = {
  NOT_IN_PAYROLL: "Tidak masuk penggajian",
  BLOCKED: "Data payroll belum lengkap",
};

/** Per employee: one row each, then the employees left out with the reason. */
export function simulationEmployeesCsvRows(report: SalarySimulationReport): string[][] {
  const header = [
    "NIP", "Nama", "Unit", "Kategori", "Pendidikan", "MKG",
    "Gaji pokok sekarang", "Gaji pokok simulasi", "Selisih gaji pokok",
    "Bruto sekarang", "Bruto simulasi", "Selisih bruto",
    "Diterima sebelum PPh21 sekarang", "Diterima sebelum PPh21 simulasi", "Selisih diterima",
    "Biaya yayasan sekarang", "Biaya yayasan simulasi", "Selisih biaya yayasan",
    "Keterangan",
  ];
  const figures = (row: SalarySimulationRow, key: keyof SimulationFigures) =>
    [row.current[key], row.simulated[key], row.difference[key]].map(String);
  const body = report.rows.map((row) => [
    row.employeeNumber, row.fullName, row.unitName ?? "", SIMULATION_CATEGORY_LABELS[row.category],
    row.education ?? "", String(row.mkg),
    ...figures(row, "basic"), ...figures(row, "gross"), ...figures(row, "payable"), ...figures(row, "totalCost"),
    row.notes.map(simulationNoteLabel).join("; "),
  ]);
  const left = report.excluded.map((item) => [
    item.employeeNumber, item.fullName, item.unitName ?? "", "", "", "",
    ...Array.from({ length: 12 }, () => ""),
    `${EXCLUSION_LABELS[item.reason]}${item.codes.length > 0 ? `: ${item.codes.join(", ")}` : ""}`,
  ]);
  return [header, ...body, ...left];
}

/** Per unit, then one total row. */
export function simulationUnitsCsvRows(report: SalarySimulationReport): string[][] {
  const header = [
    "Unit", "Pegawai", "Pegawai terdampak",
    "Gaji pokok sekarang", "Gaji pokok simulasi", "Selisih gaji pokok",
    "Bruto sekarang", "Bruto simulasi", "Selisih bruto",
    "Biaya yayasan sekarang", "Biaya yayasan simulasi", "Selisih biaya yayasan", "Perubahan biaya (%)",
  ];
  const line = (name: string, totals: SalarySimulationTotals) => [
    name, String(totals.employeeCount), String(totals.affectedCount),
    ...(["basic", "gross", "totalCost"] as const).flatMap((key) =>
      [totals.current[key], totals.simulated[key], totals.difference[key]].map(String)),
    totals.totalCostChange === null ? "" : (Math.round(totals.totalCostChange * 10_000) / 100).toFixed(2),
  ];
  return [
    header,
    ...report.units.map((unit) => line(unit.unitName ?? "Tanpa unit", unit)),
    line("Total", report.totals),
  ];
}

/** RFC 4180 with a byte order mark, like the other payroll exports (readiness-store.ts). */
export function simulationToCsv(rows: readonly string[][], identifierColumn: number | null): string {
  // A NIP is an identifier: a spreadsheet would drop its leading zeros (reports.ts asText).
  const lines = rows.map((cells, index) =>
    cells.map((cell, column) => quoteCsvCell(index > 0 && column === identifierColumn ? asText(cell) : cell)).join(","));
  return `${UTF8_BOM}${lines.join("\r\n")}\r\n`;
}

/** What the audit keeps about a scenario: its shape, never an amount of anyone's pay. */
export function simulationAuditPayload(report: SalarySimulationReport): Record<string, unknown> {
  const { scenario } = report;
  return {
    pay_date: report.period.payDate,
    scenario_kind: scenario.kind,
    ...(scenario.kind === "PERCENT"
      ? { percent: scenario.percent, educations: scenario.educations ?? null }
      : { educations: Object.keys(scenario.scale).sort() }),
    row_count: report.rows.length,
    excluded_count: report.excluded.length,
  };
}
