/**
 * PAY-003 reference data: versioned policy, compensation profiles and loans.
 *
 * All three are effective-dated or append-only: a change opens a new row and
 * closes the previous one, so a past period stays recomputable exactly as it was
 * paid (specification section 3).
 */

import { randomUUID } from "node:crypto";

import type { Pool, PoolClient } from "pg";

import { MIGRATION_MARKER } from "./admin-schemas.js";
import { writeAudit } from "./store.js";

export const SETTLED_STATES = [
  "CALCULATED",
  "SUBMITTED",
  "APPROVED",
  "PAYMENT_CONFIRMED",
  "PUBLISHED",
  "REOPEN_REQUESTED",
];

/**
 * A period that has been calculated rests on the reference data as it stood then.
 * Opening a version or a profile that reaches back before such a period would
 * change what a recalculation produces for a month already being paid, so it is
 * refused unless the caller says so explicitly and gives a reason
 * (specification section 3, "perubahan tidak menimpa histori").
 */
export async function settledPeriodConflict(
  db: Pick<Pool, "query"> | PoolClient,
  effectiveFrom: string,
): Promise<{ periodMonth: string } | null> {
  const { rows } = await db.query<{ periodMonth: string }>(
    `SELECT to_char(period_month, 'YYYY-MM') AS "periodMonth"
     FROM payroll_periods
     WHERE state = ANY($2::text[]) AND pay_date >= $1::date
     ORDER BY period_month
     LIMIT 1`,
    [effectiveFrom, SETTLED_STATES],
  );
  return rows[0] ?? null;
}

export type PolicyRow = {
  id: string;
  policyKey: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  payload: unknown;
  source: string;
  note: string | null;
  createdAt: string;
};

export async function listPolicyVersions(pool: Pool, policyKey?: string): Promise<PolicyRow[]> {
  const { rows } = await pool.query<PolicyRow>(
    `SELECT id, policy_key AS "policyKey",
            to_char(effective_from, 'YYYY-MM-DD') AS "effectiveFrom",
            to_char(effective_to, 'YYYY-MM-DD') AS "effectiveTo",
            payload, source, note, created_at AS "createdAt"
     FROM payroll_policy_versions
     WHERE ($1::text IS NULL OR policy_key = $1)
     ORDER BY policy_key, effective_from DESC`,
    [policyKey ?? null],
  );
  return rows;
}

export type NewPolicyVersion = {
  policyKey: string;
  effectiveFrom: string;
  payload: unknown;
  source: string;
  note?: string | null | undefined;
};

/**
 * Opens a new version of one policy. The version it supersedes is closed the day
 * before, so the two never overlap and nothing is overwritten: an earlier period
 * keeps reading the version that was effective when it was paid.
 */
export async function openPolicyVersion(
  pool: Pool,
  version: NewPolicyVersion,
  actorAccountId: string,
): Promise<PolicyRow> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    await client.query(
      `UPDATE payroll_policy_versions
       SET effective_to = ($2::date - 1)
       WHERE policy_key = $1
         AND effective_to IS NULL
         AND effective_from < $2::date`,
      [version.policyKey, version.effectiveFrom],
    );

    const id = randomUUID();
    const { rows } = await client.query<PolicyRow>(
      `INSERT INTO payroll_policy_versions(id, policy_key, effective_from, payload, source, note, created_by_account_id)
       VALUES ($1, $2, $3::date, $4::jsonb, $5, $6, $7)
       RETURNING id, policy_key AS "policyKey",
                 to_char(effective_from, 'YYYY-MM-DD') AS "effectiveFrom",
                 to_char(effective_to, 'YYYY-MM-DD') AS "effectiveTo",
                 payload, source, note, created_at AS "createdAt"`,
      [
        id,
        version.policyKey,
        version.effectiveFrom,
        JSON.stringify(version.payload),
        version.source,
        version.note ?? null,
        actorAccountId,
      ],
    );

    await writeAudit(client, {
      actorAccountId,
      action: "payroll.policy.version_opened",
      periodId: null,
      payload: { policy_key: version.policyKey, effective_from: version.effectiveFrom },
    });

    await client.query("COMMIT");
    return rows[0]!;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Corrects a policy version in place (PAY-003-MIG spec §5.4). Only for a version
 * the initial load opened and that no calculation result rests on yet: such a
 * version has never paid anyone, so replacing its payload rewrites no history.
 * Everything else changes by opening a new version. The previous payload is kept
 * in the audit event, so the correction can be read back and undone.
 */
