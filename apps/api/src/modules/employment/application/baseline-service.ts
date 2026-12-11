// EMP-005 baseline run (spec §8.2): dry-run by default, idempotent, one
// transaction, counts-only summary. Never touches accounts.

import { randomUUID } from "node:crypto";

import type { Pool, PoolClient } from "pg";

import {
  DEFAULT_EMPLOYMENT_POLICY,
  EMPLOYMENT_CATEGORIES,
  planBaseline,
  type BaselineIssueCode,
  type EmploymentCategory,
  type EmploymentPolicy,
} from "../domain/index.js";
import {
  audit,
  getRolloutMode,
  insertBaseline,
  jakartaToday,
  loadBaselineSources,
  loadHistories,
  purgeBaseline,
} from "../infrastructure/postgres-employment-store.js";

export class EmploymentBaselineRefusedError extends Error {
  constructor(readonly code: "EMPLOYMENT_BASELINE_MODE_AUTHORITATIVE", message: string) {
    super(message);
    this.name = "EmploymentBaselineRefusedError";
  }
}

export interface BaselineRunOptions {
  apply: boolean;
  cutoff: string;
  employeeIds?: string[];
  /** Re-run: purge baseline-only employments of the selected employees first. */
  rerun?: boolean;
  actorAccountId?: string | null;
  policy?: EmploymentPolicy;
}

export interface BaselineRunSummary {
  dryRun: boolean;
  cutoff: string;
  considered: number;
  created: number;
  skippedExisting: number;
  purged: number;
  excluded: { BUMY: number; PENGURUS_YAYASAN: number };
  issueCounts: Partial<Record<BaselineIssueCode, number>>;
}

export async function runEmploymentBaseline(pool: Pool, options: BaselineRunOptions): Promise<BaselineRunSummary> {
  const policy = options.policy ?? DEFAULT_EMPLOYMENT_POLICY;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Serialize concurrent runs.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('employment-baseline'))");
    const { mode } = await getRolloutMode(client);
    if (mode === "AUTHORITATIVE") {
      throw new EmploymentBaselineRefusedError(
        "EMPLOYMENT_BASELINE_MODE_AUTHORITATIVE",
        "Baseline hanya boleh dijalankan pada mode OFF atau SHADOW.",
      );
    }

    let purged = 0;
    if (options.rerun) {
      if (!options.employeeIds?.length) throw new Error("Re-run baseline membutuhkan daftar pegawai.");
      purged = await purgeBaseline(client, options.employeeIds);
    }

    const sources = await loadBaselineSources(client, options.employeeIds);
    const histories = await loadHistories(client, options.employeeIds);
    const summary: BaselineRunSummary = {
      dryRun: !options.apply,
      cutoff: options.cutoff,
      considered: sources.length,
      created: 0,
      skippedExisting: 0,
      purged,
      excluded: { BUMY: 0, PENGURUS_YAYASAN: 0 },
      issueCounts: {},
    };

    for (const source of sources) {
      const history = histories.get(source.employeeId);
      if (history?.employments.some((employment) => !employment.voided)) {
        summary.skippedExisting += 1;
        continue;
      }
      const plan = planBaseline(source, options.cutoff, policy, randomUUID);
      for (const issue of plan.issues) summary.issueCounts[issue] = (summary.issueCounts[issue] ?? 0) + 1;
      if (plan.outcome === "EXCLUDED") {
        summary.excluded[plan.exclusion] += 1;
        continue;
      }
      if (options.apply) await insertBaseline(client, plan, options.actorAccountId ?? null);
      summary.created += 1;
    }

    if (options.apply) {
      await audit(client, {
        actorAccountId: options.actorAccountId ?? null,
        action: "employment.baseline.run",
        entityType: "employment_baseline",
        entityId: null,
        employeeId: null,
        payload: { ...summary, mode },
      });
      await client.query("COMMIT");
    } else {
      await client.query("ROLLBACK");
    }
    return summary;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export class EmploymentBaselineReclassifyRefusedError extends Error {
  constructor(
    readonly code:
      | "EMPLOYMENT_BASELINE_MODE_AUTHORITATIVE"
      | "EMPLOYMENT_BASELINE_RECLASSIFY_REASON_REQUIRED"
      | "EMPLOYMENT_BASELINE_RECLASSIFY_CATEGORY_INVALID",
    message: string,
  ) {
    super(message);
    this.name = "EmploymentBaselineReclassifyRefusedError";
  }
}

