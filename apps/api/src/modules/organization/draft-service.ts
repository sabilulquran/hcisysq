import type {
  OrganizationChangeSet,
  OrganizationImpactPreview,
  OrganizationSnapshot,
  OrganizationStaleBaseConflict,
  OrganizationValidationIssue,
  OrganizationValidationReport,
} from "./domain.js";
import { OrganizationDraftError, OrganizationResolutionError } from "./domain.js";
import { isEffective } from "./jakarta-date.js";
import type { PostgresOrganizationRepository } from "./repository.js";
import { OrganizationAuthorityResolver } from "./resolver.js";

export class OrganizationDraftService {
  constructor(private readonly repository: PostgresOrganizationRepository) {}

  async validateDraft(
    changeSetId: string,
    actorAccountId: string,
  ): Promise<OrganizationValidationReport> {
    const snapshot = await this.requireMutable(changeSetId);
    const issues: OrganizationValidationIssue[] = [];
    this.validateReferences(snapshot, issues);
    this.validateCycles(snapshot, issues);
    this.validateOverlaps(snapshot, issues);
    await this.validateIncumbents(snapshot, issues);
    await this.validateWorkLocations(snapshot, issues);
    await this.validateJobClassifications(snapshot, issues);
    const report: OrganizationValidationReport = {
      valid: issues.length === 0,
      issues,
      checkedAt: new Date().toISOString(),
    };
    await this.repository.markValidated(changeSetId, actorAccountId, report);
    return report;
  }

  async previewImpact(changeSetId: string): Promise<OrganizationImpactPreview> {
    const draft = await this.repository.loadChangeSetSnapshot(changeSetId);
    if (!draft) throw new OrganizationDraftError("CHANGE_SET_NOT_FOUND", "Organization draft was not found.");
    const before = draft.changeSet.baseChangeSetId
      ? await this.repository.loadChangeSetSnapshot(draft.changeSet.baseChangeSetId)
      : null;
    const date = draft.changeSet.effectiveOn;
    const beforeResolver = before ? this.resolverFor(before) : null;
    const afterResolver = this.resolverFor(draft);
    const employees = new Set([
      ...(before?.memberships ?? []).filter((item) => item.isPrimary).map((item) => item.employeeId),
      ...draft.memberships.filter((item) => item.isPrimary).map((item) => item.employeeId),
    ]);
    const directManagerChanges: OrganizationImpactPreview["directManagerChanges"] = [];
    const unitByNode = new Map<string, { beforeEmployeeId: string | null; afterEmployeeId: string | null }>();
    const unresolvedEmployeeIds: string[] = [];

    for (const employeeId of employees) {
      const beforeManager = beforeResolver
        ? await safelyResolve(() => beforeResolver.resolveDirectManager({ requesterEmployeeId: employeeId, effectiveDate: date }))
        : null;
      const afterManager = await safelyResolve(
        () => afterResolver.resolveDirectManager({ requesterEmployeeId: employeeId, effectiveDate: date }),
      );
      if (beforeManager?.employeeId !== afterManager?.employeeId) {
        directManagerChanges.push({
          employeeId,
          beforeEmployeeId: beforeManager?.employeeId ?? null,
          afterEmployeeId: afterManager?.employeeId ?? null,
        });
      }
      if (!afterManager) unresolvedEmployeeIds.push(employeeId);

      const beforeUnit = beforeResolver
        ? await safelyResolve(() => beforeResolver.resolveUnitApprover({ requesterEmployeeId: employeeId, effectiveDate: date }))
        : null;
      const afterUnit = await safelyResolve(
        () => afterResolver.resolveUnitApprover({ requesterEmployeeId: employeeId, effectiveDate: date }),
      );
      const nodeKey = draft.memberships.find(
        (item) => item.employeeId === employeeId && item.isPrimary
          && isEffective(item.effectiveFrom, item.effectiveTo, date),
      )?.nodeKey;
      if (nodeKey && beforeUnit?.employeeId !== afterUnit?.employeeId) {
        unitByNode.set(nodeKey, {
          beforeEmployeeId: beforeUnit?.employeeId ?? null,
          afterEmployeeId: afterUnit?.employeeId ?? null,
        });
      }
    }

    const routingBefore = before ? routingFingerprint(before) : "";
    const routingAfter = routingFingerprint(draft);
    const routingImpact = routingBefore !== routingAfter;
    // ORG-011: a seat's classification decides compensation, never routing, so it stays out of
    // the routing fingerprint (ADR-0004 §2). It must still stop a revision being reported as
    // "Hanya tampilan", or an operator who also nudged the layout would be told the change is
    // cosmetic while an allowance moved underneath it.
    const compensationImpact = before
      ? compensationFingerprint(before) !== compensationFingerprint(draft)
      : false;
    const visualChanged = before ? visualFingerprint(before) !== visualFingerprint(draft) : false;
    return {
      directManagerChanges,
      unitApproverChanges: [...unitByNode].map(([nodeKey, value]) => ({ nodeKey, ...value })),
      affectedAuthorityPaths: changedAuthorityKeys(before, draft),
      vacantPositionKeys: draft.positions
        .filter((position) => position.active && isEffective(position.effectiveFrom, position.effectiveTo, date))
        .filter((position) => !draft.incumbencies.some(
          (incumbency) => incumbency.positionKey === position.stableKey
            && isEffective(incumbency.effectiveFrom, incumbency.effectiveTo, date),
        ))
        .map((position) => position.stableKey),
      unresolvedEmployeeIds: [...new Set(unresolvedEmployeeIds)],
      visualOnly: visualChanged && !routingImpact && !compensationImpact,
      routingImpact,
      compensationImpact,
    };
  }