export async function correctLoadedPolicyVersion(
  pool: Pool,
  correction: {
    versionId: string;
    policyKey: string;
    effectiveFrom: string;
    payload: unknown;
    source: string;
    note?: string | null | undefined;
    reason: string;
  },
  actorAccountId: string,
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ payload: unknown; source: string; note: string | null }>(
      `SELECT v.payload, v.source, v.note
       FROM payroll_policy_versions v
       WHERE v.id = $1 AND v.policy_key = $2 AND v.effective_from = $3::date
       FOR UPDATE OF v`,
      [correction.versionId, correction.policyKey, correction.effectiveFrom],
    );
    const current = rows[0];
    // Checked after the lock, in a statement of its own: a calculation reads its
    // versions FOR SHARE, so by now any run that used this version has committed
    // its results, and a fresh snapshot sees them.
    const used = await client.query(
      "SELECT 1 FROM payroll_results r WHERE r.policy_version_ids ? $1::text LIMIT 1",
      [correction.versionId],
    );
    if (!current || !current.source.includes(MIGRATION_MARKER) || (used.rowCount ?? 0) > 0) {
      throw Object.assign(new Error("Versi kebijakan tidak lagi dapat dikoreksi di tempat."), {
        code: "PAYROLL_POLICY_NOT_CORRECTABLE",
      });
    }
    await client.query(
      `UPDATE payroll_policy_versions SET payload = $2::jsonb, source = $3, note = $4 WHERE id = $1`,
      [correction.versionId, JSON.stringify(correction.payload), correction.source, correction.note ?? current.note],
    );
    await writeAudit(client, {
      actorAccountId,
      action: "payroll.policy.version_corrected",
      periodId: null,
      payload: {
        policy_key: correction.policyKey,
        effective_from: correction.effectiveFrom,
        version_id: correction.versionId,
        reason: correction.reason,
        previous_payload: current.payload,
        previous_source: current.source,
      },
    });
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export type CompensationProfileRow = {
  id: string;
  employmentId: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  education: string | null;
  workPattern: string | null;
  unitRef: string | null;
  functionalPositionRef: string | null;
  structuralPositionRef: string | null;
  teachingHoursPerWeek: string | null;
  spouseCount: number;
  childCount: number;
  registeredDependants: number;
  specialQualificationTarget: string | null;
  annualPerformanceRate: string | null;
  monthlyPerformanceRate: string | null;
  bpjsSegment: string;
  bpjsActiveFrom: string | null;
  bpjsExtraFamilyOverride: number | null;
  bpjsExtraFamilyOverrideReason: string | null;
  bpjsDecisionReference: string | null;
  bpjsTkActiveFrom: string | null;
  bpjsTkPensionActive: boolean;
  ptkpStatus: string | null;
  pph21ReportExcluded: boolean;
  pph21ReportExclusionReason: string | null;
  pjMediaRatePerContent: string | null;
  bankName: string | null;
  bankAccountNumber: string | null;
  bankAccountName: string | null;
  recordedAt: string;
};

export const PROFILE_COLUMNS = `
  id, employment_id AS "employmentId",
  to_char(effective_from, 'YYYY-MM-DD') AS "effectiveFrom",
  to_char(effective_to, 'YYYY-MM-DD') AS "effectiveTo",
  education, work_pattern AS "workPattern", unit_ref AS "unitRef",
  functional_position_ref AS "functionalPositionRef",
  structural_position_ref AS "structuralPositionRef",
  teaching_hours_per_week AS "teachingHoursPerWeek",
  spouse_count AS "spouseCount", child_count AS "childCount",
  registered_dependants AS "registeredDependants",
  special_qualification_target AS "specialQualificationTarget",
  annual_performance_rate AS "annualPerformanceRate",
  monthly_performance_rate AS "monthlyPerformanceRate",
  bpjs_segment AS "bpjsSegment",
  to_char(bpjs_active_from, 'YYYY-MM-DD') AS "bpjsActiveFrom",
  bpjs_extra_family_override AS "bpjsExtraFamilyOverride",
  bpjs_extra_family_override_reason AS "bpjsExtraFamilyOverrideReason",
  bpjs_decision_reference AS "bpjsDecisionReference",
  to_char(bpjs_tk_active_from, 'YYYY-MM-DD') AS "bpjsTkActiveFrom",
  bpjs_tk_pension_active AS "bpjsTkPensionActive",
  ptkp_status AS "ptkpStatus",
  pph21_report_excluded AS "pph21ReportExcluded",
  pph21_report_exclusion_reason AS "pph21ReportExclusionReason",
  pj_media_rate_per_content AS "pjMediaRatePerContent",
  bank_name AS "bankName",
  bank_account_number AS "bankAccountNumber", bank_account_name AS "bankAccountName",
  recorded_at AS "recordedAt"
`;

