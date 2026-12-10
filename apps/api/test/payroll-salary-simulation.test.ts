// PAY-007: salary-increase simulation. Synthetic people and figures only; no database.
import { describe, expect, it } from "vitest";

import type { CompensationProfile, PayrollPolicy } from "../src/modules/payroll/engine.js";
import type { ReadinessEmploymentFacts } from "../src/modules/payroll/readiness.js";
import {
  applySalaryScenario,
  simulateSalaryChange,
  simulationAuditPayload,
  simulationEmployeesCsvRows,
  simulationToCsv,
  simulationUnitsCsvRows,
} from "../src/modules/payroll/salary-simulation.js";

const PERIOD = { periodStart: "2027-01-01", periodEnd: "2027-01-31", payDate: "2027-01-25" };

const POLICY: PayrollPolicy = {
  salaryScale: { S1: [2_000_000, 2_100_000, 2_200_000, 2_300_000], SLTA: [1_500_000, 1_550_000, 1_600_000, 1_650_000] },
  unitBasicMultipliers: { "unit-tahfizh": 0.5 },
  knownUnitRefs: ["unit-sd", "unit-tahfizh"],
  workPatternBasicMultipliers: {},
  teaching: { monthlyHourLimit: 100, overRatePerHour: 0, shortRatePerHour: 0, weeksPerMonth: 4 },
  performance: { defaultBase: 0, baseByPosition: {}, annualShare: 0, monthlyShare: 0, unratedBelowOneYear: { annualRate: 0, monthlyRate: 0 } },
  family: { spouseRate: 0, childRate: 0 },
  functionalAllowance: { byPosition: {}, concurrentStructuralFactor: 0, excludedUnits: [], positionsWithoutAllowance: [] },
  positionalAllowance: { byPosition: {}, unitMultipliers: {}, positionsWithoutAllowance: [] },
  overtime: { monthlyHourDivisor: 173 },
  bpjsKesehatan: { contributionRate: 0, extraFamilyRate: 0, floor: 0, ceiling: 0, coveredChildren: 3, fixedAllowanceComponents: [] },
  contract: { transportPerAttendance: 20_000, teachingFeePerHour: 0 },
  earlyService: { months: 0, netRate: 1 },
};

function profile(employmentId: string, overrides: Partial<CompensationProfile> = {}): CompensationProfile {
  return {
    employmentId, category: "PERMANENT", education: "S1", serviceStartDate: "2024-07-01", serviceEndDate: null,
    spouseCount: 0, childCount: 0, registeredDependants: 0, workPattern: null, unitRef: "unit-sd",
    teachingHoursPerWeek: null, functionalPositionRef: null, structuralPositionRef: null,
    specialQualificationTarget: null, annualPerformanceRate: null, monthlyPerformanceRate: null,
    bpjs: { segment: "BELUM_TERDAFTAR", activeFrom: null, extraFamilyMembersOverride: null },
    bankAccountNumber: null, bankAccountName: null,
    ...overrides,
  };
}

function facts(
  id: string,
  unit: { id: string; name: string },
  engineProfile: CompensationProfile | null,
  extra: Partial<ReadinessEmploymentFacts> = {},
): ReadinessEmploymentFacts {
  return {
    employmentId: `employment-${id}`, employeeId: `employee-${id}`, employeeNumber: `0${id}`, fullName: `Pegawai Sintetis ${id}`,
    unitId: unit.id, unitName: unit.name, staffType: null, serviceStartDate: "2024-07-01", serviceEndDate: null,
    endBasis: null, termCategory: "PERMANENT", termEffectiveTo: null, latestTermCategory: "PERMANENT", latestTermEffectiveTo: null,
    profile: null, engineProfile, placement: null, hasNik: true,
    ...extra,
  };
}

const SD = { id: "unit-sd", name: "SD Sintetis" };
const TAHFIZH = { id: "unit-tahfizh", name: "Taman Tahfizh Sintetis" };

const population = [
  facts("101", SD, profile("employment-101")),
  facts("102", SD, profile("employment-102", { education: "SLTA" })),
  facts("201", TAHFIZH, profile("employment-201", { unitRef: "unit-tahfizh" })),
  facts("202", TAHFIZH, profile("employment-202", { category: "HONORARIUM", education: null, unitRef: "unit-tahfizh" })),
  facts("301", SD, null),
  facts("302", SD, profile("employment-302", { education: null })),
];

