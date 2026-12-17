// EMP-005 §8.1: the server-side rollout switch. The point of these tests is that the command
// line cannot do what the activation runbook reserves for a reviewed, signed-off step, and that
// a dry run never writes.

import { describe, expect, it, vi } from "vitest";

import {
  RolloutChangeError,
  runRolloutChange,
  SERVER_SETTABLE_MODES,
} from "../src/modules/employment/application/rollout-service.js";

interface FakeState {
  mode: string;
  permitted: boolean;
  principalType?: string;
  accountStatus?: string;
  missingAccount?: boolean;
}

function fakePool(state: FakeState) {
  const writes: string[] = [];
  const permissionChecks: unknown[][] = [];
  const client = {
    query: vi.fn(async (text: string) => {
      writes.push(text.trim().split("\n")[0]!.trim());
      if (text.includes("SELECT mode FROM employment_rollout_settings")) {
        return { rows: [{ mode: state.mode }] };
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
      if (text.includes("employment_rollout_settings")) {
        return { rows: [{ mode: state.mode, changedAt: new Date("2026-12-17T10:00:00Z") }] };
      }
      return { rows: [] };
    }),
    connect: vi.fn(async () => client),
  };
  return { pool: pool as never, client, writes, permissionChecks };
}

const base = { reason: "Langkah 3 runbook aktivasi EMP-005", actorAccountId: "11111111-2222-3333-4444-555555555555" };

describe("EMP-005 server rollout switch", () => {
  it("offers OFF and SHADOW only", () => {
    expect([...SERVER_SETTABLE_MODES]).toEqual(["OFF", "SHADOW"]);
  });

  it("refuses AUTHORITATIVE, which the runbook reserves for the reviewed step", async () => {
    const { pool, writes } = fakePool({ mode: "OFF", permitted: true });
    await expect(
      runRolloutChange(pool, { ...base, mode: "AUTHORITATIVE" as never, apply: true }),
    ).rejects.toMatchObject({ code: "EMPLOYMENT_MODE_NOT_SETTABLE_HERE" });
    expect(writes).toEqual([]);
  });

  it("refuses a reason too short to explain the change", async () => {
    const { pool } = fakePool({ mode: "OFF", permitted: true });
    await expect(
      runRolloutChange(pool, { ...base, reason: "ok", mode: "SHADOW", apply: true }),
    ).rejects.toBeInstanceOf(RolloutChangeError);
  });

  it("refuses an actor without access.governance.manage", async () => {
    const { pool, writes } = fakePool({ mode: "OFF", permitted: false });
    await expect(
      runRolloutChange(pool, { ...base, mode: "SHADOW", apply: true }),
    ).rejects.toMatchObject({ code: "EMPLOYMENT_ROLLOUT_ACTOR_NOT_PERMITTED" });
    expect(writes).toEqual([]);
  });

  it("checks the permission before answering a dry run, so a dry run cannot promise what apply refuses", async () => {
    const { pool } = fakePool({ mode: "OFF", permitted: false });
    await expect(
      runRolloutChange(pool, { ...base, mode: "SHADOW", apply: false }),
    ).rejects.toMatchObject({ code: "EMPLOYMENT_ROLLOUT_ACTOR_NOT_PERMITTED" });
  });

  it("accepts the Super Admin the screen accepts, which today is the only holder", async () => {
    const { pool } = fakePool({ mode: "OFF", permitted: false, principalType: "SUPER_ADMIN" });
    const summary = await runRolloutChange(pool, { ...base, mode: "SHADOW", apply: false });
    expect(summary).toMatchObject({ from: "OFF", to: "SHADOW", applied: false });
  });

  it("asks for access.governance.manage, for the actor account given", async () => {
    const { pool, permissionChecks } = fakePool({ mode: "OFF", permitted: true });
    await runRolloutChange(pool, { ...base, mode: "SHADOW", apply: false });
    expect(permissionChecks).toEqual([[base.actorAccountId, "access.governance.manage"]]);
  });

  it("refuses a principal type the screen refuses too", async () => {
    const { pool } = fakePool({ mode: "OFF", permitted: false, principalType: "FOUNDATION_BOARD" });
    await expect(
      runRolloutChange(pool, { ...base, mode: "SHADOW", apply: true }),
    ).rejects.toMatchObject({ code: "EMPLOYMENT_ROLLOUT_ACTOR_NOT_PERMITTED" });
  });

  it("refuses an account that is not active", async () => {
    const { pool, writes } = fakePool({ mode: "OFF", permitted: true, accountStatus: "inactive" });
    await expect(
      runRolloutChange(pool, { ...base, mode: "SHADOW", apply: true }),
    ).rejects.toMatchObject({ code: "EMPLOYMENT_ROLLOUT_ACTOR_INACTIVE" });
    expect(writes).toEqual([]);
  });

  it("refuses an account id that does not exist", async () => {
    const { pool } = fakePool({ mode: "OFF", permitted: true, missingAccount: true });
    await expect(
      runRolloutChange(pool, { ...base, mode: "SHADOW", apply: true }),
    ).rejects.toMatchObject({ code: "EMPLOYMENT_ROLLOUT_ACTOR_NOT_FOUND" });
  });

  it("writes nothing on a dry run and reports the move it would make", async () => {
    const { pool, writes } = fakePool({ mode: "OFF", permitted: true });
    const summary = await runRolloutChange(pool, { ...base, mode: "SHADOW", apply: false });
    expect(summary).toMatchObject({ from: "OFF", to: "SHADOW", applied: false, unchanged: false });
    expect(writes).toEqual([]);
  });

  it("applies inside one transaction and reports the mode it came from", async () => {
    const { pool, writes } = fakePool({ mode: "OFF", permitted: true });
    const summary = await runRolloutChange(pool, { ...base, mode: "SHADOW", apply: true });
    expect(summary).toMatchObject({ from: "OFF", to: "SHADOW", applied: true });
    expect(writes[0]).toBe("BEGIN");
    expect(writes.at(-1)).toBe("COMMIT");
    expect(writes.some((text) => text.startsWith("INSERT INTO employment_rollout_settings"))).toBe(true);
    // The audit is the only trace of who moved the switch; it must share the transaction.
    expect(writes.some((text) => text.startsWith("INSERT INTO employment_audit_events"))).toBe(true);
  });

  it("says so when the mode is already the one asked for", async () => {
    const { pool } = fakePool({ mode: "SHADOW", permitted: true });
    const summary = await runRolloutChange(pool, { ...base, mode: "SHADOW", apply: false });
    expect(summary.unchanged).toBe(true);
  });
});