export async function listCompensationProfiles(
  pool: Pool,
  employmentId: string,
): Promise<CompensationProfileRow[]> {
  const { rows } = await pool.query<CompensationProfileRow>(
    `SELECT ${PROFILE_COLUMNS} FROM payroll_compensation_profiles
     WHERE employment_id = $1 ORDER BY effective_from DESC`,
    [employmentId],
  );
  return rows;
}

export type NewCompensationProfile = {
  employmentId: string;
  effectiveFrom: string;
  education?: string | null | undefined;
  workPattern?: string | null | undefined;
  unitRef?: string | null | undefined;
  functionalPositionRef?: string | null | undefined;
  structuralPositionRef?: string | null | undefined;
  teachingHoursPerWeek?: number | null | undefined;
  spouseCount?: number | undefined;
  childCount?: number | undefined;
  registeredDependants?: number | undefined;
  specialQualificationTarget?: number | null | undefined;
  annualPerformanceRate?: number | null | undefined;
  monthlyPerformanceRate?: number | null | undefined;
  bpjsSegment?: string | undefined;
  bpjsActiveFrom?: string | null | undefined;
  bpjsExtraFamilyOverride?: number | null | undefined;
  bpjsExtraFamilyOverrideReason?: string | null | undefined;
  bpjsDecisionReference?: string | null | undefined;
  bpjsTkActiveFrom?: string | null | undefined;
  bpjsTkPensionActive?: boolean | undefined;
  ptkpStatus?: string | null | undefined;
  pph21ReportExcluded?: boolean | undefined;
  pph21ReportExclusionReason?: string | null | undefined;
  pjMediaRatePerContent?: number | null | undefined;
  bankName?: string | null | undefined;
  bankAccountNumber?: string | null | undefined;
  bankAccountName?: string | null | undefined;
};

/**
 * Opens a compensation profile that applies from a date, closing the one it
 * supersedes the day before. History is never rewritten (specification section 3).
 *
 * A new profile is a new row, not an edit, so everything it does not say would
 * be NULL. That turns "set the bank account" into "forget the unit, the
 * position and the performance rates", and the next run pays a different
 * amount or refuses the employee outright. So a field left out is carried over
 * from the profile in force on the new date; a field sent as `null` is cleared
 * on purpose. Only the caller can tell those two apart, which is why the
 * distinction lives here and not in a screen.
 */