describe("PAY-007 salary simulation", () => {
  it("changes only the salary scale of the policy", () => {
    const raised = applySalaryScenario(POLICY, { kind: "PERCENT", percent: 10 });
    expect(raised.salaryScale.S1).toEqual([2_200_000, 2_310_000, 2_420_000, 2_530_000].map((value) => expect.closeTo(value, 6)));
    expect(raised.unitBasicMultipliers).toBe(POLICY.unitBasicMultipliers);
    expect(POLICY.salaryScale.S1![0]).toBe(2_000_000);

    const onlySlta = applySalaryScenario(POLICY, { kind: "PERCENT", percent: 10, educations: ["SLTA"] });
    expect(onlySlta.salaryScale.S1).toBe(POLICY.salaryScale.S1);
    expect(onlySlta.salaryScale.SLTA![0]).toBeCloseTo(1_650_000, 6);

    const newScale = applySalaryScenario(POLICY, { kind: "SCALE", scale: { S1: [2_500_000, 2_600_000, 2_700_000, 2_800_000] } });
    expect(newScale.salaryScale.S1).toEqual([2_500_000, 2_600_000, 2_700_000, 2_800_000]);
    expect(newScale.salaryScale.SLTA).toBe(POLICY.salaryScale.SLTA);
  });

  it("shows each employee's current and simulated pay and the difference, with the engine's multipliers", () => {
    const report = simulateSalaryChange({ period: PERIOD, employments: population }, POLICY, { kind: "PERCENT", percent: 10 });
    const row = (id: string) => report.rows.find((item) => item.employmentId === `employment-${id}`)!;

    // MKG 2 on the pay date: S1 column 2.
    expect(row("101")).toMatchObject({
      mkg: 2, education: "S1", category: "PERMANENT",
      current: { basic: 2_200_000, gross: 2_200_000 },
      simulated: { basic: 2_420_000, gross: 2_420_000 },
      difference: { basic: 220_000, gross: 220_000, totalCost: 220_000 },
    });
    // The Taman Tahfizh multiplier 0.5 applies to the simulated scale too.
    expect(row("201").difference.basic).toBe(110_000);
    // An honorarium is not paid from the scale: in the simulation, unchanged.
    expect(row("202").difference.totalCost).toBe(0);

    expect(report.excluded.map((item) => [item.employeeNumber, item.reason, item.codes])).toEqual([
      ["0301", "NOT_IN_PAYROLL", []],
      ["0302", "BLOCKED", ["EDUCATION_NOT_MAPPED"]],
    ]);
  });

  it("adds up per unit and in total, counting who is affected", () => {
    const report = simulateSalaryChange({ period: PERIOD, employments: population }, POLICY, { kind: "PERCENT", percent: 10 });
    expect(report.units.map((unit) => [unit.unitName, unit.employeeCount, unit.affectedCount, unit.difference.basic]))
      .toEqual([
        ["SD Sintetis", 2, 2, 220_000 + 160_000],
        ["Taman Tahfizh Sintetis", 2, 1, 110_000],
      ]);
    expect(report.totals).toMatchObject({ employeeCount: 4, affectedCount: 3 });
    expect(report.totals.difference.basic).toBe(490_000);
    expect(report.totals.totalCostChange).toBeCloseTo(
      report.totals.difference.totalCost / report.totals.current.totalCost, 10);
  });

  it("reports an employee the scenario itself would block instead of inventing a figure", () => {
    const shortScale = { kind: "SCALE" as const, scale: { S1: [2_000_000] } };
    const report = simulateSalaryChange({ period: PERIOD, employments: [population[0]!] }, POLICY, shortScale);
    expect(report.rows).toEqual([]);
    expect(report.excluded).toEqual([expect.objectContaining({
      reason: "BLOCKED", blockedIn: "SIMULATED", codes: ["MKG_OUT_OF_SCALE"],
    })]);
  });

  it("exports per employee and per unit, keeps a NIP's leading zero, and audits no amount", () => {
    const report = simulateSalaryChange({ period: PERIOD, employments: population }, POLICY, { kind: "PERCENT", percent: 10 });
    const employees = simulationEmployeesCsvRows(report);
    expect(employees[0]).toContain("Selisih biaya yayasan");
    expect(employees).toHaveLength(1 + 4 + 2);
    expect(employees.at(-1)!.at(-1)).toBe("Data payroll belum lengkap: EDUCATION_NOT_MAPPED");
    const csv = simulationToCsv(employees, 0);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toContain(`"'0101"`);

    const units = simulationUnitsCsvRows(report);
    expect(units.at(-1)![0]).toBe("Total");
    expect(units).toHaveLength(1 + 2 + 1);

    const audit = JSON.stringify(simulationAuditPayload(report));
    expect(audit).toContain("\"percent\":10");
    for (const amount of ["2200000", "2420000", "220000"]) expect(audit).not.toContain(amount);
    expect(audit).not.toContain("Pegawai Sintetis");
  });
});
