/**
 * PAY-005 readiness: loads the facts readiness.ts judges, for one pay date.
 *
 * The population, the term on the pay date and the profile in force are read the
 * way calculation.ts reads them, so an employee the check calls ready is one the
 * calculation will include, with the profile it will use. The population here is
 * wider on purpose: it also keeps the employments the calculation drops without a
 * word (an expired contract, an unclassified term), because those are exactly the
 * people a first payroll run would silently not pay.
 *
 * Specification: docs/domain/payroll-readiness.md (PAY-005)
 */

import type { Pool, PoolClient } from "pg";

import { quoteCsvCell } from "../../lib/csv.js";
import { profileOf, type EmploymentRow, type ProfileRow } from "./calculation.js";
import { monthEnd } from "./lifecycle.js";
import { parsePph21Settings, parsePph21TerPolicy, resolvePolicy } from "./policy.js";
import {
  assessPayrollReadiness,
  readinessToCsvRows,
  type ReadinessEmployeeWithoutEmployment,
  type ReadinessEmploymentFacts,
  type ReadinessInput,
  type ReadinessReport,
} from "./readiness.js";
import { asText, UTF8_BOM } from "./reports.js";
import { LATEST_RESULTS_OF_PERIOD } from "./store.js";

export type ReadinessScope = {
  legalEntityKey: string | null;
  periodStart: string;
  periodEnd: string;
  payDate: string;
};

type PopulationRow = EmploymentRow & {
  employeeNumber: string;
  fullName: string;
  staffType: string | null;
  termEffectiveTo: string | null;
  latestTermCategory: string | null;
  latestTermEffectiveTo: string | null;
  employeeUnitId: string | null;
};

type ReadinessProfileRow = ProfileRow & {
  effectiveFrom: string;
  bankName: string | null;
};

type PlacementRow = {
  employmentId: string;
  legacyUnitId: string | null;
  effectiveFrom: string;
  effectiveFromBasis: string;
};

const ZERO_UUID = "00000000-0000-0000-0000-000000000000";

/** Policy rows in force on the pay date, read like calculation.ts reads them. */
async function loadPolicyFacts(pool: Pool | PoolClient, payDate: string): Promise<Pick<ReadinessInput, "policy" | "pph21">> {
  const { rows } = await pool.query<{ id: string; policyKey: string; payload: unknown }>(
    `SELECT id, policy_key AS "policyKey", payload
     FROM payroll_policy_versions
     WHERE effective_from <= $1::date AND (effective_to IS NULL OR effective_to >= $1::date)`,
    [payDate],
  );
  const resolved = resolvePolicy(rows);
  const settingsRow = rows.find((row) => row.policyKey === "PPH21_SETTINGS");
  const settings = settingsRow ? parsePph21Settings(settingsRow.payload) : null;
  const terRow = rows.find((row) => row.policyKey === "PPH21_TER");
  const ter = terRow ? parsePph21TerPolicy(terRow.payload) : null;
  return {
    policy: resolved.ok
      ? { ok: true, policy: resolved.policy, performanceLinkOn: resolved.performancePercent !== null }
      : { ok: false, problems: resolved.problems },
    pph21: {
      settingsValid: settings === null || settings.ok,
      employerBorne: settings?.ok === true && settings.settings.employerBorne,
      nonPermanentDaily:
        settings?.ok === true && settings.settings.nonPermanentDailyTer && settings.settings.daily !== null,
      terPolicy: ter?.ok ? ter.policy : null,
    },
  };
}

/**
 * Takes a client as well as the pool, so the calculation can read the facts on its own
 * connection, inside its transaction (payroll-readiness.md R8).
 */
