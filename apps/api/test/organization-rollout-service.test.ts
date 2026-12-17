// ORG-004: the server-side approval-source switch. STRUCTURE is the mode that can leave a request
// without an approver, so the point of these tests is that this path cannot reach it, and that a
// dry run writes nothing while still saying which workflows it could not take.

import { describe, expect, it, vi } from "vitest";

import {
  OrganizationRolloutError,
  runOrganizationRolloutChange,
  SERVER_SETTABLE_ORGANIZATION_MODES,
} from "../src/modules/organization/application/organization-rollout-service.js";
import { ORGANIZATION_WORKFLOW_KEYS } from "../src/modules/organization/workflow-keys.js";

interface FakeState {
  permitted: boolean;
  /** Postgres error to throw from the next write, as the overlap constraint would. */
  writeError?: { code?: string };
  principalType?: string;
  accountStatus?: string;
  missingAccount?: boolean;
  rows?: { workflowKey: string; nodeKey: string | null; mode: string; effectiveTo: string | null }[];
}

const base = {
  reason: "Langkah bayangan ORG-004 sebelum STRUCTURE",
  actorAccountId: "11111111-2222-3333-4444-555555555555",
};

function fakePool(state: FakeState) {
  const writes: { text: string; values: unknown[] }[] = [];
  const permissionChecks: unknown[][] = [];
  const client = {
    query: vi.fn(async (text: string, values?: unknown[]) => {
      writes.push({ text: text.trim().split("\n")[0]!.trim(), values: values ?? [] });
      if (state.writeError && text.includes("INSERT INTO organization_rollout_settings")) {
        throw Object.assign(new Error("overlap"), state.writeError);
      }
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  const pool = {
    query: vi.fn(async (text: string, values?: unknown[]) => {
      if (text.includes("FROM accounts WHERE id")) {
        return state.missingAccount
          ? { rows: [] }
          : { rows: [{ id: base.actorAccountId, email: "aktor@example.test",
              principalType: state.principalType ?? "EMPLOYEE", status: state.accountStatus ?? "active" }] };
      }
      if (text.includes("hcis_seat_permissions")) {
        permissionChecks.push(values ?? []);
        return { rows: [{ allowed: state.permitted }] };
      }
      if (text.includes("FROM organization_rollout_settings")) {
        return { rows: (state.rows ?? []).map((row, index) => ({
          id: `row-${index}`, workflowKey: row.workflowKey, nodeKey: row.nodeKey, mode: row.mode,
          effectiveFrom: "2026-01-01", effectiveTo: row.effectiveTo })) };
      }
      return { rows: [] };
    }),
    connect: vi.fn(async () => client),
  };
  return { pool: pool as never, client, writes, permissionChecks };
}

describe("ORG-004 server rollout switch", () => {
  it("offers LEGACY and SHADOW only", () => {
    expect([...SERVER_SETTABLE_ORGANIZATION_MODES]).toEqual(["LEGACY", "SHADOW"]);
  });

  it("refuses STRUCTURE, the mode that can leave a request without an approver", async () => {
    const { pool, writes } = fakePool({ permitted: true });
    await expect(runOrganizationRolloutChange(pool, {
      ...base, workflowKeys: ["leave.annual"], mode: "STRUCTURE" as never, apply: true,
    })).rejects.toMatchObject({ code: "ORGANIZATION_MODE_NOT_SETTABLE_HERE" });
    expect(writes).toEqual([]);
  });

  it("refuses a workflow key the runtime never looks up", async () => {
    const { pool } = fakePool({ permitted: true });
    await expect(runOrganizationRolloutChange(pool, {
      ...base, workflowKeys: ["LEAVE" as never], mode: "SHADOW", apply: true,
    })).rejects.toMatchObject({ code: "ORGANIZATION_ROLLOUT_WORKFLOW_UNKNOWN" });
  });

  it("asks for approvals.policy.manage, for the actor account given", async () => {
    const { pool, permissionChecks } = fakePool({ permitted: true });
    await runOrganizationRolloutChange(pool, {
      ...base, workflowKeys: ["leave.annual"], mode: "SHADOW", apply: false,
    });
    expect(permissionChecks).toEqual([[base.actorAccountId, "approvals.policy.manage"]]);
  });

  it("refuses an actor without the permission, and one that is not active", async () => {
    const denied = fakePool({ permitted: false });
    await expect(runOrganizationRolloutChange(denied.pool, {
      ...base, workflowKeys: ["leave.annual"], mode: "SHADOW", apply: true,
    })).rejects.toMatchObject({ code: "ORGANIZATION_ROLLOUT_ACTOR_NOT_PERMITTED" });
    expect(denied.writes).toEqual([]);

    const inactive = fakePool({ permitted: true, accountStatus: "inactive" });
    await expect(runOrganizationRolloutChange(inactive.pool, {
      ...base, workflowKeys: ["leave.annual"], mode: "SHADOW", apply: true,
    })).rejects.toBeInstanceOf(OrganizationRolloutError);
  });

  it("writes nothing on a dry run", async () => {
    const { pool, writes } = fakePool({ permitted: true });
    const summary = await runOrganizationRolloutChange(pool, {
      ...base, workflowKeys: [...ORGANIZATION_WORKFLOW_KEYS], mode: "SHADOW", apply: false,
    });
    expect(summary.applied).toBe(false);
    expect(summary.workflowKeys).toEqual([...ORGANIZATION_WORKFLOW_KEYS]);
    expect(writes).toEqual([]);
  });

  it("leaves out a workflow whose row is still open, instead of letting the constraint refuse", async () => {
    const { pool } = fakePool({
      permitted: true,
      rows: [{ workflowKey: "leave.annual", nodeKey: null, mode: "SHADOW", effectiveTo: null }],
    });
    const summary = await runOrganizationRolloutChange(pool, {
      ...base, workflowKeys: ["leave.annual", "LOAN"], mode: "SHADOW", apply: false,
    });
    expect(summary.workflowKeys).toEqual(["LOAN"]);
    expect(summary.alreadySet.map((row) => row.workflowKey)).toEqual(["leave.annual"]);
  });

  it("counts a unit-scoped row as something else, since the constraint is per scope", async () => {
    const { pool } = fakePool({
      permitted: true,
      rows: [{ workflowKey: "leave.annual", nodeKey: "unit-1", mode: "SHADOW", effectiveTo: null }],
    });
    const summary = await runOrganizationRolloutChange(pool, {
      ...base, workflowKeys: ["leave.annual"], mode: "SHADOW", apply: false,
    });
    expect(summary.workflowKeys).toEqual(["leave.annual"]);
  });

  it("refuses an actor the screen refuses, and an account that does not exist", async () => {
    const board = fakePool({ permitted: false, principalType: "FOUNDATION_BOARD" });
    await expect(runOrganizationRolloutChange(board.pool, {
      ...base, workflowKeys: ["leave.annual"], mode: "SHADOW", apply: true,
    })).rejects.toMatchObject({ code: "ORGANIZATION_ROLLOUT_ACTOR_NOT_PERMITTED" });
    expect(board.writes).toEqual([]);

    const missing = fakePool({ permitted: true, missingAccount: true });
    await expect(runOrganizationRolloutChange(missing.pool, {
      ...base, workflowKeys: ["leave.annual"], mode: "SHADOW", apply: true,
    })).rejects.toMatchObject({ code: "ORGANIZATION_ROLLOUT_ACTOR_NOT_FOUND" });
  });

  it("accepts the Super Admin the panel accepts", async () => {
    const { pool } = fakePool({ permitted: false, principalType: "SUPER_ADMIN" });
    const summary = await runOrganizationRolloutChange(pool, {
      ...base, workflowKeys: ["leave.annual"], mode: "SHADOW", apply: false,
    });
    expect(summary.workflowKeys).toEqual(["leave.annual"]);
  });

  it("names a workflow once, even when it is asked for twice", async () => {
    const { pool, writes } = fakePool({ permitted: true });
    const summary = await runOrganizationRolloutChange(pool, {
      ...base, workflowKeys: ["leave.annual", "leave.annual"], mode: "SHADOW", apply: true,
    });
    expect(summary.workflowKeys).toEqual(["leave.annual"]);
    expect(writes.filter((write) => write.text.startsWith("INSERT INTO organization_rollout_settings")))
      .toHaveLength(1);
  });

  it("does not report a run as applied when every workflow was already set", async () => {
    const { pool, writes } = fakePool({
      permitted: true,
      rows: [{ workflowKey: "leave.annual", nodeKey: null, mode: "SHADOW", effectiveTo: null }],
    });
    const summary = await runOrganizationRolloutChange(pool, {
      ...base, workflowKeys: ["leave.annual"], mode: "SHADOW", apply: true,
    });
    expect(summary).toMatchObject({ applied: false, workflowKeys: [] });
    expect(writes).toEqual([]);
  });

  it("turns the overlap constraint into a named refusal, with nothing left written", async () => {
    const { pool, writes } = fakePool({ permitted: true, writeError: { code: "23P01" } });
    await expect(runOrganizationRolloutChange(pool, {
      ...base, workflowKeys: ["leave.annual"], mode: "SHADOW", apply: true,
    })).rejects.toMatchObject({ code: "ORGANIZATION_ROLLOUT_PERIOD_OVERLAP" });
    expect(writes.at(-1)!.text).toBe("ROLLBACK");
  });

  it("writes one row and one audit event per workflow, in one transaction", async () => {
    const { pool, writes } = fakePool({ permitted: true });
    const summary = await runOrganizationRolloutChange(pool, {
      ...base, workflowKeys: ["leave.annual", "LOAN"], mode: "SHADOW", apply: true,
    });
    expect(summary.applied).toBe(true);
    expect(writes[0]!.text).toBe("BEGIN");
    expect(writes.at(-1)!.text).toBe("COMMIT");
    const rows = writes.filter((write) => write.text.startsWith("INSERT INTO organization_rollout_settings"));
    const audits = writes.filter((write) => write.text.startsWith("INSERT INTO organization_audit_events"));
    expect(rows).toHaveLength(2);
    expect(audits).toHaveLength(2);
    expect(audits[0]!.values[2]).toBe("organization.rollout.changed");
    // The payload the route writes, field for field, plus where the change came from.
    expect(JSON.parse(audits[0]!.values[5] as string)).toEqual({
      workflowKey: "leave.annual", organizationalNodeKey: null, mode: "SHADOW",
      effectiveFrom: summary.effectiveFrom, effectiveTo: null, reason: base.reason, channel: "cli",
    });
    expect(rows.map((write) => write.values[1])).toEqual(["leave.annual", "LOAN"]);
    // Org-wide and open-ended, the scope the panel calls "seluruh yayasan": node_key and
    // effective_to are literal NULLs, so the only parameters are id, workflow, mode, date,
    // reason and actor.
    expect(rows[0]!.values).toHaveLength(6);
    expect(rows[0]!.values[5]).toBe(base.actorAccountId);
  });
});
