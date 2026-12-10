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
 */
export async function loadAnnualLeaveQuotaRules(
  db: Db,
  fallbackSemesterEffectiveFrom: string | null,
): Promise<AnnualLeaveQuotaRules> {
  const rows = await loadAnnualLeaveQuotaRuleRows(db);
  if (rows.length === 0) return annualLeaveQuotaRulesFromSemesterDate(fallbackSemesterEffectiveFrom);
  return normalizeAnnualLeaveQuotaRules(rows);
}
