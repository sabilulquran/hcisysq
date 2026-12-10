import { AdminApiError } from "@/lib/adminEmployees";
import type {
  AnnualLeavePeriodKey,
  AnnualLeaveQuotaScheme,
} from "@/lib/employeeLeave";

export type LeaveEntitlementGroup = "education" | "non_education";

export interface LeavePolicySummary {
  key: string;
  name: string;
  requestMode: "individual" | "organization_event" | "dispensation";
  lineHandling: "approval" | "notify" | "none";
  hcHandling: "notify" | "validate" | "approve" | "none";
  entitlementGroup: LeaveEntitlementGroup | "all";
  minimumNoticeDays: number | null;
  evidenceRequirement: "none" | "required" | "required_deferred_allowed" | "conditional";
  emergencyNoticeAllowed: boolean;
  annualEntitlementDays?: number;
  eligibilityMonths?: number;
  /**
   * LEAVE-003 R2: no `periodLimitDays` here. The limit depends on the leave date, so it comes from
   * `annualQuota` on the same response.
   */
  carryForwardEnabled?: boolean;
  notes: string[];
}

export interface LeaveUnitConfiguration {
  id: string;
  name: string;
  activeEmployeeCount: number;
  approverEmployeeId: string | null;
  approverName: string | null;
  /**
   * ORG-004 D-R11: alur yang masih membaca penyetuju unit lama untuk pegawai di unit ini. Kosong
   * dengan `approverSuperseded` berarti penyetuju datang dari bagan dan kolom ini tidak dapat diubah.
   */
  approverReadBy?: string[];
  approverSuperseded?: boolean;
}

export interface LeaveEmployeeConfiguration {
  id: string;
  fullName: string;
  employeeNumber: string;
  status: "active" | "inactive" | "resigned";
  unitId: string | null;
  unitName: string | null;
  positionName: string | null;
  directManagerEmployeeId: string | null;
  directManagerName: string | null;
  leaveEntitlementGroup: LeaveEntitlementGroup | null;
  /**
   * ORG-004 D-R6: sumber yang benar-benar dibaca runtime untuk orang ini **pada Cuti Tahunan**.
   * `STRUCTURE` berarti penyetujunya datang dari bagan, sehingga kolom atasan di baris ini tidak
   * dibaca alur itu. Mode rollout disimpan per kunci workflow, jadi alur lain (cuti terencana,
   * lembur, perjalanan dinas) dapat tetap `LEGACY` pada orang yang sama dan masih membacanya.
   */
  approvalSource?: "LEGACY" | "SHADOW" | "STRUCTURE";
  /** ORG-004 D-R11: alur yang masih membaca kolom atasan lama orang ini. */
  legacyManagerReadBy?: string[];
}

/**
 * LEAVE-003 R2: the Cuti Tahunan quota rule as the API reports it, so the screen states what
 * submission actually enforces instead of a figure written into the page.
 */
export interface AnnualQuotaConfiguration {
  entitlementDays: number;
  quarterLimitDays: number;
  semesterLimitDays: number;
  /** The day the semester rule starts applying, by leave date; null while it never does. */
  semesterEffectiveFrom: string | null;
  /** The rule in force today. */
  scheme: "QUARTER" | "SEMESTER";
  periodLimitDays: number;
  /** LEAVE-012: the first day of the version in force today. */
  currentEffectiveFrom?: string;
  /** LEAVE-012: `TABLE` once the versions are stored; `ENVIRONMENT` while the table is empty. */
  source?: "TABLE" | "ENVIRONMENT";
  /** LEAVE-012: every stored version, oldest first. */
  rules?: AnnualQuotaRuleVersion[];
}

/** LEAVE-012: one version of the Cuti Tahunan term rule. */
export interface AnnualQuotaRuleVersion {
  effectiveFrom: string;
  scheme: "QUARTER" | "SEMESTER";
  periodLimitDays: number;
  note: string;
  createdAt: string;
  /** Only a version that has not started yet may be removed. */
  removable: boolean;
}

export interface NewAnnualQuotaRule {
  effectiveFrom: string;
  scheme: "QUARTER" | "SEMESTER";
  periodLimitDays: number;
  note: string;
}

/** The annual right every version keeps (LEAVE-003). */
export const ANNUAL_LEAVE_ENTITLEMENT_DAYS = 12;

export function annualQuotaTermsPerYear(scheme: "QUARTER" | "SEMESTER"): number {
  return scheme === "SEMESTER" ? 2 : 4;
}

/** The days of one term: the terms of a year always hold the 12-day annual right (DRAFT Q-6). */
export function annualQuotaDaysPerTerm(scheme: "QUARTER" | "SEMESTER"): number {
  return ANNUAL_LEAVE_ENTITLEMENT_DAYS / annualQuotaTermsPerYear(scheme);
}

/** "6 hari kerja per semester (Januari-Juni, Juli-Desember)". */
export function describeAnnualQuotaRule(rule: Pick<AnnualQuotaRuleVersion, "scheme" | "periodLimitDays">): string {
  return rule.scheme === "SEMESTER"
    ? `${rule.periodLimitDays} hari kerja per semester (Januari-Juni, Juli-Desember)`
    : `${rule.periodLimitDays} hari kerja per tiga bulan (Januari-Maret, April-Juni, Juli-September, Oktober-Desember)`;
}

