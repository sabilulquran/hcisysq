// PAY-003 period lifecycle routes: authorization per action, state guards, the
// no-self-approval rule, idempotency, and the no-store header. Fake pool;
// synthetic data only.

import Fastify from "fastify";
import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { registerPayrollRoutes } from "../src/modules/payroll/routes.js";

const config = {
  NODE_ENV: "test" as const,
  HOST: "127.0.0.1",
  PORT: 3001,
  DATABASE_URL: "postgres://payroll-routes-test",
  AUTH_MODE: "local" as const,
  AUTH_ENCRYPTION_KEY: "11".repeat(32),
  AUTH_SESSION_TTL_HOURS: 8,
};

// A complete, synthetic policy set, so a calculation run has something to read.
const POLICY_PAYLOADS: Record<string, unknown> = {
  SALARY_SCALE: { scale: { S1: Array.from({ length: 28 }, (_, mkg) => 2_000_000 + mkg * 100_000) } },
  BASIC_MULTIPLIER: { units: {}, knownUnitRefs: [], workPatterns: { FULL: 1 } },
  TEACHING_HOURS: { monthlyHourLimit: 96, overRatePerHour: 10_000, shortRatePerHour: 10_000, weeksPerMonth: 4 },
  PERFORMANCE: {
    defaultBase: 100_000, baseByPosition: {}, annualShare: 0.6, monthlyShare: 0.4,
    unratedBelowOneYear: { annualRate: 0, monthlyRate: 1 },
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
  VARIANCE_THRESHOLD: { relative: 0.1, absolute: 50_000, manualInput: 1_000_000 },
  // PAY-003-THR: read only by a THR period; a monthly calculation ignores it.
  THR: {
    fullServiceMonths: 12, minimumServiceMonths: 1, paymentDeadlineDaysBeforeHoliday: 7,
    terminationGraceDays: 30, terminationGraceTermCategories: ["TETAP"], eligibleTermCategories: ["TETAP"],
  },
};

const POLICY_ROWS = Object.entries(POLICY_PAYLOADS).map(([policyKey, payload], index) => ({
  id: `policy-${index}`,
  policyKey,
  payload,
}));

const PERIOD_ID = "50000000-0000-4000-8000-000000000001";
const EMPLOYMENT_ID = "60000000-0000-4000-8000-000000000001";
const OWN_EMPLOYMENT_ID = "60000000-0000-4000-8000-000000000002";
const HC_ACCOUNT = "00000000-0000-4000-8000-000000000001";
const DIRECTOR_ACCOUNT = "00000000-0000-4000-8000-000000000002";

type Persona =
  | "anonymous"
  | "employee"
  | "hc"
  | "director"
  | "finance"
  | "super_admin"
  | "board"
  | "module_admin"
  | "report_only"
  | "approver_only";

const PERMISSIONS: Record<Persona, string[]> = {
  anonymous: [],
  employee: ["payslips.read.own"],
  // Exactly what migration 0069 grants each role: the director and the finance
  // lead never hold payroll.periods.manage.
  hc: ["payroll.policies.manage", "payroll.profiles.manage", "payroll.periods.manage", "payroll.inputs.manage", "payroll.calculate", "payroll.submit"],
  director: [
    "payroll.approve", "payroll.reopen.approve", "payroll.reports.read.organization", "payroll.results.read.organization",
  ],
  finance: [
    "payroll.payments.confirm", "payroll.reports.read.organization", "payroll.transfers.read.organization",
    "payroll.results.read.organization",
  ],
  // hcis_module_admin (migration 0111) runs the lifecycle; that is no licence to
  // read anyone's pay (specification section 7.3).
  module_admin: ["payroll.policies.manage", "payroll.periods.manage"],
  // The aggregate report alone, without the per-person read of migration 0151.
  report_only: ["payroll.reports.read.organization"],
  // Section 7: deciding on a period is not a licence to read its figures.
  approver_only: ["payroll.approve", "payroll.reopen.approve", "payroll.payments.confirm"],
  // Legacy Super Admin compatibility grants no payroll permission (ADR-0003).
  super_admin: [],
  // ORG-003-F and ORG-010-F forbid the Foundation Board payroll figures entirely.
  board: [],
};

const ACCOUNTS: Record<Persona, string> = {
  anonymous: HC_ACCOUNT,
  employee: HC_ACCOUNT,
  hc: HC_ACCOUNT,
  director: DIRECTOR_ACCOUNT,
  finance: "00000000-0000-4000-8000-000000000003",
  super_admin: "00000000-0000-4000-8000-000000000004",
  board: "00000000-0000-4000-8000-000000000005",
  module_admin: "00000000-0000-4000-8000-000000000006",
  report_only: "00000000-0000-4000-8000-000000000007",
  approver_only: "00000000-0000-4000-8000-000000000008",
};

type PeriodOverrides = {
  state?: string;
  kind?: "REGULAR" | "THR";
  submittedByAccountId?: string | null;
  blockerCount?: number;
  resultCount?: number;
  lastCalculatedAt?: string | null;
  inputCount?: number;
  lastInputRecordedAt?: string | null;
  calculatedInputCount?: number | null;
  calculatedLastInputRecordedAt?: string | null;
  stateBeforeReopenRequest?: string | null;
  version?: number;
};

function periodRow(overrides: PeriodOverrides = {}) {
  return {
    id: PERIOD_ID,
    legalEntityKey: null,
    kind: overrides.kind ?? "REGULAR",
    holidayDate: overrides.kind === "THR" ? "2026-09-30" : null,
    holidayName: overrides.kind === "THR" ? "Hari Raya Uji" : null,
    periodMonth: "2026-09-01",
    payDate: "2026-09-25",
    periodStart: "2026-09-01",
    periodEnd: "2026-09-30",
    cutoffStart: "2026-08-23",
    cutoffEnd: "2026-09-22",
    state: overrides.state ?? "DRAFT",
    stateBeforeReopenRequest: overrides.stateBeforeReopenRequest ?? null,
    submittedByAccountId: overrides.submittedByAccountId ?? null,
    submittedAt: null,
    approvedByAccountId: null,
    approvedAt: null,
    paymentConfirmedAt: null,
    publishedAt: null,
    reopenCount: 0,
    version: overrides.version ?? 0,
    resultCount: overrides.resultCount ?? 0,
    blockerCount: overrides.blockerCount ?? 0,
    lastCalculatedAt: overrides.lastCalculatedAt ?? null,
    inputCount: overrides.inputCount ?? 0,
    lastInputRecordedAt: overrides.lastInputRecordedAt ?? null,
    calculatedInputCount: overrides.calculatedInputCount ?? null,
    calculatedLastInputRecordedAt: overrides.calculatedLastInputRecordedAt ?? null,
  };
}

function createPool(
  persona: Persona,
  overrides: PeriodOverrides,
  options: {
    versionRace?: boolean;
    policyComplete?: boolean;
    hasPreviousPeriod?: boolean;
    /** The PAYSLIP_LAYOUT payload in force on the pay date; absent means no version (section 7.6). */
    payslipLayout?: unknown;
    /** The totals the period's current slips state; absent means no slip is drafted yet. */
    draftedSlips?: { slipCount: number; gross: string; deductions: string; employerBlock: boolean };
    /** PAY-005: one employment without a compensation profile, which blocks opening. */
    readinessBlocked?: boolean;
    /** PAY-005 R8: the employments the period's last calculation run holds; none by default. */
    calculatedEmployments?: string[];
    /** PAY-005 R10: stored and current master-data digests of the last run; none by default. */
    masterRows?: Array<{ stored: unknown; employment: string | null; term: string | null; profile: string | null }>;
    /** Attendance resolves rows for the actor's own employment rather than someone else's. */
    attendanceIsOwn?: boolean;
  } = {},
) {
  const audits: string[] = [];
  const auditPayloads: Array<{ action: string; payload: unknown }> = [];
  const updates: string[] = [];
  const inputWrites: Array<{ employmentId: string; inputKey: string; value: unknown }> = [];
  const deletes: string[] = [];
  const transitions: Array<{ action: string; fromState: string; toState: string; reason: string | null }> = [];
  // The route reads the period again after a transition, so the fake has to move
  // with it rather than keep answering with the state before the write.
  let current = { ...overrides };
  const query = vi.fn(async (sql: string, values?: unknown[]) => {
    if (sql.includes("FROM auth_sessions s")) {
      if (persona === "anonymous") return { rows: [], rowCount: 0 };
      return {
        rows: [{
          sessionId: "00000000-0000-4000-8000-000000000100",
          accountId: ACCOUNTS[persona],
          email: `${persona}@example.invalid`,
          principalType:
            persona === "super_admin" ? "SUPER_ADMIN" : persona === "board" ? "FOUNDATION_BOARD" : "EMPLOYEE",
          expiresAt: new Date("2099-01-01T00:00:00.000Z"),
        }],
        rowCount: 1,
      };
    }
    if (sql.includes("UPDATE auth_sessions SET last_seen_at")) return { rows: [], rowCount: 1 };
    if (sql.includes('SELECT DISTINCT role_permission.permission_key AS "permissionKey"')) {
      const keys = PERMISSIONS[persona];
      return { rows: keys.map((permissionKey) => ({ permissionKey })), rowCount: keys.length };
    }
    if (/^\s*(BEGIN|COMMIT|ROLLBACK)/.test(sql)) return { rows: [], rowCount: 0 };
    // PAY-005 R10 (master-snapshot.ts masterDataDrift): the last run against master data now.
    if (sql.includes('latest.master_snapshot AS "stored"')) {
      const rows = options.masterRows ?? [];
      return { rows, rowCount: rows.length };
    }
    // PAY-005 R8 (readiness-store.ts populationDrift): who the last calculation run holds.
    if (sql.includes('AS "calculatedEmploymentId"')) {
      const ids = options.calculatedEmployments ?? [];
      return { rows: ids.map((calculatedEmploymentId) => ({ calculatedEmploymentId })), rowCount: ids.length };
    }
    // PAY-005 readiness (readiness-store.ts). Answered before the calculation's own
    // employment and profile branches below, whose queries these resemble.
    if (sql.includes('AS "latestTermCategory"')) {
      if (!options.readinessBlocked) return { rows: [], rowCount: 0 };
      return {
        rows: [{
          employmentId: EMPLOYMENT_ID,
          employeeId: "70000000-0000-4000-8000-000000000001",
          employeeNumber: "UJI-0001",
          fullName: "Pegawai Uji",
          employeeUnitId: null,
          staffType: null,
          serviceStartDate: "2016-07-01",
          serviceEndDate: null,
          endBasis: null,
          termCategory: "TETAP",
          termEffectiveTo: null,
          latestTermCategory: "TETAP",
          latestTermEffectiveTo: null,
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('AS "effectiveFrom", bank_name AS "bankName"')) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes("FROM employment_placements p")
        || sql.includes("FROM payroll_tax_identities")
        || sql.includes("emp.management_scope = 'MANAGED'")
        || sql.includes("FROM organizational_units WHERE id = ANY")) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes("FROM payroll_periods") && sql.includes("period_kind = 'REGULAR'")) {
      return { rows: [], rowCount: 0 };
    }
    // LOAN-001 Package 2 (employee-loan-link.ts): no LOAN-001 loan is mirrored in
    // these periods, so there is nothing to propose, settle or reverse.
    if (sql.includes("origin = 'PROPOSED'")
        || sql.includes("JOIN employee_loans loan")
        || sql.includes("FROM employee_loan_payments p")
        || sql.includes("FROM employee_loans")
        // REIMB-001 section 9 (reimbursement-link.ts): nothing handed off either.
        || sql.includes("reimbursement_payroll_handoffs")
        || sql.includes("component_code = 'REIMBURSE'")) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes("FOR UPDATE")) {
      return { rows: [{ state: current.state ?? "DRAFT", version: current.version ?? 0 }], rowCount: 1 };
    }
    // The report queries read payroll_results through a subquery, so they have to
    // be answered before the plain results branch further down.
    if (sql.includes("JOIN payroll_periods prev")) {
      return options.hasPreviousPeriod === false
        ? { rows: [], rowCount: 0 }
        : { rows: [{ id: "40000000-0000-4000-8000-000000000009" }], rowCount: 1 };
    }
    if (sql.includes("origin = 'MANUAL'")) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes("WITH current_latest AS")) {
      return {
        rows: [{
          employmentId: EMPLOYMENT_ID,
          componentCode: "PERF",
          previousAmount: "100000",
          currentAmount: "400000",
          delta: "300000",
          kind: "COMPONENT",
        }],
        rowCount: 1,
      };
    }
    // Section 7.6: the slip totals of the period report. Answered before the
    // generic policy and result branches below, which would otherwise take them.
    if (sql.includes("policy_key = 'PAYSLIP_LAYOUT'")) {
      return options.payslipLayout === undefined
        ? { rows: [], rowCount: 0 }
        : { rows: [{ id: "99999999-9999-4999-8999-999999999999", payload: options.payslipLayout }], rowCount: 1 };
    }
    // The totals of the period report carry the pay date with them (no query of its own).
    if (sql.includes("pair.allowance")) {
      return { rows: [{ amount: "300000" }], rowCount: 1 };
    }
    // The totals as the drafted slips state them; `drafted` tells how many slips exist, so a
    // period whose slips are not (all) out falls back to the layout in force.
    if (sql.includes("slip.source_period_id")) {
      return options.draftedSlips === undefined
        ? { rows: [{ slipCount: 0, gross: null, deductions: null, employerBlock: null }], rowCount: 1 }
        : { rows: [options.draftedSlips], rowCount: 1 };
    }
    if (sql.includes("coalesce(sum(latest.gross)")) {
      return {
        rows: [{
          payDate: "2026-09-25",
          employeeCount: 2,
          gross: "6000000",
          deductions: "400000",
          net: "5600000",
          payable: "5600000",
          employerCost: "0",
          blockerCount: 0,
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('profile.unit_ref AS "unitRef"') && !sql.includes("employee_number")) {
      return { rows: [{ unitRef: "unit-pusat", employeeCount: 2, payable: "5600000" }], rowCount: 1 };
    }
    if (sql.includes('l.component_code AS "componentCode"') && sql.includes("payroll_components")) {
      return {
        rows: [{ componentCode: "BASIC", category: "EARNING", employeeCount: 2, amount: "6000000" }],
        rowCount: 1,
      };
    }
    // The identity lookup reads the same two employee columns as the transfer
    // list, so it has to be answered before it.
    if (sql.includes('latest.employment_id AS "employmentId"') && sql.includes('emp.full_name AS "fullName"')) {
      return {
        rows: [{ employmentId: EMPLOYMENT_ID, employeeNumber: "YSQ-0001", fullName: "Pegawai Uji" }],
        rowCount: 1,
      };
    }
    if (sql.includes('emp.employee_number AS "employeeNumber"')) {
      return {
        rows: [{
          employeeNumber: "2016001",
          fullName: "Pegawai Uji",
          unitRef: "unit-pusat",
          payable: "3000000",
          bankName: "BSI",
          bankAccountNumber: "0000000001",
          bankAccountName: "Pegawai Uji",
          paymentConfirmedAt: null,
        }],
        rowCount: 1,
      };
    }
    if (sql.includes("policy_key = 'VARIANCE_THRESHOLD'")) {
      return { rows: [{ payload: { relative: 0.1, absolute: 50_000, manualInput: 1_000_000 } }], rowCount: 1 };
    }
    if (sql.includes("FROM payroll_loans")) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes("FROM attendance_overtime_requests")) {
      const id = options.attendanceIsOwn ? OWN_EMPLOYMENT_ID : EMPLOYMENT_ID;
      return { rows: [{ employmentId: id, minutes: "120" }], rowCount: 1 };
    }
    if (sql.includes("attendance_result_versions")) {
      const id = options.attendanceIsOwn ? OWN_EMPLOYMENT_ID : EMPLOYMENT_ID;
      return { rows: [{ employmentId: id, days: "18" }], rowCount: 1 };
    }
    if (sql.includes("FROM payroll_period_transitions")) {
      return { rows: transitions, rowCount: transitions.length };
    }
    // The period query reads inputs and results in subqueries, so it has to be
    // answered first or these branches would swallow it.
    if (sql.includes("DELETE FROM payroll_period_inputs")) {
      if (sql.includes("origin = 'ATTENDANCE'")) {
        deletes.push("attendance_sweep");
        return { rows: [], rowCount: 2 };
      }
      deletes.push(`${String(values?.[1] ?? "")}:${String(values?.[2] ?? "")}`);
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("FROM payroll_period_inputs") && !sql.includes("FROM payroll_periods p")) {
      if (sql.includes('count(*)::int AS "inputCount"')) {
        return { rows: [{ inputCount: inputWrites.length, lastInputRecordedAt: null }], rowCount: 1 };
      }
      return {
        rows: inputWrites.map((write) => ({
          employmentId: write.employmentId,
          inputKey: write.inputKey,
          value: String(write.value),
          origin: "MANUAL",
          reason: null,
          decisionReference: null,
          recordedAt: "2026-09-19T00:00:00.000Z",
        })),
        rowCount: inputWrites.length,
      };
    }
    if (sql.includes("INSERT INTO payroll_period_inputs")) {
      inputWrites.push({
        employmentId: String(values?.[2] ?? ""),
        inputKey: String(values?.[3] ?? ""),
        value: values?.[4],
      });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("JOIN accounts a ON a.employee_id = e.employee_id")) {
      return { rows: [{ id: OWN_EMPLOYMENT_ID }], rowCount: 1 };
    }
    if (sql.includes("FROM attendance_overtime_requests")) {
      return { rows: [{ employmentId: EMPLOYMENT_ID, minutes: "120" }], rowCount: 1 };
    }
    if (sql.includes("attendance_result_versions")) {
      return { rows: [{ employmentId: EMPLOYMENT_ID, days: "18" }], rowCount: 1 };
    }
    if (sql.includes("FROM payroll_period_transitions")) {
      return { rows: transitions, rowCount: transitions.length };
    }
    // The period query reads inputs and results in subqueries, so it has to be
    // answered first or these branches would swallow it.
    if (sql.includes("FROM payroll_period_inputs") && !sql.includes("FROM payroll_periods p")) {
      if (sql.includes('count(*)::int AS "inputCount"')) {
        return { rows: [{ inputCount: inputWrites.length, lastInputRecordedAt: null }], rowCount: 1 };
      }
      return {
        rows: inputWrites.map((write) => ({
          employmentId: write.employmentId,
          inputKey: write.inputKey,
          value: String(write.value),
          origin: "MANUAL",
          reason: null,
          decisionReference: null,
          recordedAt: "2026-09-19T00:00:00.000Z",
        })),
        rowCount: inputWrites.length,
      };
    }
    if (sql.includes("INSERT INTO payroll_period_inputs")) {
      inputWrites.push({
        employmentId: String(values?.[2] ?? ""),
        inputKey: String(values?.[3] ?? ""),
        value: values?.[4],
      });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("FROM payroll_policy_versions")) {
      return options.policyComplete === false ? { rows: [], rowCount: 0 } : { rows: POLICY_ROWS, rowCount: POLICY_ROWS.length };
    }
    if (sql.includes("FROM employments e") && sql.includes("employment_terms")) {
      return {
        rows: [{
          employmentId: EMPLOYMENT_ID,
          employeeId: "70000000-0000-4000-8000-000000000001",
          serviceStartDate: "2016-07-01",
          serviceEndDate: null,
          termCategory: "TETAP",
        }],
        rowCount: 1,
      };
    }
    if (sql.includes("FROM payroll_compensation_profiles")) {
      return {
        rows: [{
          employmentId: EMPLOYMENT_ID,
          education: "S1",
          workPattern: null,
          unitRef: null,
          functionalPositionRef: null,
          structuralPositionRef: null,
          teachingHoursPerWeek: null,
          spouseCount: 0,
          childCount: 0,
          registeredDependants: 0,
          specialQualificationTarget: null,
          annualPerformanceRate: null,
          monthlyPerformanceRate: null,
          bpjsSegment: "BELUM_TERDAFTAR",
          bpjsActiveFrom: null,
          bpjsExtraFamilyOverride: null,
          bankAccountNumber: "0000000001",
          bankAccountName: "Pegawai Uji",
        }],
        rowCount: 1,
      };
    }
    if ((sql.includes("FROM payroll_results r") || sql.includes("FROM payroll_results WHERE"))
        && !sql.includes("FROM payroll_periods p")) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes("INSERT INTO payroll_results") || sql.includes("INSERT INTO payroll_result_lines")) {
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("JOIN payroll_result_lines")) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes("count(*)::int AS total FROM payroll_periods")) {
      return { rows: [{ total: 7 }], rowCount: 1 };
    }
    if (sql.includes("FROM payroll_periods p")) {
      return { rows: [periodRow(current)], rowCount: 1 };
    }
    if (sql.includes("INSERT INTO payroll_periods")) {
      return { rows: [periodRow(current)], rowCount: 1 };
    }
    if (sql.includes("UPDATE payroll_periods SET")) {
      updates.push(sql.replace(/\s+/g, " ").trim());
      if (options.versionRace) return { rows: [], rowCount: 0 };
      const nextState = String(values?.[1] ?? "");
      current = { ...current, state: nextState, version: (current.version ?? 0) + 1 };
      return { rows: [{ ...periodRow(current), state: nextState }], rowCount: 1 };
    }
    if (sql.includes("INSERT INTO payroll_period_transitions")) {
      transitions.push({
        action: String(values?.[2] ?? ""),
        fromState: String(values?.[3] ?? ""),
        toState: String(values?.[4] ?? ""),
        reason: (values?.[5] ?? null) as string | null,
      });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("INSERT INTO payroll_audit_events")) {
      audits.push(String(values?.[2] ?? ""));
      auditPayloads.push({ action: String(values?.[2] ?? ""), payload: JSON.parse(String(values?.[5] ?? "{}")) });
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unexpected SQL in payroll routes test: ${sql}`);
  });
  const pool = { query, connect: async () => ({ query, release: () => undefined }) } as unknown as Pool;
  return { pool, audits, auditPayloads, updates, transitions, inputWrites, deletes };
}

async function call(
  persona: Persona,
  method: "GET" | "POST" | "PUT" | "DELETE",
  url: string,
  options: {
    payload?: object;
    period?: PeriodOverrides;
    versionRace?: boolean;
    policyComplete?: boolean;
    hasPreviousPeriod?: boolean;
    payslipLayout?: unknown;
    draftedSlips?: { slipCount: number; gross: string; deductions: string; employerBlock: boolean };
    readinessBlocked?: boolean;
    calculatedEmployments?: string[];
    masterRows?: Array<{ stored: unknown; employment: string | null; term: string | null; profile: string | null }>;
    attendanceIsOwn?: boolean;
  } = {},
) {
  const { pool, audits, auditPayloads, updates, transitions, inputWrites, deletes } = createPool(persona, options.period ?? {}, {
    ...(options.versionRace === undefined ? {} : { versionRace: options.versionRace }),
    ...(options.policyComplete === undefined ? {} : { policyComplete: options.policyComplete }),
    ...(options.hasPreviousPeriod === undefined ? {} : { hasPreviousPeriod: options.hasPreviousPeriod }),
    ...(options.payslipLayout === undefined ? {} : { payslipLayout: options.payslipLayout }),
    ...(options.draftedSlips === undefined ? {} : { draftedSlips: options.draftedSlips }),
    ...(options.readinessBlocked === undefined ? {} : { readinessBlocked: options.readinessBlocked }),
    ...(options.calculatedEmployments === undefined ? {} : { calculatedEmployments: options.calculatedEmployments }),
    ...(options.masterRows === undefined ? {} : { masterRows: options.masterRows }),
    ...(options.attendanceIsOwn === undefined ? {} : { attendanceIsOwn: options.attendanceIsOwn }),
  });
  const app = Fastify({ logger: false });
  await registerPayrollRoutes(app, pool, config);
  const response = await app.inject({
    method,
    url,
    headers: persona === "anonymous" ? {} : { cookie: "hcis_session=test-token" },
    ...(options.payload ? { payload: options.payload } : {}),
  });
  await app.close();
  return { response, audits, auditPayloads, updates, transitions, inputWrites, deletes };
}

const READ_ROUTES = ["/payroll/periods", `/payroll/periods/${PERIOD_ID}`];

describe("PAY-003 route authorization", () => {
  it.each(READ_ROUTES)("denies anonymous, ordinary employees and Super Admin on %s", async (url) => {
    expect((await call("anonymous", "GET", url)).response.statusCode).toBe(401);
    expect((await call("employee", "GET", url)).response.json()).toMatchObject({ code: "PAYROLL_FORBIDDEN" });
    expect((await call("super_admin", "GET", url)).response.statusCode).toBe(403);
  }, 20_000);

  it("gives the Foundation Board nothing at all", async () => {
    for (const url of READ_ROUTES) {
      expect((await call("board", "GET", url)).response.statusCode).toBe(403);
    }
    const write = await call("board", "POST", "/payroll/periods", {
      payload: { periodMonth: "2026-09-01" },
    });
    expect(write.response.statusCode).toBe(403);
    const transition = await call("board", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      payload: { action: "approve" },
    });
    expect(transition.response.statusCode).toBe(403);
  }, 20_000);

  it("lets human capital read periods, and says how many there are", async () => {
    const { response } = await call("hc", "GET", "/payroll/periods");
    expect(response.statusCode).toBe(200);
    expect(response.json().periods).toHaveLength(1);
    // Without a total the screen would quietly cut the list at one page.
    expect(response.json().total).toBe(7);
  });

  it("tells the caller which work is available beyond the lifecycle", async () => {
    const collecting = await call("hc", "GET", `/payroll/periods/${PERIOD_ID}`, {
      period: { state: "COLLECTING" },
    });
    expect(collecting.response.json().period.availableOperations).toEqual(["resolve_attendance"]);

    const paid = await call("hc", "GET", `/payroll/periods/${PERIOD_ID}`, {
      period: { state: "PAYMENT_CONFIRMED" },
    });
    expect(paid.response.json().period.availableOperations).toEqual(["draft_payslips"]);
  }, 20_000);

  it("offers publishing slips only to whoever holds payslips.publish", async () => {
    const { response } = await call("hc", "GET", `/payroll/periods/${PERIOD_ID}`, {
      period: { state: "PAYMENT_CONFIRMED" },
    });
    expect(response.json().period.availableOperations).not.toContain("publish_payslips");
  });

  it("says which actions carry a reason, so no caller restates the table", async () => {
    const { response } = await call("hc", "GET", `/payroll/periods/${PERIOD_ID}`);
    expect(response.json().period.reasonRequiredActions).toEqual([
      "return",
      "request_reopen",
      "reject_reopen",
    ]);
  });

  it("lets the director and the finance lead read a period they must decide on", async () => {
    for (const persona of ["director", "finance"] as const) {
      const { response } = await call(persona, "GET", `/payroll/periods/${PERIOD_ID}`);
      expect(response.statusCode).toBe(200);
    }
  }, 20_000);

  it("offers each reader only the actions they hold", async () => {
    const period = { state: "SUBMITTED", submittedByAccountId: HC_ACCOUNT, resultCount: 1, lastCalculatedAt: "2026-09-20T00:00:00.000Z" };
    const director = await call("director", "GET", `/payroll/periods/${PERIOD_ID}`, { period });
    expect(director.response.json().period.availableActions).toEqual(["return", "approve"]);
    const hc = await call("hc", "GET", `/payroll/periods/${PERIOD_ID}`, { period });
    expect(hc.response.json().period.availableActions).toEqual([]);
  }, 20_000);

  it("checks the permission before looking the period up, so a 404 tells an outsider nothing", async () => {
    const { response } = await call("employee", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      payload: { action: "approve" },
    });
    expect(response.statusCode).toBe(403);
  });

  it("answers every payroll response with no-store", async () => {
    for (const persona of ["anonymous", "employee", "hc"] as const) {
      const { response } = await call(persona, "GET", "/payroll/periods");
      expect(response.headers["cache-control"]).toBe("no-store");
    }
  }, 20_000);
});

describe("PAY-003-THR period (payroll-thr.md)", () => {
  const thr = { kind: "THR" as const };

  it("creates a THR period with its holiday", async () => {
    const { response, audits } = await call("hc", "POST", "/payroll/periods", {
      payload: {
        periodMonth: "2026-09-01", kind: "THR", payDate: "2026-09-20", holidayDate: "2026-09-30", holidayName: "Idul Fitri",
      },
    });
    expect(response.statusCode).toBe(201);
    expect(audits).toEqual(["payroll.period.created"]);
  });

  it("refuses a THR period without its holiday, or paid on or after it", async () => {
    for (const payload of [
      { periodMonth: "2026-09-01", kind: "THR", payDate: "2026-09-20" },
      { periodMonth: "2026-09-01", kind: "THR", payDate: "2026-09-20", holidayDate: "2026-09-30" },
      { periodMonth: "2026-09-01", kind: "THR", payDate: "2026-09-30", holidayDate: "2026-09-30", holidayName: "Uji" },
      { periodMonth: "2026-09-01", holidayDate: "2026-09-30", holidayName: "Uji" },
    ]) {
      const { response } = await call("hc", "POST", "/payroll/periods", { payload });
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
    }
  }, 20_000);

  it("refuses at creation a pay date later than the THR policy allows", async () => {
    const { response } = await call("hc", "POST", "/payroll/periods", {
      payload: {
        periodMonth: "2026-09-01", kind: "THR", payDate: "2026-09-25", holidayDate: "2026-09-30", holidayName: "Uji",
      },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: "PAYROLL_THR_PAY_DATE_LATE", latestPayDate: "2026-09-23" });
  });

  it("offers the adjustment and the honorarium average wage as typed inputs, and no attendance resolve", async () => {
    const { response } = await call("hc", "GET", `/payroll/periods/${PERIOD_ID}`, {
      period: { ...thr, state: "COLLECTING" },
    });
    expect(response.json().period.inputRules.manual).toEqual(["ADJUSTMENT", "THR_AVERAGE_WAGE"]);
    // Both rest on a reason and a decision (payroll-thr.md section 2.1 H8).
    expect(response.json().period.inputRules.reasonRequired).toContain("THR_AVERAGE_WAGE");
    expect(response.json().period.inputRules.decisionRequired).toEqual(["ADJUSTMENT", "THR_AVERAGE_WAGE"]);
    expect(response.json().period.availableOperations).toEqual([]);
    expect(response.json().period.kind).toBe("THR");
  });

  it("refuses any other input on a THR period", async () => {
    const { response, inputWrites } = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
      period: { ...thr, state: "COLLECTING" },
      payload: { inputs: [{ employmentId: EMPLOYMENT_ID, inputKey: "ARREARS", value: 100_000, reason: "uji" }] },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("PAYROLL_INPUT_NOT_FOR_THR");
    expect(inputWrites).toEqual([]);
  });

  it("accepts an adjustment on a THR period", async () => {
    const { response } = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
      period: { ...thr, state: "COLLECTING" },
      payload: {
        inputs: [{
          employmentId: EMPLOYMENT_ID, inputKey: "ADJUSTMENT", value: 25_000, reason: "uji", decisionReference: "SK-UJI",
        }],
      },
    });
    expect(response.statusCode).toBe(200);
  });

  it("accepts the average wage of an honorarium worker with its reason and decision (T5)", async () => {
    const { response, inputWrites, audits } = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
      period: { ...thr, state: "COLLECTING" },
      payload: {
        inputs: [{
          employmentId: EMPLOYMENT_ID, inputKey: "THR_AVERAGE_WAGE", value: 1_250_000,
          reason: "HCIS baru mencakup 3 dari 12 bulan", decisionReference: "Rekap honor 2026 uji",
        }],
      },
    });
    expect(response.statusCode).toBe(200);
    expect(inputWrites).toHaveLength(1);
    expect(inputWrites[0]).toMatchObject({ employmentId: EMPLOYMENT_ID, inputKey: "THR_AVERAGE_WAGE" });
    // Audited like every other period input (the payload carries keys and a row count only).
    expect(audits).toContain("payroll.period.inputs_recorded");
  });

  it("refuses an average wage without a reason or without the decision it rests on", async () => {
    const withoutReason = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
      period: { ...thr, state: "COLLECTING" },
      payload: {
        inputs: [{ employmentId: EMPLOYMENT_ID, inputKey: "THR_AVERAGE_WAGE", value: 1_250_000, decisionReference: "Rekap uji" }],
      },
    });
    expect(withoutReason.response.statusCode).toBe(400);
    expect(withoutReason.response.json().code).toBe("PAYROLL_REASON_REQUIRED");

    const withoutDecision = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
      period: { ...thr, state: "COLLECTING" },
      payload: {
        inputs: [{ employmentId: EMPLOYMENT_ID, inputKey: "THR_AVERAGE_WAGE", value: 1_250_000, reason: "cakupan parsial" }],
      },
    });
    expect(withoutDecision.response.statusCode).toBe(400);
    expect(withoutDecision.response.json()).toMatchObject({
      code: "PAYROLL_DECISION_REQUIRED",
      message: "Rata-rata upah THR membutuhkan referensi keputusan.",
    });
    expect(withoutDecision.inputWrites).toEqual([]);
  });

  it("refuses an average wage that is not a positive whole rupiah", async () => {
    for (const value of [0, -1_000_000, 1_250_000.5]) {
      const { response, inputWrites } = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
        period: { ...thr, state: "COLLECTING" },
        payload: {
          inputs: [{ employmentId: EMPLOYMENT_ID, inputKey: "THR_AVERAGE_WAGE", value, reason: "uji", decisionReference: "uji" }],
        },
      });
      expect(response.statusCode).toBe(400);
      expect(response.json().code).toBe("PAYROLL_INVALID_INPUT");
      expect(inputWrites).toEqual([]);
    }
  }, 20_000);

  it("refuses the average wage on a monthly period, and does not offer it there", async () => {
    const { response, inputWrites } = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
      period: { state: "COLLECTING" },
      payload: {
        inputs: [{
          employmentId: EMPLOYMENT_ID, inputKey: "THR_AVERAGE_WAGE", value: 1_250_000, reason: "uji", decisionReference: "uji",
        }],
      },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("PAYROLL_INPUT_ONLY_FOR_THR");
    expect(inputWrites).toEqual([]);

    const monthly = await call("hc", "GET", `/payroll/periods/${PERIOD_ID}`, { period: { state: "COLLECTING" } });
    expect(monthly.response.json().period.inputRules.manual).not.toContain("THR_AVERAGE_WAGE");
  });

  it("keeps the average wage behind payroll.inputs.manage, the actor's own record included", async () => {
    const input = { inputKey: "THR_AVERAGE_WAGE", value: 1_250_000, reason: "uji", decisionReference: "uji" };
    const payload = { inputs: [{ employmentId: EMPLOYMENT_ID, ...input }] };
    const director = await call("director", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
      period: { ...thr, state: "COLLECTING" },
      payload,
    });
    expect(director.response.statusCode).toBe(403);
    expect(director.inputWrites).toEqual([]);

    // Owner decision, 11 December 2026 (DRAFT): the actor's own row is recorded, not refused.
    const own = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
      period: { ...thr, state: "COLLECTING" },
      payload: { inputs: [{ employmentId: OWN_EMPLOYMENT_ID, ...input }] },
    });
    expect(own.response.statusCode).toBe(200);
    expect(own.inputWrites).toHaveLength(1);
  });

  it("refuses the attendance resolve on a THR period", async () => {
    const { response } = await call("hc", "POST", `/payroll/periods/${PERIOD_ID}/inputs/from-attendance`, {
      period: { ...thr, state: "COLLECTING" },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("PAYROLL_OPERATION_NOT_FOR_THR");
  });
});

describe("PAY-003 period creation", () => {
  it("creates a period and records it in the audit", async () => {
    const { response, audits } = await call("hc", "POST", "/payroll/periods", {
      payload: { periodMonth: "2026-09-01" },
    });
    expect(response.statusCode).toBe(201);
    expect(audits).toEqual(["payroll.period.created"]);
  });

  it("refuses a month given as anything but its first day", async () => {
    const { response } = await call("hc", "POST", "/payroll/periods", {
      payload: { periodMonth: "2026-09-15" },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().code).toBe("PAYROLL_INVALID_PERIOD");
  });

  it("refuses a cutoff that ends before it starts", async () => {
    const { response } = await call("hc", "POST", "/payroll/periods", {
      payload: { periodMonth: "2026-09-01", cutoffStart: "2026-09-22", cutoffEnd: "2026-08-23" },
    });
    expect(response.statusCode).toBe(400);
  });

  it("refuses creation to the director, who may approve but not run periods", async () => {
    const { response } = await call("director", "POST", "/payroll/periods", {
      payload: { periodMonth: "2026-09-01" },
    });
    expect(response.statusCode).toBe(403);
  });

  it("refuses a cutoff end that would precede the default start", async () => {
    const { response } = await call("hc", "POST", "/payroll/periods", {
      payload: { periodMonth: "2026-09-01", cutoffEnd: "2026-08-01" },
    });
    expect(response.statusCode).toBe(400);
  });

  it("refuses a pay date outside the period month", async () => {
    const { response } = await call("hc", "POST", "/payroll/periods", {
      payload: { periodMonth: "2026-09-01", payDate: "2026-10-05" },
    });
    expect(response.statusCode).toBe(400);
  });
});

describe("PAY-003 transitions", () => {
  const transition = (action: string, reason?: string) => ({
    payload: reason === undefined ? { action } : { action, reason },
  });

  it("moves a draft period into collecting and audits it", async () => {
    const { response, audits } = await call("hc", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("start_collecting"),
      period: { state: "DRAFT" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().period.state).toBe("COLLECTING");
    // PAY-005: the readiness check runs first and is recorded either way.
    expect(audits).toEqual(["payroll.period.readiness_checked", "payroll.period.collecting"]);
  });

  it("refuses to open a monthly period while an employee has a blocking data finding (PAY-005 R1)", async () => {
    const { response, audits, auditPayloads, updates, transitions } = await call(
      "hc",
      "POST",
      `/payroll/periods/${PERIOD_ID}/transitions`,
      { ...transition("start_collecting"), period: { state: "DRAFT" }, readinessBlocked: true },
    );
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      code: "PAYROLL_READINESS_BLOCKED",
      readiness: { blockingEmployees: 1, periodBlockingFindings: 0 },
    });
    expect(updates).toEqual([]);
    expect(transitions).toEqual([]);
    expect(audits).toEqual(["payroll.period.readiness_checked"]);
    // Counts and codes only: no name, NIP or account reaches the audit (PAY-003 section 8).
    const payload = auditPayloads[0]?.payload as Record<string, unknown>;
    expect(payload).toMatchObject({ can_open: false, blocking_employee_count: 1, finding_codes: { PROFILE_MISSING: 1 } });
    expect(JSON.stringify(payload)).not.toContain("Pegawai Uji");
    expect(JSON.stringify(payload)).not.toContain("UJI-0001");
  });

  it("does not run the readiness gate for an actor who may not open the period", async () => {
    const { response, audits } = await call("director", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("start_collecting"),
      period: { state: "DRAFT" },
      readinessBlocked: true,
    });
    expect(response.statusCode).toBe(403);
    expect(audits).toEqual([]);
  });

  it("does not gate a THR period, whose population is not the month's (PAY-005 R2)", async () => {
    const { response, audits } = await call("hc", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("start_collecting"),
      period: { state: "DRAFT", kind: "THR" },
      readinessBlocked: true,
    });
    expect(response.statusCode).toBe(200);
    expect(audits).toEqual(["payroll.period.collecting"]);
  });

  it("does not gate a period returned to collecting by the director", async () => {
    const { response, audits } = await call("director", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("return", "Data belum lengkap"),
      period: { state: "SUBMITTED", resultCount: 1, lastCalculatedAt: "2026-09-20T00:00:00.000Z" },
      readinessBlocked: true,
    });
    expect(response.statusCode).toBe(200);
    expect(audits).not.toContain("payroll.period.readiness_checked");
  });

  it("refuses a transition the actor has no permission for", async () => {
    const { response } = await call("hc", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("approve"),
      period: { state: "SUBMITTED", resultCount: 1, lastCalculatedAt: "2026-09-20T00:00:00.000Z" },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().code).toBe("PAYROLL_FORBIDDEN");
  });

  it("refuses a transition taken out of order", async () => {
    const { response } = await call("hc", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("submit"),
      period: { state: "DRAFT" },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("PAYROLL_STATE_CONFLICT");
  });

  it("refuses submission while a blocker stands", async () => {
    const { response } = await call("hc", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("submit"),
      period: {
        state: "CALCULATED",
        resultCount: 5,
        blockerCount: 2,
        lastCalculatedAt: "2026-09-20T00:00:00.000Z",
        inputCount: 3,
        calculatedInputCount: 3,
        lastInputRecordedAt: "2026-09-19T00:00:00.000Z",
        calculatedLastInputRecordedAt: "2026-09-19T00:00:00.000Z",
      },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("PAYROLL_BLOCKERS_PRESENT");
  });

  // A clean, current calculation: nothing the lifecycle reads would refuse it.
  const calculated = {
    state: "CALCULATED",
    resultCount: 5,
    lastCalculatedAt: "2026-09-20T00:00:00.000Z",
    inputCount: 3,
    calculatedInputCount: 3,
    lastInputRecordedAt: "2026-09-19T00:00:00.000Z",
    calculatedLastInputRecordedAt: "2026-09-19T00:00:00.000Z",
  };

  it("checks the data again on submission and records it (PAY-005 R8)", async () => {
    const { response, audits, auditPayloads } = await call("hc", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("submit"),
      period: calculated,
    });
    expect(response.statusCode).toBe(200);
    expect(audits).toEqual(["payroll.period.readiness_checked", "payroll.period.submitted"]);
    expect(auditPayloads[0]?.payload).toMatchObject({
      can_open: true,
      transition: "submit",
      population_added: 0,
      population_removed: 0,
      master_data_changed: 0,
    });
  });

  it("refuses submission when an employment that stayed in the period changed after the calculation (PAY-005 R10)", async () => {
    const stored = { employment: "e1", term: "t1", profile: "p1" };
    const { response, audits, auditPayloads, transitions } = await call(
      "hc",
      "POST",
      `/payroll/periods/${PERIOD_ID}/transitions`,
      {
        ...transition("submit"),
        period: calculated,
        masterRows: [
          // An end date set inside the period, and a profile changed: one person, two parts.
          { stored, employment: "e2", term: "t1", profile: "p2" },
          // Unchanged.
          { stored, employment: "e1", term: "t1", profile: "p1" },
          // Calculated before R10: unknown, so stale.
          { stored: null, employment: "e1", term: "t1", profile: "p1" },
        ],
      },
    );
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      code: "PAYROLL_CALCULATION_STALE",
      masterData: { changed: 2, employment: 1, term: 0, profile: 1, unrecorded: 1 },
    });
    expect(response.json().message).toContain("Hitung ulang");
    expect(transitions).toEqual([]);
    expect(audits).toEqual(["payroll.period.readiness_checked"]);
    expect(auditPayloads[0]?.payload).toMatchObject({ master_data_changed: 2 });
  });

  it("refuses submission when someone left the population after the last calculation (PAY-005 R8)", async () => {
    const { response, audits, auditPayloads, transitions } = await call(
      "hc",
      "POST",
      `/payroll/periods/${PERIOD_ID}/transitions`,
      { ...transition("submit"), period: calculated, calculatedEmployments: [EMPLOYMENT_ID] },
    );
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: "PAYROLL_CALCULATION_STALE", population: { added: 0, removed: 1 } });
    expect(response.json().message).toContain("Hitung ulang");
    expect(transitions).toEqual([]);
    expect(audits).toEqual(["payroll.period.readiness_checked"]);
    expect(auditPayloads[0]?.payload).toMatchObject({ population_removed: 1 });
  });

  it("refuses submission when data changed after the calculation now blocks an employee (PAY-005 R8)", async () => {
    const { response, audits, auditPayloads, updates, transitions } = await call(
      "hc",
      "POST",
      `/payroll/periods/${PERIOD_ID}/transitions`,
      { ...transition("submit"), period: calculated, readinessBlocked: true },
    );
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      code: "PAYROLL_READINESS_BLOCKED",
      readiness: { blockingEmployees: 1, periodBlockingFindings: 0 },
    });
    expect(response.json().message).toContain("belum dapat diajukan");
    expect(response.json().message).toContain("hitung ulang");
    expect(updates).toEqual([]);
    expect(transitions).toEqual([]);
    expect(audits).toEqual(["payroll.period.readiness_checked"]);
    const payload = auditPayloads[0]?.payload as Record<string, unknown>;
    expect(payload).toMatchObject({ can_open: false, transition: "submit" });
    expect(JSON.stringify(payload)).not.toContain("Pegawai Uji");
  });

  it("does not run the check on submission before the lifecycle allows it", async () => {
    const { response, audits } = await call("hc", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("submit"),
      period: { ...calculated, blockerCount: 2 },
      readinessBlocked: true,
    });
    expect(response.json().code).toBe("PAYROLL_BLOCKERS_PRESENT");
    expect(audits).toEqual([]);
  });

  it("does not gate the submission of a THR period (PAY-005 R2)", async () => {
    const { response, audits } = await call("hc", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("submit"),
      period: { ...calculated, kind: "THR" },
      readinessBlocked: true,
    });
    expect(response.statusCode).toBe(200);
    expect(audits).not.toContain("payroll.period.readiness_checked");
  });

  it("refuses submission when an input was recorded after the last calculation", async () => {
    const { response } = await call("hc", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("submit"),
      period: {
        state: "CALCULATED",
        resultCount: 5,
        lastCalculatedAt: "2026-09-20T00:00:00.000Z",
        inputCount: 4,
        calculatedInputCount: 3,
        lastInputRecordedAt: "2026-09-21T00:00:00.000Z",
        calculatedLastInputRecordedAt: "2026-09-19T00:00:00.000Z",
      },
    });
    expect(response.json().code).toBe("PAYROLL_CALCULATION_STALE");
  });

  it("refuses submission when an input was deleted after the last calculation", async () => {
    const { response } = await call("hc", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("submit"),
      period: {
        state: "CALCULATED",
        resultCount: 5,
        lastCalculatedAt: "2026-09-20T00:00:00.000Z",
        inputCount: 2,
        calculatedInputCount: 3,
        lastInputRecordedAt: "2026-09-19T00:00:00.000Z",
        calculatedLastInputRecordedAt: "2026-09-19T00:00:00.000Z",
      },
    });
    expect(response.json().code).toBe("PAYROLL_CALCULATION_STALE");
  });

  it("refuses the submitter as approver of the same period", async () => {
    const period = {
      state: "SUBMITTED",
      submittedByAccountId: DIRECTOR_ACCOUNT,
      resultCount: 5,
      lastCalculatedAt: "2026-09-20T00:00:00.000Z",
    };
    const { response } = await call("director", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("approve"),
      period,
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("PAYROLL_SELF_APPROVAL");
  });

  it("lets a different director approve, and records who", async () => {
    const { response, audits, updates } = await call("director", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("approve"),
      period: {
        state: "SUBMITTED",
        submittedByAccountId: HC_ACCOUNT,
        resultCount: 5,
        lastCalculatedAt: "2026-09-20T00:00:00.000Z",
      },
    });
    expect(response.statusCode).toBe(200);
    expect(audits).toEqual(["payroll.period.approved"]);
    expect(updates[0]).toContain("approved_by_account_id");
  });

  it("lets the director approve although an input arrived while the period was submitted", async () => {
    const { response } = await call("director", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("approve"),
      period: {
        state: "SUBMITTED",
        submittedByAccountId: HC_ACCOUNT,
        resultCount: 5,
        lastCalculatedAt: "2026-09-20T00:00:00.000Z",
        inputCount: 9,
        calculatedInputCount: 3,
      },
    });
    expect(response.statusCode).toBe(200);
  });

  it("still refuses approval while a blocker stands", async () => {
    const { response } = await call("director", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("approve"),
      period: { state: "SUBMITTED", submittedByAccountId: HC_ACCOUNT, resultCount: 5, blockerCount: 1 },
    });
    expect(response.json().code).toBe("PAYROLL_BLOCKERS_PRESENT");
  });

  it("requires a reason to return a submitted period", async () => {
    const period = { state: "SUBMITTED", submittedByAccountId: HC_ACCOUNT };
    const without = await call("director", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("return"),
      period,
    });
    expect(without.response.json().code).toBe("PAYROLL_REASON_REQUIRED");

    const withReason = await call("director", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("return", "Jam mengajar belum diperbarui"),
      period,
    });
    expect(withReason.response.json().period.state).toBe("COLLECTING");
    expect(withReason.updates[0]).toContain("submitted_by_account_id = NULL");
    // The reason is kept where human capital can read it, not only counted.
    expect(withReason.transitions[0]).toMatchObject({
      action: "return",
      fromState: "SUBMITTED",
      toState: "COLLECTING",
      reason: "Jam mengajar belum diperbarui",
    });
  });

  it("clears the submission when a period is returned, so the next submitter is recorded afresh", async () => {
    const { updates } = await call("director", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("return", "Ada input yang salah"),
      period: { state: "SUBMITTED", submittedByAccountId: HC_ACCOUNT },
    });
    expect(updates[0]).toContain("submitted_at = NULL");
  });

  it("confirms payment only with the finance permission", async () => {
    const period = { state: "APPROVED" };
    expect((await call("hc", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("confirm_payment"),
      period,
    })).response.statusCode).toBe(403);

    const { response, audits } = await call("finance", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("confirm_payment"),
      period,
    });
    expect(response.json().period.state).toBe("PAYMENT_CONFIRMED");
    expect(audits).toEqual(["payroll.payment.confirmed"]);
  });

  it("returns an approved reopen to collecting and counts it", async () => {
    const { response, updates } = await call("director", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("approve_reopen"),
      period: { state: "REOPEN_REQUESTED", stateBeforeReopenRequest: "PUBLISHED" },
    });
    expect(response.json().period.state).toBe("COLLECTING");
    expect(updates[0]).toContain("reopen_count = reopen_count + 1");
    // A period back in COLLECTING must not still read as approved and paid.
    for (const column of ["approved_by_account_id = NULL", "payment_confirmed_at = NULL", "published_at = NULL"]) {
      expect(updates[0]).toContain(column);
    }
  });

  it("puts a rejected reopen back where the period was", async () => {
    const { response } = await call("director", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("reject_reopen", "Selisihnya ditangani periode berikutnya"),
      period: { state: "REOPEN_REQUESTED", stateBeforeReopenRequest: "PAYMENT_CONFIRMED" },
    });
    expect(response.json().period.state).toBe("PAYMENT_CONFIRMED");
  });

  it("refuses a repeated action rather than moving the period twice", async () => {
    const { response, updates, audits } = await call("hc", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("publish"),
      period: { state: "PUBLISHED" },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("PAYROLL_STATE_CONFLICT");
    expect(updates).toEqual([]);
    expect(audits).toEqual([]);
  });

  it("refuses to write when another actor moved the period first", async () => {
    const { response } = await call("hc", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      ...transition("start_collecting"),
      period: { state: "DRAFT" },
      versionRace: true,
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("PAYROLL_STATE_CONFLICT");
  });

  it("refuses an action it does not know", async () => {
    const { response } = await call("hc", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      payload: { action: "delete_everything" },
      period: { state: "DRAFT" },
    });
    expect(response.statusCode).toBe(400);
  });
});


describe("PAY-003 period inputs", () => {
  const collecting = { state: "COLLECTING" };

  it("records an input and audits the batch without naming an amount", async () => {
    const { response, inputWrites, audits } = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
      period: collecting,
      payload: { inputs: [{ employmentId: EMPLOYMENT_ID, inputKey: "OTHER_INCOME", value: 5 }] },
    });
    expect(response.statusCode).toBe(200);
    expect(inputWrites).toEqual([{ employmentId: EMPLOYMENT_ID, inputKey: "OTHER_INCOME", value: 5 }]);
    expect(audits).toEqual(["payroll.period.inputs_recorded"]);
  });

  // PAY-003 section 5.6: the count is a cacahan, mirrored from migration 0197 so the refusal is
  // a 400 that names the field rather than a failed INSERT read back as a generic message.
  it("refuses a Pj. Media content count that is not a whole number at or above zero", async () => {
    for (const value of [2.5, -1]) {
      const { response } = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
        period: collecting,
        payload: { inputs: [{ employmentId: EMPLOYMENT_ID, inputKey: "PJ_MEDIA_CONTENT_COUNT", value }] },
      });
      expect(response.statusCode).toBe(400);
    }
  });

  it("accepts a whole Pj. Media content count, zero included", async () => {
    for (const value of [0, 12]) {
      const { response, inputWrites } = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
        period: collecting,
        payload: { inputs: [{ employmentId: EMPLOYMENT_ID, inputKey: "PJ_MEDIA_CONTENT_COUNT", value }] },
      });
      expect(response.statusCode).toBe(200);
      expect(inputWrites).toEqual([{ employmentId: EMPLOYMENT_ID, inputKey: "PJ_MEDIA_CONTENT_COUNT", value }]);
    }
  });

  it("refuses an actor without payroll.inputs.manage", async () => {
    for (const persona of ["director", "finance", "employee", "board"] as const) {
      const { response } = await call(persona, "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
        period: collecting,
        payload: { inputs: [{ employmentId: EMPLOYMENT_ID, inputKey: "OTHER_INCOME", value: 5 }] },
      });
      expect(response.statusCode).toBe(403);
    }
  }, 20_000);

  // Owner decision, 11 December 2026 (DRAFT): recorded, not refused, and counted in the audit
  // event so the pattern the old refusal was written to catch is still visible.
  it("records an input for the actor's own employment and counts it in the audit event", async () => {
    const { response, inputWrites, auditPayloads } = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
      period: collecting,
      payload: { inputs: [{ employmentId: OWN_EMPLOYMENT_ID, inputKey: "OTHER_INCOME", value: 5 }] },
    });
    expect(response.statusCode).toBe(200);
    expect(inputWrites).toHaveLength(1);
    expect(auditPayloads.at(-1)).toMatchObject({
      action: "payroll.period.inputs_recorded",
      payload: { self_edit_rows: 1 },
    });
  });

  it("requires a reason for the inputs that change pay by hand", async () => {
    for (const inputKey of ["ADJUSTMENT", "ARREARS", "PRORATION_FACTOR", "FULL_PAY_DESPITE_LEAVING"]) {
      const { response } = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
        period: collecting,
        payload: { inputs: [{ employmentId: EMPLOYMENT_ID, inputKey, value: 1 }] },
      });
      expect(response.json().code).toBe("PAYROLL_REASON_REQUIRED");
    }
  }, 20_000);

  it("requires the decision an adjustment rests on", async () => {
    const { response } = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
      period: collecting,
      payload: { inputs: [{ employmentId: EMPLOYMENT_ID, inputKey: "ADJUSTMENT", value: -500_000, reason: "koreksi" }] },
    });
    expect(response.json().code).toBe("PAYROLL_DECISION_REQUIRED");
  });

  it("refuses to change inputs once a period has left the working phase", async () => {
    for (const state of ["SUBMITTED", "APPROVED", "PAYMENT_CONFIRMED", "PUBLISHED"]) {
      const { response } = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
        period: { state },
        payload: { inputs: [{ employmentId: EMPLOYMENT_ID, inputKey: "OTHER_INCOME", value: 5 }] },
      });
      expect(response.statusCode).toBe(409);
    }
  }, 20_000);

  it("removes one input and records that it went", async () => {
    const { response, deletes, audits, auditPayloads } = await call(
      "hc",
      "DELETE",
      `/payroll/periods/${PERIOD_ID}/inputs/${EMPLOYMENT_ID}/OTHER_INCOME`,
      { period: collecting },
    );
    expect(response.statusCode).toBe(204);
    expect(deletes).toEqual([`${EMPLOYMENT_ID}:OTHER_INCOME`]);
    expect(audits).toEqual(["payroll.period.input_removed"]);
    expect(auditPayloads.at(-1)?.payload).toMatchObject({ self_edit: false });
  });

  // The marker is on every removal, false included: see the owner decision of 11 December 2026.
  it("removes the actor's own input and marks the audit event", async () => {
    const { response, deletes, auditPayloads } = await call(
      "hc",
      "DELETE",
      `/payroll/periods/${PERIOD_ID}/inputs/${OWN_EMPLOYMENT_ID}/OTHER_INCOME`,
      { period: collecting },
    );
    expect(response.statusCode).toBe(204);
    expect(deletes).toEqual([`${OWN_EMPLOYMENT_ID}:OTHER_INCOME`]);
    expect(auditPayloads.at(-1)?.payload).toMatchObject({ self_edit: true });
  });

  it("refuses an input key it does not know", async () => {
    const { response } = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
      period: collecting,
      payload: { inputs: [{ employmentId: EMPLOYMENT_ID, inputKey: "BONUS_SIAPA_SAJA", value: 1 }] },
    });
    expect(response.statusCode).toBe(400);
  });
});

describe("PAY-003 calculation", () => {
  it("calculates a collecting period and writes one audit event, with aggregates only", async () => {
    const { response, audits } = await call("hc", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      period: { state: "COLLECTING" },
      payload: { action: "calculate" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().period.state).toBe("CALCULATED");
    expect(audits).toEqual(["payroll.period.calculated"]);
  });

  it("refuses to calculate a period that has already left its working phase", async () => {
    for (const state of ["SUBMITTED", "APPROVED", "PUBLISHED"]) {
      const { response } = await call("hc", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
        period: { state },
        payload: { action: "calculate" },
      });
      expect(response.statusCode).toBe(409);
    }
  }, 20_000);

  it("refuses to calculate when no policy covers the pay date", async () => {
    const { response, audits } = await call("hc", "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
      period: { state: "COLLECTING" },
      payload: { action: "calculate" },
      policyComplete: false,
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("PAYROLL_POLICY_MISSING");
    expect(audits).toEqual([]);
  });

  it("lets only payroll.calculate run it", async () => {
    for (const persona of ["director", "finance", "employee"] as const) {
      const { response } = await call(persona, "POST", `/payroll/periods/${PERIOD_ID}/transitions`, {
        period: { state: "COLLECTING" },
        payload: { action: "calculate" },
      });
      expect(response.statusCode).toBe(403);
    }
  }, 20_000);
});

describe("PAY-003 results", () => {
  it("records every read of per-person pay", async () => {
    const { response, audits } = await call("director", "GET", `/payroll/periods/${PERIOD_ID}/results`, {
      period: { state: "APPROVED" },
    });
    expect(response.statusCode).toBe(200);
    expect(audits).toEqual(["payroll.report.read"]);
  });

  it("refuses a reader with no payroll permission", async () => {
    for (const persona of ["employee", "board", "super_admin"] as const) {
      const { response } = await call(persona, "GET", `/payroll/periods/${PERIOD_ID}/results`, {
        period: { state: "APPROVED" },
      });
      expect(response.statusCode).toBe(403);
    }
  }, 20_000);

  it("keeps the figures from report readers until the period is approved", async () => {
    for (const state of ["DRAFT", "COLLECTING", "CALCULATED", "SUBMITTED"]) {
      const { response } = await call("director", "GET", `/payroll/periods/${PERIOD_ID}/results`, {
        period: { state },
      });
      expect(response.statusCode).toBe(409);
      expect(response.json().code).toBe("PAYROLL_NOT_APPROVED_YET");
    }
  }, 20_000);

  it("still shows them to the people running the period", async () => {
    const { response } = await call("hc", "GET", `/payroll/periods/${PERIOD_ID}/results`, {
      period: { state: "CALCULATED" },
    });
    expect(response.statusCode).toBe(200);
  });
});

describe("PAY-003 per-person read (section 7.3)", () => {
  const perPerson = ["results", "inputs", "variance"].map((path) => `/payroll/periods/${PERIOD_ID}/${path}`);
  const report = `/payroll/periods/${PERIOD_ID}/report`;

  it("keeps every figure from the module administrator, who runs the lifecycle", async () => {
    for (const state of ["CALCULATED", "APPROVED"]) {
      for (const url of [...perPerson, report]) {
        const { response, audits } = await call("module_admin", "GET", url, {
          period: { state },
          hasPreviousPeriod: true,
        });
        expect(response.statusCode, `${state} ${url}`).toBe(403);
        expect(response.json().code).toBe("PAYROLL_FORBIDDEN");
        expect(audits).toEqual([]);
      }
    }
  }, 40_000);

  it("still lets the module administrator open the period itself", async () => {
    const { response } = await call("module_admin", "GET", `/payroll/periods/${PERIOD_ID}`, {
      period: { state: "COLLECTING" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().period.readAccess).toEqual({ report: false, perPerson: false, transfers: false });
  });

  it("opens the aggregate report, and nothing per person, to a report-only reader", async () => {
    const aggregate = await call("report_only", "GET", report, { period: { state: "APPROVED" } });
    expect(aggregate.response.statusCode).toBe(200);
    for (const url of perPerson) {
      const { response } = await call("report_only", "GET", url, { period: { state: "APPROVED" }, hasPreviousPeriod: true });
      expect(response.statusCode, url).toBe(403);
    }
  }, 20_000);

  it("gives a decision without a read permission no figure at all", async () => {
    for (const url of [...perPerson, report]) {
      const { response } = await call("approver_only", "GET", url, { period: { state: "APPROVED" }, hasPreviousPeriod: true });
      expect(response.statusCode, url).toBe(403);
    }
  }, 20_000);

  it("opens the per-person figures to the director and the finance lead once approved", async () => {
    for (const persona of ["director", "finance"] as const) {
      for (const url of perPerson) {
        const { response } = await call(persona, "GET", url, { period: { state: "APPROVED" }, hasPreviousPeriod: true });
        expect(response.statusCode, `${persona} ${url}`).toBe(200);
      }
    }
  }, 40_000);

  it("keeps them from the director until approval, and shows them to human capital throughout", async () => {
    for (const url of perPerson) {
      const director = await call("director", "GET", url, { period: { state: "SUBMITTED" }, hasPreviousPeriod: true });
      expect(director.response.statusCode, url).toBe(409);
      const hc = await call("hc", "GET", url, { period: { state: "CALCULATED" }, hasPreviousPeriod: true });
      expect(hc.response.statusCode, url).toBe(200);
    }
  }, 40_000);

  it("tells each reader which panels they may open", async () => {
    const expected = {
      hc: { report: true, perPerson: true, transfers: false },
      director: { report: true, perPerson: true, transfers: false },
      finance: { report: true, perPerson: true, transfers: true },
      report_only: { report: true, perPerson: false, transfers: false },
      approver_only: { report: false, perPerson: false, transfers: false },
    } as const;
    for (const [persona, access] of Object.entries(expected)) {
      const { response } = await call(persona as Persona, "GET", `/payroll/periods/${PERIOD_ID}`);
      expect(response.json().period.readAccess, persona).toEqual(access);
    }
  }, 40_000);
});

describe("PAY-003 input ranges", () => {
  it("refuses a proration factor the database would reject anyway", async () => {
    for (const value of [0, 1.5, -0.5]) {
      const { response } = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
        period: { state: "COLLECTING" },
        payload: {
          inputs: [{ employmentId: EMPLOYMENT_ID, inputKey: "PRORATION_FACTOR", value, reason: "masuk pertengahan bulan" }],
        },
      });
      expect(response.statusCode).toBe(400);
    }
  }, 20_000);

  it("refuses a negative count, hour or amount", async () => {
    const { response } = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
      period: { state: "COLLECTING" },
      payload: { inputs: [{ employmentId: EMPLOYMENT_ID, inputKey: "OTHER_INCOME", value: -4 }] },
    });
    expect(response.statusCode).toBe(400);
  });

  it("accepts a negative adjustment, which is the one input that may be", async () => {
    const { response } = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
      period: { state: "COLLECTING" },
      payload: {
        inputs: [{
          employmentId: EMPLOYMENT_ID,
          inputKey: "ADJUSTMENT",
          value: -500_000,
          reason: "koreksi kualifikasi khusus",
          decisionReference: "SK-UJI-001",
        }],
      },
    });
    expect(response.statusCode).toBe(200);
  });
});


describe("PAY-003 attendance-derived inputs", () => {
  const url = `/payroll/periods/${PERIOD_ID}/inputs/from-attendance`;

  it("stores approved overtime and contract attendance as ATTENDANCE inputs", async () => {
    const { response, inputWrites, audits } = await call("hc", "POST", url, {
      period: { state: "COLLECTING" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      overtimeCount: 1,
      attendanceCount: 1,
      clearedCount: 2,
      ownCount: 0,
    });
    expect(inputWrites).toEqual([
      { employmentId: EMPLOYMENT_ID, inputKey: "OVERTIME_HOURS", value: 2 },
      { employmentId: EMPLOYMENT_ID, inputKey: "CONTRACT_ATTENDANCE_DAYS", value: 18 },
    ]);
    expect(audits).toEqual(["payroll.period.attendance_resolved"]);
  });

  // Owner decision, 11 December 2026 (DRAFT): the actor's own rows are resolved like the rest
  // and counted, where they used to be left out of the write altogether.
  it("resolves the actor's own attendance rows and counts them", async () => {
    const { response, inputWrites, auditPayloads } = await call("hc", "POST", url, {
      period: { state: "COLLECTING" },
      attendanceIsOwn: true,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ overtimeCount: 1, attendanceCount: 1, ownCount: 2 });
    expect(inputWrites).toEqual([
      { employmentId: OWN_EMPLOYMENT_ID, inputKey: "OVERTIME_HOURS", value: 2 },
      { employmentId: OWN_EMPLOYMENT_ID, inputKey: "CONTRACT_ATTENDANCE_DAYS", value: 18 },
    ]);
    expect(auditPayloads.at(-1)?.payload).toMatchObject({ own_count: 2 });
  });

  it("clears what an earlier resolve wrote before writing again", async () => {
    const { deletes } = await call("hc", "POST", url, { period: { state: "COLLECTING" } });
    expect(deletes).toEqual(["attendance_sweep"]);
  });

  it("needs payroll.inputs.manage", async () => {
    for (const persona of ["director", "finance", "employee", "board", "super_admin"] as const) {
      const { response } = await call(persona, "POST", url, { period: { state: "COLLECTING" } });
      expect(response.statusCode).toBe(403);
    }
  }, 20_000);

  it("refuses once the period has left its working phase", async () => {
    for (const state of ["SUBMITTED", "APPROVED", "PUBLISHED"]) {
      const { response, inputWrites } = await call("hc", "POST", url, { period: { state } });
      expect(response.statusCode).toBe(409);
      expect(inputWrites).toEqual([]);
    }
  }, 20_000);
});


describe("PAY-003 period report", () => {
  const url = `/payroll/periods/${PERIOD_ID}/report`;

  it("gives the director totals per unit and per component, with no account anywhere", async () => {
    const { response, audits } = await call("director", "GET", url, { period: { state: "APPROVED" } });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.report.totals.payable).toBe("5600000");
    expect(body.report.byUnit).toHaveLength(1);
    expect(body.report.byComponent).toHaveLength(1);
    expect(JSON.stringify(body)).not.toContain("bankAccount");
    expect(audits).toEqual(["payroll.report.read"]);
  });

  it("keeps it from report readers until the period is approved", async () => {
    const { response } = await call("director", "GET", url, { period: { state: "CALCULATED" } });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("PAYROLL_NOT_APPROVED_YET");
  });

  it("still shows it to the people running the period", async () => {
    const { response } = await call("hc", "GET", url, { period: { state: "CALCULATED" } });
    expect(response.statusCode).toBe(200);
  });

  // Section 7.6: the calculation's totals stay as they are; the totals the slips
  // state are given beside them.
  it("states the slip totals as the calculation's own while no PAYSLIP_LAYOUT version is in force", async () => {
    const { response } = await call("director", "GET", url, { period: { state: "APPROVED" } });
    const { report } = response.json();
    expect(report.totals).toMatchObject({ gross: "6000000", deductions: "400000", net: "5600000" });
    expect(report.payslipTotals).toEqual({
      employerBlock: false,
      gross: "6000000",
      deductions: "400000",
      source: "KEBIJAKAN",
      layoutUnreadable: false,
    });
  });

  it("states the slip totals without the employer-borne BPJS Kesehatan pair under the block layout", async () => {
    const { response } = await call("director", "GET", url, {
      period: { state: "APPROVED" },
      payslipLayout: { source: "Keputusan owner uji", employerBlock: true },
    });
    const { report } = response.json();
    // The calculation's totals do not move; both slip totals drop by the same 300.000, so net is equal.
    expect(report.totals).toMatchObject({ gross: "6000000", deductions: "400000", net: "5600000", payable: "5600000" });
    expect(report.payslipTotals).toEqual({
      employerBlock: true,
      gross: "5700000",
      deductions: "100000",
      source: "KEBIJAKAN",
      layoutUnreadable: false,
    });
    expect(BigInt(report.payslipTotals.gross) - BigInt(report.payslipTotals.deductions)).toBe(BigInt(report.totals.net));
  });

  // Review finding 1 of PR #378: the report used to read an unreadable layout row as the earlier
  // layout without a word, while "Siapkan slip" refused with 409. It now says so.
  it("says on the report that the layout version in force does not parse", async () => {
    const { response } = await call("director", "GET", url, {
      period: { state: "APPROVED" },
      payslipLayout: { employerBlock: true },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().report.payslipTotals).toEqual({
      employerBlock: false,
      gross: "6000000",
      deductions: "400000",
      source: "KEBIJAKAN",
      layoutUnreadable: true,
    });
  });

  // Review finding 2 of PR #378: once the slips are out, the report states what they say, so a
  // backdated PAYSLIP_LAYOUT version cannot move the figure beside slips already in hand.
  it("reads the totals from the drafted slips once every result has one", async () => {
    const { response } = await call("director", "GET", url, {
      period: { state: "APPROVED" },
      payslipLayout: { source: "Keputusan owner uji", employerBlock: true },
      draftedSlips: { slipCount: 2, gross: "5700000", deductions: "100000", employerBlock: true },
    });
    expect(response.json().report.payslipTotals).toEqual({
      employerBlock: true,
      gross: "5700000",
      deductions: "100000",
      source: "SLIP",
      layoutUnreadable: false,
    });
  });

  // Item 1 of the independent review: a period reopened and recalculated without redrafting has a
  // gap between slip gross and calculation gross too, and that gap is not the block.
  it("does not call stale slips a block layout just because their totals differ", async () => {
    const { response } = await call("director", "GET", url, {
      period: { state: "APPROVED" },
      draftedSlips: { slipCount: 2, gross: "5400000", deductions: "100000", employerBlock: false },
    });
    expect(response.json().report.payslipTotals).toEqual({
      employerBlock: false,
      gross: "5400000",
      deductions: "100000",
      source: "SLIP",
      layoutUnreadable: false,
    });
  });

  it("reports an unreadable layout policy even when the figures come from the slips", async () => {
    const { response } = await call("director", "GET", url, {
      period: { state: "APPROVED" },
      payslipLayout: { employerBlock: true },
      draftedSlips: { slipCount: 2, gross: "5700000", deductions: "100000", employerBlock: true },
    });
    expect(response.json().report.payslipTotals).toMatchObject({ source: "SLIP", layoutUnreadable: true });
  });

  it("falls back to the layout in force while only some of the slips are drafted", async () => {
    const { response } = await call("director", "GET", url, {
      period: { state: "APPROVED" },
      draftedSlips: { slipCount: 1, gross: "2850000", deductions: "50000", employerBlock: true },
    });
    expect(response.json().report.payslipTotals).toMatchObject({ source: "KEBIJAKAN", gross: "6000000" });
  });

  it("is closed to the board and to anyone without a payroll permission", async () => {
    for (const persona of ["board", "employee", "super_admin"] as const) {
      const { response } = await call(persona, "GET", url, { period: { state: "APPROVED" } });
      expect(response.statusCode).toBe(403);
    }
  }, 20_000);
});

describe("PAY-003 transfer list", () => {
  const url = `/payroll/periods/${PERIOD_ID}/transfers`;

  it("gives finance the accounts to pay into, and records the read", async () => {
    const { response, audits } = await call("finance", "GET", url, { period: { state: "APPROVED" } });
    expect(response.statusCode).toBe(200);
    expect(response.json().transfers[0].bankAccountNumber).toBe("0000000001");
    expect(audits).toEqual(["payroll.report.read"]);
  });

  it("is closed to the director, who may approve but not see accounts", async () => {
    const { response } = await call("director", "GET", url, { period: { state: "APPROVED" } });
    expect(response.statusCode).toBe(403);
  });

  it("is closed to human capital", async () => {
    const { response } = await call("hc", "GET", url, { period: { state: "APPROVED" } });
    expect(response.statusCode).toBe(403);
  });

  it("refuses before the period is approved", async () => {
    const { response } = await call("finance", "GET", url, { period: { state: "CALCULATED" } });
    expect(response.statusCode).toBe(409);
  });

  it("exports CSV as an attachment, still no-store", async () => {
    const { response, audits } = await call("finance", "GET", `${url}?format=csv`, {
      period: { state: "PAYMENT_CONFIRMED" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/csv");
    expect(response.headers["content-disposition"]).toContain("daftar-transfer-2026-09.csv");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toContain(`"'0000000001"`);
    expect(audits).toEqual(["payroll.report.read"]);
  });
});

describe("PAY-003 input rules on the period", () => {
  it("tells the screen which inputs are typed by hand and which carry a reason", async () => {
    const { response } = await call("hc", "GET", `/payroll/periods/${PERIOD_ID}`, {
      period: { state: "COLLECTING" },
    });
    expect(response.statusCode).toBe(200);
    const rules = response.json().period.inputRules;
    // Overtime and PKWT attendance come from the resolver, so they are not
    // offered by hand: typing one would be thrown away by the next resolve.
    expect(rules.manual).not.toContain("OVERTIME_HOURS");
    expect(rules.manual).not.toContain("CONTRACT_ATTENDANCE_DAYS");
    expect(rules.manual).toContain("ADJUSTMENT");
    expect(rules.manual).not.toContain("THR_AVERAGE_WAGE");
    // PAY-003 section 5.6: the content count is typed per period, and needs no reason.
    expect(rules.manual).toContain("PJ_MEDIA_CONTENT_COUNT");
    expect(rules.reasonRequired).not.toContain("PJ_MEDIA_CONTENT_COUNT");
    expect(rules.reasonRequired).toEqual([
      "ADJUSTMENT", "ARREARS", "PRORATION_FACTOR", "FULL_PAY_DESPITE_LEAVING", "THR_AVERAGE_WAGE",
    ]);
    expect(rules.decisionRequired).toEqual(["ADJUSTMENT", "THR_AVERAGE_WAGE"]);
  });

  it("refuses a key the attendance resolver owns", async () => {
    const { response } = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
      period: { state: "COLLECTING" },
      payload: { inputs: [{ employmentId: EMPLOYMENT_ID, inputKey: "OVERTIME_HOURS", value: 4 }] },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("PAYROLL_INPUT_RESOLVER_OWNED");
  });

  it("says whether the period still accepts a change", async () => {
    const collecting = await call("hc", "GET", `/payroll/periods/${PERIOD_ID}`, {
      period: { state: "CALCULATED" },
    });
    expect(collecting.response.json().period.inputRules.editable).toBe(true);

    const approved = await call("hc", "GET", `/payroll/periods/${PERIOD_ID}`, {
      period: { state: "APPROVED" },
    });
    expect(approved.response.json().period.inputRules.editable).toBe(false);
  });

  it("refuses by the same lists it published", async () => {
    const withoutReason = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
      period: { state: "COLLECTING" },
      payload: { inputs: [{ employmentId: EMPLOYMENT_ID, inputKey: "ARREARS", value: 100000 }] },
    });
    expect(withoutReason.response.statusCode).toBe(400);
    expect(withoutReason.response.json().code).toBe("PAYROLL_REASON_REQUIRED");

    const withoutDecision = await call("hc", "PUT", `/payroll/periods/${PERIOD_ID}/inputs`, {
      period: { state: "COLLECTING" },
      payload: {
        inputs: [{ employmentId: EMPLOYMENT_ID, inputKey: "ADJUSTMENT", value: 250000, reason: "SK kenaikan" }],
      },
    });
    expect(withoutDecision.response.statusCode).toBe(400);
    expect(withoutDecision.response.json().code).toBe("PAYROLL_DECISION_REQUIRED");
  });
});

describe("PAY-003 variance", () => {
  const url = `/payroll/periods/${PERIOD_ID}/variance`;

  it("reports what moved since the previous period", async () => {
    const { response, audits } = await call("hc", "GET", url, { period: { state: "CALCULATED" } });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.variances).toHaveLength(1);
    expect(body.variances[0]).toMatchObject({ componentCode: "PERF", delta: "300000" });
    expect(body.threshold).toEqual({ relative: 0.1, absolute: 50_000, manualInput: 1_000_000 });
    expect(audits).toEqual(["payroll.report.read"]);
    // Only the people a variance row is about: payroll.calculate opens this
    // comparison but not the result list, so the whole roster must not leak.
    expect(body.employees).toEqual([
      { employmentId: body.variances[0].employmentId, employeeNumber: "YSQ-0001", fullName: "Pegawai Uji" },
    ]);
  });

  it("answers plainly when there is no earlier period to compare against", async () => {
    const { response } = await call("hc", "GET", url, {
      period: { state: "CALCULATED" },
      hasPreviousPeriod: false,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ previousPeriodId: null, threshold: null, variances: [], employees: [] });
  });

  it("keeps it from report readers until the period is approved", async () => {
    const { response } = await call("director", "GET", url, { period: { state: "CALCULATED" } });
    expect(response.statusCode).toBe(409);
  });
});

describe("PAY-005 readiness route", () => {
  it.each(["hc", "module_admin"] as const)("lets %s run the check for a month without a period", async (persona) => {
    const { response, audits } = await call(persona, "GET", "/payroll/readiness?month=2027-01");
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    const body = response.json();
    expect(body.scope).toMatchObject({
      periodId: null,
      periodMonth: "2027-01-01",
      periodStart: "2027-01-01",
      periodEnd: "2027-01-31",
      payDate: "2027-01-25",
    });
    expect(body.report.canOpen).toBe(true);
    // Reading is not recorded; exporting is.
    expect(audits).toEqual([]);
  });

  it.each(["director", "finance", "approver_only", "report_only", "employee", "super_admin", "board"] as const)(
    "refuses %s",
    async (persona) => {
      const { response } = await call(persona, "GET", "/payroll/readiness?month=2027-01");
      expect(response.statusCode).toBe(403);
    },
  );

  it("refuses an anonymous caller", async () => {
    expect((await call("anonymous", "GET", "/payroll/readiness?month=2027-01")).response.statusCode).toBe(401);
  });

  it.each(["", "?month=2027-13", `?month=2027-01&periodId=${PERIOD_ID}`, "?periodId=bukan-uuid"])(
    "refuses the query %s",
    async (query) => {
      expect((await call("hc", "GET", `/payroll/readiness${query}`)).response.statusCode).toBe(400);
    },
  );

  it("uses the period's own dates when asked for a period", async () => {
    const { response } = await call("hc", "GET", `/payroll/readiness?periodId=${PERIOD_ID}`, {
      period: { state: "DRAFT" },
      readinessBlocked: true,
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.scope).toMatchObject({ periodId: PERIOD_ID, periodState: "DRAFT", payDate: "2026-09-25" });
    expect(body.report.canOpen).toBe(false);
    expect(body.report.rows[0]).toMatchObject({
      employeeNumber: "UJI-0001",
      status: "BLOCKING",
      findings: expect.arrayContaining([
        expect.objectContaining({ code: "PROFILE_MISSING", severity: "BLOCKING", fix: "PROFILE" }),
      ]),
    });
  });

  it("refuses a THR period", async () => {
    const { response } = await call("hc", "GET", `/payroll/readiness?periodId=${PERIOD_ID}`, {
      period: { state: "DRAFT", kind: "THR" },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("PAYROLL_READINESS_NOT_APPLICABLE");
  });

  it("exports CSV with a byte order mark and records the export", async () => {
    const { response, audits, auditPayloads } = await call("hc", "GET", "/payroll/readiness?month=2026-09&format=csv", {
      readinessBlocked: true,
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/csv");
    expect(response.headers["content-disposition"]).toContain("kesiapan-payroll-2026-09.csv");
    expect(response.body.startsWith("\uFEFF")).toBe(true);
    expect(response.body).toContain("\r\n");
    expect(response.body).toContain("PROFILE_MISSING");
    expect(audits).toEqual(["payroll.readiness.exported"]);
    expect(auditPayloads[0]?.payload).toEqual({ pay_date: "2026-09-25", row_count: 1 });
  });
});

describe("PAY-007 salary simulation route", () => {
  const raise = { month: "2027-01", scenario: { kind: "PERCENT", percent: 5 } };

  it.each(["hc", "director", "finance"] as const)("lets %s, a per-person reader, run a scenario", async (persona) => {
    const { response, audits, auditPayloads, updates, transitions, inputWrites, deletes } = await call(
      persona, "POST", "/payroll/salary-simulation", { payload: raise, readinessBlocked: true },
    );
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    const body = response.json();
    expect(body.scope).toMatchObject({ periodId: null, periodMonth: "2027-01-01", payDate: "2027-01-25" });
    expect(body.report.scenario).toEqual({ kind: "PERCENT", percent: 5 });
    expect(body.report.rows.length + body.report.excluded.length).toBe(1);
    // Read-only: nothing but the audit of who looked.
    expect([updates, transitions, inputWrites, deletes]).toEqual([[], [], [], []]);
    expect(audits).toEqual(["payroll.salary_simulation.read"]);
    expect(auditPayloads[0]?.payload).toMatchObject({ pay_date: "2027-01-25", scenario_kind: "PERCENT", percent: 5 });
  });

  it.each(["module_admin", "report_only", "approver_only", "employee", "super_admin", "board"] as const)(
    "refuses %s, who may not read anyone's pay",
    async (persona) => {
      const { response, audits } = await call(persona, "POST", "/payroll/salary-simulation", { payload: raise });
      expect(response.statusCode).toBe(403);
      expect(audits).toEqual([]);
    },
  );

  it("refuses an anonymous caller", async () => {
    expect((await call("anonymous", "POST", "/payroll/salary-simulation", { payload: raise })).response.statusCode).toBe(401);
  });

  it.each([
    {},
    { month: "2027-13", scenario: { kind: "PERCENT", percent: 5 } },
    { month: "0000-01", scenario: { kind: "PERCENT", percent: 5 } },
    { month: "2027-01", scenario: { kind: "PERCENT", percent: 5 }, unitId: "semua" },
    { month: "2027-01", scenario: { kind: "PERCENT", percent: 0 } },
    { month: "2027-01", scenario: { kind: "PERCENT", percent: 150 } },
    { month: "2027-01", scenario: { kind: "PERCENT", percent: 5, educations: ["S1", "S1"] } },
    { month: "2027-01", scenario: { kind: "SCALE", scale: {} } },
    { month: "2027-01", scenario: { kind: "SCALE", scale: { S9: [1] } } },
    { month: "2027-01", scenario: { kind: "SCALE", scale: { S1: [-1] } } },
  ])("refuses the scenario %j", async (payload) => {
    const { response, audits } = await call("hc", "POST", "/payroll/salary-simulation", { payload });
    expect(response.statusCode).toBe(400);
    expect(response.json().code).toBe("PAYROLL_INVALID_SIMULATION");
    expect(audits).toEqual([]);
  });

  it("narrows the employee table to employees without a unit", async () => {
    const { response } = await call("hc", "POST", "/payroll/salary-simulation", {
      payload: { ...raise, unitId: "none" }, readinessBlocked: true,
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.report.rows.every((row: { unitId: string | null }) => row.unitId === null)).toBe(true);
    expect(body.rowsPage.total).toBe(body.report.rows.length);
  });

  it("refuses when the policy for the pay date is incomplete", async () => {
    const { response } = await call("hc", "POST", "/payroll/salary-simulation", { payload: raise, policyComplete: false });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("PAYROLL_POLICY_UNAVAILABLE");
  });

  it("exports per employee and per unit as CSV and records each export", async () => {
    const employees = await call("hc", "POST", "/payroll/salary-simulation", {
      payload: { ...raise, format: "csv" }, readinessBlocked: true,
    });
    expect(employees.response.statusCode).toBe(200);
    expect(employees.response.headers["content-type"]).toContain("text/csv");
    expect(employees.response.headers["content-disposition"]).toContain("simulasi-gaji-pegawai-2027-01.csv");
    expect(employees.response.body.startsWith("﻿")).toBe(true);
    expect(employees.response.body).toContain("Selisih biaya yayasan");
    expect(employees.audits).toEqual(["payroll.salary_simulation.exported"]);
    expect(employees.auditPayloads[0]?.payload).toMatchObject({ view: "employees" });

    const units = await call("hc", "POST", "/payroll/salary-simulation", {
      payload: { ...raise, format: "csv", view: "units" }, readinessBlocked: true,
    });
    expect(units.response.headers["content-disposition"]).toContain("simulasi-gaji-unit-2027-01.csv");
    expect(units.response.body).toContain("\"Total\"");
    expect(units.auditPayloads[0]?.payload).toMatchObject({ view: "units" });
  });
});
