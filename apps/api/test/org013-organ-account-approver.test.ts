import type { PoolClient } from "pg";
import { describe, expect, it, vi } from "vitest";

import { canDelegateRole } from "../src/modules/auth/role-assignment.js";
import {
  enqueueFinalApprovalOversight,
  snapshotLeaveRolloutAuthorities,
} from "../src/modules/leave/organization-authority.js";
import {
  LEAVE_GOVERNANCE_CAPABILITY,
  OrganizationAuthorityResolver,
  OrganizationResolutionError,
  type AccountEligibilityResult,
  type OrganizationSnapshot,
} from "../src/modules/organization/index.js";

// ORG-013: account-held Foundation Board seats as structural approvers. Synthetic data only.
const effectiveFrom = "2026-01-01";
const on = "2026-11-03";
const director = "employee-director";
const secretaryAccount = "account-secretary";
const chairAccount = "account-chair";

function seat(
  stableKey: string,
  holderSource: "EMPLOYEE" | "ACCOUNT",
  vacancyPolicy: "CLIMB_TO_PARENT" | "BLOCK" = "BLOCK",
  parentPositionKey: string | null = null,
) {
  return {
    id: `row-${stableKey}`, stableKey, nodeKey: "node-root", title: stableKey, parentPositionKey,
    singleIncumbent: true, vacancyPolicy, active: true, effectiveFrom, effectiveTo: null,
    visualRankOffset: 0, holderSource,
  };
}

function holder(id: string, positionKey: string, principal: { employeeId?: string; accountId?: string }) {
  return {
    id, positionKey, employeeId: principal.employeeId ?? null, accountId: principal.accountId ?? null,
    kind: "PRIMARY" as const, effectiveFrom, effectiveTo: null, reason: null,
  };
}

function binding(
  id: string,
  subjectKey: string,
  bindingType: "GOVERNANCE_APPROVER" | "OVERSIGHT_PARENT",
  targetPositionKey: string,
) {
  return {
    id, subjectKind: "POSITION" as const, subjectKey, bindingType, targetPositionKey,
    vacancyPolicy: "BLOCK" as const, effectiveFrom, effectiveTo: null,
  };
}

function structure(overrides: Partial<OrganizationSnapshot> = {}): OrganizationSnapshot {
  return {
    changeSet: {
      id: "change-set", name: "Synthetic", effectiveOn: effectiveFrom, status: "PUBLISHED",
      baseChangeSetId: null, validationReport: { valid: true, issues: [] }, createdByAccountId: "admin",
      createdAt: "2026-01-01T00:00:00.000Z", validatedAt: "2026-01-01T00:00:00.000Z",
      publishedAt: "2026-01-01T00:00:00.000Z",
    },
    nodes: [{
      id: "row-node-root", stableKey: "node-root", name: "Yayasan", nodeType: "governance",
      parentNodeKey: null, active: true, effectiveFrom, effectiveTo: null, visualRankOffset: 0,
      integrationCode: null,
    }],
    jobProfiles: [],
    positions: [
      seat("position-director", "EMPLOYEE"),
      seat("position-secretary", "ACCOUNT"),
      seat("position-chair", "ACCOUNT"),
    ],
    memberships: [{
      id: "membership-director", employeeId: director, nodeKey: "node-root", jobProfileKey: null,
      isPrimary: true, effectiveFrom, effectiveTo: null,
    }],
    incumbencies: [
      holder("director", "position-director", { employeeId: director }),
      holder("secretary", "position-secretary", { accountId: secretaryAccount }),
      holder("chair", "position-chair", { accountId: chairAccount }),
    ],
    authorityBindings: [
      binding("governance", "position-director", "GOVERNANCE_APPROVER", "position-secretary"),
      binding("oversight", "position-secretary", "OVERSIGHT_PARENT", "position-chair"),
    ],
    reportingOverrides: [],
    ...overrides,
  };
}

function resolver(
  snapshot: OrganizationSnapshot,
  accounts: Record<string, AccountEligibilityResult> = {},
  inactiveEmployees = new Set<string>(),
) {
  const capabilities: Array<string | null> = [];
  const subject = new OrganizationAuthorityResolver(
    { loadEffectiveSnapshot: async () => snapshot },
    {
      eligibilityValidator: {
        validate: async (employeeId) => inactiveEmployees.has(employeeId)
          ? { eligible: false, reason: "EMPLOYEE_NOT_ACTIVE" }
          : { eligible: true, reason: null },
        validateAccount: async (accountId, context) => {
          capabilities.push(context.requiredCapability);
          return accounts[accountId] ?? { kind: "ACCOUNT" };
        },
      },
    },
  );
  return { subject, capabilities };
}

