/**
 * CHECKLIST-001 (SQ-Hub ADR-0016): the shared rules of the templated checklist engine.
 *
 * This file is kept byte-identical in two repositories, because the SQ Suite has no shared
 * package (ADR-0016 D1):
 *   - hcisysq  apps/api/src/modules/checklists/engine.ts
 *   - SQ-Hub   apps/api/src/modules/kerja/checklist-engine.ts
 * Both run the same vectors (`checklist-conformance.v1.json`). Change one, change the other and
 * the vectors in the same week; the vectors are what keeps the two from drifting.
 *
 * Pure: no database, no clock, no I/O. Each application builds `OrgFacts` from its own source of
 * organization facts (HCIS tables in HCIS, the Organization Directory in Kerja SQ).
 */

/** ADR-0016 D3: who a template task goes to. The values are the same strings in both databases. */
export const ASSIGNMENT_KINDS = ["PERSON", "POSITION", "UNIT", "SUBJECT_MANAGER", "SUBJECT"] as const;
export type AssignmentKind = (typeof ASSIGNMENT_KINDS)[number];

/** `ref` names a person for PERSON, a position for POSITION, a unit for UNIT, and is null otherwise. */
export interface AssignmentRule {
  kind: AssignmentKind;
  ref: string | null;
}

/** Why a task fell to the checklist owner instead of the person its rule names. */
export const FALLBACK_REASONS = [
  "PERSON_INACTIVE",
  "POSITION_VACANT",
  "UNIT_WITHOUT_LEADER",
  "NO_MANAGER",
  "NO_SUBJECT",
  "NOT_ELIGIBLE",
  "RULE_INVALID",
] as const;
export type FallbackReason = (typeof FALLBACK_REASONS)[number];

export interface OrgFacts {
  /** The person exists and is in active employment on the resolution date. */
  isActive(personId: string): boolean;
  /** Active people seated in the position on the resolution date. */
  incumbentsOf(positionId: string): string[];
  /** Active people seated in the unit's leading position (the position that heads the unit). */
  leadersOf(unitId: string): string[];
  /** The person's direct manager, or null when none is recorded. */
  managerOf(personId: string): string | null;
  /**
   * Application rule on top of the organization: in Kerja SQ only room members may hold a card.
   * HCIS has no such rule and answers true.
   */
  isEligible(personId: string): boolean;
}

export interface ResolutionContext {
  /** The person the checklist is about (the employee joining or leaving); null when there is none. */
  subjectId: string | null;
  /** The checklist owner. Null only for an unattended run (a scheduled Kerja SQ cetakan). */
  ownerId: string | null;
  facts: OrgFacts;
}

export interface Resolution {
  /** Null only when the rule falls back and the run has no owner. */
  assigneeId: string | null;
  fallback: FallbackReason | null;
}

/**
 * ADR-0016 D3. Resolves one rule to exactly one accountable person. When the rule cannot name an
 * active, eligible person, the task falls to the owner with a reason: it never hangs unassigned
 * while an owner exists. Several incumbents of one position: the smallest id wins, so both
 * applications pick the same person (DRAFT, ADR-0016 A-04).
 */
export function resolveAssignee(rule: AssignmentRule, context: ResolutionContext): Resolution {
  const { facts } = context;
  const usable = (id: string | null | undefined): id is string => typeof id === "string" && id.length > 0 && facts.isActive(id);
  const fallback = (reason: FallbackReason): Resolution => ({ assigneeId: context.ownerId, fallback: reason });
  const pick = (candidates: string[], empty: FallbackReason): Resolution => {
    const active = [...new Set(candidates)].filter(usable).sort();
    if (active.length === 0) return fallback(empty);
    const eligible = active.filter((id) => facts.isEligible(id));
    return eligible.length > 0 ? { assigneeId: eligible[0]!, fallback: null } : fallback("NOT_ELIGIBLE");
  };

  switch (rule.kind) {
    case "PERSON":
      if (!rule.ref) return fallback("RULE_INVALID");
      return pick([rule.ref], "PERSON_INACTIVE");
    case "POSITION":
      if (!rule.ref) return fallback("RULE_INVALID");
      return pick(facts.incumbentsOf(rule.ref), "POSITION_VACANT");
    case "UNIT":
      if (!rule.ref) return fallback("RULE_INVALID");
      return pick(facts.leadersOf(rule.ref), "UNIT_WITHOUT_LEADER");
    case "SUBJECT":
      if (!context.subjectId) return fallback("NO_SUBJECT");
      // The subject of an onboarding checklist may not be active yet (start date in the future):
      // a task for the subject still goes to the subject.
      return facts.isEligible(context.subjectId) ? { assigneeId: context.subjectId, fallback: null } : fallback("NOT_ELIGIBLE");
    case "SUBJECT_MANAGER": {
      if (!context.subjectId) return fallback("NO_SUBJECT");
      const manager = facts.managerOf(context.subjectId);
      return manager ? pick([manager], "NO_MANAGER") : fallback("NO_MANAGER");
    }
    default:
      return fallback("RULE_INVALID");
  }
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

/** ADR-0016 D4: due = anchor + offset in calendar days; a null offset has no due date. */
export function dueDate(anchor: string, offsetDays: number | null): string | null {
  if (offsetDays === null) return null;
  const match = DATE.exec(anchor);
  if (!match || !Number.isInteger(offsetDays)) throw new RangeError("anchor must be YYYY-MM-DD and offset an integer");
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) + offsetDays * DAY_MS;
  return new Date(ms).toISOString().slice(0, 10);
}

/** ADR-0016 D6: where a task stands on `today` (both YYYY-MM-DD, Asia/Jakarta). */
export function dueState(due: string | null, today: string): "NONE" | "UPCOMING" | "DUE_TODAY" | "OVERDUE" {
  if (due === null) return "NONE";
  if (due === today) return "DUE_TODAY";
  return due < today ? "OVERDUE" : "UPCOMING";
}

/** Offsets are bounded so a template cannot place a task years away from its event. */
export const OFFSET_MIN = -365;
export const OFFSET_MAX = 365;