export async function openCompensationProfile(
  pool: Pool,
  profile: NewCompensationProfile,
  actorAccountId: string,
  /**
   * The employment belongs to the actor. Owner decision, 11 December 2026 (DRAFT): recorded in
   * the audit event, not refused. Required rather than defaulted, so a new caller has to decide
   * what it is instead of silently reporting every write as someone else's.
   */
  selfEdit: boolean,
): Promise<CompensationProfileRow> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Read before the UPDATE below closes it.
    const { rows: previousRows } = await client.query<CompensationProfileRow>(
      `SELECT ${PROFILE_COLUMNS} FROM payroll_compensation_profiles
       WHERE employment_id = $1 AND effective_from <= $2::date
       ORDER BY effective_from DESC
       LIMIT 1`,
      [profile.employmentId, profile.effectiveFrom],
    );
    const previous = previousRows[0] ?? null;
    /** The value the caller gave, or the one already in force, or nothing. */
    function carried<K extends keyof CompensationProfileRow>(
      given: unknown,
      key: K,
    ): unknown {
      if (given !== undefined) return given;
      return previous ? previous[key] : null;
    }

    // A reason only means something beside an exclusion: reporting someone
    // again drops the reason rather than carrying a stale one forward.
    const pph21Excluded = (carried(profile.pph21ReportExcluded, "pph21ReportExcluded") ?? false) === true;

    await client.query(
      `UPDATE payroll_compensation_profiles
       SET effective_to = ($2::date - 1)
       WHERE employment_id = $1 AND effective_to IS NULL AND effective_from < $2::date`,
      [profile.employmentId, profile.effectiveFrom],
    );

    const { rows } = await client.query<CompensationProfileRow>(
      `INSERT INTO payroll_compensation_profiles(
         id, employment_id, effective_from, education, work_pattern, unit_ref,
         functional_position_ref, structural_position_ref, teaching_hours_per_week,
         spouse_count, child_count, registered_dependants, special_qualification_target,
         annual_performance_rate, monthly_performance_rate, bpjs_segment, bpjs_active_from,
         bpjs_extra_family_override, bpjs_extra_family_override_reason, bpjs_decision_reference,
         ptkp_status, pj_media_rate_per_content, bank_name, bank_account_number, bank_account_name,
         recorded_by_account_id, pph21_report_excluded, pph21_report_exclusion_reason,
         bpjs_tk_active_from, bpjs_tk_pension_active)
       VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
               $16, $17::date, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28,
               $29::date, $30)
       RETURNING ${PROFILE_COLUMNS}`,
      [
        randomUUID(),
        profile.employmentId,
        profile.effectiveFrom,
        carried(profile.education, "education"),
        carried(profile.workPattern, "workPattern"),
        carried(profile.unitRef, "unitRef"),
        carried(profile.functionalPositionRef, "functionalPositionRef"),
        carried(profile.structuralPositionRef, "structuralPositionRef"),
        carried(profile.teachingHoursPerWeek, "teachingHoursPerWeek"),
        carried(profile.spouseCount, "spouseCount") ?? 0,
        carried(profile.childCount, "childCount") ?? 0,
        carried(profile.registeredDependants, "registeredDependants") ?? 0,
        carried(profile.specialQualificationTarget, "specialQualificationTarget"),
        carried(profile.annualPerformanceRate, "annualPerformanceRate"),
        carried(profile.monthlyPerformanceRate, "monthlyPerformanceRate"),
        carried(profile.bpjsSegment, "bpjsSegment") ?? "BELUM_TERDAFTAR",
        carried(profile.bpjsActiveFrom, "bpjsActiveFrom"),
        carried(profile.bpjsExtraFamilyOverride, "bpjsExtraFamilyOverride"),
        carried(profile.bpjsExtraFamilyOverrideReason, "bpjsExtraFamilyOverrideReason"),
        carried(profile.bpjsDecisionReference, "bpjsDecisionReference"),
        carried(profile.ptkpStatus, "ptkpStatus"),
        carried(profile.pjMediaRatePerContent, "pjMediaRatePerContent"),
        carried(profile.bankName, "bankName"),
        carried(profile.bankAccountNumber, "bankAccountNumber"),
        carried(profile.bankAccountName, "bankAccountName"),
        actorAccountId,
        pph21Excluded,
        pph21Excluded ? carried(profile.pph21ReportExclusionReason, "pph21ReportExclusionReason") : null,
        // PAY-006: carried like every other field; a profile opened before the column existed
        // reads as no participation and JP on.
        carried(profile.bpjsTkActiveFrom, "bpjsTkActiveFrom"),
        carried(profile.bpjsTkPensionActive, "bpjsTkPensionActive") ?? true,
      ],
    );

    // Identifiers and the effective date only: a profile carries a bank account
    // and family details, none of which belong in an audit payload (section 8).
    await writeAudit(client, {
      actorAccountId,
      action: "payroll.profile.opened",
      periodId: null,
      employmentId: profile.employmentId,
      // Whether the profile keeps the person out of the PPh21 report is a flag,
      // not a figure, and an auditor needs to see an exclusion appear. The
      // reason stays on the profile row.
      // self_edit is present on every event, true or false: an absent key would be ambiguous
      // once older events, written before this field existed, sit in the same table.
      payload: {
        effective_from: profile.effectiveFrom,
        pph21_report_excluded: pph21Excluded,
        self_edit: selfEdit,
      },
    });

    await client.query("COMMIT");
    return rows[0]!;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export type LoanRow = {
  id: string;
  employeeId: string;
  employeeNumber: string;
  fullName: string;
  grantedOn: string;
  principal: string;
  instalment: string | null;
  note: string | null;
  closedAt: string | null;
  deducted: string;
  outstanding: string;
};