const directorLeave = {
  requesterEmployeeId: director,
  effectiveDate: on,
  workflowKey: "leave.annual",
  accountCapability: LEAVE_GOVERNANCE_CAPABILITY,
};

describe("ORG-013 organ account approver", () => {
  it("resolves Director leave to the Secretary account and tells the Chair account (ORG-013-A, ORG-013-G)", async () => {
    const { subject, capabilities } = resolver(structure());
    const line = await subject.resolveLineAuthorities(directorLeave);
    expect(line.governanceApplied).toBe(true);
    expect(line.authorities).toEqual([expect.objectContaining({
      employeeId: null, accountId: secretaryAccount, source: "GOVERNANCE_APPROVER", positionKey: "position-secretary",
    })]);
    expect(capabilities).toEqual([LEAVE_GOVERNANCE_CAPABILITY]);

    const oversight = await subject.resolveOversightAbove({
      approverEmployeeId: null, approverPositionKey: "position-secretary",
      effectiveDate: on, workflowKey: "leave.annual", allowAccountRecipient: true,
    });
    expect(oversight).toMatchObject({ employeeId: null, accountId: chairAccount, source: "OVERSIGHT_PARENT" });
    // The oversight recipient needs no approval capability.
    expect(capabilities.at(-1)).toBeNull();
  });

  it("keeps failing closed for callers that do not opt in (ORG-013-F)", async () => {
    const { subject } = resolver(structure());
    await expect(subject.resolveLineAuthorities({ ...directorLeave, accountCapability: undefined }))
      .rejects.toMatchObject({ code: "INVALID_AUTHORITY_PRINCIPAL" });
    await expect(subject.resolveOversightAbove({
      approverEmployeeId: null, approverPositionKey: "position-secretary", effectiveDate: on,
    })).rejects.toMatchObject({ code: "INVALID_AUTHORITY_PRINCIPAL" });
  });

  it("never lets a seat alone grant authority: a missing capability follows the vacancy policy (ORG-013-B)", async () => {
    const { subject } = resolver(structure(), {
      [secretaryAccount]: { kind: "INELIGIBLE", reason: "CAPABILITY_MISSING" },
    });
    await expect(subject.resolveLineAuthorities(directorLeave))
      .rejects.toMatchObject({ code: "AUTHORITY_INELIGIBLE" });
  });

  // ORG-013-1a (keputusan Kepala HCM 2026-12-04) menggantikan "climbs past an inactive account when
  // the seat allows it": kursi pengurus yang berpejabat tidak lagi dilewati karena akunnya belum siap.
  const climbingSecretary = (extra: Partial<OrganizationSnapshot> = {}) => structure({
    positions: [
      seat("position-director", "EMPLOYEE"),
      seat("position-secretary", "ACCOUNT", "CLIMB_TO_PARENT", "position-chair"),
      seat("position-chair", "ACCOUNT"),
    ],
    authorityBindings: [{
      ...binding("governance", "position-director", "GOVERNANCE_APPROVER", "position-secretary"),
      vacancyPolicy: "CLIMB_TO_PARENT",
    }],
    ...extra,
  });

  for (const reason of ["ACCOUNT_NOT_ACTIVE", "CAPABILITY_MISSING"] as const) {
    it(`holds at a seat whose organ account is ${reason}, even when the seat may climb (ORG-013-1a)`, async () => {
      const { subject } = resolver(climbingSecretary(), {
        [secretaryAccount]: { kind: "INELIGIBLE", reason },
      });
      const refusal = await subject.resolveLineAuthorities(directorLeave).catch((error: unknown) => error);
      expect(refusal).toBeInstanceOf(OrganizationResolutionError);
      expect(refusal).toMatchObject({
        code: "AUTHORITY_INELIGIBLE",
        details: {
          positionKey: "position-secretary",
          seatState: "HELD_NOT_READY",
          ineligibleReason: reason,
          ineligibleAccountId: secretaryAccount,
          ineligiblePositionKey: "position-secretary",
        },
      });
    });
  }

  it("uses an eligible acting holder of the same seat before holding (ORG-013-1a)", async () => {
    const snapshot = climbingSecretary({
      incumbencies: [
        holder("director", "position-director", { employeeId: director }),
        holder("secretary", "position-secretary", { accountId: secretaryAccount }),
        { ...holder("secretary-acting", "position-secretary", { accountId: "account-acting-secretary" }), kind: "ACTING" },
        holder("chair", "position-chair", { accountId: chairAccount }),
      ],
    });
    const { subject } = resolver(snapshot, {
      [secretaryAccount]: { kind: "INELIGIBLE", reason: "ACCOUNT_NOT_ACTIVE" },
    });
    const line = await subject.resolveLineAuthorities(directorLeave);
    expect(line.authorities).toEqual([expect.objectContaining({
      accountId: "account-acting-secretary", incumbentKind: "ACTING", positionKey: "position-secretary",
    })]);
  });

  it("holds when the acting holder is not ready either, and never reaches the Chair", async () => {
    const snapshot = climbingSecretary({
      incumbencies: [
        holder("director", "position-director", { employeeId: director }),
        holder("secretary", "position-secretary", { accountId: secretaryAccount }),
        { ...holder("secretary-acting", "position-secretary", { accountId: "account-acting-secretary" }), kind: "ACTING" },
        holder("chair", "position-chair", { accountId: chairAccount }),
      ],
    });
    const { subject } = resolver(snapshot, {
      [secretaryAccount]: { kind: "INELIGIBLE", reason: "ACCOUNT_NOT_ACTIVE" },
      "account-acting-secretary": { kind: "INELIGIBLE", reason: "CAPABILITY_MISSING" },
    });
    await expect(subject.resolveLineAuthorities(directorLeave)).rejects.toMatchObject({
      code: "AUTHORITY_INELIGIBLE",
      details: { positionKey: "position-secretary", seatState: "HELD_NOT_READY" },
    });
  });

  it("keeps the primary holder as the cause when a linked-employee acting holder also fails", async () => {
    // Review independen PR #439: kegagalan Plt sesudahnya tidak boleh menutupi sebab penahanan.
    const snapshot = climbingSecretary({
      incumbencies: [
        holder("director", "position-director", { employeeId: director }),
        holder("secretary", "position-secretary", { accountId: secretaryAccount }),
        { ...holder("secretary-acting", "position-secretary", { accountId: "account-acting-employee" }), kind: "ACTING" },
        holder("chair", "position-chair", { accountId: chairAccount }),
      ],
    });
    const { subject } = resolver(snapshot, {
      [secretaryAccount]: { kind: "INELIGIBLE", reason: "ACCOUNT_NOT_ACTIVE" },
      "account-acting-employee": { kind: "EMPLOYEE", employeeId: "employee-acting-resigned" },
    }, new Set(["employee-acting-resigned"]));
    const refusal = await subject.resolveLineAuthorities(directorLeave).catch((error: unknown) => error);
    expect(refusal).toMatchObject({
      code: "AUTHORITY_INELIGIBLE",
      details: {
        seatState: "HELD_NOT_READY",
        lastIneligibility: "ACCOUNT_NOT_ACTIVE",
        ineligibleReason: "ACCOUNT_NOT_ACTIVE",
        ineligibleAccountId: secretaryAccount,
      },
    });
    expect((refusal as OrganizationResolutionError).details).not.toHaveProperty("ineligibleEmployeeId", "employee-acting-resigned");
  });

  it("still lets a truly empty seat follow its vacancy policy: CLIMB climbs, BLOCK holds as vacant", async () => {
    const empty = (policy: "CLIMB_TO_PARENT" | "BLOCK") => structure({
      positions: [
        seat("position-director", "EMPLOYEE"),
        seat("position-secretary", "ACCOUNT", policy, "position-chair"),
        seat("position-chair", "ACCOUNT"),
      ],
      incumbencies: [
        holder("director", "position-director", { employeeId: director }),
        holder("chair", "position-chair", { accountId: chairAccount }),
      ],
      authorityBindings: [{
        ...binding("governance", "position-director", "GOVERNANCE_APPROVER", "position-secretary"),
        vacancyPolicy: policy,
      }],
    });
    const climbed = await resolver(empty("CLIMB_TO_PARENT")).subject.resolveLineAuthorities(directorLeave);
    expect(climbed.authorities).toEqual([expect.objectContaining({ accountId: chairAccount })]);
    await expect(resolver(empty("BLOCK")).subject.resolveLineAuthorities(directorLeave)).rejects.toMatchObject({
      code: "AUTHORITY_VACANT", details: { positionKey: "position-secretary", seatState: "VACANT" },
    });
  });

  it("names a held seat as not ready rather than as needing an acting holder (REQUIRE_ACTING_OR_BLOCK)", async () => {
    const snapshot = structure({
      authorityBindings: [{
        ...binding("governance", "position-director", "GOVERNANCE_APPROVER", "position-secretary"),
        vacancyPolicy: "REQUIRE_ACTING_OR_BLOCK",
      }],
    });
    const { subject } = resolver(snapshot, {
      [secretaryAccount]: { kind: "INELIGIBLE", reason: "ACCOUNT_NOT_ACTIVE" },
    });
    await expect(subject.resolveLineAuthorities(directorLeave)).rejects.toMatchObject({
      code: "AUTHORITY_INELIGIBLE", details: { seatState: "HELD_NOT_READY" },
    });
  });

  it("does not hand oversight to the seat above a Chair whose account is not active", async () => {
    const snapshot = structure({
      positions: [
        seat("position-director", "EMPLOYEE"),
        seat("position-secretary", "ACCOUNT"),
        seat("position-chair", "ACCOUNT", "CLIMB_TO_PARENT", "position-patron"),
        seat("position-patron", "ACCOUNT"),
      ],
      incumbencies: [
        holder("director", "position-director", { employeeId: director }),
        holder("secretary", "position-secretary", { accountId: secretaryAccount }),
        holder("chair", "position-chair", { accountId: chairAccount }),
        holder("patron", "position-patron", { accountId: "account-patron" }),
      ],
      authorityBindings: [
        binding("governance", "position-director", "GOVERNANCE_APPROVER", "position-secretary"),
        { ...binding("oversight", "position-secretary", "OVERSIGHT_PARENT", "position-chair"), vacancyPolicy: "CLIMB_TO_PARENT" },
      ],
    });
    const { subject } = resolver(snapshot, { [chairAccount]: { kind: "INELIGIBLE", reason: "ACCOUNT_NOT_ACTIVE" } });
    await expect(subject.resolveOversightAbove({
      approverEmployeeId: null, approverPositionKey: "position-secretary",
      effectiveDate: on, workflowKey: "leave.annual", allowAccountRecipient: true,
    })).rejects.toMatchObject({ code: "AUTHORITY_INELIGIBLE", details: { positionKey: "position-chair" } });
  });

  it("routes an employee account in an account-held seat to its employee principal (ORG-013-C)", async () => {
    const { subject } = resolver(structure(), {
      [secretaryAccount]: { kind: "EMPLOYEE", employeeId: "employee-salaried-secretary" },
    });
    const line = await subject.resolveLineAuthorities(directorLeave);
    expect(line.authorities).toEqual([expect.objectContaining({
      employeeId: "employee-salaried-secretary", source: "GOVERNANCE_APPROVER",
    })]);
    expect(line.authorities[0]?.accountId).toBeUndefined();
  });

  it("does not let an inactive salaried member slip through as an account principal", async () => {
    const { subject } = resolver(structure(), {
      [secretaryAccount]: { kind: "EMPLOYEE", employeeId: "employee-resigned" },
    }, new Set(["employee-resigned"]));
    await expect(subject.resolveLineAuthorities(directorLeave))
      .rejects.toMatchObject({ code: "AUTHORITY_INELIGIBLE" });
  });

  it("refuses self-resolution through a linked employee account", async () => {
    const { subject } = resolver(structure(), {
      [secretaryAccount]: { kind: "EMPLOYEE", employeeId: director },
    });
    await expect(subject.resolveLineAuthorities(directorLeave))
      .rejects.toMatchObject({ code: "AUTHORITY_SELF_RESOLUTION" });
  });

  it("refuses an organ account that shares an e-mail with an active employee", async () => {
    const { subject } = resolver(structure(), {
      [secretaryAccount]: { kind: "CONFLICT", reason: "ACCOUNT_PERSON_IS_EMPLOYEE" },
    });
    await expect(subject.resolveLineAuthorities(directorLeave))
      .rejects.toMatchObject({ code: "AUTHORITY_NOT_CONFIGURED" });
  });

  it("fails closed on mismatched seat and holder shapes", async () => {
    const accountInEmployeeSeat = structure({
      positions: [seat("position-director", "EMPLOYEE"), seat("position-secretary", "EMPLOYEE")],
    });
    await expect(resolver(accountInEmployeeSeat).subject.resolveLineAuthorities(directorLeave))
      .rejects.toMatchObject({ code: "INVALID_AUTHORITY_PRINCIPAL" });

    const employeeInAccountSeat = structure({
      incumbencies: [
        holder("director", "position-director", { employeeId: director }),
        holder("secretary", "position-secretary", { employeeId: "employee-secretary" }),
      ],
    });
    await expect(resolver(employeeInAccountSeat).subject.resolveLineAuthorities(directorLeave))
      .rejects.toMatchObject({ code: "INVALID_AUTHORITY_PRINCIPAL" });

    await expect(resolver(structure(), { [secretaryAccount]: { kind: "INVALID" } }).subject
      .resolveLineAuthorities(directorLeave))
      .rejects.toMatchObject({ code: "INVALID_AUTHORITY_PRINCIPAL" });
  });
});

