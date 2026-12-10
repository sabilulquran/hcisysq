// ORG-016: what the "Atasan akademik" dialog shows about a unit before the operator changes it.
// The server decides who approves; this only reads the draft's own bindings so the dialog can say
// whether the unit has its own academic supervisor or inherits one from a unit above.

import type { OrganizationAuthorityBinding, OrganizationNode } from "@/lib/organizationDesigner";

export interface UnitAcademicSupervisor {
  /** The unit's own binding in force on the date, if any. */
  own: OrganizationAuthorityBinding | null;
  /** The nearest unit above with its own binding, when the unit has none. */
  inherited: { node: OrganizationNode; binding: OrganizationAuthorityBinding } | null;
}

function inForce(binding: OrganizationAuthorityBinding, date: string): boolean {
  return binding.effectiveFrom <= date && (binding.effectiveTo === null || binding.effectiveTo >= date);
}

export function unitAcademicSupervisor(
  nodeKey: string,
  nodes: readonly OrganizationNode[],
  bindings: readonly OrganizationAuthorityBinding[],
  date: string,
): UnitAcademicSupervisor {
  const bindingOf = (key: string) => bindings.find((binding) =>
    binding.authorityType === "ACADEMIC_SUPERVISOR" && binding.sourceType === "NODE"
    && binding.sourceKey === key && inForce(binding, date)) ?? null;
  const own = bindingOf(nodeKey);
  if (own) return { own, inherited: null };
  const byKey = new Map(nodes.map((node) => [node.stableKey, node]));
  const seen = new Set<string>([nodeKey]);
  let parentKey = byKey.get(nodeKey)?.parentNodeKey ?? null;
  while (parentKey && !seen.has(parentKey)) {
    seen.add(parentKey);
    const binding = bindingOf(parentKey);
    const parent = byKey.get(parentKey);
    if (binding && parent) return { own: null, inherited: { node: parent, binding } };
    parentKey = parent?.parentNodeKey ?? null;
  }
  return { own: null, inherited: null };
}
