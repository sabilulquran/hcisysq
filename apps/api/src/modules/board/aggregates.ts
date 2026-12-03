import type { Pool } from "pg";

import { anyStructureRow, structuralLineManagers } from "../organization/structure-line.js";
import { jakartaBusinessDate } from "../organization/jakarta-date.js";

// ORG-003 aggregates, shared by GET /board/dashboard and the ORG-010 governance summary.
// Aggregate only: no names, numbers, contact data or per-person rows leave this module.
//
// EMP-005 S2B §8.7: every employee population here is the one HCIS manages. A
// record marked "di luar pengelolaan HCIS" (BUMY staff, Pengurus Yayasan) is
// kept and readable elsewhere but is not counted — not as active, not in the
// total, not in the unit or status distribution.
const MANAGED = "management_scope = 'MANAGED'";

export interface EmployeeStatusCounts {
  active: number;
  inactive: number;
  resigned: number;
  total: number;
}

export interface EntitlementCounts {
  education: number;
  nonEducation: number;
  unclassified: number;
}

export interface ReadinessCounts {
  activeEmployees: number;
  withDirectManager: number;
  withoutDirectManager: number;
  activeUnits: number;
  unitsWithApprover: number;
  unitsWithoutApprover: number;
}

export interface WorkflowCounts {
  leaveInReview: number;
  hcValidationPending: number;
  attendanceResolutionOpen: number;
}

export interface MovementCounts {
  startedThisYear: number;
  endedThisYear: number;
}

export interface UnitDistributionRow {
  unitName: string;
  employeeCount: number;
}

export interface EmploymentStatusRow {
  employmentStatus: string;
  employeeCount: number;
}

export interface BoardAggregates {
  generatedAt: string;
  employees: EmployeeStatusCounts;
  entitlementGroups: EntitlementCounts;
  approvalReadiness: ReadinessCounts;
  workflow: WorkflowCounts;
  movements: MovementCounts;
  unitDistribution: UnitDistributionRow[];
  employmentStatus: EmploymentStatusRow[];
}

