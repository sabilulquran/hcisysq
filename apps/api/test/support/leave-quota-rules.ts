import type { PoolClient } from "pg";

import type { AnnualLeaveQuotaScheme } from "../../src/modules/leave/domain/annual-leave-policy.js";

export interface TestAnnualLeaveQuotaRule {
  effectiveFrom: string;
  scheme: AnnualLeaveQuotaScheme;
  periodLimitDays: number;
}

/** LEAVE-003-B alone: three working days in every three-month term, for every date. */
export const QUARTER_RULE_ONLY: readonly TestAnnualLeaveQuotaRule[] = [
  { effectiveFrom: "1900-01-01", scheme: "QUARTER", periodLimitDays: 3 },
];

/**
 * LEAVE-012: gives one test transaction its own Cuti Tahunan term rules.
 *
 * Migration 0194 seeds the six-day semester from 2027, which governs every 2099 date the leave
 * tests use; most of them were written for the three-month rule and test something else. Changing
 * the shared rows would lock them for every other test file running at the same time, so this
 * creates a temporary table of the same name instead. PostgreSQL searches a session's temporary
 * schema before `public`, so every query on this connection reads these rows and no other
 * connection sees them; the table is dropped with the transaction. An empty list leaves the table
 * empty, which makes the routes fall back to ANNUAL_LEAVE_SEMESTER_QUOTA_EFFECTIVE_FROM.
 *
 * Call it inside the test's own transaction (after BEGIN), on the client the routes query through.
 */
export async function useAnnualLeaveQuotaRules(
  client: Pick<PoolClient, "query">,
  rules: readonly TestAnnualLeaveQuotaRule[],
): Promise<void> {
  await client.query(
    `CREATE TEMP TABLE IF NOT EXISTS leave_annual_quota_rules
       (LIKE public.leave_annual_quota_rules INCLUDING ALL) ON COMMIT DROP`,
  );
  await client.query("DELETE FROM pg_temp.leave_annual_quota_rules");
  for (const rule of rules) {
    await client.query(
      `INSERT INTO pg_temp.leave_annual_quota_rules (effective_from, scheme, period_limit_days, note)
       VALUES ($1::date, $2, $3, 'Aturan uji')`,
      [rule.effectiveFrom, rule.scheme, rule.periodLimitDays],
    );
  }
}
