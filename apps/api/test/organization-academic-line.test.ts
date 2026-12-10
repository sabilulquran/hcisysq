// ORG-016: the academic supervisor line beside the administrative one. Synthetic structure only.
import { describe, expect, it } from "vitest";

import { snapshotLeaveRolloutAuthorities } from "../src/modules/leave/organization-authority.js";
import { applyOrganizationCommand } from "../src/modules/organization/commands.js";
import {
  OrganizationAuthorityResolver,
  OrganizationRolloutService,
  ORGANIZATION_WORKFLOW_ACADEMIC_LINE,
  ORGANIZATION_WORKFLOW_KEYS,
  usesAcademicLine,
  type AuthorityBindingType,
  type OrganizationRolloutMode,
  type OrganizationSnapshot,
  type OrganizationWorkflowKey,
} from "../src/modules/organization/index.js";

const FROM = "2026-01-01";
const DATE = "2026-08-24";
const people = {
  teacher: "employee-teacher",
  teacherTwo: "employee-teacher-two",
  head: "employee-head",
  academic: "employee-academic",
  director: "employee-director",
  dean: "employee-dean",
};

function node(stableKey: string, parentNodeKey: string | null) {
  return {
    id: `row-${stableKey}`, stableKey, name: stableKey, nodeType: "unit", parentNodeKey, active: true,
    effectiveFrom: FROM, effectiveTo: null, visualRankOffset: 0, integrationCode: null,
  };
}

function position(stableKey: string, nodeKey: string, parentPositionKey: string | null) {
  return {
    id: `row-${stableKey}`, stableKey, nodeKey, title: stableKey, parentPositionKey, singleIncumbent: true,
    vacancyPolicy: "CLIMB_TO_PARENT" as const, active: true, effectiveFrom: FROM, effectiveTo: null,
    visualRankOffset: 0,
  };
}

function membership(employeeId: string, nodeKey = "node-class") {
  return {
    id: `membership-${employeeId}`, employeeId, nodeKey, jobProfileKey: null, isPrimary: true,
    effectiveFrom: FROM, effectiveTo: null,
  };
}

function incumbency(positionKey: string, employeeId: string) {
  return {
    id: `incumbency-${positionKey}`, positionKey, employeeId, kind: "PRIMARY" as const,
    effectiveFrom: FROM, effectiveTo: null, reason: null,
  };
}

function binding(
  id: string,
  subjectKind: "NODE" | "POSITION",
  subjectKey: string,
  bindingType: AuthorityBindingType,
  targetPositionKey: string,
  period: { effectiveFrom?: string; effectiveTo?: string | null; vacancyPolicy?: "CLIMB_TO_PARENT" | "BLOCK" } = {},
) {
  return {
    id, subjectKind, subjectKey, bindingType, targetPositionKey,
    vacancyPolicy: period.vacancyPolicy ?? ("CLIMB_TO_PARENT" as const),
    effectiveFrom: period.effectiveFrom ?? FROM,
    effectiveTo: period.effectiveTo ?? null,
  };
}

/**
 * A school with one class unit. The head leads the class unit; the academic seat (a curriculum
 * coordinator) reports to the head; the director sits above both and approves leave for the unit.
 * The dean is a foundation-level academic seat used for position bindings.
 */
function school(extraBindings: ReturnType<typeof binding>[] = [], overrides: Partial<OrganizationSnapshot> = {}): OrganizationSnapshot {
  return {
    changeSet: {
      id: "change-set", name: "Bagan sintetis", effectiveOn: FROM, status: "PUBLISHED", baseChangeSetId: null,
      validationReport: { valid: true, issues: [] }, createdByAccountId: "admin", createdAt: `${FROM}T00:00:00Z`,
      validatedAt: `${FROM}T00:00:00Z`, publishedAt: `${FROM}T00:00:00Z`,
    },
    nodes: [node("node-school", null), node("node-class", "node-school")],
    jobProfiles: [],
    positions: [
      position("position-director", "node-school", null),
      position("position-dean", "node-school", "position-director"),
      position("position-head", "node-class", "position-director"),
      position("position-academic", "node-class", "position-head"),
    ],
    memberships: [membership(people.teacher), membership(people.teacherTwo), membership(people.head), membership(people.academic)],
    incumbencies: [
      incumbency("position-director", people.director),
      incumbency("position-dean", people.dean),
      incumbency("position-head", people.head),
      incumbency("position-academic", people.academic),
    ],
    authorityBindings: [
      binding("leader", "NODE", "node-class", "LEADER", "position-head"),
      binding("unit-approver", "NODE", "node-class", "UNIT_APPROVER", "position-director"),
      ...extraBindings,
    ],
    reportingOverrides: [],
    ...overrides,
  } as OrganizationSnapshot;
}