const LOAN_COLUMNS = `
  l.id, l.employee_id AS "employeeId",
  emp.employee_number AS "employeeNumber", emp.full_name AS "fullName",
  to_char(l.granted_on, 'YYYY-MM-DD') AS "grantedOn",
  l.principal::text AS principal, l.instalment::text AS instalment, l.note, l.closed_at AS "closedAt",
  coalesce(paid.total, 0)::text AS deducted,
  -- A kasbon mirrored from LOAN-001 shows the LOAN-001 balance, which also
  -- counts cash and transfer repayments (employee-loans.md section 9.2).
  (CASE WHEN l.employee_loan_id IS NULL THEN l.principal - coalesce(paid.total, 0)
        ELSE (SELECT el.principal_amount - el.paid_total FROM employee_loans el WHERE el.id = l.employee_loan_id)
   END)::text AS outstanding,
  l.employee_loan_id AS "employeeLoanId"
`;

/**
 * Only an instalment belonging to a period that actually reached approval counts
 * against the balance (specification section 3.4). A deduction typed into a
 * period that is still being worked on, and then dropped, must not shrink the
 * loan for ever.
 */
export const FINAL_PERIOD_STATES = ["APPROVED", "PAYMENT_CONFIRMED", "PUBLISHED", "REOPEN_REQUESTED"];

const LOAN_PAID = `
  LEFT JOIN LATERAL (
    SELECT sum(d.amount) AS total
    FROM payroll_loan_deductions d
    JOIN payroll_periods p ON p.id = d.period_id
    WHERE d.loan_id = l.id AND p.state = ANY(ARRAY['APPROVED', 'PAYMENT_CONFIRMED', 'PUBLISHED', 'REOPEN_REQUESTED'])
  ) paid ON true
`;

/**
 * The loan register, a page at a time (ENG-LIST-001). The register grows with
 * every kasbon ever granted, so it is never read whole: finance filters by
 * employee, or walks it page by page with the total in hand.
 */
export async function listLoans(
  pool: Pool,
  options: { employeeId?: string | null; page: number; pageSize: number },
): Promise<{ loans: LoanRow[]; total: number }> {
  const employeeId = options.employeeId ?? null;
  const { rows } = await pool.query<LoanRow>(
    `SELECT ${LOAN_COLUMNS} FROM payroll_loans l
     JOIN employees emp ON emp.id = l.employee_id
     ${LOAN_PAID}
     WHERE ($1::uuid IS NULL OR l.employee_id = $1)
     ORDER BY l.granted_on DESC, l.id
     LIMIT $2 OFFSET $3`,
    [employeeId, options.pageSize, (options.page - 1) * options.pageSize],
  );
  // Counted with the same filter, so the pager never promises a page that the
  // filter would leave empty.
  const { rows: counted } = await pool.query<{ total: number }>(
    `SELECT count(*)::int AS total FROM payroll_loans l
     WHERE ($1::uuid IS NULL OR l.employee_id = $1)`,
    [employeeId],
  );
  return { loans: rows, total: counted[0]?.total ?? 0 };
}

export type PayrollEmploymentRow = {
  employmentId: string;
  employeeId: string;
  employeeNumber: string;
  fullName: string;
  startedOn: string;
  endedOn: string | null;
  profileCount: number;
};

/**
 * The employments a compensation profile can be opened against, searched by
 * name or employee number (ENG-LIST-001: a picker over employees is a
 * typeahead, never a dropdown of everyone).
 */
