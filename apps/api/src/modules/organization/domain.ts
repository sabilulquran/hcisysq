import type { OrganizationWorkflowKey } from "./workflow-keys.js";

export type OrganizationChangeSetStatus = "DRAFT" | "VALIDATED" | "PUBLISHED" | "DISCARDED";
export type VacancyPolicy = "CLIMB_TO_PARENT" | "REQUIRE_ACTING_OR_BLOCK" | "BLOCK";
export type IncumbencyKind = "PRIMARY" | "ACTING";
export type AuthoritySubjectKind = "NODE" | "POSITION";
export type AuthorityBindingType =
  | "SUPERVISORY_PARENT"
  | "LEADER"
  | "UNIT_APPROVER"
  | "GOVERNANCE_APPROVER"
  | "OVERSIGHT_PARENT"
  /** ORG-016: the academic line beside the administrative one (NODE or POSITION subject). */
  | "ACADEMIC_SUPERVISOR";
export type OrganizationRolloutMode = "LEGACY" | "SHADOW" | "STRUCTURE";
/**
 * LOAN-002: one source per approval seat (migration 0177). A seat is a position stable key HC
 * mapped, never a job title, so the source names the seat and the step keeps saying which rung of
 * the owner's chain it is.
 */
export type ApprovalSeatAuthoritySource =
  | "SEAT_KEPALA_KEUANGAN"
  | "SEAT_DIREKTUR"
  | "SEAT_KETUA_YAYASAN"
  | "SEAT_BENDAHARA_YAYASAN"
  | "SEAT_PEMBINA";

export type ResolvedAuthoritySource =
  | "DIRECT_MANAGER"
  | "UNIT_APPROVER"
  | "GOVERNANCE_APPROVER"
  | "OVERSIGHT_PARENT"
  /** ORG-016: joins the chains of the workflows `usesAcademicLine` names, under STRUCTURE only. */
  | "ACADEMIC_SUPERVISOR"
  | ApprovalSeatAuthoritySource;

/**
 * Which chain a workflow's policy asks the resolver for.
 * - `LINE_AND_UNIT` / `UNIT_ONLY`: the Leave shapes, unchanged.
 * - `LINE_ONLY` (ORG-004 D-R9 DRAFT): the direct manager alone, for workflows that only ever read
 *   that rung (overtime, performance rating, training evaluation). The unit approver is neither
 *   resolved nor validated, so its readiness cannot block them. The governance shortcut still
 *   applies, exactly as for `LINE_AND_UNIT`.
 * - `UNIT_AND_APPROVAL_SEATS` (LOAN-002): the requester's unit approver followed by the fixed
 *   seats the caller names, in the caller's order. The caller knows the amount, so it decides
 *   whether the Pembina seat is on the list.
 */
export type AuthorityRequirement = "LINE_AND_UNIT" | "LINE_ONLY" | "UNIT_ONLY" | "UNIT_AND_APPROVAL_SEATS";

/** LOAN-002: one seat of a `UNIT_AND_APPROVAL_SEATS` chain, already looked up in the registry. */
export interface ApprovalSeatTarget {
  source: ApprovalSeatAuthoritySource;
  positionKey: string;
}

