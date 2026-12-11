/**
 * PAY-003 period input storage (specification section 4).
 *
 * Every input records who entered it, where it came from, and the reason and
 * decision the specification requires for the ones that change pay by hand.
 */

import { randomUUID } from "node:crypto";

import type { Pool } from "pg";

import { LATEST_RESULTS_OF_PERIOD, writeAudit } from "./store.js";

export const INPUT_KEYS = [
  "OVERTIME_HOURS",
  "CONTRACT_ATTENDANCE_DAYS",
  "CONTRACT_TEACHING_HOURS",
  "CHILD_EDUCATION",
  "PJ_MEDIA",
  // PAY-003 section 5.6: approved Pj. Media content in this period, for someone whose
  // compensation profile carries a rate per content. The engine multiplies; nobody types the
  // product. PJ_MEDIA stays for people who have no rate.
  "PJ_MEDIA_CONTENT_COUNT",
  "ARREARS",
  "ADJUSTMENT",
  "PRORATION_FACTOR",
  "FULL_PAY_DESPITE_LEAVING",
  "OTHER_INCOME",
  "TEACHING_HOURS_PER_WEEK_OVERRIDE",
  "ANNUAL_PERFORMANCE_OVERRIDE",
  "MONTHLY_PERFORMANCE_OVERRIDE",
  // PAY-003-THR T5 (payroll-thr.md section 2.1 H8): the average monthly wage of an honorarium
  // worker, typed on a THR period when the system does not cover the months the rule asks for.
  "THR_AVERAGE_WAGE",
] as const;

export type InputKey = (typeof INPUT_KEYS)[number];

/** Keys that exist on a THR period only; a monthly period refuses them. */
export const THR_ONLY_INPUT_KEYS: readonly InputKey[] = ["THR_AVERAGE_WAGE"];

/** PAY-003-THR T8: what an operator types on a THR period. */
export const THR_MANUAL_INPUT_KEYS: readonly InputKey[] = ["ADJUSTMENT", "THR_AVERAGE_WAGE"];

/**
 * The two keys the attendance resolver owns. It writes them and clears them,
 * so nothing else may.
 */
export const ATTENDANCE_INPUT_KEYS: readonly InputKey[] = ["OVERTIME_HOURS", "CONTRACT_ATTENDANCE_DAYS"];

/**
 * The inputs an operator types: everything the resolver does not own. Derived
 * rather than listed, so a key added to INPUT_KEYS cannot quietly go missing
 * from the screen that offers them.
 */
export const MANUAL_INPUT_KEYS: readonly InputKey[] = INPUT_KEYS.filter(
  (key) => !ATTENDANCE_INPUT_KEYS.includes(key) && !THR_ONLY_INPUT_KEYS.includes(key),
);

/** Section 4: these change pay by hand, so they carry a reason. */
export const REASON_REQUIRED_INPUT_KEYS: readonly InputKey[] = [
  "ADJUSTMENT",
  "ARREARS",
  "PRORATION_FACTOR",
  "FULL_PAY_DESPITE_LEAVING",
  "THR_AVERAGE_WAGE",
];

/** A salary adjustment also names the decision it comes from; so does a typed THR average wage. */
export const DECISION_REQUIRED_INPUT_KEYS: readonly InputKey[] = ["ADJUSTMENT", "THR_AVERAGE_WAGE"];

export const INPUT_ORIGINS = ["ATTENDANCE", "MANUAL", "IMPORT"] as const;
export type InputOrigin = (typeof INPUT_ORIGINS)[number];

export type PeriodInputRow = {
  employmentId: string;
  inputKey: InputKey;
  value: string;
  origin: InputOrigin;
  reason: string | null;
  decisionReference: string | null;
  recordedAt: string;
};

export type PeriodInputWrite = {
  employmentId: string;
  inputKey: InputKey;
  value: number;
  origin: InputOrigin;
  reason?: string | null | undefined;
  decisionReference?: string | null | undefined;
};

export async function listInputs(pool: Pool, periodId: string): Promise<PeriodInputRow[]> {
  const { rows } = await pool.query<PeriodInputRow>(
    `SELECT employment_id AS "employmentId", input_key AS "inputKey", value, origin,
            reason, decision_reference AS "decisionReference", recorded_at AS "recordedAt"
     FROM payroll_period_inputs
     WHERE period_id = $1
     ORDER BY employment_id, input_key`,
    [periodId],
  );
  return rows;
}

/**
 * Writes the inputs of one period. Each row replaces the value for its
 * employment and key, so sending the same batch twice leaves the same state
 * rather than doubling anything.
 */