export interface BaselineReclassifyOptions {
  apply: boolean;
  employeeIds: string[];
  category: EmploymentCategory;
  /** Why the baseline category is wrong; stored in the audit event. */
  reason: string;
  actorAccountId?: string | null;
}

/** Why one selected employee was not reclassified. Codes only, never data. */
export type BaselineReclassifySkip =
  | "NO_BASELINE_EMPLOYMENT"
  | "MULTIPLE_EMPLOYMENTS"
  | "HAS_REAL_ACTIONS"
  | "MULTIPLE_TERMS"
  | "ALREADY_IN_CATEGORY"
  | "CROSSES_FIXED_TERM"
  | "PAYROLL_RESULTS_EXIST";

export interface BaselineReclassifySummary {
  dryRun: boolean;
  category: EmploymentCategory;
  considered: number;
  reclassified: number;
  fromCategories: Partial<Record<EmploymentCategory, number>>;
  skipped: Partial<Record<BaselineReclassifySkip, number>>;
}

/**
 * Corrects the category of a baseline term in place (spec §8.2, "Koreksi kategori
 * baseline"). A `--rerun` would purge the employment and create one with a new id,
 * which is refused once payroll profiles or other records point at it; this keeps
 * the employment and its id and changes only the term's category.
 *
 * Allowed only while the history is not authoritative (OFF or SHADOW) and only for
 * an employment whose sole action is the BASELINE action and which has exactly one
 * term, opened by that action. Anything else is a real history and is changed with
 * a CATEGORY_CHANGE action. Each correction writes `employment.baseline.reclassified`.
 */