export interface EffectivePeriod {
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface OrganizationChangeSet {
  id: string;
  name: string;
  effectiveOn: string;
  status: OrganizationChangeSetStatus;
  baseChangeSetId: string | null;
  validationReport: OrganizationValidationReport;
  createdByAccountId: string;
  createdAt: string;
  validatedAt: string | null;
  publishedAt: string | null;
  /** ORG-008-3b: increments on every draft mutation; the If-Match value for concurrent edits. */
  revision: number;
}

export interface OrganizationNode extends EffectivePeriod {
  id: string;
  /** ORG-008-6 (O-9): the imported unit that role scopes point at, when this unit is linked. */
  legacyUnitId?: string | null;
  /** ORG-005-1 (DRAFT D-5-2): the work location this unit works at; units below inherit it. */
  workLocationId?: string | null;
  stableKey: string;
  name: string;
  nodeType: string;
  parentNodeKey: string | null;
  active: boolean;
  visualRankOffset: number;
  integrationCode: string | null;
}

export interface OrganizationJobProfile extends EffectivePeriod {
  id: string;
  stableKey: string;
  name: string;
  active: boolean;
}

export interface OrganizationPosition extends EffectivePeriod {
  id: string;
  stableKey: string;
  nodeKey: string;
  title: string;
  parentPositionKey: string | null;
  singleIncumbent: boolean;
  vacancyPolicy: VacancyPolicy;
  active: boolean;
  visualRankOffset: number;
  /** Defaults to EMPLOYEE for snapshots created before migration 0020. */
  holderSource?: "EMPLOYEE" | "ACCOUNT";
  /** ORG-011: the seat default classification. Null until Human Capital assigns one; it
   * carries no authority and no money, and a placement of its own overrides it. */
  jobClassificationCode?: string | null;
}

export interface OrganizationMembership extends EffectivePeriod {
  id: string;
  employeeId: string;
  nodeKey: string;
  jobProfileKey: string | null;
  isPrimary: boolean;
}

export interface OrganizationIncumbency extends EffectivePeriod {
  id: string;
  positionKey: string;
  employeeId: string | null;
  accountId?: string | null;
  kind: IncumbencyKind;
  /** Explicit reporting anchor for employees with multiple structural positions. */
  isPrimaryStructural?: boolean;
  reason: string | null;
}

export interface OrganizationAuthorityBinding extends EffectivePeriod {
  id: string;
  subjectKind: AuthoritySubjectKind;
  subjectKey: string;
  bindingType: AuthorityBindingType;
  targetPositionKey: string;
  vacancyPolicy: VacancyPolicy;
}

export interface OrganizationReportingOverride extends EffectivePeriod {
  id: string;
  employeeId: string;
  managerPositionKey: string | null;
  managerEmployeeId: string | null;
  reason: string;
}

export interface OrganizationSnapshot {
  changeSet: OrganizationChangeSet;
  nodes: OrganizationNode[];
  jobProfiles: OrganizationJobProfile[];
  positions: OrganizationPosition[];
  memberships: OrganizationMembership[];
  incumbencies: OrganizationIncumbency[];
  authorityBindings: OrganizationAuthorityBinding[];
  reportingOverrides: OrganizationReportingOverride[];
}

export interface AuthorityEligibilityContext {
  effectiveDate: string;
  workflowKey?: string | undefined;
  requiredCapability?: string | undefined;
}

export interface AuthorityEligibilityResult {
  eligible: boolean;
  reason:
    | "EMPLOYEE_NOT_ACTIVE"
    | "ACCOUNT_NOT_ACTIVE"
    | "CAPABILITY_MISSING"
    | null;
}

export interface AuthorityEligibilityValidator {
  validate(
    employeeId: string,
    context: AuthorityEligibilityContext,
  ): Promise<AuthorityEligibilityResult>;
  /** ORG-013: classifies the account behind an account-held position. */
  validateAccount?(
    accountId: string,
    context: AccountEligibilityContext,
  ): Promise<AccountEligibilityResult>;
}

/** ORG-013-2: the capability an account principal needs for a Leave step (migration 0023). */
export const LEAVE_GOVERNANCE_CAPABILITY = "leave.governance.approve";

/**
 * ORG-013-5 / LOAN-002: the capability an account principal needs for an employee-loan step
 * (migration 0178). Holding the seat never confers it: the account must also hold
 * `governance_loan_approver`.
 */
export const LOAN_GOVERNANCE_CAPABILITY = "loans.governance.approve";

export interface AccountEligibilityContext {
  effectiveDate: string;
  /** Null for an informational recipient (oversight), which needs no capability. */
  requiredCapability: string | null;
}

/**
 * ORG-013-1. `EMPLOYEE` routes the seat to the linked employee principal;
 * `ACCOUNT` is an eligible Foundation Board principal; `INELIGIBLE` follows the
 * vacancy policy; `INVALID` and `CONFLICT` fail closed.
 */
export type AccountEligibilityResult =
  | { kind: "EMPLOYEE"; employeeId: string }
  | { kind: "ACCOUNT" }
  | { kind: "INELIGIBLE"; reason: "ACCOUNT_NOT_ACTIVE" | "CAPABILITY_MISSING" }
  | { kind: "INVALID" }
  | { kind: "CONFLICT"; reason: "ACCOUNT_IDENTITY_MISSING" | "ACCOUNT_EMAIL_MISSING" | "ACCOUNT_PERSON_IS_EMPLOYEE" };

export interface AuthorityResolutionInput {
  requesterEmployeeId: string;
  effectiveDate?: string | undefined;
  workflowKey?: string | undefined;
  requiredCapability?: string | undefined;
  /**
   * ORG-013: capability an account principal must hold. Account-held
   * positions resolve only when the caller sets it; otherwise they keep
   * failing with INVALID_AUTHORITY_PRINCIPAL.
   */
  accountCapability?: string | undefined;
}

export interface OversightResolutionInput {
  /** Final line/governance approver; ignored when `approverPositionKey` is set. */
  approverEmployeeId: string | null;
  /** ORG-013-4: the snapshotted position of the final step, used for account approvers. */
  approverPositionKey?: string | null | undefined;
  /** ORG-013-4: an account-held seat may receive the oversight notification. */
  allowAccountRecipient?: boolean | undefined;
  effectiveDate?: string | undefined;
  workflowKey?: string | undefined;
  requiredCapability?: string | undefined;
}

export interface ResolvedAuthority {
  /** Null only for an ORG-013 account principal, which then carries `accountId`. */
  employeeId: string | null;
  accountId?: string | null | undefined;
  source: ResolvedAuthoritySource;
  /** All semantic sources represented by this concrete, deduplicated approver. */
  sources?: ResolvedAuthoritySource[] | undefined;
  path: string[];
  incumbentKind: IncumbencyKind | "OVERRIDE";
  positionKey: string | null;
}

export interface ResolvedLineAuthorities {
  effectiveDate: string;
  changeSetId: string;
  governanceApplied: boolean;
  authorities: ResolvedAuthority[];
  /**
   * ORG-004 (D-R6, 2026-11-24): kursi penyetuju unit ada dan terisi, tetapi yang duduk di sana
   * adalah pemohon sendiri, sehingga rungnya dibuang (APR-001 "No self-approval").
   *
   * Tanpa keterangan ini pemanggil hanya melihat rantai tanpa rung `UNIT_APPROVER` dan tidak dapat
   * membedakannya dari kursi yang memang belum dikonfigurasi — dua keadaan yang menuntut jawaban
   * berbeda: yang pertama sah dan diteruskan ke atasan langsung, yang kedua salah konfigurasi.
   */
  unitApproverIsRequester?: boolean | undefined;
  /**
   * ORG-016: an academic supervisor is bound for the requester, but the seat resolves to the
   * requester, so the rung is dropped exactly as a self unit approver is (APR-001).
   */
  academicSupervisorIsRequester?: boolean | undefined;
}

export interface LegacyAuthorityInput {
  directManagerEmployeeId: string | null;
  unitApproverEmployeeId: string | null;
}

export interface RolloutAuthorityInput extends AuthorityResolutionInput {
  /** ORG-004: hanya kunci yang dikenal; lihat `workflow-keys.ts`. */
  workflowKey: OrganizationWorkflowKey;
  legacy: LegacyAuthorityInput;
  authorityRequirement?: AuthorityRequirement | undefined;
  /** LOAN-002: required by `UNIT_AND_APPROVAL_SEATS`, ignored by every other requirement. */
  approvalSeats?: readonly ApprovalSeatTarget[] | undefined;
}

/**
 * ORG-004 (DRAFT D-R2, 2026-11-20): baris rollout mana yang benar-benar dipakai untuk satu
 * pemohon. Lingkup rollout memanjat dari node keanggotaan utama pemohon ke leluhur terdekat yang
 * punya baris, persis seperti `findNodeBinding` memanjat mencari binding. Tanpa catatan ini
 * diagnostik tidak dapat menyebut baris mana yang berlaku, dan operator kembali menebak.
 */
export interface OrganizationRolloutDecision {
  mode: OrganizationRolloutMode;
  /** Node pada baris yang cocok. `null` berarti baris global, atau tidak ada baris sama sekali. */
  matchedNodeKey: string | null;
  /** Node keanggotaan utama pemohon; `null` bila pemohon belum punya keanggotaan efektif. */
  requesterNodeKey: string | null;
  /** Id baris `organization_rollout_settings` yang dipakai; `null` bila tidak ada. */
  settingId: string | null;
}

export interface StructuralResolutionDiagnostic {
  matches: boolean;
  mismatchReasons: string[];
  structural?: ResolvedLineAuthorities | undefined;
  error?: { code: string; message: string } | undefined;
}

export interface RolloutAuthorityResult {
  mode: OrganizationRolloutMode;
  authoritativeSource: "LEGACY" | "STRUCTURE";
  authorities: ResolvedAuthority[];
  structure?: ResolvedLineAuthorities | undefined;
  shadow?: StructuralResolutionDiagnostic | undefined;
  /** ORG-004 (DRAFT D-R2): baris rollout yang menentukan `mode`, untuk diagnostik. */
  rolloutScope?: Omit<OrganizationRolloutDecision, "mode"> | undefined;
  /**
   * ORG-004 (D-R6): penyetuju unit yang **sumber otoritatifnya** sebut adalah pemohon sendiri,
   * sehingga rungnya dibuang. Dibaca dari kolom lama pada `LEGACY`/`SHADOW` dan dari bagan pada
   * `STRUCTURE`, supaya pemanggil melihat satu keterangan yang sama di kedua mode.
   */
  unitApproverIsRequester?: boolean | undefined;
}

export interface OrganizationValidationIssue {
  code: string;
  message: string;
  entityType?: string | undefined;
  entityId?: string | undefined;
}

export interface OrganizationValidationReport {
  valid: boolean;
  issues: OrganizationValidationIssue[];
  checkedAt?: string | undefined;
}

export interface OrganizationImpactPreview {
  directManagerChanges: Array<{
    employeeId: string;
    beforeEmployeeId: string | null;
    afterEmployeeId: string | null;
  }>;
  unitApproverChanges: Array<{
    nodeKey: string;
    beforeEmployeeId: string | null;
    afterEmployeeId: string | null;
  }>;
  affectedAuthorityPaths: string[];
  vacantPositionKeys: string[];
  unresolvedEmployeeIds: string[];
  visualOnly: boolean;
  routingImpact: boolean;
  /** ORG-011: a seat classification changed. Decides compensation, never routing, so it is
   * reported apart from routingImpact and still prevents visualOnly. */
  compensationImpact: boolean;
}

export type OrganizationResolutionErrorCode =
  | "INVALID_EFFECTIVE_DATE"
  | "PRIMARY_STRUCTURAL_POSITION_NOT_CONFIGURED"
  | "INVALID_AUTHORITY_PRINCIPAL"
  | "STRUCTURE_NOT_CONFIGURED"
  | "MEMBERSHIP_NOT_CONFIGURED"
  | "AMBIGUOUS_MEMBERSHIP"
  | "POSITION_NOT_CONFIGURED"
  | "AUTHORITY_NOT_CONFIGURED"
  | "AUTHORITY_VACANT"
  | "ACTING_AUTHORITY_REQUIRED"
  | "AUTHORITY_INELIGIBLE"
  | "AUTHORITY_SELF_RESOLUTION"
  | "AUTHORITY_CYCLE"
  | "AUTHORITY_TRAVERSAL_LIMIT";

export class OrganizationResolutionError extends Error {
  constructor(
    public readonly code: OrganizationResolutionErrorCode,
    message: string,
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "OrganizationResolutionError";
  }
}

export class OrganizationDraftError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    /** Item identifiers the caller turns into an operator sentence; never employee-sensitive data. */
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "OrganizationDraftError";
  }
}

/**
 * ORG-008-3a: a published change set that the draft cannot contain, because it was published after
 * the draft cloned its base and takes effect no later than the draft does. Publishing the draft would
 * replace that content with the older snapshot it was built from.
 */
export interface OrganizationStaleBaseConflict {
  changeSetId: string;
  name: string;
  effectiveOn: string;
  publishedAt: string;
}