export async function loadReadinessInput(pool: Pool | PoolClient, scope: ReadinessScope): Promise<ReadinessInput> {
  const { legalEntityKey, periodStart, periodEnd, payDate } = scope;
  const policyFacts = await loadPolicyFacts(pool, payDate);

  // PAY-005 readiness population: every employment in the period, whatever its term.
  // The `term` join is the calculation's (calculation.ts loadEmployments); `latest`
  // tells an expired contract apart from one that never had a payroll term.
  const population = await pool.query<PopulationRow>(
    `SELECT e.id AS "employmentId",
            e.employee_id AS "employeeId",
            emp.employee_number AS "employeeNumber",
            emp.full_name AS "fullName",
            emp.organizational_unit_id AS "employeeUnitId",
            e.staff_type AS "staffType",
            to_char(coalesce(e.service_start_on, e.started_on), 'YYYY-MM-DD') AS "serviceStartDate",
            to_char(e.ended_on, 'YYYY-MM-DD') AS "serviceEndDate",
            e.end_basis AS "endBasis",
            term.category AS "termCategory",
            to_char(term.effective_to, 'YYYY-MM-DD') AS "termEffectiveTo",
            latest.category AS "latestTermCategory",
            to_char(latest.effective_to, 'YYYY-MM-DD') AS "latestTermEffectiveTo"
     FROM employments e
     JOIN employees emp ON emp.id = e.employee_id
     LEFT JOIN LATERAL (
       SELECT t.category, t.effective_to FROM employment_terms t
       WHERE t.employment_id = e.id
         AND t.voided_by_action_id IS NULL
         AND (t.effective_from IS NULL OR t.effective_from <= $4::date)
         AND (t.effective_to IS NULL OR t.effective_to >= $4::date)
       ORDER BY t.sequence DESC LIMIT 1
     ) term ON true
     LEFT JOIN LATERAL (
       SELECT t.category, t.effective_to FROM employment_terms t
       WHERE t.employment_id = e.id
         AND t.voided_by_action_id IS NULL
         AND (t.effective_from IS NULL OR t.effective_from <= $4::date)
       ORDER BY t.sequence DESC LIMIT 1
     ) latest ON true
     WHERE e.voided_by_action_id IS NULL
       AND coalesce(e.legal_entity_key, '${ZERO_UUID}'::uuid) = coalesce($1::uuid, '${ZERO_UUID}'::uuid)
       AND (e.started_on IS NULL OR e.started_on <= $3::date)
       AND (e.ended_on IS NULL OR e.ended_on >= $2::date)
     ORDER BY e.id`,
    [legalEntityKey, periodStart, periodEnd, payDate],
  );
  const employmentIds = population.rows.map((row) => row.employmentId);
  const employeeIds = [...new Set(population.rows.map((row) => row.employeeId))];

  // The profile in force on the pay date, with the columns calculation.ts reads.
  const profiles = await pool.query<ReadinessProfileRow>(
    `SELECT DISTINCT ON (employment_id)
            id, employment_id AS "employmentId", education, work_pattern AS "workPattern",
            unit_ref AS "unitRef", functional_position_ref AS "functionalPositionRef",
            structural_position_ref AS "structuralPositionRef",
            teaching_hours_per_week AS "teachingHoursPerWeek",
            spouse_count AS "spouseCount", child_count AS "childCount",
            registered_dependants AS "registeredDependants",
            special_qualification_target AS "specialQualificationTarget",
            annual_performance_rate AS "annualPerformanceRate",
            monthly_performance_rate AS "monthlyPerformanceRate",
            pj_media_rate_per_content AS "pjMediaRatePerContent",
            bpjs_segment AS "bpjsSegment",
            to_char(bpjs_active_from, 'YYYY-MM-DD') AS "bpjsActiveFrom",
            bpjs_extra_family_override AS "bpjsExtraFamilyOverride",
            bank_account_number AS "bankAccountNumber", bank_account_name AS "bankAccountName",
            ptkp_status AS "ptkpStatus", pph21_report_excluded AS "pph21Excluded",
            -- PAY-006: the BPJS Ketenagakerjaan membership calculation.ts reads, so the engine
            -- profile built here (PAY-005 checks, PAY-007 simulation) is the calculation's own.
            to_char(bpjs_tk_active_from, 'YYYY-MM-DD') AS "bpjsTkActiveFrom",
            bpjs_tk_pension_active AS "bpjsTkPensionActive",
            to_char(effective_from, 'YYYY-MM-DD') AS "effectiveFrom", bank_name AS "bankName"
     FROM payroll_compensation_profiles
     WHERE employment_id = ANY($1::uuid[])
       AND effective_from <= $2::date
       AND (effective_to IS NULL OR effective_to >= $2::date)
     ORDER BY employment_id, effective_from DESC`,
    [employmentIds, payDate],
  );
  const profileByEmployment = new Map(profiles.rows.map((row) => [row.employmentId, row]));

  const placements = await pool.query<PlacementRow>(
    `SELECT DISTINCT ON (p.employment_id)
            p.employment_id AS "employmentId",
            p.legacy_unit_id AS "legacyUnitId",
            to_char(p.effective_from, 'YYYY-MM-DD') AS "effectiveFrom",
            p.effective_from_basis AS "effectiveFromBasis"
     FROM employment_placements p
     WHERE p.employment_id = ANY($1::uuid[])
       AND p.kind = 'PRIMARY'
       AND p.voided_by_action_id IS NULL
       AND p.effective_from <= $2::date
       AND (p.effective_to IS NULL OR p.effective_to >= $2::date)
     ORDER BY p.employment_id, p.effective_from DESC`,
    [employmentIds, payDate],
  );
  const placementByEmployment = new Map(placements.rows.map((row) => [row.employmentId, row]));

  // Only whether a NIK is recorded; the sealed value is never read here (PAY-003 section 7.4).
  const identities = await pool.query<{ employeeId: string }>(
    `SELECT employee_id AS "employeeId" FROM payroll_tax_identities
     WHERE employee_id = ANY($1::uuid[]) AND nik_sealed IS NOT NULL`,
    [employeeIds],
  );
  const withNik = new Set(identities.rows.map((row) => row.employeeId));

  // Active employees managed by HCIS that no employment covers. Only meaningful for the
  // default legal entity, which is the only one production has (ORG-007 not built).
  const orphans =
    legalEntityKey === null
      ? (
          await pool.query<ReadinessEmployeeWithoutEmployment & { unitId: string | null }>(
            `SELECT emp.id AS "employeeId", emp.employee_number AS "employeeNumber",
                    emp.full_name AS "fullName", emp.organizational_unit_id AS "unitId"
             FROM employees emp
             WHERE emp.status = 'active'
               AND emp.management_scope = 'MANAGED'
               AND NOT EXISTS (
                 SELECT 1 FROM employments e
                 WHERE e.employee_id = emp.id
                   AND e.voided_by_action_id IS NULL
                   AND (e.started_on IS NULL OR e.started_on <= $2::date)
                   AND (e.ended_on IS NULL OR e.ended_on >= $1::date)
               )
             ORDER BY emp.employee_number`,
            [periodStart, periodEnd],
          )
        ).rows
      : [];

  const unitIdOf = (row: PopulationRow): string | null =>
    placementByEmployment.get(row.employmentId)?.legacyUnitId
    ?? profileByEmployment.get(row.employmentId)?.unitRef
    ?? row.employeeUnitId;
  const unitIds = [
    ...new Set([...population.rows.map(unitIdOf), ...orphans.map((row) => row.unitId)].filter((id): id is string => id !== null)),
  ];
  const units = await pool.query<{ id: string; name: string }>(
    "SELECT id, name FROM organizational_units WHERE id = ANY($1::uuid[])",
    [unitIds],
  );
  const unitName = new Map(units.rows.map((row) => [row.id, row.name]));

  const employments: ReadinessEmploymentFacts[] = population.rows.map((row) => {
    const profile = profileByEmployment.get(row.employmentId);
    const placement = placementByEmployment.get(row.employmentId);
    const unitId = unitIdOf(row);
    return {
      employmentId: row.employmentId,
      employeeId: row.employeeId,
      employeeNumber: row.employeeNumber,
      fullName: row.fullName,
      unitId,
      unitName: unitId ? (unitName.get(unitId) ?? null) : null,
      staffType: row.staffType,
      serviceStartDate: row.serviceStartDate,
      serviceEndDate: row.serviceEndDate,
      endBasis: row.endBasis,
      termCategory: row.termCategory,
      termEffectiveTo: row.termEffectiveTo,
      latestTermCategory: row.latestTermCategory,
      latestTermEffectiveTo: row.latestTermEffectiveTo,
      profile: profile
        ? {
            effectiveFrom: profile.effectiveFrom,
            unitRef: profile.unitRef,
            teachingHoursPerWeek: profile.teachingHoursPerWeek === null ? null : Number(profile.teachingHoursPerWeek),
            annualPerformanceRate: profile.annualPerformanceRate === null ? null : Number(profile.annualPerformanceRate),
            monthlyPerformanceRate: profile.monthlyPerformanceRate === null ? null : Number(profile.monthlyPerformanceRate),
            bpjsSegment: profile.bpjsSegment,
            bpjsActiveFrom: profile.bpjsActiveFrom,
            bankName: profile.bankName,
            bankAccountNumber: profile.bankAccountNumber,
            bankAccountName: profile.bankAccountName,
            ptkpStatus: profile.ptkpStatus,
            pph21Excluded: profile.pph21Excluded === true,
          }
        : null,
      engineProfile: profileOf(row, profile),
      placement: placement
        ? {
            legacyUnitId: placement.legacyUnitId,
            effectiveFrom: placement.effectiveFrom,
            recorded: placement.effectiveFromBasis === "RECORDED",
          }
        : null,
      hasNik: withNik.has(row.employeeId),
    };
  });

  return {
    period: { periodStart, periodEnd, payDate },
    ...policyFacts,
    employments,
    employeesWithoutEmployment: orphans.map((row) => ({
      ...row,
      unitName: row.unitId ? (unitName.get(row.unitId) ?? null) : null,
    })),
  };
}