export async function reclassifyBaseline(
  pool: Pool,
  options: BaselineReclassifyOptions,
): Promise<BaselineReclassifySummary> {
  if (!EMPLOYMENT_CATEGORIES.includes(options.category) || options.category === "BELUM_DIKLASIFIKASIKAN") {
    throw new EmploymentBaselineReclassifyRefusedError(
      "EMPLOYMENT_BASELINE_RECLASSIFY_CATEGORY_INVALID",
      "Kategori tujuan harus salah satu kategori kepegawaian D-02.",
    );
  }
  const reason = options.reason.trim();
  if (reason.length < 10) {
    throw new EmploymentBaselineReclassifyRefusedError(
      "EMPLOYMENT_BASELINE_RECLASSIFY_REASON_REQUIRED",
      "Alasan koreksi wajib diisi (minimal 10 karakter).",
    );
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('employment-baseline'))");
    const { mode } = await getRolloutMode(client);
    if (mode === "AUTHORITATIVE") {
      throw new EmploymentBaselineReclassifyRefusedError(
        "EMPLOYMENT_BASELINE_MODE_AUTHORITATIVE",
        "Koreksi baseline hanya boleh pada mode OFF atau SHADOW; gunakan tindakan CATEGORY_CHANGE.",
      );
    }

    const summary: BaselineReclassifySummary = {
      dryRun: !options.apply,
      category: options.category,
      considered: options.employeeIds.length,
      reclassified: 0,
      fromCategories: {},
      skipped: {},
    };
    const skip = (code: BaselineReclassifySkip) => {
      summary.skipped[code] = (summary.skipped[code] ?? 0) + 1;
    };

    for (const employeeId of options.employeeIds) {
      const employments = await client.query<{ id: string; actionTypes: string[] }>(
        `SELECT e.id,
                array(SELECT a.action_type FROM employment_actions a WHERE a.employment_id = e.id) AS "actionTypes"
         FROM employments e
         WHERE e.employee_id = $1 AND e.voided_by_action_id IS NULL
         FOR UPDATE`,
        [employeeId],
      );
      if (employments.rows.length === 0) { skip("NO_BASELINE_EMPLOYMENT"); continue; }
      if (employments.rows.length > 1) { skip("MULTIPLE_EMPLOYMENTS"); continue; }
      const employment = employments.rows[0]!;
      if (employment.actionTypes.length !== 1 || employment.actionTypes[0] !== "BASELINE") {
        skip(employment.actionTypes.includes("BASELINE") ? "HAS_REAL_ACTIONS" : "NO_BASELINE_EMPLOYMENT");
        continue;
      }
      const terms = await client.query<{ id: string; category: EmploymentCategory; actionId: string }>(
        `SELECT t.id, t.category, t.opened_by_action_id AS "actionId"
         FROM employment_terms t
         JOIN employment_actions a ON a.id = t.opened_by_action_id AND a.action_type = 'BASELINE'
         WHERE t.employment_id = $1 AND t.voided_by_action_id IS NULL
         FOR UPDATE OF t`,
        [employment.id],
      );
      const allTerms = await client.query("SELECT 1 FROM employment_terms WHERE employment_id = $1", [employment.id]);
      if (terms.rows.length !== 1 || allTerms.rowCount !== 1) { skip("MULTIPLE_TERMS"); continue; }
      const term = terms.rows[0]!;
      if (term.category === options.category) { skip("ALREADY_IN_CATEGORY"); continue; }
      // Between fixed-term and open-ended the end date and the baseline issues
      // would have to be recomputed; that is a real CATEGORY_CHANGE, not a fix.
      const fixedTerm = DEFAULT_EMPLOYMENT_POLICY.fixedTermCategories;
      if (fixedTerm.includes(term.category) !== fixedTerm.includes(options.category)) {
        skip("CROSSES_FIXED_TERM");
        continue;
      }
      // A stored payroll result does not keep the category it was paid on, so
      // changing it underneath would silently change the basis of that result.
      const paid = await client.query("SELECT 1 FROM payroll_results WHERE employment_id = $1 LIMIT 1", [employment.id]);
      if ((paid.rowCount ?? 0) > 0) { skip("PAYROLL_RESULTS_EXIST"); continue; }

      summary.reclassified += 1;
      summary.fromCategories[term.category] = (summary.fromCategories[term.category] ?? 0) + 1;
      if (!options.apply) continue;

      await client.query("UPDATE employment_terms SET category = $2 WHERE id = $1", [term.id, options.category]);
      // Keep the BASELINE action's snapshot consistent with the term it opened.
      await client.query(
        `UPDATE employment_actions
         SET new_snapshot = jsonb_set(new_snapshot, '{category}', to_jsonb($2::text), true)
         WHERE id = $1`,
        [term.actionId, options.category],
      );
      await audit(client, {
        actorAccountId: options.actorAccountId ?? null,
        action: "employment.baseline.reclassified",
        entityType: "employment",
        entityId: employment.id,
        employeeId,
        payload: { employmentId: employment.id, termId: term.id, from: term.category, to: options.category, reason, mode },
      });
    }

    if (options.apply) await client.query("COMMIT");
    else await client.query("ROLLBACK");
    return summary;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export class EmploymentBaselineReopenRefusedError extends Error {
  constructor(
    readonly code: "EMPLOYMENT_BASELINE_MODE_AUTHORITATIVE" | "EMPLOYMENT_BASELINE_REOPEN_REASON_REQUIRED",
    message: string,
  ) {
    super(message);
    this.name = "EmploymentBaselineReopenRefusedError";
  }
}

export interface BaselineReopenOptions {
  apply: boolean;
  employeeIds: string[];
  /** Why the master was wrong to say the employee had left; stored in the audit event. */
  reason: string;
  actorAccountId?: string | null;
  /** Asia/Jakarta business date a newly opened placement starts from. */
  today?: string;
}

/** Why one selected employee was not corrected. Codes only, never data. */
export type BaselineReopenSkip =
  | "EMPLOYEE_NOT_FOUND"
  | "NO_BASELINE_EMPLOYMENT"
  | "MULTIPLE_EMPLOYMENTS"
  | "HAS_REAL_ACTIONS"
  | "END_RECORDED"
  | "TERM_HAS_END"
  | "ALREADY_OPEN"
  | "PAYROLL_RESULTS_EXIST";

export interface BaselineReopenSummary {
  dryRun: boolean;
  considered: number;
  /** Employments whose unresolved end was cleared. */
  reopened: number;
  /** Of those, the ones that also got the PRIMARY placement an open baseline has. */
  placementsOpened: number;
  /**
   * Of those, the ones whose `employees` row still says the employee left. The
   * command does not write that row (§8.1), so this is how many employees still
   * need the source workbook corrected and re-imported.
   */
  masterStillEnded: number;
  skipped: Partial<Record<BaselineReopenSkip, number>>;
}

/**
 * Corrects a baseline that recorded an employee as having left when they had not
 * (spec §8.2, "Koreksi akhir baseline yang keliru"). The master workbook's
 * STATUS AKTIF drives both `employees.status` and the baseline's end, so a
 * `--rerun` reads the same wrong source and produces the same wrong end; and a
 * `--rerun` would purge the employment, which the database refuses once a payroll
 * compensation profile points at it. This keeps the employment and its id and
 * clears only an *unresolved* end (`end_basis = 'UNKNOWN'`), never a recorded one.
 *
 * It writes the employment record and nothing else. In `OFF` and `SHADOW` the
 * nine legacy `employees` columns still belong to the EMP-004 import (§8.1), so
 * correcting them here would both cross that boundary and be undone by the next
 * import of the same wrong workbook. What opens the payroll period is the
 * employment's own end (`calculation.ts`, `readiness-store.ts` read `employments`),
 * and that is what this corrects; `masterStillEnded` counts the employees whose
 * master row still has to be corrected at its source and re-imported.
 *
 * Allowed only while the history is not authoritative (OFF or SHADOW). In
 * AUTHORITATIVE a wrong end is undone with a `REVERSAL` of the action that set it.
 */
export async function reopenBaseline(
  pool: Pool,
  options: BaselineReopenOptions,
): Promise<BaselineReopenSummary> {
  const reason = options.reason.trim();
  if (reason.length < 10) {
    throw new EmploymentBaselineReopenRefusedError(
      "EMPLOYMENT_BASELINE_REOPEN_REASON_REQUIRED",
      "Alasan koreksi wajib diisi (minimal 10 karakter).",
    );
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('employment-baseline'))");
    const { mode } = await getRolloutMode(client);
    if (mode === "AUTHORITATIVE") {
      throw new EmploymentBaselineReopenRefusedError(
        "EMPLOYMENT_BASELINE_MODE_AUTHORITATIVE",
        "Koreksi baseline hanya boleh pada mode OFF atau SHADOW; batalkan akhir kepegawaian dengan tindakan REVERSAL.",
      );
    }

    const today = options.today ?? jakartaToday();
    const summary: BaselineReopenSummary = {
      dryRun: !options.apply,
      considered: options.employeeIds.length,
      reopened: 0,
      placementsOpened: 0,
      masterStillEnded: 0,
      skipped: {},
    };
    const skip = (code: BaselineReopenSkip) => {
      summary.skipped[code] = (summary.skipped[code] ?? 0) + 1;
    };

    for (const employeeId of options.employeeIds) {
      // Read only: the import owns this row in OFF and SHADOW (§8.1).
      const employees = await client.query<{ status: string }>(
        `SELECT status FROM employees WHERE id = $1`,
        [employeeId],
      );
      const employee = employees.rows[0];
      if (!employee) { skip("EMPLOYEE_NOT_FOUND"); continue; }

      const employments = await client.query<{
        id: string; startedOn: string | null; endBasis: string | null; endedOn: string | null;
        endPrecision: string | null; endReason: string | null; actionTypes: string[]; openedByActionId: string;
      }>(
        `SELECT e.id, e.started_on::text AS "startedOn", e.end_basis AS "endBasis", e.ended_on::text AS "endedOn",
                e.end_precision AS "endPrecision", e.end_reason AS "endReason",
                e.opened_by_action_id AS "openedByActionId",
                array(SELECT a.action_type FROM employment_actions a WHERE a.employment_id = e.id) AS "actionTypes"
         FROM employments e
         WHERE e.employee_id = $1 AND e.voided_by_action_id IS NULL
         FOR UPDATE`,
        [employeeId],
      );
      if (employments.rows.length > 1) { skip("MULTIPLE_EMPLOYMENTS"); continue; }
      // The baseline excluded this employee (BUMY, Pengurus Yayasan) or never ran
      // for them, so the record that says they left is the master row, which only
      // a corrected workbook and a re-import may change (§8.1).
      if (employments.rows.length === 0) { skip("NO_BASELINE_EMPLOYMENT"); continue; }

      const employment = employments.rows[0]!;
      if (employment.actionTypes.length !== 1 || employment.actionTypes[0] !== "BASELINE") {
        skip("HAS_REAL_ACTIONS");
        continue;
      }
      // A recorded end is a fact somebody entered, not a baseline guess: it is
      // undone with a real action, never cleared here.
      if (employment.endBasis === "RECORDED") { skip("END_RECORDED"); continue; }
      if (employment.endBasis === null) { skip("ALREADY_OPEN"); continue; }
      // The baseline gives a term an end only for a RECORDED end, so one here means
      // the data is not what this correction assumes: refuse rather than rewrite it.
      const endedTerms = await client.query(
        `SELECT 1 FROM employment_terms
         WHERE employment_id = $1 AND voided_by_action_id IS NULL AND effective_to IS NOT NULL LIMIT 1`,
        [employment.id],
      );
      if ((endedTerms.rowCount ?? 0) > 0) { skip("TERM_HAS_END"); continue; }
      // A stored payroll result was calculated against this employment's dates.
      const paid = await client.query("SELECT 1 FROM payroll_results WHERE employment_id = $1 LIMIT 1", [employment.id]);
      if ((paid.rowCount ?? 0) > 0) { skip("PAYROLL_RESULTS_EXIST"); continue; }

      summary.reopened += 1;
      if (employee.status !== "active") summary.masterStillEnded += 1;
      if (!options.apply) continue;

      await client.query(
        `UPDATE employments
         SET ended_on = NULL, end_basis = NULL, end_precision = NULL, end_reason = NULL
         WHERE id = $1`,
        [employment.id],
      );
      // §8.2 step 3 runs only for an employment that is open, so an ended baseline
      // never got a placement. An open employment without one would show no unit
      // anywhere the history is read, so the placement the baseline would have
      // written is opened too, from the same master columns.
      const placementOpened = await openBaselinePlacement(client, {
        employeeId,
        employmentId: employment.id,
        actionId: employment.openedByActionId,
        startedOn: employment.startedOn,
        today,
      });
      if (placementOpened !== null) summary.placementsOpened += 1;
      await audit(client, {
        actorAccountId: options.actorAccountId ?? null,
        action: "employment.baseline.reopened",
        entityType: "employment",
        entityId: employment.id,
        employeeId,
        payload: {
          employmentId: employment.id,
          // Everything the correction changed, as it stood before: the four end
          // columns it cleared and the placement it opened. Nothing else is
          // written, so this is the whole rollback.
          previous: {
            endedOn: employment.endedOn,
            endBasis: employment.endBasis,
            endPrecision: employment.endPrecision,
            endReason: employment.endReason,
          },
          placementOpenedId: placementOpened,
          // Context, not a change: the master row is the import's and is left alone.
          masterStatus: employee.status,
          reason,
          mode,
        },
      });
    }

    if (options.apply) await client.query("COMMIT");
    else await client.query("ROLLBACK");
    return summary;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Opens the PRIMARY placement an open baseline employment has (spec §8.2 step 3),
 * for an employment that was created ended and therefore never got one. Takes the
 * unit, position and labels from the employee master, exactly as the baseline does,
 * and dates it from the correction rather than claiming the seat was held since TMT.
 * Returns the new placement's id, or null when the employment already has one or
 * the master names no unit (a placement must point at one).
 */
async function openBaselinePlacement(
  client: PoolClient,
  input: { employeeId: string; employmentId: string; actionId: string; startedOn: string | null; today: string },
): Promise<string | null> {
  const existing = await client.query(
    `SELECT 1 FROM employment_placements
     WHERE employment_id = $1 AND kind = 'PRIMARY' AND voided_by_action_id IS NULL LIMIT 1`,
    [input.employmentId],
  );
  if ((existing.rowCount ?? 0) > 0) return null;

  const master = await client.query<{
    unitId: string | null; positionId: string | null; positionName: string | null;
    functionalLabel: string | null; structuralLabel: string | null;
  }>(
    `SELECT e.organizational_unit_id AS "unitId", e.position_id AS "positionId", p.name AS "positionName",
            e.functional_position AS "functionalLabel", e.structural_position AS "structuralLabel"
     FROM employees e LEFT JOIN positions p ON p.id = e.position_id
     WHERE e.id = $1`,
    [input.employeeId],
  );
  const row = master.rows[0];
  if (!row?.unitId) return null;

  const jobTitleLabel =
    row.positionName?.trim() || row.structuralLabel?.trim() || row.functionalLabel?.trim() || "Jabatan belum diisi";
  const effectiveFrom = input.startedOn && input.startedOn > input.today ? input.startedOn : input.today;
  const placementId = randomUUID();
  await client.query(
    `INSERT INTO employment_placements (id, employment_id, kind, legacy_unit_id, legacy_position_id, job_title_label,
       functional_label, structural_label, effective_from, effective_from_basis, opened_by_action_id)
     VALUES ($1, $2, 'PRIMARY', $3, $4, $5, $6, $7, $8, 'BASELINE_ASSUMED', $9)`,
    [placementId, input.employmentId, row.unitId, row.positionId, jobTitleLabel,
      row.functionalLabel, row.structuralLabel, effectiveFrom, input.actionId],
  );
  // Keep the BASELINE action's snapshot naming the placement it now opened.
  await client.query(
    `UPDATE employment_actions
     SET new_snapshot = jsonb_set(new_snapshot, '{placement}', jsonb_build_object('jobTitleLabel', $2::text), true)
     WHERE id = $1`,
    [input.actionId, jobTitleLabel],
  );
  return placementId;
}