export async function listPayrollEmployments(
  pool: Pool,
  options: { q?: string | null; employmentId?: string | null; page: number; pageSize: number },
): Promise<{ employments: PayrollEmploymentRow[]; total: number }> {
  const employmentId = options.employmentId ?? null;
  const q = (options.q ?? "").trim();
  // `%` and `_` typed into a search box mean those characters, not wildcards.
  // Backslash is LIKE's default escape character in PostgreSQL.
  const escaped = q.replace(/([\\%_])/g, "\\$1");
  const pattern = q.length > 0 ? `%${escaped}%` : null;
  const { rows } = await pool.query<PayrollEmploymentRow>(
    `SELECT e.id AS "employmentId", e.employee_id AS "employeeId",
            emp.employee_number AS "employeeNumber", emp.full_name AS "fullName",
            to_char(e.started_on, 'YYYY-MM-DD') AS "startedOn",
            to_char(e.ended_on, 'YYYY-MM-DD') AS "endedOn",
            coalesce(profiles.total, 0)::int AS "profileCount"
     FROM employments e
     JOIN employees emp ON emp.id = e.employee_id
     LEFT JOIN LATERAL (
       SELECT count(*) AS total FROM payroll_compensation_profiles p WHERE p.employment_id = e.id
     ) profiles ON true
     WHERE e.voided_by_action_id IS NULL
       AND ($1::text IS NULL OR emp.full_name ILIKE $1 OR emp.employee_number ILIKE $1)
       AND ($4::uuid IS NULL OR e.id = $4::uuid)
     ORDER BY emp.employee_number, e.started_on DESC, e.id
     LIMIT $2 OFFSET $3`,
    [pattern, options.pageSize, (options.page - 1) * options.pageSize, employmentId],
  );
  const { rows: counted } = await pool.query<{ total: number }>(
    `SELECT count(*)::int AS total
     FROM employments e
     JOIN employees emp ON emp.id = e.employee_id
     WHERE e.voided_by_action_id IS NULL
       AND ($1::text IS NULL OR emp.full_name ILIKE $1 OR emp.employee_number ILIKE $1)
       AND ($2::uuid IS NULL OR e.id = $2::uuid)`,
    [pattern, employmentId],
  );
  return { employments: rows, total: counted[0]?.total ?? 0 };
}

export type NewLoan = {
  employeeId: string;
  grantedOn: string;
  principal: number;
  instalment?: number | null | undefined;
  note?: string | null | undefined;
};

export async function createLoan(pool: Pool, loan: NewLoan, actorAccountId: string): Promise<LoanRow> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const id = randomUUID();
    await client.query(
      `INSERT INTO payroll_loans(id, employee_id, granted_on, principal, instalment, note, recorded_by_account_id)
       VALUES ($1, $2, $3::date, $4, $5, $6, $7)`,
      [id, loan.employeeId, loan.grantedOn, loan.principal, loan.instalment ?? null, loan.note ?? null, actorAccountId],
    );
    await writeAudit(client, {
      actorAccountId,
      action: "payroll.loan.created",
      periodId: null,
      payload: { loan_id: id, granted_on: loan.grantedOn },
    });
    await client.query("COMMIT");
    const { rows } = await pool.query<LoanRow>(
      `SELECT ${LOAN_COLUMNS} FROM payroll_loans l
       JOIN employees emp ON emp.id = l.employee_id
       ${LOAN_PAID} WHERE l.id = $1`,
      [id],
    );
    return rows[0]!;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/** An amount of 0 removes the instalment for this period. */
export type LoanDeductionWrite = { loanId: string; amount: number };

export type LoanDeductionOutcome =
  | { ok: true; written: number; removed: number }
  | {
      ok: false;
      code:
        | "PAYROLL_LOAN_LOCKED"
        | "PAYROLL_LOAN_NOT_FOR_THR"
        | "PAYROLL_LOAN_NOT_FOUND"
        | "PAYROLL_LOAN_CLOSED"
        | "PAYROLL_PERIOD_NOT_FOUND"
        | "PAYROLL_LOAN_EXCEEDS_BALANCE";
    };

/**
 * Sets this period's instalments. Loans are locked once the period has left the
 * collecting phase, so whoever confirms a payment cannot change the deduction it
 * rests on (specification section 2).
 */