  /**
   * ORG-008-3a stale-base guard.
   *
   * A change set stores a complete snapshot, and `loadEffectiveSnapshot` picks one by
   * `effective_on DESC, published_at DESC`. A draft clones its base once, when it is created, and is
   * never refreshed. So a change set published after that clone, taking effect no later than the
   * draft, is absent from the draft's snapshot and would be replaced by it on its effective date —
   * silently, because nothing today compares the two.
   *
   * The rule, finalized here and recorded in the ORG-008 spec: another PUBLISHED change set that is
   * not this one's base, whose `publishedAt` is later than this one's `createdAt`, and whose
   * `effectiveOn` is on or before this one's. `effectiveOn` is compared with `<=` and not `<`,
   * because on an equal effective date the second ordering key `published_at DESC` still makes the
   * later publication win, so the earlier one is shadowed just the same.
   *
   * Returns the most recently published conflict, or null when the base is still current. This is a
   * read-only comparison: it does not touch snapshots, the resolver, effective dating, or rollout.
   */
  async findStaleBaseConflict(changeSet: OrganizationChangeSet): Promise<OrganizationStaleBaseConflict | null> {
    const others = await this.repository.listChangeSets();
    // The cutoff is when the base this change set carries was published, not when the change set was
    // created. The two are the same until it is rebuilt from newer structure (ORG-008-4c): after a
    // rebuild the contents are as new as the base, so only publications that landed after that base
    // are missing from them. Measuring from createdAt would keep reporting a publication the rebuilt
    // contents already contain. With no base at all, creation time is the only cutoff there is.
    const base = changeSet.baseChangeSetId
      ? others.find((candidate) => candidate.id === changeSet.baseChangeSetId)
      : undefined;
    const cutoff = base?.publishedAt ?? changeSet.createdAt;
    const conflicts = others.filter((candidate): candidate is OrganizationChangeSet & { publishedAt: string } =>
      candidate.status === "PUBLISHED"
      && candidate.id !== changeSet.id
      && candidate.id !== changeSet.baseChangeSetId
      && candidate.publishedAt !== null
      && candidate.publishedAt > cutoff
      && candidate.effectiveOn <= changeSet.effectiveOn);
    if (conflicts.length === 0) return null;
    const latest = conflicts.reduce((newest, candidate) =>
      candidate.publishedAt > newest.publishedAt ? candidate : newest);
    return {
      changeSetId: latest.id,
      name: latest.name,
      effectiveOn: latest.effectiveOn,
      publishedAt: latest.publishedAt,
    };
  }