describe("ORG-013 Leave snapshot and oversight", () => {
  it("stores an account principal step and keeps its seat in the resolution context", () => {
    const snapshot = snapshotLeaveRolloutAuthorities({
      mode: "STRUCTURE",
      authoritativeSource: "STRUCTURE",
      authorities: [{
        employeeId: null, accountId: secretaryAccount, source: "GOVERNANCE_APPROVER",
        path: ["position-director", "position-secretary"], incumbentKind: "PRIMARY",
        positionKey: "position-secretary",
      }],
    }, { requesterEmployeeId: director, policyChain: "LINE_AND_UNIT" });
    expect(snapshot.approvalChain).toEqual([{
      principalType: "ACCOUNT", employeeId: null, accountId: secretaryAccount, sources: ["GOVERNANCE_APPROVER"],
    }]);
    expect(snapshot.context.authorities).toEqual([expect.objectContaining({
      employeeId: null, accountId: secretaryAccount, positionKey: "position-secretary",
    })]);
  });

  it("anchors oversight on the account approver's seat and targets the Chair account (ORG-013-4)", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("{authorityResolution,mode}")) return { rows: [{ mode: "STRUCTURE" }], rowCount: 1 };
      if (sql.includes("FROM leave_request_approval_steps")) {
        return { rows: [{ employeeId: null, positionKey: "position-secretary" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });
    const resolveOversightAbove = vi.fn(async () => ({
      employeeId: null, accountId: chairAccount, source: "OVERSIGHT_PARENT" as const,
      path: ["position-secretary", "position-chair"], incumbentKind: "PRIMARY" as const,
      positionKey: "position-chair",
    }));
    await enqueueFinalApprovalOversight(
      { query } as unknown as PoolClient,
      { requestId: "leave-request", workflowKey: "leave.annual", effectiveDate: on },
      { resolver: { resolveOversightAbove } },
    );
    expect(resolveOversightAbove).toHaveBeenCalledWith(expect.objectContaining({
      approverEmployeeId: null, approverPositionKey: "position-secretary", allowAccountRecipient: true,
    }));
    const insert = query.mock.calls.find(([sql]) => String(sql).includes("INSERT INTO leave_notification_outbox"));
    expect(insert?.[1]?.[2]).toBe(chairAccount);
    expect(insert?.[1]?.[4]).toBe("account");
  });
});

