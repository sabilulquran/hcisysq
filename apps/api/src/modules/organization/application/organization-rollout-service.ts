// ORG-004 rollout: set the approval-source switch from the server.
//
// The switch has a panel on the Organisasi screen, which is where it belongs; this path exists for
// the same reason the employment one does, so a step of a rollout can be carried out and audited
// without a browser session. It writes the row and the `organization.rollout.changed` audit event
// in one transaction, as `PATCH /admin/organization/rollout` does.
//
// STRUCTURE is not reachable here. That is the mode where approvals stop coming from the legacy
// columns and start coming from the chart: a seat left empty then means a request with no approver
// at all. LEGACY and SHADOW both keep the legacy columns in charge — SHADOW only computes the
// structural answer alongside and records whether the two agree — so neither can strand a request.

import { randomUUID } from "node:crypto";
import type { Pool } from "pg";

import { hasEffectiveOrganizationPermission } from "../../auth/permissions.js";
import type { AuthPrincipal, PrincipalType } from "../../auth/service.js";
import { ORGANIZATION_WORKFLOW_KEYS, type OrganizationWorkflowKey } from "../workflow-keys.js";
import { jakartaBusinessDate } from "../jakarta-date.js";

/** The modes this path may set. The route keeps all three. */
export const SERVER_SETTABLE_ORGANIZATION_MODES = ["LEGACY", "SHADOW"] as const;
export type ServerSettableOrganizationMode = (typeof SERVER_SETTABLE_ORGANIZATION_MODES)[number];

const REASON_MIN = 10;
const REASON_MAX = 500;

export class OrganizationRolloutError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "OrganizationRolloutError";
  }
}

export interface OrganizationRolloutRow {
  id: string;
  workflowKey: string;
  nodeKey: string | null;
  mode: string;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface OrganizationRolloutChangeInput {
  workflowKeys: readonly OrganizationWorkflowKey[];
  mode: ServerSettableOrganizationMode;
  reason: string;
  actorAccountId: string;
  apply: boolean;
}

export interface OrganizationRolloutChangeSummary {
  mode: ServerSettableOrganizationMode;
  /** True only when at least one row was written: a run that took nothing has applied nothing. */
  applied: boolean;
  /** Workflows written, or that would be written. */
  workflowKeys: string[];
  /** Workflows already open on another row: a second one would be refused by the constraint. */
  alreadySet: OrganizationRolloutRow[];
  effectiveFrom: string;
}

export async function readOrganizationRollout(pool: Pool): Promise<OrganizationRolloutRow[]> {
  const result = await pool.query<OrganizationRolloutRow>(
    `SELECT id, workflow_key AS "workflowKey", node_key AS "nodeKey", mode,
            to_char(effective_from, 'YYYY-MM-DD') AS "effectiveFrom",
            to_char(effective_to, 'YYYY-MM-DD') AS "effectiveTo"
       FROM organization_rollout_settings
      ORDER BY workflow_key, effective_from DESC`,
  );
  return result.rows;
}

/** An active account, as the principal the permission check needs. A session would carry one. */
async function loadActor(pool: Pool, accountId: string): Promise<AuthPrincipal> {
  const result = await pool.query<{ id: string; email: string; principalType: PrincipalType; status: string }>(
    `SELECT id, email, principal_type AS "principalType", status FROM accounts WHERE id = $1`,
    [accountId],
  );
  const row = result.rows[0];
  if (!row) throw new OrganizationRolloutError("ORGANIZATION_ROLLOUT_ACTOR_NOT_FOUND", "Akun aktor tidak ditemukan.");
  if (row.status !== "active") {
    throw new OrganizationRolloutError("ORGANIZATION_ROLLOUT_ACTOR_INACTIVE", "Akun aktor tidak aktif.");
  }
  return { id: row.id, email: row.email, principalType: row.principalType };
}

export async function runOrganizationRolloutChange(
  pool: Pool,
  input: OrganizationRolloutChangeInput,
): Promise<OrganizationRolloutChangeSummary> {
  if (!(SERVER_SETTABLE_ORGANIZATION_MODES as readonly string[]).includes(input.mode)) {
    throw new OrganizationRolloutError(
      "ORGANIZATION_MODE_NOT_SETTABLE_HERE",
      "Hanya LEGACY dan SHADOW yang boleh disetel dari server. STRUCTURE lewat panel Organisasi.",
    );
  }
  if (!input.workflowKeys.length) {
    throw new OrganizationRolloutError("ORGANIZATION_ROLLOUT_NO_WORKFLOW", "Tidak ada workflow yang dipilih.");
  }
  const unknown = input.workflowKeys.filter(
    (key) => !(ORGANIZATION_WORKFLOW_KEYS as readonly string[]).includes(key),
  );
  if (unknown.length) {
    throw new OrganizationRolloutError(
      "ORGANIZATION_ROLLOUT_WORKFLOW_UNKNOWN",
      `Kunci workflow tidak dikenal: ${unknown.join(", ")}.`,
    );
  }
  const reason = input.reason.trim();
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) {
    throw new OrganizationRolloutError(
      "ORGANIZATION_ROLLOUT_REASON_INVALID",
      `Alasan wajib ${REASON_MIN}–${REASON_MAX} karakter.`,
    );
  }
  const actor = await loadActor(pool, input.actorAccountId);
  const permitted = await hasEffectiveOrganizationPermission(pool, actor, "approvals.policy.manage");
  if (!permitted) {
    throw new OrganizationRolloutError(
      "ORGANIZATION_ROLLOUT_ACTOR_NOT_PERMITTED",
      "Akun aktor tidak memegang approvals.policy.manage.",
    );
  }