const unitAcademic = (period: Parameters<typeof binding>[5] = {}) =>
  binding("academic-unit", "NODE", "node-school", "ACADEMIC_SUPERVISOR", "position-academic", period);

function resolver(structure: OrganizationSnapshot) {
  return new OrganizationAuthorityResolver(
    { loadEffectiveSnapshot: async () => structure },
    { eligibilityValidator: { validate: async () => ({ eligible: true, reason: null }) } },
  );
}

function chain(result: { authorities: Array<{ employeeId: string | null; sources?: string[]; source: string }> }) {
  return result.authorities.map((item) => [item.employeeId, (item.sources ?? [item.source]).join("+")]);
}

async function line(structure: OrganizationSnapshot, requester: string, workflowKey: OrganizationWorkflowKey, date = DATE) {
  const requirement = workflowKey === "leave.unpaid" ? "UNIT_ONLY" : workflowKey === "PERF" ? "LINE_ONLY" : "LINE_AND_UNIT";
  return resolver(structure).resolveLineAuthorities(
    { requesterEmployeeId: requester, effectiveDate: date, workflowKey },
    requirement,
  );
}

describe("ORG-016 academic supervisor line", () => {
  it("names the workflows that carry it: every leave key, nothing else (DRAFT A-1)", () => {
    expect(ORGANIZATION_WORKFLOW_KEYS.filter((key) => ORGANIZATION_WORKFLOW_ACADEMIC_LINE[key])).toEqual([
      "leave.annual", "leave.employee_marriage", "leave.child_marriage", "leave.child_circumcision", "leave.hajj", "leave.unpaid",
    ]);
    expect(usesAcademicLine(undefined)).toBe(false);
    expect(usesAcademicLine("leave.anything")).toBe(false);
  });

  it("changes nothing while the chart names no academic supervisor", async () => {
    const structure = school();
    expect(chain(await line(structure, people.teacher, "leave.annual"))).toEqual([
      [people.head, "DIRECT_MANAGER"], [people.director, "UNIT_APPROVER"],
    ]);
    await expect(resolver(structure).resolveAcademicSupervisor({ requesterEmployeeId: people.teacher, effectiveDate: DATE }))
      .resolves.toEqual({ authority: null, bound: false, dropped: null });
  });

  it("puts a unit's academic supervisor between the direct manager and the unit approver, for every member below", async () => {
    const structure = school([unitAcademic()]);
    for (const teacher of [people.teacher, people.teacherTwo]) {
      expect(chain(await line(structure, teacher, "leave.annual"))).toEqual([
        [people.head, "DIRECT_MANAGER"], [people.academic, "ACADEMIC_SUPERVISOR"], [people.director, "UNIT_APPROVER"],
      ]);
    }
    // Cuti Tanpa Gaji has no direct manager rung; the academic supervisor still comes first.
    expect(chain(await line(structure, people.teacher, "leave.unpaid"))).toEqual([
      [people.academic, "ACADEMIC_SUPERVISOR"], [people.director, "UNIT_APPROVER"],
    ]);
    // Other workflows keep the administrative line only.
    expect(chain(await line(structure, people.teacher, "TRIP"))).toEqual([
      [people.head, "DIRECT_MANAGER"], [people.director, "UNIT_APPROVER"],
    ]);
    expect(chain(await line(structure, people.teacher, "PERF"))).toEqual([[people.head, "DIRECT_MANAGER"]]);
  });

  it("follows the binding's effective dates", async () => {
    const structure = school([unitAcademic({ effectiveFrom: "2026-09-01", effectiveTo: "2026-12-31" })]);
    const sources = async (date: string) => chain(await line(structure, people.teacher, "leave.annual", date)).map((step) => step[1]);
    expect(await sources("2026-08-31")).toEqual(["DIRECT_MANAGER", "UNIT_APPROVER"]);
    expect(await sources("2026-09-01")).toEqual(["DIRECT_MANAGER", "ACADEMIC_SUPERVISOR", "UNIT_APPROVER"]);
    expect(await sources("2027-01-04")).toEqual(["DIRECT_MANAGER", "UNIT_APPROVER"]);
  });

  it("leaves the rung out for a head whose seat sits above the academic seat (DRAFT A-4)", async () => {
    const structure = school([unitAcademic()]);
    await expect(resolver(structure).resolveAcademicSupervisor({ requesterEmployeeId: people.head, effectiveDate: DATE }))
      .resolves.toEqual({ authority: null, bound: true, dropped: "SUBORDINATE" });
    // The academic coordinator's own leave does not go to their own seat either.
    await expect(resolver(structure).resolveAcademicSupervisor({ requesterEmployeeId: people.academic, effectiveDate: DATE }))
      .resolves.toMatchObject({ authority: null, bound: true, dropped: "SUBORDINATE" });
    expect(chain(await line(structure, people.head, "leave.annual")).map((step) => step[1]))
      .not.toContain("ACADEMIC_SUPERVISOR");
  });

  it("lets a position binding speak for that seat, before any unit binding", async () => {
    const structure = school([
      unitAcademic(),
      binding("academic-head", "POSITION", "position-head", "ACADEMIC_SUPERVISOR", "position-dean"),
    ]);
    // The head's direct manager and unit approver are both the director, merged into one step;
    // the academic step comes before it, so the unit approver keeps the last word.
    expect(chain(await line(structure, people.head, "leave.annual"))).toEqual([
      [people.dean, "ACADEMIC_SUPERVISOR"], [people.director, "DIRECT_MANAGER+UNIT_APPROVER"],
    ]);
  });

  it("puts the academic step first when the unit head is both direct manager and unit approver", async () => {
    // The usual school: the head leads the unit and approves its leave; the academic seat reports
    // to the head. The head's subordinate must not be the last to approve.
    const structure = school([unitAcademic()]);
    structure.authorityBindings = structure.authorityBindings.map((item) =>
      item.id === "unit-approver" ? { ...item, targetPositionKey: "position-head" } : item);
    expect(chain(await line(structure, people.teacher, "leave.annual"))).toEqual([
      [people.academic, "ACADEMIC_SUPERVISOR"], [people.head, "DIRECT_MANAGER+UNIT_APPROVER"],
    ]);
  });

  it("merges the rung into the direct manager's step when one person holds both", async () => {
    const structure = school([binding("academic-unit", "NODE", "node-class", "ACADEMIC_SUPERVISOR", "position-head")]);
    expect(chain(await line(structure, people.teacher, "leave.annual"))).toEqual([
      [people.head, "DIRECT_MANAGER+ACADEMIC_SUPERVISOR"], [people.director, "UNIT_APPROVER"],
    ]);
  });

  it("drops the rung when a vacancy climb lands on the requester, and refuses a conflict or a blocked seat", async () => {
    const vacant = school(
      [binding("academic-director", "POSITION", "position-director", "ACADEMIC_SUPERVISOR", "position-academic")],
      {
        incumbencies: [incumbency("position-director", people.director), incumbency("position-dean", people.dean)],
        memberships: [membership(people.director, "node-school")],
      },
    );
    await expect(resolver(vacant).resolveAcademicSupervisor({ requesterEmployeeId: people.director, effectiveDate: DATE }))
      .resolves.toEqual({ authority: null, bound: true, dropped: "SELF" });

    const twoSeats = school(
      [
        binding("academic-head", "POSITION", "position-head", "ACADEMIC_SUPERVISOR", "position-dean"),
        binding("academic-dean", "POSITION", "position-dean", "ACADEMIC_SUPERVISOR", "position-director"),
      ],
      { incumbencies: [incumbency("position-head", people.head), { ...incumbency("position-dean", people.head), id: "second-seat" }, incumbency("position-director", people.director)] },
    );
    await expect(resolver(twoSeats).resolveAcademicSupervisor({ requesterEmployeeId: people.head, effectiveDate: DATE }))
      .rejects.toMatchObject({ code: "AUTHORITY_NOT_CONFIGURED", details: { configuration: "CONFLICT" } });

    const blocked = school([unitAcademic({ vacancyPolicy: "BLOCK" })], {
      incumbencies: [incumbency("position-director", people.director), incumbency("position-head", people.head)],
    });
    await expect(line(blocked, people.teacher, "leave.annual")).rejects.toMatchObject({
      code: "AUTHORITY_VACANT", details: { source: "ACADEMIC_SUPERVISOR" },
    });
  });

  it("joins the runtime only from the chart: LEGACY unchanged, SHADOW compares the administrative line", async () => {
    const structure = school([unitAcademic()]);
    const organization = resolver(structure);
    const rollout = (mode: OrganizationRolloutMode) => new OrganizationRolloutService(
      { resolveRolloutSetting: async () => ({ mode, scope: "GLOBAL", nodeKey: null, settingId: null }) } as never,
      organization,
    ).resolveAuthorities({
      workflowKey: "leave.annual",
      requesterEmployeeId: people.teacher,
      effectiveDate: DATE,
      legacy: { directManagerEmployeeId: people.head, unitApproverEmployeeId: people.director },
      authorityRequirement: "LINE_AND_UNIT",
    });

    expect(chain(await rollout("LEGACY"))).toEqual([[people.head, "DIRECT_MANAGER"], [people.director, "UNIT_APPROVER"]]);
    const shadow = await rollout("SHADOW");
    expect(shadow.shadow).toMatchObject({ matches: true, mismatchReasons: [] });
    expect(chain(shadow.structure!).map((step) => step[1])).toContain("ACADEMIC_SUPERVISOR");

    const structureMode = await rollout("STRUCTURE");
    const leave = snapshotLeaveRolloutAuthorities(structureMode, {
      requesterEmployeeId: people.teacher, policyChain: "LINE_AND_UNIT",
    });
    expect(leave.approvalChain.map((step) => [step.employeeId, step.sources])).toEqual([
      [people.head, ["DIRECT_MANAGER"]], [people.academic, ["ACADEMIC_SUPERVISOR"]], [people.director, ["UNIT_APPROVER"]],
    ]);
  });

  it("keeps the academic step on a Cuti Tanpa Gaji chain", async () => {
    const structure = school([unitAcademic()]);
    const result = await line(structure, people.teacher, "leave.unpaid");
    const leave = snapshotLeaveRolloutAuthorities(
      { mode: "STRUCTURE", authoritativeSource: "STRUCTURE", authorities: result.authorities, structure: result },
      { requesterEmployeeId: people.teacher, policyChain: "UNIT_ONLY" },
    );
    expect(leave.approvalChain.map((step) => step.sources)).toEqual([["ACADEMIC_SUPERVISOR"], ["UNIT_APPROVER"]]);
  });
});

