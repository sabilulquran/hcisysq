import { describe, expect, it } from "vitest";

import type { OrganizationAuthorityBinding, OrganizationNode } from "@/lib/organizationDesigner";

import { unitAcademicSupervisor } from "./organizationAcademic";

const node = (stableKey: string, parentNodeKey: string | null) => ({
  id: stableKey, stableKey, name: `Unit ${stableKey}`, nodeType: "UNIT", parentNodeKey, active: true,
  effectiveFrom: "2026-01-01", effectiveTo: null, visualRankOffset: 0, integrationCode: null,
}) as OrganizationNode;
const binding = (sourceKey: string, target: string, effectiveTo: string | null = null) => ({
  id: `${sourceKey}-academic`, sourceType: "NODE", sourceKey, authorityType: "ACADEMIC_SUPERVISOR",
  targetPositionKey: target, vacancyPolicy: "CLIMB_TO_PARENT", effectiveFrom: "2026-01-01", effectiveTo,
}) as OrganizationAuthorityBinding;

describe("unitAcademicSupervisor", () => {
  const nodes = [node("school", null), node("teachers", "school"), node("office", "school")];

  it("names the unit's own binding, or the nearest one above it", () => {
    const bindings = [binding("school", "waka"), binding("teachers", "koordinator")];
    expect(unitAcademicSupervisor("teachers", nodes, bindings, "2026-09-01").own?.targetPositionKey).toBe("koordinator");
    const office = unitAcademicSupervisor("office", nodes, bindings, "2026-09-01");
    expect(office.own).toBeNull();
    expect(office.inherited?.node.stableKey).toBe("school");
    expect(office.inherited?.binding.targetPositionKey).toBe("waka");
  });

  it("ignores bindings out of force on the date", () => {
    const bindings = [binding("school", "waka", "2026-06-30")];
    expect(unitAcademicSupervisor("office", nodes, bindings, "2026-09-01")).toEqual({ own: null, inherited: null });
  });
});