  async publish(changeSetId: string, actorAccountId: string): Promise<void> {
    const snapshot = await this.repository.loadChangeSetSnapshot(changeSetId);
    if (!snapshot) throw new OrganizationDraftError("CHANGE_SET_NOT_FOUND", "Organization draft was not found.");
    if (snapshot.changeSet.status !== "VALIDATED" || !snapshot.changeSet.validationReport.valid) {
      throw new OrganizationDraftError(
        "CHANGE_SET_NOT_VALIDATED",
        "Organization change set must pass validation before publish.",
      );
    }
    const stale = await this.findStaleBaseConflict(snapshot.changeSet);
    if (stale) {
      throw new OrganizationDraftError(
        "CHANGE_SET_BASE_STALE",
        "Organization change set was built from a base that another publication has already replaced.",
        { ...stale },
      );
    }
    await this.repository.publishValidated(changeSetId, actorAccountId);
  }

  private resolverFor(snapshot: OrganizationSnapshot): OrganizationAuthorityResolver {
    return new OrganizationAuthorityResolver(
      { loadEffectiveSnapshot: async () => snapshot },
      { eligibilityValidator: this.repository },
    );
  }

  private async requireMutable(changeSetId: string): Promise<OrganizationSnapshot> {
    const snapshot = await this.repository.loadChangeSetSnapshot(changeSetId);
    if (!snapshot) throw new OrganizationDraftError("CHANGE_SET_NOT_FOUND", "Organization draft was not found.");
    if (snapshot.changeSet.status === "PUBLISHED") {
      throw new OrganizationDraftError("CHANGE_SET_PUBLISHED", "Published organization history is immutable.");
    }
    // ORG-008-3b: a discarded change set keeps its rows for the history, but is never worked on again.
    if (snapshot.changeSet.status === "DISCARDED") {
      throw new OrganizationDraftError("CHANGE_SET_DISCARDED", "Discarded organization change set cannot be changed.");
    }
    return snapshot;
  }

  /**
   * ORG-005-1: a location switched off after a unit named it must not be published as where that
   * unit works. Only looked up when some active unit names a location.
   */
  /**
   * ORG-011: a seat may only name a classification in force on the day the change set takes
   * effect. The write path checks this too, but two things get past it: a change set cloned
   * from a published base carries its seats to a new effective date, and the catalog can be
   * closed after the seat was written. Without this check the structure publishes a code that
   * does not resolve, and the first sign of it is a blocked payroll period weeks later.
   */
  private async validateJobClassifications(
    snapshot: OrganizationSnapshot, issues: OrganizationValidationIssue[],
  ): Promise<void> {
    const bound = snapshot.positions.filter((position) => position.active && position.jobClassificationCode);
    if (bound.length === 0) return;
    const codes = [...new Set(bound.map((position) => position.jobClassificationCode!))];
    const effective = await this.repository.db.query<{ code: string }>(
      `SELECT code FROM job_classifications
        WHERE code = ANY($1::text[]) AND effective_from <= $2::date
          AND (effective_to IS NULL OR effective_to >= $2::date)`,
      [codes, snapshot.changeSet.effectiveOn],
    );
    const usable = new Set(effective.rows.map((row) => row.code));
    for (const position of bound) {
      if (!usable.has(position.jobClassificationCode!)) {
        issues.push(issue(
          "JOB_CLASSIFICATION_NOT_EFFECTIVE",
          "Position names a job classification that is not in force on the effective date.",
          "position", position.stableKey,
        ));
      }
    }
  }

