/**
 * LEAVE-011 (docs/domain/leave-balance-ledger.md): reading and writing the Cuti Tahunan ledger.
 *
 * Usage entries are booked by the database trigger on leave_requests (migration 0192). This
 * module reads them for the LEAVE-003 period limit, posts the period rights and expiries the
 * ledger is missing when it is read, and posts HC adjustments.
 */
import type { Pool, PoolClient } from "pg";

import type {
  AnnualLeavePeriodKey,
  AnnualLeaveQuarterKey,
  AnnualLeaveQuotaRulesInput,
} from "./domain/annual-leave-policy.js";
import {
  annualLedgerPeriods,
  annualLedgerUsedDaysByQuarter,
  applyAnnualLedgerPostings,
  LEAVE_LEDGER_CONSUMPTION_TYPES,
  planAnnualLedgerPosting,
  summarizeAnnualLedger,
  type AnnualLedgerBalance,
  type AnnualLedgerTotals,
  type LeaveLedgerEntryType,
} from "./domain/annual-leave-ledger.js";

type Db = Pool | PoolClient;

export interface LeaveLedgerEntryRow {
  id: string;
  leaveYear: number;
  periodKey: AnnualLeavePeriodKey;
  quarterKey: AnnualLeaveQuarterKey;
  entryType: LeaveLedgerEntryType;
  days: number;
  effectiveOn: string;
  leaveRequestId: string | null;
  reason: string | null;
  createdAt: string;
  /** Whether a person posted it (an adjustment) rather than the system. */
  postedByPerson: boolean;
}

/** One employee-year at a time, so two readers never post the same right twice. */
export async function lockEmployeeLedger(client: PoolClient, employeeId: string): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`leave-ledger:${employeeId}`]);
}

export async function loadAnnualLedgerTotals(
  db: Db,
  employeeId: string,
  year: number,
  options: { excludeRequestId?: string | null } = {},
): Promise<AnnualLedgerTotals> {
  const { rows } = await db.query<{ quarterKey: AnnualLeaveQuarterKey; entryType: LeaveLedgerEntryType; days: number }>(
    `SELECT quarter_key AS "quarterKey", entry_type AS "entryType", sum(days)::int AS days
     FROM leave_balance_entries
     WHERE employee_id = $1 AND leave_year = $2
       AND ($3::uuid IS NULL OR leave_request_id IS DISTINCT FROM $3::uuid)
     GROUP BY quarter_key, entry_type`,
    [employeeId, year, options.excludeRequestId ?? null],
  );
  const totals: AnnualLedgerTotals = {};
  for (const row of rows) {
    (totals[row.quarterKey] ??= {})[row.entryType] = row.days;
  }
  return totals;
}

/**
 * Days used per quarter for the LEAVE-003 period limit, from the ledger. `excludeRequestId`
 * leaves one request's own entries out, for re-checking a request that already counts.
 */
export async function loadAnnualLedgerUsage(
  db: Db,
  employeeId: string,
  year: number,
  excludeRequestId: string | null = null,
): Promise<Partial<Record<AnnualLeaveQuarterKey, number>>> {
  return annualLedgerUsedDaysByQuarter(
    await loadAnnualLedgerTotals(db, employeeId, year, { excludeRequestId }),
  );
}

/** Days used inside one quota period, the way ATT-004 conversion reads it. */
export async function loadAnnualLedgerUsageInPeriod(
  db: Db,
  employeeId: string,
  year: number,
  quarters: readonly AnnualLeaveQuarterKey[],
): Promise<number> {
  const { rows } = await db.query<{ days: number }>(
    `SELECT coalesce(-sum(days), 0)::int AS days
     FROM leave_balance_entries
     WHERE employee_id = $1 AND leave_year = $2
       AND quarter_key = ANY($3::text[])
       AND entry_type = ANY($4::text[])`,
    [employeeId, year, [...quarters], [...LEAVE_LEDGER_CONSUMPTION_TYPES]],
  );
  return rows[0]?.days ?? 0;
}

async function postAnnualLedgerRights(
  client: PoolClient,
  input: {
    employeeId: string;
    employmentStartedOn: string;
    year: number;
    today: string;
    semesterEffectiveFrom: AnnualLeaveQuotaRulesInput;
  },
): Promise<AnnualLedgerTotals> {
  await lockEmployeeLedger(client, input.employeeId);
  const totals = await loadAnnualLedgerTotals(client, input.employeeId, input.year);
  const postings = planAnnualLedgerPosting({ ...input, totals });
  for (const posting of postings) {
    await client.query(
      `INSERT INTO leave_balance_entries (
         employee_id, leave_year, period_key, quarter_key, entry_type, days, effective_on
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::date)`,
      [
        input.employeeId,
        input.year,
        posting.periodKey,
        posting.quarterKey,
        posting.entryType,
        posting.days,
        posting.effectiveOn,
      ],
    );
  }
  return applyAnnualLedgerPostings(totals, postings);
}