export async function checkPayrollReadiness(pool: Pool, scope: ReadinessScope): Promise<ReadinessReport> {
  return assessPayrollReadiness(await loadReadinessInput(pool, scope));
}

/**
 * PAY-005 R8: the employments the period pays by today's data against those its last
 * calculation run holds. A difference means someone joined or left the population after the
 * calculation (a contract extended, a hire recorded late, an end before the period recorded
 * late), which neither a stored blocker nor the input fingerprint shows: submitting would leave
 * a person unpaid or pay one who has gone. It does not see a change inside an employment that
 * stays in the population (an end in the middle of the period, another term category, an edited
 * profile): that needs the master data the calculation read, which results do not store yet.
 */
export async function populationDrift(
  pool: Pool | PoolClient,
  periodId: string,
  report: ReadinessReport,
): Promise<{ added: number; removed: number }> {
  const { rows } = await pool.query<{ calculatedEmploymentId: string }>(
    `SELECT latest.employment_id AS "calculatedEmploymentId" FROM (${LATEST_RESULTS_OF_PERIOD}) latest`,
    [periodId],
  );
  const calculated = new Set(rows.map((row) => row.calculatedEmploymentId));
  const expected = new Set(
    report.rows.filter((row) => row.inPayroll && row.employmentId !== null).map((row) => row.employmentId!),
  );
  return {
    added: [...expected].filter((id) => !calculated.has(id)).length,
    removed: [...calculated].filter((id) => !expected.has(id)).length,
  };
}