  private async validateWorkLocations(snapshot: OrganizationSnapshot, issues: OrganizationValidationIssue[]): Promise<void> {
    const linked = snapshot.nodes.filter((node) => node.active && node.workLocationId);
    if (linked.length === 0) return;
    const inactive = new Set(await this.repository.inactiveWorkLocationIds(
      [...new Set(linked.map((node) => node.workLocationId!))],
    ));
    for (const node of linked) {
      if (inactive.has(node.workLocationId!)) {
        issues.push(issue("WORK_LOCATION_INACTIVE", "Unit names a work location that is no longer active.", "node", node.stableKey));
      }
    }
  }

  private validateReferences(snapshot: OrganizationSnapshot, issues: OrganizationValidationIssue[]): void {
    const nodeKeys = new Set(snapshot.nodes.map((item) => item.stableKey));
    const positionKeys = new Set(snapshot.positions.map((item) => item.stableKey));
    const profileKeys = new Set(snapshot.jobProfiles.map((item) => item.stableKey));
    for (const node of snapshot.nodes) {
      if (node.parentNodeKey && !nodeKeys.has(node.parentNodeKey)) {
        issues.push(issue("INVALID_NODE_PARENT", "Node parent does not exist.", "node", node.id));
      }
    }
    for (const position of snapshot.positions) {
      if (!nodeKeys.has(position.nodeKey)) {
        issues.push(issue("INVALID_POSITION_NODE", "Position node does not exist.", "position", position.id));
      }
      if (position.parentPositionKey && !positionKeys.has(position.parentPositionKey)) {
        issues.push(issue("INVALID_POSITION_PARENT", "Position parent does not exist.", "position", position.id));
      }
    }
    for (const membership of snapshot.memberships) {
      if (!nodeKeys.has(membership.nodeKey)) {
        issues.push(issue("INVALID_MEMBERSHIP_NODE", "Membership node does not exist.", "membership", membership.id));
      }
      if (membership.jobProfileKey && !profileKeys.has(membership.jobProfileKey)) {
        issues.push(issue("INVALID_JOB_PROFILE", "Membership job profile does not exist.", "membership", membership.id));
      }
    }
    for (const binding of snapshot.authorityBindings) {
      const subjectExists = binding.subjectKind === "NODE"
        ? nodeKeys.has(binding.subjectKey)
        : positionKeys.has(binding.subjectKey);
      if (!subjectExists || !positionKeys.has(binding.targetPositionKey)) {
        issues.push(issue("INVALID_AUTHORITY_REFERENCE", "Authority binding contains an invalid reference.", "authority_binding", binding.id));
      }
    }
  }

  private validateCycles(snapshot: OrganizationSnapshot, issues: OrganizationValidationIssue[]): void {
    detectCycle(
      snapshot.nodes.map((item) => [item.stableKey, item.parentNodeKey] as const),
      "STRUCTURAL_NODE_CYCLE", issues,
    );
    const parentByPosition = new Map(
      snapshot.positions.map((item) => [item.stableKey, item.parentPositionKey] as const),
    );
    for (const binding of snapshot.authorityBindings) {
      if (binding.subjectKind === "POSITION" && binding.bindingType === "SUPERVISORY_PARENT") {
        parentByPosition.set(binding.subjectKey, binding.targetPositionKey);
      }
    }
    detectCycle([...parentByPosition], "SUPERVISORY_POSITION_CYCLE", issues);
    for (const type of ["GOVERNANCE_APPROVER", "OVERSIGHT_PARENT", "ACADEMIC_SUPERVISOR"] as const) {
      detectCycle(
        snapshot.authorityBindings
          .filter((item) => item.subjectKind === "POSITION" && item.bindingType === type)
          .map((item) => [item.subjectKey, item.targetPositionKey] as const),
        "AUTHORITY_LOOP", issues,
      );
    }
  }

