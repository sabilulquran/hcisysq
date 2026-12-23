import type { Pool, PoolClient } from "pg";

import {
  OrganizationAuthorityResolver,
  OrganizationResolutionError,
  PostgresOrganizationRepository,
} from "../organization/index.js";

// ATT-008 (owner decision 2026-12-24): who decides a shift swap after the counterpart agrees — the
// requester's direct supervisor on the published organisation chart, resolved and stored when the
// request is filed (APR-001). DRAFT: read from the chart itself, not through a rollout key. Shift swap
// never had an approver on `employees.direct_manager_employee_id`, so there is no earlier answer to
// shadow, and the chart is the approval source the Kepala HCM chose (approval-source-transition.md).
//
// Unlike overtime, no usable supervisor is not a refusal: the request goes to HC, which decided every
// swap before this change, and `fallbackReason` says why so nobody has to guess.

type Db = Pool | PoolClient;

/** Statuses in which a swap still holds its two people on that date, for every module that must know. */
export const ACTIVE_SHIFT_SWAP_STATUSES_SQL = "('awaiting_counterpart','awaiting_supervisor','awaiting_hc')";

export interface ShiftSwapApprover {
  supervisorEmployeeId: string | null;
  snapshot: Record<string, unknown> & { fallbackReason?: string };
}

export async function resolveShiftSwapApprover(
  db: Db,
  input: { requesterEmployeeId: string; counterpartEmployeeId: string; workDate: string },
): Promise<ShiftSwapApprover> {
  const base = { source: "STRUCTURE", effectiveDate: input.workDate };
  const toHc = (fallbackReason: string, detail: Record<string, unknown> = {}): ShiftSwapApprover => ({
    supervisorEmployeeId: null,
    snapshot: { ...base, ...detail, fallbackReason },
  });
  const resolver = new OrganizationAuthorityResolver(new PostgresOrganizationRepository(db));
  let result;
  try {
    result = await resolver.resolveLineAuthorities(
      { requesterEmployeeId: input.requesterEmployeeId, effectiveDate: input.workDate },
      "LINE_ONLY",
    );
  } catch (error) {
    if (!(error instanceof OrganizationResolutionError)) throw error;
    // The seat has a holder who simply cannot sign in yet: HC can fix that, so it is named apart.
    return toHc(error.details.ineligibleReason === "ACCOUNT_NOT_ACTIVE" ? "ACCOUNT_NOT_ACTIVE" : error.code);
  }
  const authority = result.authorities[0];
  const detail = authority
    ? { authority: authority.source, path: authority.path, incumbentKind: authority.incumbentKind, changeSetId: result.changeSetId }
    : {};
  if (!authority) return toHc("DIRECT_MANAGER_MISSING");
  // A seat held by a foundation organ account has no employee record and no HCIS self-service screen.
  if (!authority.employeeId) return toHc("NOT_AN_EMPLOYEE", detail);
  if (authority.employeeId === input.requesterEmployeeId) return toHc("SELF", detail);
  if (authority.employeeId === input.counterpartEmployeeId) return toHc("COUNTERPART", detail);
  return { supervisorEmployeeId: authority.employeeId, snapshot: { ...base, ...detail } };
}

/** Whether the stored supervisor can still sign in and decide; checked when their turn starts. */
export async function supervisorCanDecide(db: Db, employeeId: string): Promise<boolean> {
  const result = await db.query(
    `SELECT 1 FROM employees employee
     JOIN accounts account ON account.employee_id = employee.id
       AND account.principal_type = 'EMPLOYEE' AND account.status = 'active'
     WHERE employee.id = $1 AND employee.status = 'active' AND employee.removed_at IS NULL
       AND employee.management_scope = 'MANAGED'
     LIMIT 1`,
    [employeeId],
  );
  return Boolean(result.rows[0]);
}