export type ReadinessPeriodRef = {
  periodId: string;
  state: string;
  legalEntityKey: string | null;
  periodMonth: string;
  periodStart: string;
  periodEnd: string;
  payDate: string;
};

/**
 * The monthly period of a month for the default legal entity, when one exists, so
 * the check run "any time" uses that period's pay date rather than the default.
 */
export async function findRegularPeriod(pool: Pool, periodMonth: string): Promise<ReadinessPeriodRef | null> {
  const { rows } = await pool.query<ReadinessPeriodRef>(
    `SELECT id AS "periodId", state, legal_entity_key AS "legalEntityKey",
            to_char(period_month, 'YYYY-MM-DD') AS "periodMonth",
            to_char(period_start, 'YYYY-MM-DD') AS "periodStart",
            to_char(period_end, 'YYYY-MM-DD') AS "periodEnd",
            to_char(pay_date, 'YYYY-MM-DD') AS "payDate"
     FROM payroll_periods
     WHERE period_month = $1::date AND period_kind = 'REGULAR' AND legal_entity_key IS NULL
     LIMIT 1`,
    [periodMonth],
  );
  return rows[0] ?? null;
}

/** The scope of a month with no period yet: the legacy pay date, the 25th (store.ts createPeriod). */
export function defaultScope(periodMonth: string): ReadinessScope {
  return {
    legalEntityKey: null,
    periodStart: periodMonth,
    periodEnd: monthEnd(periodMonth),
    payDate: `${periodMonth.slice(0, 7)}-25`,
  };
}

export function readinessToCsv(report: ReadinessReport): string {
  // A NIP is an identifier: a spreadsheet would drop its leading zeros (reports.ts asText).
  const lines = readinessToCsvRows(report).map((cells, index) =>
    cells.map((cell, column) => quoteCsvCell(index > 0 && column === 0 ? asText(cell) : cell)).join(","),
  );
  return `${UTF8_BOM}${lines.join("\r\n")}\r\n`;
}