  private validateOverlaps(snapshot: OrganizationSnapshot, issues: OrganizationValidationIssue[]): void {
    findOverlaps(
      snapshot.incumbencies.filter((item) => item.kind === "PRIMARY"),
      (item) => item.positionKey,
      "PRIMARY_INCUMBENCY_OVERLAP", issues,
    );
    findOverlaps(
      snapshot.incumbencies.filter(
        (item) => item.isPrimaryStructural && item.employeeId !== null,
      ),
      (item) => item.employeeId!,
      "PRIMARY_STRUCTURAL_POSITION_OVERLAP", issues,
    );
    findOverlaps(
      snapshot.memberships.filter((item) => item.isPrimary),
      (item) => item.employeeId,
      "PRIMARY_MEMBERSHIP_OVERLAP", issues,
    );
    findOverlaps(snapshot.reportingOverrides, (item) => item.employeeId, "REPORTING_OVERRIDE_OVERLAP", issues);
    findOverlaps(
      snapshot.authorityBindings,
      (item) => `${item.subjectKind}:${item.subjectKey}:${item.bindingType}`,
      "AUTHORITY_BINDING_OVERLAP", issues,
    );
  }

  private async validateIncumbents(
    snapshot: OrganizationSnapshot,
    issues: OrganizationValidationIssue[],
  ): Promise<void> {
    for (const incumbency of snapshot.incumbencies.filter(
      (item) => isEffective(item.effectiveFrom, item.effectiveTo, snapshot.changeSet.effectiveOn),
    )) {
      const position = snapshot.positions.find((item) => item.stableKey === incumbency.positionKey);
      const holderSource = position?.holderSource ?? "EMPLOYEE";
      if (holderSource === "ACCOUNT") {
        if (!incumbency.accountId || incumbency.employeeId) {
          issues.push(issue(
            "INVALID_INCUMBENCY_PRINCIPAL",
            "Account-held position must reference exactly one account principal.",
            "incumbency",
            incumbency.id,
          ));
        }
        continue;
      }
      if (!incumbency.employeeId || incumbency.accountId) {
        issues.push(issue(
          "INVALID_INCUMBENCY_PRINCIPAL",
          "Employee-held position must reference exactly one employee principal.",
          "incumbency",
          incumbency.id,
        ));
        continue;
      }
      const eligibility = await this.repository.validateStructuralIncumbent(incumbency.employeeId);
      if (!eligibility.eligible) {
        issues.push(issue(
          "INACTIVE_INCUMBENT",
          `Incumbent must reference an active employee: ${eligibility.reason ?? "unknown"}.`,
          "incumbency",
          incumbency.id,
        ));
      }
    }
  }
}

async function safelyResolve<T>(operation: () => Promise<T>): Promise<T | null> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof OrganizationResolutionError) return null;
    throw error;
  }
}

function issue(
  code: string,
  message: string,
  entityType?: string,
  entityId?: string,
): OrganizationValidationIssue {
  return { code, message, entityType, entityId };
}

function detectCycle(
  edges: ReadonlyArray<readonly [string, string | null]>,
  code: string,
  issues: OrganizationValidationIssue[],
): void {
  const parent = new Map(edges);
  for (const start of parent.keys()) {
    const seen = new Set<string>();
    let current: string | null | undefined = start;
    while (current) {
      if (seen.has(current)) {
        if (!issues.some((item) => item.code === code)) {
          issues.push(issue(code, "Organization relationship contains a cycle."));
        }
        break;
      }
      seen.add(current);
      current = parent.get(current);
    }
  }
}

function findOverlaps<T extends { id: string; effectiveFrom: string; effectiveTo: string | null }>(
  items: T[],
  group: (item: T) => string,
  code: string,
  issues: OrganizationValidationIssue[],
): void {
  for (let leftIndex = 0; leftIndex < items.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < items.length; rightIndex += 1) {
      const left = items[leftIndex]!;
      const right = items[rightIndex]!;
      if (group(left) !== group(right)) continue;
      const leftEnd = left.effectiveTo ?? "9999-12-31";
      const rightEnd = right.effectiveTo ?? "9999-12-31";
      if (left.effectiveFrom <= rightEnd && right.effectiveFrom <= leftEnd) {
        issues.push(issue(code, "Effective periods overlap.", undefined, right.id));
      }
    }
  }
}

