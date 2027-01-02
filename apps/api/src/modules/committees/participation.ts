// ORG-012 D-13: who took part in which committees during a period. One definition, read by the HC
// recap, the member's own overview (D-21) and a performance review (PERF-001 D-21), so the three
// can never disagree about what counts.

import type { Pool, PoolClient } from "pg";

import { CORE_ROLES, type CommitteeCategory, type CommitteeRole } from "./domain.js";

/**
 * D-13: memberships of decreed committees whose membership period touches $1..$2 (inclusive
 * calendar dates). Drafts and cancelled committees never count.
 */
export const PARTICIPATION_MEMBERSHIPS = `
  SELECT member.employee_id, member.role, member.left_on, committee.id AS committee_id, committee.status
    FROM committee_members member
    JOIN committees committee ON committee.id = member.committee_id
   WHERE committee.status IN ('ACTIVE', 'COMPLETED')
     AND member.joined_on <= $2::date AND coalesce(member.left_on, committee.end_on) >= $1::date`;

/** D-13 counts over PARTICIPATION_MEMBERSHIPS; $3 is CORE_ROLES. */
export const PARTICIPATION_COUNTS = `
  count(DISTINCT memberships.committee_id)::int AS total,
  count(DISTINCT memberships.committee_id) FILTER (WHERE memberships.role = 'CHAIR')::int AS "asChair",
  count(DISTINCT memberships.committee_id) FILTER (WHERE memberships.role = ANY($3::text[]))::int AS "asCore",
  count(DISTINCT memberships.committee_id)
    FILTER (WHERE memberships.status = 'ACTIVE' AND memberships.left_on IS NULL)::int AS ongoing`;

export interface CommitteeParticipation {
  total: number;
  asChair: number;
  asCore: number;
  items: Array<{
    name: string;
    category: CommitteeCategory;
    role: CommitteeRole;
    section: string | null;
    startOn: string;
    endOn: string;
    status: "ACTIVE" | "COMPLETED";
    /** The committee still runs and the employee is still on it (the `ongoing` of D-13). */
    ongoing: boolean;
  }>;
}

/**
 * One employee's committees in a period: the D-13 counts and the committees behind them, one row
 * each with the employee's latest role there. The counts read every membership that touches the
 * period, as the HC recap does, so someone who left as Secretary and was added again as a member
 * is counted as core while the list shows the later role (committees.md D-23). Names, roles and dates only: no ids, no other
 * member, no end reason, nothing about pay (D-14).
 *
 * Not paged (ENG-LIST-001 exception, committees.md D-23): the list is one person's committees in
 * one review period, and every row is shown.
 */
export async function loadCommitteeParticipation(
  db: Pool | PoolClient,
  employeeId: string,
  from: string,
  to: string,
): Promise<CommitteeParticipation> {
  const [counts, items] = await Promise.all([
    db.query<{ total: number; asChair: number; asCore: number }>(
      `WITH memberships AS (${PARTICIPATION_MEMBERSHIPS})
       SELECT ${PARTICIPATION_COUNTS}
         FROM memberships
        WHERE memberships.employee_id = $4`,
      [from, to, CORE_ROLES, employeeId],
    ),
    db.query<CommitteeParticipation["items"][number]>(
      `SELECT name, category, role, section, "startOn", "endOn", status, ongoing
         FROM (
           SELECT DISTINCT ON (committee.id)
                  committee.name, committee.category, member.role, member.section,
                  to_char(committee.start_on, 'YYYY-MM-DD') AS "startOn",
                  to_char(committee.end_on, 'YYYY-MM-DD') AS "endOn", committee.status,
                  (committee.status = 'ACTIVE' AND member.left_on IS NULL) AS ongoing
             FROM committee_members member
             JOIN committees committee ON committee.id = member.committee_id
            WHERE member.employee_id = $3
              AND committee.status IN ('ACTIVE', 'COMPLETED')
              AND member.joined_on <= $2::date AND coalesce(member.left_on, committee.end_on) >= $1::date
            ORDER BY committee.id, member.left_on IS NULL DESC, member.joined_on DESC, member.id
         ) latest
        ORDER BY "startOn" DESC, name`,
      [from, to, employeeId],
    ),
  ]);
  const row = counts.rows[0];
  return { total: row?.total ?? 0, asChair: row?.asChair ?? 0, asCore: row?.asCore ?? 0, items: items.rows };
}
