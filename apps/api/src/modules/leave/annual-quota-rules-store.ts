/**
 * LEAVE-012 (docs/domain/leave-annual-quota-rules.md): the Cuti Tahunan term rule as policy data.
 *
 * Every reader of the annual quota asks this module for the rule versions on each request, so a
 * version HC adds is in force on the next request without a restart. The table is tiny (one row per
 * change of rule); reading it is cheaper than the usage query that follows.
 */
import type { Pool, PoolClient } from "pg";

import {
  annualLeaveQuotaRulesFromSemesterDate,
  normalizeAnnualLeaveQuotaRules,
  type AnnualLeaveQuotaRule,
  type AnnualLeaveQuotaRules,
  type AnnualLeaveQuotaScheme,
} from "./domain/annual-leave-policy.js";

type Db = Pool | PoolClient;

export interface AnnualLeaveQuotaRuleRow extends AnnualLeaveQuotaRule {
  note: string;
  createdByAccountId: string | null;
  createdAt: string;
}

export async function loadAnnualLeaveQuotaRuleRows(db: Db): Promise<AnnualLeaveQuotaRuleRow[]> {
  const result = await db.query<{
    effectiveFrom: string;
    scheme: AnnualLeaveQuotaScheme;
    periodLimitDays: number;
    note: string;
    createdByAccountId: string | null;
    createdAt: Date;
  }>(
    `SELECT to_char(effective_from, 'YYYY-MM-DD') AS "effectiveFrom",
            scheme,
            period_limit_days AS "periodLimitDays",
            note,
            created_by_account_id AS "createdByAccountId",
            created_at AS "createdAt"
       FROM leave_annual_quota_rules
      ORDER BY effective_from`,
  );
  return result.rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}

/**
 * The versions in force. An empty table (a database migrated before 0194 was seeded, or emptied by
 * hand) falls back to the LEAVE-003 R2 environment date, which is what governed before LEAVE-012;
 * with neither, the LEAVE-003-B three-month rule applies.
 *
 * `lockForWrite` (review LEAVE-012 #1): a transaction that writes something checked against the
 * rules (a submission, an accepted postponement, an ATT-004 conversion, an HC ledger adjustment)
 * holds the table in SHARE mode until it commits. SHARE does not conflict with itself, so writers
 * never wait for each other, but it conflicts with the SHARE ROW EXCLUSIVE lock HC's change takes:
 * the change waits for these writers to commit and then counts them, and a writer that comes later
 * reads the new rule. Without it a request checked under the old rule could commit inside a range
 * the change has just re-read, which DRAFT Q-4 says cannot happen.
 */
export async function loadAnnualLeaveQuotaRules(
  db: Db,
  fallbackSemesterEffectiveFrom: string | null,
  options: { lockForWrite?: boolean } = {},
): Promise<AnnualLeaveQuotaRules> {
  if (options.lockForWrite) await db.query("LOCK TABLE leave_annual_quota_rules IN SHARE MODE");
  const rows = await loadAnnualLeaveQuotaRuleRows(db);
  if (rows.length === 0) return annualLeaveQuotaRulesFromSemesterDate(fallbackSemesterEffectiveFrom);
  return normalizeAnnualLeaveQuotaRules(rows);
}
