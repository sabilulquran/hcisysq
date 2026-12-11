// EMP-005 baseline run (spec §8.2): dry-run by default, idempotent, one
// transaction, counts-only summary. Never touches accounts.

import { randomUUID } from "node:crypto";

import type { Pool } from "pg";

import {
  DEFAULT_EMPLOYMENT_POLICY,
  EMPLOYMENT_CATEGORIES,
  planBaseline,
  type BaselineIssueCode,
  type EmploymentCategory,
  type EmploymentPolicy,
} from "../domain/index.js";
import { refreshProjection } from "../infrastructure/postgres-action-store.js";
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
  /** Asia/Jakarta business date the projection is computed for. */
  today?: string;
}

/** Why one selected employee was not corrected. Codes only, never data. */
export type BaselineReopenSkip =
  | "EMPLOYEE_NOT_FOUND"
  | "MULTIPLE_EMPLOYMENTS"
  | "HAS_REAL_ACTIONS"
  | "END_RECORDED"
  | "ALREADY_ACTIVE"
  | "PAYROLL_RESULTS_EXIST";

export interface BaselineReopenSummary {
  dryRun: boolean;
  considered: number;
  /** Employments whose unresolved end was cleared. */
  reopened: number;
  /** Employees the baseline excluded (no employment): only the master status was corrected. */
  masterOnly: number;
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
 * Two shapes, both audited as `employment.baseline.reopened` with the values the
 * correction replaced, so a targeted rollback needs no guesswork:
 *  - the employee has one baseline-only employment: its end is cleared and the
 *    nine legacy `employees` columns are re-projected from the history (§8.4);
 *  - the baseline excluded the employee (BUMY, Pengurus Yayasan), so there is no
 *    employment to project from: only `employees.status` / `ended_on` are corrected.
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
      masterOnly: 0,
      skipped: {},
    };
    const skip = (code: BaselineReopenSkip) => {
      summary.skipped[code] = (summary.skipped[code] ?? 0) + 1;
    };

    for (const employeeId of options.employeeIds) {
      const employees = await client.query<{ status: string; endedOn: string | null }>(
        `SELECT status, ended_on::text AS "endedOn" FROM employees WHERE id = $1 FOR UPDATE`,
        [employeeId],
      );
      const employee = employees.rows[0];
      if (!employee) { skip("EMPLOYEE_NOT_FOUND"); continue; }

      const employments = await client.query<{
        id: string; endBasis: string | null; endedOn: string | null; endPrecision: string | null;
        endReason: string | null; actionTypes: string[];
      }>(
        `SELECT e.id, e.end_basis AS "endBasis", e.ended_on::text AS "endedOn",
                e.end_precision AS "endPrecision", e.end_reason AS "endReason",
                array(SELECT a.action_type FROM employment_actions a WHERE a.employment_id = e.id) AS "actionTypes"
         FROM employments e
         WHERE e.employee_id = $1 AND e.voided_by_action_id IS NULL
         FOR UPDATE`,
        [employeeId],
      );
      if (employments.rows.length > 1) { skip("MULTIPLE_EMPLOYMENTS"); continue; }

      // No employment: the baseline excluded this employee (BUMY, Pengurus Yayasan),
      // so the master's own columns are the only record there is to correct.
      if (employments.rows.length === 0) {
        if (employee.status === "active" && employee.endedOn === null) { skip("ALREADY_ACTIVE"); continue; }
        summary.masterOnly += 1;
        if (!options.apply) continue;
        await client.query(
          "UPDATE employees SET status = 'active', ended_on = NULL, updated_at = now() WHERE id = $1",
          [employeeId],
        );
        await audit(client, {
          actorAccountId: options.actorAccountId ?? null,
          action: "employment.baseline.reopened",
          entityType: "employee",
          entityId: employeeId,
          employeeId,
          payload: {
            employmentId: null,
            previous: { status: employee.status, endedOn: employee.endedOn },
            to: { status: "active", endedOn: null },
            reason,
            mode,
          },
        });
        continue;
      }

      const employment = employments.rows[0]!;
      if (employment.actionTypes.length !== 1 || employment.actionTypes[0] !== "BASELINE") {
        skip("HAS_REAL_ACTIONS");
        continue;
      }
      // A recorded end is a fact somebody entered, not a baseline guess: it is
      // undone with a real action, never cleared here.
      if (employment.endBasis === "RECORDED") { skip("END_RECORDED"); continue; }
      if (employment.endBasis === null) { skip("ALREADY_ACTIVE"); continue; }
      // A stored payroll result was calculated against this employment's dates.
      const paid = await client.query("SELECT 1 FROM payroll_results WHERE employment_id = $1 LIMIT 1", [employment.id]);
      if ((paid.rowCount ?? 0) > 0) { skip("PAYROLL_RESULTS_EXIST"); continue; }

      summary.reopened += 1;
      if (!options.apply) continue;

      await client.query(
        `UPDATE employments
         SET ended_on = NULL, end_basis = NULL, end_precision = NULL, end_reason = NULL
         WHERE id = $1`,
        [employment.id],
      );
      // The baseline wrote the term's end only for a RECORDED end, so an
      // unresolved one leaves nothing to clear there; this keeps that true.
      await client.query(
        `UPDATE employment_terms SET effective_to = NULL
         WHERE employment_id = $1 AND voided_by_action_id IS NULL AND effective_to IS NOT NULL`,
        [employment.id],
      );
      const projection = await refreshProjection(client, employeeId, today);
      await audit(client, {
        actorAccountId: options.actorAccountId ?? null,
        action: "employment.baseline.reopened",
        entityType: "employment",
        entityId: employment.id,
        employeeId,
        payload: {
          employmentId: employment.id,
          previous: {
            status: employee.status,
            endedOn: employment.endedOn,
            endBasis: employment.endBasis,
            endPrecision: employment.endPrecision,
            endReason: employment.endReason,
          },
          to: { status: projection?.status ?? null, endedOn: null, endBasis: null },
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