/**
 * The dates a new version may start on: the next `count` 1 January and 1 July strictly after
 * `today` (DRAFT Q-2, Q-3), skipping those a version already starts on.
 */
export function nextAnnualQuotaStartDates(
  today: string,
  taken: readonly string[] = [],
  count = 4,
): string[] {
  const dates: string[] = [];
  let year = Number(today.slice(0, 4));
  while (dates.length < count) {
    for (const monthDay of ["01-01", "07-01"]) {
      const candidate = `${year}-${monthDay}`;
      if (candidate > today && !taken.includes(candidate) && dates.length < count) dates.push(candidate);
    }
    year += 1;
  }
  return dates;
}

export interface LeaveConfigurationResponse {
  policies: LeavePolicySummary[];
  annualQuota?: AnnualQuotaConfiguration;
  units: LeaveUnitConfiguration[];
  employees: LeaveEmployeeConfiguration[];
  summary: {
    activeUnits: number;
    unitApproverConfigured: number;
    activeEmployees: number;
    directManagerConfigured: number;
    /** Bagian dari `directManagerConfigured` yang terpenuhi bagan, bukan kolom atasan lama. */
    structureRouted?: number;
    entitlementGroupConfigured: number;
  };
}

export interface LeaveApprovalPreviewResponse {
  employee: LeaveEmployeeConfiguration & {
    startedOn: string | null;
    unitApproverEmployeeId: string | null;
    unitApproverName: string | null;
  };
  referenceDate: string;
  approvalChain: Array<{
    employeeId: string;
    sources: Array<"DIRECT_MANAGER" | "ACADEMIC_SUPERVISOR" | "UNIT_APPROVER">;
  }>;
  annualLeave: null | {
    annualEntitlementDays: number;
    eligibilityMonths: number;
    eligibleFrom: string;
    eligible: boolean;
    referenceDate: string;
    year: number;
    availableNowDays: number;
    /** LEAVE-003 R2: this endpoint reads the same year view, so it also reports semesters. */
    quotaScheme: AnnualLeaveQuotaScheme;
    semesterEffectiveFrom: string | null;
    currentPeriodKey: AnnualLeavePeriodKey;
    currentPeriodLimitDays: number;
    eligiblePeriodAllocationDaysInYear: number;
    carryForwardEnabled: false;
    periods: Array<{
      key: AnnualLeavePeriodKey;
      label: string;
      allocationDays: number;
      usedDays: number;
      remainingDays: number;
      usableFrom: string | null;
      status: "not_eligible" | "upcoming" | "current" | "closed";
    }>;
  };
  warnings: Array<{ code: string; message: string }>;
}

async function readJson<T>(response: Response): Promise<T> {
  if (response.ok) return (await response.json()) as T;

  const body = (await response.json().catch(() => null)) as
    | { code?: string; message?: string }
    | null;
  throw new AdminApiError(
    response.status,
    body?.code ?? "REQUEST_FAILED",
    body?.message ?? "Permintaan tidak dapat diproses.",
  );
}

export async function getLeaveConfiguration(): Promise<LeaveConfigurationResponse> {
  const response = await fetch("/api/admin/leave/configuration", {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  return readJson(response);
}

export async function updateUnitLeaveApprover(
  unitId: string,
  employeeId: string | null,
): Promise<{ unitId: string; approverEmployeeId: string | null }> {
  const response = await fetch(`/api/admin/leave/units/${unitId}/approver`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ employeeId }),
  });
  return readJson(response);
}

export async function updateLeaveEntitlementGroup(
  employeeId: string,
  group: LeaveEntitlementGroup | null,
): Promise<{ employeeId: string; leaveEntitlementGroup: LeaveEntitlementGroup | null }> {
  const response = await fetch(
    `/api/admin/leave/employees/${employeeId}/entitlement-group`,
    {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ group }),
    },
  );
  return readJson(response);
}

export async function getLeaveApprovalPreview(
  employeeId: string,
  date?: string,
): Promise<LeaveApprovalPreviewResponse> {
  const params = new URLSearchParams();
  if (date) params.set("date", date);
  const suffix = params.size ? `?${params.toString()}` : "";
  const response = await fetch(`/api/admin/leave/employees/${employeeId}/preview${suffix}`, {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  return readJson(response);
}

/** LEAVE-012: add a version of the Cuti Tahunan term rule. */
export async function addAnnualQuotaRule(input: NewAnnualQuotaRule): Promise<NewAnnualQuotaRule> {
  const response = await fetch("/api/admin/leave/annual-quota-rules", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(input),
  });
  return readJson(response);
}

/** LEAVE-012: remove a version that has not started yet. */
export async function removeAnnualQuotaRule(effectiveFrom: string): Promise<void> {
  const response = await fetch(`/api/admin/leave/annual-quota-rules/${effectiveFrom}`, {
    method: "DELETE",
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  if (response.status === 204) return;
  await readJson(response);
}