/**
 * ORG-011: which seat carries which classification. Deliberately separate from the routing
 * fingerprint, because a classification grants no authority and must never make a revision
 * look like it changed approval routing.
 */
function compensationFingerprint(snapshot: OrganizationSnapshot): string {
  // The resolver only reads a seat that is active and in force (job-classification-resolver.ts),
  // so switching a seat off or moving its period detaches the binding just as surely as
  // clearing the code. All four belong in the fingerprint.
  return JSON.stringify(
    snapshot.positions
      .map((item) => [
        item.stableKey,
        item.jobClassificationCode ?? null,
        item.active,
        item.effectiveFrom,
        item.effectiveTo,
      ] as const)
      .sort((left, right) => left[0].localeCompare(right[0])),
  );
}

function routingFingerprint(snapshot: OrganizationSnapshot): string {
  const order = <T,>(items: T[], fields: (item: T) => unknown[]) => items
    .map(fields)
    .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
  return JSON.stringify({
    nodes: order(snapshot.nodes, (item) => [item.stableKey, item.parentNodeKey,
      item.active, item.effectiveFrom, item.effectiveTo]),
    positions: order(snapshot.positions, (item) => [item.stableKey, item.nodeKey,
      item.parentPositionKey, item.singleIncumbent, item.vacancyPolicy, item.active,
      item.effectiveFrom, item.effectiveTo, item.holderSource ?? "EMPLOYEE"]),
    memberships: order(snapshot.memberships, (item) => [item.employeeId, item.nodeKey,
      item.jobProfileKey, item.isPrimary, item.effectiveFrom, item.effectiveTo]),
    incumbencies: order(snapshot.incumbencies, (item) => [item.positionKey, item.employeeId,
      item.accountId ?? null, item.kind, item.isPrimaryStructural ?? false,
      item.effectiveFrom, item.effectiveTo]),
    authorityBindings: order(snapshot.authorityBindings, (item) => [item.subjectKind,
      item.subjectKey, item.bindingType, item.targetPositionKey, item.vacancyPolicy,
      item.effectiveFrom, item.effectiveTo]),
    reportingOverrides: order(snapshot.reportingOverrides, (item) => [item.employeeId,
      item.managerPositionKey, item.managerEmployeeId, item.effectiveFrom, item.effectiveTo]),
  });
}

function visualFingerprint(snapshot: OrganizationSnapshot): string {
  return JSON.stringify({
    nodes: snapshot.nodes.map((item) => [item.stableKey, item.visualRankOffset]).sort(),
    positions: snapshot.positions.map((item) => [item.stableKey, item.visualRankOffset]).sort(),
  });
}

function changedAuthorityKeys(
  before: OrganizationSnapshot | null,
  after: OrganizationSnapshot,
): string[] {
  if (!before) return after.authorityBindings.map((item) => item.subjectKey);
  const beforeMap = new Map(before.authorityBindings.map((item) => [
    `${item.subjectKind}:${item.subjectKey}:${item.bindingType}`,
    `${item.targetPositionKey}:${item.vacancyPolicy}:${item.effectiveFrom}:${item.effectiveTo}`,
  ]));
  const afterMap = new Map(after.authorityBindings.map((item) => [
    `${item.subjectKind}:${item.subjectKey}:${item.bindingType}`,
    `${item.targetPositionKey}:${item.vacancyPolicy}:${item.effectiveFrom}:${item.effectiveTo}`,
  ]));
  return [...new Set([...beforeMap.keys(), ...afterMap.keys()])]
    .filter((key) => beforeMap.get(key) !== afterMap.get(key));
}