  const effectiveFrom = jakartaBusinessDate();
  const existing = await readOrganizationRollout(pool);
  // A row still open on the same (workflow, scope) makes the overlap constraint refuse the insert.
  // Reporting it here keeps a dry run honest about which workflows the apply could not take.
  const alreadySet = existing.filter(
    (row) => row.nodeKey === null
      && input.workflowKeys.includes(row.workflowKey as OrganizationWorkflowKey)
      && (row.effectiveTo === null || row.effectiveTo >= effectiveFrom),
  );
  const blocked = new Set(alreadySet.map((row) => row.workflowKey));
  // Deduplicated: the overlap constraint refuses a second row for the same (workflow, scope) even
  // within one transaction, so a key named twice would fail the whole run instead of being written.
  const workflowKeys = [...new Set(input.workflowKeys)].filter((key) => !blocked.has(key));

  if (!input.apply || !workflowKeys.length) {
    return { mode: input.mode, applied: false, workflowKeys: [...workflowKeys], alreadySet, effectiveFrom };
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const workflowKey of workflowKeys) {
      const id = randomUUID();
      await client.query(
        `INSERT INTO organization_rollout_settings
          (id, workflow_key, node_key, mode, effective_from, effective_to, reason, changed_by_account_id)
         VALUES ($1,$2,NULL,$3,$4,NULL,$5,$6)`,
        [id, workflowKey, input.mode, effectiveFrom, reason, actor.id],
      );
      await client.query(
        `INSERT INTO organization_audit_events
          (id, actor_account_id, action, entity_type, entity_id, change_set_id, payload)
         VALUES ($1,$2,$3,$4,$5,NULL,$6::jsonb)`,
        [randomUUID(), actor.id, "organization.rollout.changed", "organization_rollout_setting", id,
          JSON.stringify({ workflowKey, organizationalNodeKey: null, mode: input.mode,
            effectiveFrom, effectiveTo: null, reason, channel: "cli" })],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    // Classified before the rollback, so a rollback that fails in turn cannot replace the error
    // that actually explains the run.
    const overlap = (error as { code?: string }).code === "23P01";
    try {
      await client.query("ROLLBACK");
    } catch {
      // The original error is the one worth reporting.
    }
    if (overlap) {
      throw new OrganizationRolloutError(
        "ORGANIZATION_ROLLOUT_PERIOD_OVERLAP",
        "Sudah ada pengaturan rollout yang berlaku pada rentang tanggal itu. Akhiri dulu lewat panel Organisasi.",
      );
    }
    throw error;
  } finally {
    client.release();
  }
  return { mode: input.mode, applied: true, workflowKeys: [...workflowKeys], alreadySet, effectiveFrom };
}