export async function loadBoardAggregates(pool: Pick<Pool, "query">): Promise<BoardAggregates> {
  const [
    employeeStatus,
    entitlement,
    readiness,
    workflow,
    movements,
    unitDistribution,
    employmentStatus,
  ] = await Promise.all([
    pool.query<EmployeeStatusCounts>(
      `SELECT
        count(*) FILTER (WHERE status = 'active')::int AS active,
        count(*) FILTER (WHERE status = 'inactive')::int AS inactive,
        count(*) FILTER (WHERE status = 'resigned')::int AS resigned,
        count(*)::int AS total
      FROM employees
      WHERE ${MANAGED}`,
    ),
    pool.query<EntitlementCounts>(
      `SELECT
        count(*) FILTER (
          WHERE status = 'active' AND leave_entitlement_group = 'education'
        )::int AS education,
        count(*) FILTER (
          WHERE status = 'active' AND leave_entitlement_group = 'non_education'
        )::int AS "nonEducation",
        count(*) FILTER (
          WHERE status = 'active' AND leave_entitlement_group IS NULL
        )::int AS unclassified
      FROM employees
      WHERE ${MANAGED}`,
    ),
    pool.query<ReadinessCounts>(
      // A manager or unit approver counts as configured only while it can actually approve: active
      // and managed by HCIS. A marked or departed one is what routing refuses, so it is "without".
      `WITH active_units AS (
        SELECT DISTINCT organizational_unit_id AS id
        FROM employees
        WHERE status = 'active' AND ${MANAGED} AND organizational_unit_id IS NOT NULL
      ), staff AS (
        SELECT employee.id,
          EXISTS (
            SELECT 1 FROM employees manager
            WHERE manager.id = employee.direct_manager_employee_id
              AND manager.status = 'active' AND manager.${MANAGED}
          ) AS has_manager
        FROM employees employee
        WHERE employee.status = 'active' AND employee.${MANAGED}
      ), unit_readiness AS (
        SELECT unit.id,
          EXISTS (
            SELECT 1 FROM employees approver
            WHERE approver.id = unit.leave_approver_employee_id
              AND approver.status = 'active' AND approver.${MANAGED}
          ) AS has_approver
        FROM organizational_units unit
        JOIN active_units active_unit ON active_unit.id = unit.id
      )
      SELECT
        (SELECT count(*)::int FROM staff) AS "activeEmployees",
        (SELECT count(*)::int FROM staff WHERE has_manager) AS "withDirectManager",
        (SELECT count(*)::int FROM staff WHERE NOT has_manager) AS "withoutDirectManager",
        (SELECT count(*)::int FROM active_units) AS "activeUnits",
        (SELECT count(*)::int FROM unit_readiness WHERE has_approver) AS "unitsWithApprover",
        (SELECT count(*)::int FROM unit_readiness WHERE NOT has_approver) AS "unitsWithoutApprover"`,
    ),
    pool.query<WorkflowCounts>(
      `SELECT
        (SELECT count(*)::int FROM leave_requests WHERE status = 'in_review') AS "leaveInReview",
        (SELECT count(*)::int
           FROM leave_request_hc_tasks
          WHERE task_kind = 'validate' AND status = 'pending') AS "hcValidationPending",
        (SELECT count(*)::int
           FROM attendance_resolution_cases
          WHERE status IN ('open', 'awaiting_employee')) AS "attendanceResolutionOpen"`,
    ),
    pool.query<MovementCounts>(
      `SELECT
        count(*) FILTER (
          WHERE started_on >= date_trunc('year', current_date)::date
            AND started_on < (date_trunc('year', current_date) + interval '1 year')::date
        )::int AS "startedThisYear",
        count(*) FILTER (
          WHERE ended_on >= date_trunc('year', current_date)::date
            AND ended_on < (date_trunc('year', current_date) + interval '1 year')::date
        )::int AS "endedThisYear"
      FROM employees
      WHERE ${MANAGED}`,
    ),
    pool.query<UnitDistributionRow>(
      `SELECT
        coalesce(unit.name, 'Tanpa Unit') AS "unitName",
        count(*)::int AS "employeeCount"
      FROM employees employee
      LEFT JOIN organizational_units unit ON unit.id = employee.organizational_unit_id
      WHERE employee.status = 'active' AND employee.${MANAGED}
      GROUP BY coalesce(unit.name, 'Tanpa Unit')
      ORDER BY count(*) DESC, coalesce(unit.name, 'Tanpa Unit') ASC`,
    ),
    pool.query<EmploymentStatusRow>(
      `SELECT
        coalesce(nullif(trim(employment_status), ''), 'Belum diklasifikasikan') AS "employmentStatus",
        count(*)::int AS "employeeCount"
      FROM employees
      WHERE status = 'active' AND ${MANAGED}
      GROUP BY coalesce(nullif(trim(employment_status), ''), 'Belum diklasifikasikan')
      ORDER BY count(*) DESC, coalesce(nullif(trim(employment_status), ''), 'Belum diklasifikasikan') ASC`,
    ),
  ]);

  const approvalReadiness = readiness.rows[0] ?? {
    activeEmployees: 0,
    withDirectManager: 0,
    withoutDirectManager: 0,
    activeUnits: 0,
    unitsWithApprover: 0,
    unitsWithoutApprover: 0,
  };
  await countStructuralManagers(pool, approvalReadiness);

  return {
    generatedAt: new Date().toISOString(),
    employees: employeeStatus.rows[0] ?? {
      active: 0,
      inactive: 0,
      resigned: 0,
      total: 0,
    },
    entitlementGroups: entitlement.rows[0] ?? {
      education: 0,
      nonEducation: 0,
      unclassified: 0,
    },
    approvalReadiness,
    workflow: workflow.rows[0] ?? {
      leaveInReview: 0,
      hcValidationPending: 0,
      attendanceResolutionOpen: 0,
    },
    movements: movements.rows[0] ?? {
      startedThisYear: 0,
      endedThisYear: 0,
    },
    unitDistribution: unitDistribution.rows,
    employmentStatus: employmentStatus.rows,
  };
}

/**
 * ORG-004 D-R10 (DRAFT): "punya atasan langsung" untuk pegawai yang scope `leave.annual`-nya sudah
 * `STRUCTURE` dihitung dari bagan, bukan dari kolom lama yang tidak lagi dibaca untuk mereka.
 * Tanpa baris `STRUCTURE` tidak ada yang berubah. Hanya angka agregat yang disesuaikan.
 */
async function countStructuralManagers(pool: Pick<Pool, "query">, counts: ReadinessCounts) {
  const effectiveDate = jakartaBusinessDate();
  if (!(await anyStructureRow(pool, "leave.annual", effectiveDate))) return;
  const staff = await pool.query<{ id: string; hasManager: boolean }>(
    `SELECT employee.id,
       EXISTS (
         SELECT 1 FROM employees manager
          WHERE manager.id = employee.direct_manager_employee_id
            AND manager.status = 'active' AND manager.${MANAGED}
       ) AS "hasManager"
     FROM employees employee
     WHERE employee.status = 'active' AND employee.${MANAGED}`,
  );
  const structural = await structuralLineManagers(pool, {
    workflowKey: "leave.annual",
    employeeIds: staff.rows.map((row) => row.id),
    effectiveDate,
  });
  if (structural.size === 0) return;
  for (const row of staff.rows) {
    const answer = structural.get(row.id);
    if (!answer) continue;
    const hasStructural = answer.employeeId !== null;
    if (hasStructural === row.hasManager) continue;
    counts.withDirectManager += hasStructural ? 1 : -1;
    counts.withoutDirectManager += hasStructural ? -1 : 1;
  }
}