describe("ORG-013 review follow-ups", () => {
  it("anchors oversight on the seat when a salaried organ member decides as an employee (ORG-013-4)", async () => {
    // The Secretary seat is account-held, but its account is an EMPLOYEE account: the step is an
    // employee step, and the employee has no incumbency row of its own in that seat.
    const { subject } = resolver(structure(), {
      [secretaryAccount]: { kind: "EMPLOYEE", employeeId: "employee-salaried-secretary" },
    });
    await expect(subject.resolveOversightAbove({
      approverEmployeeId: "employee-salaried-secretary", approverPositionKey: "position-secretary",
      effectiveDate: on, workflowKey: "leave.annual", allowAccountRecipient: true,
    })).resolves.toMatchObject({ accountId: chairAccount, source: "OVERSIGHT_PARENT" });

    const query = vi.fn(async (sql: string) => {
      if (sql.includes("{authorityResolution,mode}")) return { rows: [{ mode: "STRUCTURE" }], rowCount: 1 };
      if (sql.includes("FROM leave_request_approval_steps")) {
        return { rows: [{ employeeId: "employee-salaried-secretary", positionKey: "position-secretary" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });
    const resolveOversightAbove = vi.fn(async () => null);
    await enqueueFinalApprovalOversight(
      { query } as unknown as PoolClient,
      {
        requestId: "leave-request", workflowKey: "leave.annual", effectiveDate: on,
        finalApproverEmployeeId: "employee-salaried-secretary",
      },
      { resolver: { resolveOversightAbove } },
    );
    expect(resolveOversightAbove).toHaveBeenCalledWith(expect.objectContaining({
      approverEmployeeId: "employee-salaried-secretary", approverPositionKey: "position-secretary",
    }));
  });

  it("never merges two different account approvers", async () => {
    // A Unit Approver binding on the Chair seat next to the Secretary governance step would be a
    // second account principal; here two structural line steps land on two accounts.
    const snapshot = structure({
      positions: [
        seat("position-director", "EMPLOYEE", "BLOCK", "position-secretary"),
        seat("position-secretary", "ACCOUNT"),
        seat("position-chair", "ACCOUNT"),
      ],
      authorityBindings: [
        { ...binding("leader", "node-root", "GOVERNANCE_APPROVER", "position-secretary"), subjectKind: "NODE" as const, bindingType: "LEADER" as const },
        { ...binding("unit", "node-root", "GOVERNANCE_APPROVER", "position-chair"), subjectKind: "NODE" as const, bindingType: "UNIT_APPROVER" as const },
      ],
    });
    const { subject } = resolver(snapshot);
    const line = await subject.resolveLineAuthorities(directorLeave);
    expect(line.authorities.map((item) => item.accountId)).toEqual([secretaryAccount, chairAccount]);
  });

  it("refuses the governance role once its bundle carries anything else (ORG-013-E)", () => {
    expect(canDelegateRole({ roleKey: "governance_leave_approver", permissions: ["leave.governance.approve"] }, false, "sq_hub"))
      .toBe(true);
    expect(canDelegateRole({ roleKey: "governance_leave_approver", permissions: ["leave.governance.approve", "board.read"] }, false, "sq_hub"))
      .toBe(false);
    expect(canDelegateRole({ roleKey: "human_capital", permissions: ["leave.approve", "leave.governance.approve"] }, false, "sq_hub"))
      .toBe(false);
  });
});

describe("ORG-013 oversight diagnostic", () => {
  it("records an unresolved oversight on the request history, with the code only", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("{authorityResolution,mode}")) return { rows: [{ mode: "STRUCTURE" }], rowCount: 1 };
      if (sql.includes("FROM leave_request_approval_steps")) {
        return { rows: [{ employeeId: null, positionKey: "position-secretary" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });
    const resolveOversightAbove = vi.fn(async () => {
      throw new OrganizationResolutionError("AUTHORITY_NOT_CONFIGURED", "synthetic", { accountId: chairAccount });
    });
    await enqueueFinalApprovalOversight(
      { query } as unknown as PoolClient,
      { requestId: "leave-request", workflowKey: "leave.annual", effectiveDate: on },
      { resolver: { resolveOversightAbove } },
    );
    const sqls = query.mock.calls.map(([sql]) => String(sql));
    expect(sqls).toContain("ROLLBACK TO SAVEPOINT leave_oversight_notification");
    expect(sqls.some((sql) => sql.includes("INSERT INTO leave_notification_outbox"))).toBe(false);
    const event = query.mock.calls.find(([sql]) => String(sql).includes("leave.oversight.unresolved"));
    expect(event?.[1]).toEqual([expect.any(String), "leave-request",
      JSON.stringify({ code: "AUTHORITY_NOT_CONFIGURED" })]);
    // Nothing identifying goes into the history: no account id, no message.
    expect(String(event?.[1]?.[2])).not.toContain(chairAccount);
  });
});
