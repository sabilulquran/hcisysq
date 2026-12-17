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
// checked by a command line. OFF and SHADOW are both reversible and write nothing employees see.

import type { Pool } from "pg";

import { hasOrganizationPermission } from "../../auth/permissions.js";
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
  // The same permission the route demands. Checked before the dry-run answer too, so a dry run
  // cannot report a change that the apply would then refuse.
  const permitted = await hasOrganizationPermission(pool, input.actorAccountId, "access.governance.manage");
  if (!permitted) {
    throw new RolloutChangeError(
      "EMPLOYMENT_ROLLOUT_ACTOR_NOT_PERMITTED",
      "Akun aktor tidak memegang access.governance.manage pada lingkup organisasi.",
    );
  }

  const current = await getRolloutMode(pool);
  const unchanged = current.mode === input.mode;
  if (!input.apply) {
    return { from: current.mode, to: input.mode, applied: false, unchanged, changedAt: current.changedAt };
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await setRolloutMode(client, input.mode, reason, input.actorAccountId);
    await client.query("COMMIT");
    const after = await getRolloutMode(pool);
    return { from: result.from, to: input.mode, applied: true, unchanged, changedAt: after.changedAt };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