async function inTransaction<T>(db: Db, work: (client: PoolClient) => Promise<T>): Promise<T> {
  // A PoolClient is already inside its caller's transaction; a Pool gets one of its own.
  if ("release" in db) return work(db);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * The balance of one employee-year, after posting the rights and expiries it is missing. A year
 * that has not begun is read as it stands: its rights are posted on its first day.
 */
export async function readAnnualLedgerBalance(
  db: Db,
  input: {
    employeeId: string;
    employmentStartedOn: string;
    year: number;
    today: string;
    semesterEffectiveFrom: AnnualLeaveQuotaRulesInput;
  },
): Promise<AnnualLedgerBalance> {
  const totals = await inTransaction(db, (client) => postAnnualLedgerRights(client, input));
  return summarizeAnnualLedger({ ...input, totals });
}

export async function loadAnnualLedgerEntries(
  db: Db,
  employeeId: string,
  year: number,
): Promise<LeaveLedgerEntryRow[]> {
  const { rows } = await db.query<Omit<LeaveLedgerEntryRow, "createdAt"> & { createdAt: Date }>(
    `SELECT id, leave_year AS "leaveYear", period_key AS "periodKey", quarter_key AS "quarterKey",
            entry_type AS "entryType", days, effective_on::text AS "effectiveOn",
            leave_request_id AS "leaveRequestId", reason, created_at AS "createdAt",
            created_by_account_id IS NOT NULL AS "postedByPerson"
     FROM leave_balance_entries
     WHERE employee_id = $1 AND leave_year = $2
     ORDER BY effective_on, created_at, id`,
    [employeeId, year],
  );
  return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}

export class LeaveLedgerAdjustmentError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "LeaveLedgerAdjustmentError";
  }
}

/**
 * Post one HC correction. Runs on the caller's transaction, which has locked the employee row
 * the way an annual submission does, so a correction and a submission never interleave.
 */
export async function postAnnualLedgerAdjustment(
  client: PoolClient,
  input: {
    employeeId: string;
    year: number;
    periodKey: AnnualLeavePeriodKey;
    days: number;
    reason: string;
    actorAccountId: string;
    idempotencyKey: string;
    today: string;
    semesterEffectiveFrom: AnnualLeaveQuotaRulesInput;
  },
): Promise<{ id: string; quarterKey: AnnualLeaveQuarterKey; replay: boolean }> {
  const period = annualLedgerPeriods(input.year, input.semesterEffectiveFrom).find(
    (candidate) => candidate.key === input.periodKey,
  );
  if (!period) {
    throw new LeaveLedgerAdjustmentError(
      409,
      "LEAVE_BALANCE_PERIOD_UNKNOWN",
      "Periode itu bukan periode kuota Cuti Tahunan pada tahun yang dipilih.",
    );
  }
  await lockEmployeeLedger(client, input.employeeId);
  const previous = await client.query<{
    id: string;
    employeeId: string;
    leaveYear: number;
    periodKey: string;
    days: number;
    quarterKey: AnnualLeaveQuarterKey;
  }>(
    `SELECT id, employee_id AS "employeeId", leave_year AS "leaveYear", period_key AS "periodKey", days,
            quarter_key AS "quarterKey"
     FROM leave_balance_entries WHERE idempotency_key = $1`,
    [input.idempotencyKey],
  );
  const earlier = previous.rows[0];
  if (earlier) {
    if (
      earlier.employeeId !== input.employeeId ||
      earlier.leaveYear !== input.year ||
      earlier.periodKey !== input.periodKey ||
      earlier.days !== input.days
    ) {
      throw new LeaveLedgerAdjustmentError(
        409,
        "LEAVE_BALANCE_IDEMPOTENCY_CONFLICT",
        "Kunci pengiriman ini sudah dipakai untuk penyesuaian lain.",
      );
    }
    return { id: earlier.id, quarterKey: earlier.quarterKey, replay: true };
  }
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO leave_balance_entries (
       employee_id, leave_year, period_key, quarter_key, entry_type, days, effective_on, reason,
       created_by_account_id, idempotency_key
     ) VALUES ($1, $2, $3, $4, 'ADJUSTMENT', $5, $6::date, $7, $8, $9)
     RETURNING id`,
    [
      input.employeeId,
      input.year,
      period.key,
      period.bookingQuarter,
      input.days,
      input.today < period.startOn ? period.startOn : input.today,
      input.reason,
      input.actorAccountId,
      input.idempotencyKey,
    ],
  );
  return { id: rows[0]!.id, quarterKey: period.bookingQuarter, replay: false };
}