describe("ORG-016 Atasan akademik unit command", () => {
  const draft = () => ({ ...school(), changeSet: { ...school().changeSet, status: "DRAFT" as const, effectiveOn: "2026-09-01", revision: 0 } }) as OrganizationSnapshot;

  it("sets one academic supervisor per unit, replaces it, and ends it with null", () => {
    const first = applyOrganizationCommand(draft(), {
      type: "SET_UNIT_ACADEMIC_SUPERVISOR", nodeKey: "node-class", positionKey: "position-academic",
    });
    const bindings = () => first.snapshot.authorityBindings.filter((item) => item.bindingType === "ACADEMIC_SUPERVISOR");
    expect(bindings()).toEqual([expect.objectContaining({
      subjectKind: "NODE", subjectKey: "node-class", targetPositionKey: "position-academic", effectiveFrom: "2026-09-01", effectiveTo: null,
    })]);
    expect(first.events.map((event) => event.action)).toEqual(["organization.authority_binding.created"]);

    const replaced = applyOrganizationCommand(first.snapshot, {
      type: "SET_UNIT_ACADEMIC_SUPERVISOR", nodeKey: "node-class", positionKey: "position-dean",
    });
    expect(replaced.snapshot.authorityBindings.filter((item) => item.bindingType === "ACADEMIC_SUPERVISOR")
      .map((item) => item.targetPositionKey)).toEqual(["position-dean"]);

    const ended = applyOrganizationCommand(replaced.snapshot, {
      type: "SET_UNIT_ACADEMIC_SUPERVISOR", nodeKey: "node-class", positionKey: null,
    });
    expect(ended.snapshot.authorityBindings.filter((item) => item.bindingType === "ACADEMIC_SUPERVISOR")).toEqual([]);
    expect(ended.events.map((event) => event.action)).toEqual(["organization.authority_binding.ended"]);
    expect(ended.summary).toEqual({ nodeKey: "node-class", bindingType: "ACADEMIC_SUPERVISOR", positionKey: null });
  });

  it("ends a published academic supervisor the day before the change instead of deleting it", () => {
    const base = draft();
    base.authorityBindings.push(binding("published", "NODE", "node-class", "ACADEMIC_SUPERVISOR", "position-academic"));
    const ended = applyOrganizationCommand(base, { type: "SET_UNIT_ACADEMIC_SUPERVISOR", nodeKey: "node-class", positionKey: null });
    expect(ended.snapshot.authorityBindings.find((item) => item.id === "published")).toMatchObject({ effectiveTo: "2026-08-31" });
  });

  it("refuses a unit or a seat that does not exist", () => {
    expect(() => applyOrganizationCommand(draft(), { type: "SET_UNIT_ACADEMIC_SUPERVISOR", nodeKey: "node-missing", positionKey: null }))
      .toThrow();
    expect(() => applyOrganizationCommand(draft(), { type: "SET_UNIT_ACADEMIC_SUPERVISOR", nodeKey: "node-class", positionKey: "position-missing" }))
      .toThrow();
  });
});