export async function saveInputs(
  pool: Pool,
  periodId: string,
  writes: readonly PeriodInputWrite[],
  actorAccountId: string,
  /**
   * How many of these rows belong to the actor's own employment. Owner decision, 11 December
   * 2026 (DRAFT): recorded in the audit event, not refused. Required rather than defaulted, so
   * a new caller has to decide what it is instead of silently reporting every batch as clean.
   */
  selfEditRows: number,
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const write of writes) {
      await client.query(
        `INSERT INTO payroll_period_inputs(
           id, period_id, employment_id, input_key, value, origin, reason, decision_reference, recorded_by_account_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (period_id, employment_id, input_key) DO UPDATE SET
           value = EXCLUDED.value,
           origin = EXCLUDED.origin,
           reason = EXCLUDED.reason,
           decision_reference = EXCLUDED.decision_reference,
           recorded_by_account_id = EXCLUDED.recorded_by_account_id,
           recorded_at = now()`,
        [
          randomUUID(),
          periodId,
          write.employmentId,
          write.inputKey,
          write.value,
          write.origin,
          write.reason ?? null,
          write.decisionReference ?? null,
          actorAccountId,
        ],
      );
    }
    await writeAudit(client, {
      actorAccountId,
      action: "payroll.period.inputs_recorded",
      periodId,
      payload: {
        row_count: writes.length,
        input_keys: [...new Set(writes.map((write) => write.inputKey))].sort(),
        // Always present, zero included: an absent key would be ambiguous once older events,
        // written before this field existed, sit in the same table.
        self_edit_rows: selfEditRows,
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

export async function deleteInput(
  pool: Pool,
  periodId: string,
  employmentId: string,
  inputKey: InputKey,
  actorAccountId: string,
  /** The row belongs to the actor's own employment. Recorded, not refused. */
  selfEdit: boolean,
): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rowCount } = await client.query(
      `DELETE FROM payroll_period_inputs
       WHERE period_id = $1 AND employment_id = $2 AND input_key = $3`,
      [periodId, employmentId, inputKey],
    );
    if (rowCount === 0) {
      await client.query("ROLLBACK");
      return false;
    }
    await writeAudit(client, {
      actorAccountId,
      action: "payroll.period.input_removed",
      periodId,
      employmentId,
      payload: { input_key: inputKey, self_edit: selfEdit },
    });
    await client.query("COMMIT");
    return true;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * The employment rows that belong to the signed-in account's own employee
 * record. Recording one's own period inputs is no longer refused (owner decision, 11 December
 * 2026, DRAFT); this is what marks those rows in the audit event.
 */
export async function ownEmploymentIds(pool: Pool, accountId: string): Promise<Set<string>> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT e.id
     FROM employments e
     JOIN accounts a ON a.employee_id = e.employee_id
     WHERE a.id = $1`,
    [accountId],
  );
  return new Set(rows.map((row) => row.id));
}

export type ResultRow = {
  employmentId: string;
  revision: number;
  gross: string;
  deductions: string;
  net: string;
  payable: string;
  employerCost: string;
  payFactor: string;
  payFactorReason: string;
  bpjsBase: string;
  blockers: unknown;
  calculatedAt: string;
  /**
   * PAY-003-THR section 2.1 H10: how an honorarium worker's month of wages was arrived at. Null on
   * a monthly period and for a salaried employee. A per-person figure, read like the result.
   */
  thrAverageWage: unknown;
};

export type ResultLineRow = {
  employmentId: string;
  componentCode: string;
  category: string;
  amount: string;
  basis: string | null;
  displayOrder: number;
};

/** The latest revision of every employee in a period, with its lines. */
export async function listResults(
  pool: Pool,
  periodId: string,
): Promise<{ results: ResultRow[]; lines: ResultLineRow[] }> {
  const results = await pool.query<ResultRow>(
    `SELECT latest.employment_id AS "employmentId", latest.revision, latest.gross, latest.deductions,
            latest.net, latest.payable, latest.employer_cost AS "employerCost",
            latest.pay_factor AS "payFactor", latest.pay_factor_reason AS "payFactorReason",
            latest.bpjs_base AS "bpjsBase", latest.blockers, latest.calculated_at AS "calculatedAt",
            latest.input_snapshot -> 'thr_average_wage' AS "thrAverageWage"
     FROM (${LATEST_RESULTS_OF_PERIOD}) latest
     ORDER BY latest.employment_id`,
    [periodId],
  );
  const lines = await pool.query<ResultLineRow>(
    `SELECT latest.employment_id AS "employmentId", l.component_code AS "componentCode",
            l.category, l.amount, l.basis, l.display_order AS "displayOrder"
     FROM (${LATEST_RESULTS_OF_PERIOD}) latest
     JOIN payroll_result_lines l ON l.result_id = latest.id
     ORDER BY latest.employment_id, l.display_order`,
    [periodId],
  );
  return { results: results.rows, lines: lines.rows };
}
