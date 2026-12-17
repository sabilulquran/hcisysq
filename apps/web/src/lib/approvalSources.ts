// The rung names an approval step carries (`sources`), in the words an approver reads. One list for
// every screen that shows them, so ORG-016's academic supervisor is named the same everywhere.

const APPROVAL_SOURCE_LABELS: Record<string, string> = {
  DIRECT_MANAGER: "Atasan langsung",
  /** ORG-016: the academic line, beside the administrative one. */
  ACADEMIC_SUPERVISOR: "Atasan akademik",
  UNIT_APPROVER: "Penyetuju unit",
  GOVERNANCE_APPROVER: "Penyetuju khusus",
};

/** "Atasan langsung + Atasan akademik", in chain order; unknown rungs are left out. */
export function approvalSourcesLabel(sources: readonly string[]): string {
  return ["DIRECT_MANAGER", "ACADEMIC_SUPERVISOR", "UNIT_APPROVER", "GOVERNANCE_APPROVER"]
    .filter((source) => sources.includes(source))
    .map((source) => APPROVAL_SOURCE_LABELS[source]!)
    .join(" + ");
}