export async function setLoanDeductions(
  pool: Pool,
  periodId: string,
  writes: readonly LoanDeductionWrite[],
  actorAccountId: string,
): Promise<LoanDeductionOutcome> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const period = await client.query<{ state: string; kind: string }>(
      "SELECT state, period_kind AS kind FROM payroll_periods WHERE id = $1 FOR UPDATE",
      [periodId],
    );
    const state = period.rows[0]?.state;
    if (state === undefined) {
      await client.query("ROLLBACK");
      return { ok: false, code: "PAYROLL_PERIOD_NOT_FOUND" };
    }
    // PAY-003-THR T8: no kasbon instalment is taken from THR; the calculation ignores it anyway.
    if (period.rows[0]?.kind === "THR") {
      await client.query("ROLLBACK");
      return { ok: false, code: "PAYROLL_LOAN_NOT_FOR_THR" };
    }
    if (state !== "COLLECTING" && state !== "DRAFT") {
      await client.query("ROLLBACK");
      return { ok: false, code: "PAYROLL_LOAN_LOCKED" };
    }

    let written = 0;
    let removed = 0;

    for (const write of writes) {
      if (write.amount === 0) {
        // A LOAN-001 instalment the calculation would propose again is held
        // off with a MANUAL zero rather than removed, so Finance can skip one
        // month without the next recalculation putting it back.
        const linked = await client.query(
          "SELECT 1 FROM payroll_loans WHERE id = $1 AND employee_loan_id IS NOT NULL",
          [write.loanId],
        );
        if (linked.rows.length > 0) {
          await client.query(
            `INSERT INTO payroll_loan_deductions(id, loan_id, period_id, amount, recorded_by_account_id, origin)
             VALUES ($1, $2, $3, 0, $4, 'MANUAL')
             ON CONFLICT (loan_id, period_id) DO UPDATE SET
               amount = 0, origin = 'MANUAL',
               recorded_by_account_id = EXCLUDED.recorded_by_account_id, recorded_at = now()`,
            [randomUUID(), write.loanId, periodId, actorAccountId],
          );
          removed += 1;
          continue;
        }
        const { rowCount } = await client.query(
          "DELETE FROM payroll_loan_deductions WHERE loan_id = $1 AND period_id = $2",
          [write.loanId, periodId],
        );
        removed += rowCount ?? 0;
        continue;
      }

      // Lock the loan too: two periods can be collecting at once, and without
      // this each could pass its own balance check and together exceed the
      // principal.
      const loan = await client.query<{ closedAt: string | null }>(
        `SELECT closed_at AS "closedAt" FROM payroll_loans WHERE id = $1 FOR UPDATE`,
        [write.loanId],
      );
      if (loan.rows.length === 0) {
        await client.query("ROLLBACK");
        return { ok: false, code: "PAYROLL_LOAN_NOT_FOUND" };
      }
      if (loan.rows[0]!.closedAt !== null) {
        await client.query("ROLLBACK");
        return { ok: false, code: "PAYROLL_LOAN_CLOSED" };
      }

      const balance = await loanBalanceExcluding(client, write.loanId, periodId);
      if (balance === null) {
        await client.query("ROLLBACK");
        return { ok: false, code: "PAYROLL_LOAN_NOT_FOUND" };
      }
      if (write.amount > balance) {
        await client.query("ROLLBACK");
        return { ok: false, code: "PAYROLL_LOAN_EXCEEDS_BALANCE" };
      }
      await client.query(
        `INSERT INTO payroll_loan_deductions(id, loan_id, period_id, amount, recorded_by_account_id, origin)
         VALUES ($1, $2, $3, $4, $5, 'MANUAL')
         ON CONFLICT (loan_id, period_id) DO UPDATE SET
           amount = EXCLUDED.amount,
           origin = 'MANUAL',
           recorded_by_account_id = EXCLUDED.recorded_by_account_id,
           recorded_at = now()`,
        [randomUUID(), write.loanId, periodId, write.amount, actorAccountId],
      );
      written += 1;
    }

    await writeAudit(client, {
      actorAccountId,
      action: "payroll.loan.deductions_recorded",
      periodId,
      payload: { written, removed },
    });

    await client.query("COMMIT");
    return { ok: true, written, removed };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * What is left to repay, counting only instalments from periods that reached
 * approval and ignoring whatever this period itself deducts.
 */
async function loanBalanceExcluding(
  client: PoolClient,
  loanId: string,
  periodId: string,
): Promise<number | null> {
  // A LOAN-001 mirror is checked against the LOAN-001 balance, less nothing
  // this period has itself written (it writes only when approved).
  const { rows } = await client.query<{ balance: string }>(
    `SELECT (CASE WHEN l.employee_loan_id IS NULL THEN l.principal - coalesce((
       SELECT sum(d.amount)
       FROM payroll_loan_deductions d
       JOIN payroll_periods p ON p.id = d.period_id
       WHERE d.loan_id = l.id
         AND d.period_id <> $2
         AND p.state = ANY($3::text[])
     ), 0)
     ELSE (SELECT el.principal_amount - el.paid_total + coalesce((
              SELECT sum(pay.amount) FROM employee_loan_payments pay
              WHERE pay.loan_id = el.id AND pay.status = 'ACTIVE' AND pay.source_payroll_period_id = $2), 0)
           FROM employee_loans el WHERE el.id = l.employee_loan_id)
     END)::text AS balance
     FROM payroll_loans l WHERE l.id = $1 AND l.closed_at IS NULL`,
    [loanId, periodId, FINAL_PERIOD_STATES],
  );
  return rows[0] ? Number(rows[0].balance) : null;
}
