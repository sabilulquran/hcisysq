// EMP-005 §8.1: change the employment rollout mode from the server.
//
// The mode has an API (`PUT /admin/employment/rollout`) but no switch on any screen, so until
// now step 3 of the activation runbook could only be done by hand-crafting an authenticated
// request. This service is the same write, through `setRolloutMode`, so the audit event and the
// stored row are identical whichever path is used.
//
// AUTHORITATIVE is deliberately not reachable here. It is the step that makes the history the
// source of truth and lets a recorded termination deactivate an account; the runbook puts exit
// criteria, a rehearsal on a restored copy and sign-off in front of it, and none of that can be
// checked by a command line.
//
// OFF and SHADOW both leave the `employees` columns, payroll, leave and account status alone, and
// the mode can be set back. "Changes nothing" would be too strong, though: from SHADOW on, the
// reminder rule `employment.term_ending` starts producing its 07:00 notices about contracts
// about to end, in HCIS for holders of `employment.manage` (WhatsApp only where that holder
// switched it on). Setting the mode back to OFF stops new ones; it does not unsend them.

import type { Pool } from "pg";

import { hasEffectiveOrganizationPermission } from "../../auth/permissions.js";
import type { AuthPrincipal, PrincipalType } from "../../auth/service.js";
import {
  getRolloutMode,
  setRolloutMode,
  type EmploymentRolloutMode,
} from "../infrastructure/postgres-employment-store.js";

/** The modes this path may set. The API keeps all three (spec §8.1). */
export const SERVER_SETTABLE_MODES = ["OFF", "SHADOW"] as const;
export type ServerSettableMode = (typeof SERVER_SETTABLE_MODES)[number];

/** Same floor as the API's `rolloutBody`, so neither path records a bare "ok". */
const REASON_MIN = 10;
const REASON_MAX = 500;

export interface RolloutChangeInput {
  mode: ServerSettableMode;
  reason: string;
  actorAccountId: string;
  apply: boolean;
}

export interface RolloutChangeSummary {
  from: EmploymentRolloutMode;
  to: ServerSettableMode;
  applied: boolean;
  unchanged: boolean;
  changedAt: string | null;
}

export class RolloutChangeError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "RolloutChangeError";
  }
}

/** An active account, as the principal the permission check needs. A session would carry one. */
async function loadActor(pool: Pool, accountId: string): Promise<AuthPrincipal> {
  const result = await pool.query<{ id: string; email: string; principalType: PrincipalType; status: string }>(
    `SELECT id, email, principal_type AS "principalType", status FROM accounts WHERE id = $1`,
    [accountId],
  );
  const row = result.rows[0];
  if (!row) throw new RolloutChangeError("EMPLOYMENT_ROLLOUT_ACTOR_NOT_FOUND", "Akun aktor tidak ditemukan.");
  if (row.status !== "active") {
    throw new RolloutChangeError("EMPLOYMENT_ROLLOUT_ACTOR_INACTIVE", "Akun aktor tidak aktif.");
  }
  return { id: row.id, email: row.email, principalType: row.principalType };
}

export async function readRolloutMode(pool: Pool): Promise<{ mode: EmploymentRolloutMode; changedAt: string | null }> {
  return getRolloutMode(pool);
}

export async function runRolloutChange(pool: Pool, input: RolloutChangeInput): Promise<RolloutChangeSummary> {
  if (!(SERVER_SETTABLE_MODES as readonly string[]).includes(input.mode)) {
    throw new RolloutChangeError(
      "EMPLOYMENT_MODE_NOT_SETTABLE_HERE",
      "Hanya OFF dan SHADOW yang boleh disetel dari server. AUTHORITATIVE mengikuti runbook aktivasi.",
    );
  }
  const reason = input.reason.trim();
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) {
    throw new RolloutChangeError(
      "EMPLOYMENT_ROLLOUT_REASON_INVALID",
      `Alasan wajib ${REASON_MIN}–${REASON_MAX} karakter.`,
    );
  }
  // The same permission, resolved the same way as the route: `hasEffectiveOrganizationPermission`
  // is what the session guard ends up asking, legacy Super Admin compatibility included. Asking
  // only `hasOrganizationPermission` would have been stricter than the screen in a way that
  // matters: today `access.governance.manage` is held through that compatibility alone, by one
  // account, so the stricter check refused everybody and the command could never be used.
  // Checked before the dry-run answer too, so a dry run cannot report a change apply would refuse.
  const actor = await loadActor(pool, input.actorAccountId);
  const permitted = await hasEffectiveOrganizationPermission(pool, actor, "access.governance.manage");
  if (!permitted) {
    throw new RolloutChangeError(
      "EMPLOYMENT_ROLLOUT_ACTOR_NOT_PERMITTED",
      "Akun aktor tidak memegang access.governance.manage.",
    );
  }

  const current = await getRolloutMode(pool);
  const unchanged = current.mode === input.mode;
  if (!input.apply) {
    return { from: current.mode, to: input.mode, applied: false, unchanged, changedAt: current.changedAt };
  }

  // Written before the read-back below, which must not be inside the transaction's try: a
  // connection lost right after COMMIT would otherwise run ROLLBACK and report failure for a
  // change that is already saved.
  let committed: { from: EmploymentRolloutMode } | null = null;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await setRolloutMode(client, input.mode, reason, input.actorAccountId, "cli");
    await client.query("COMMIT");
    committed = { from: result.from };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  const after = await getRolloutMode(pool).catch(() => ({ changedAt: null }));
  return { from: committed!.from, to: input.mode, applied: true, unchanged, changedAt: after.changedAt };
}
