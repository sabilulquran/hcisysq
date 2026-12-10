// PAY-005 client: whether every employee a monthly period will pay has the data the
// PAY-003 calculation reads. The server decides every finding, its severity and whether
// the period may be opened; the screen only shows the answer and where to fix it.

import { canAccessAdminPath, hasPermission } from "@/lib/authorization";
import { PayrollApiError } from "@/lib/payroll";
import type { AuthSession } from "@/types/hcis";

export type ReadinessSeverity = "BLOCKING" | "WARNING";
export type ReadinessStatus = "BLOCKING" | "WARNING" | "READY";
export type ReadinessFixTarget = "PROFILE" | "EMPLOYMENT" | "PLACEMENT" | "TAX_IDENTITY" | "POLICY" | "PERIOD_INPUT";

export interface ReadinessFinding {
  code: string;
  severity: ReadinessSeverity;
  message: string;
  fix: ReadinessFixTarget;
}

export interface ReadinessRow {
  employmentId: string | null;
  employeeId: string;
  employeeNumber: string;
  fullName: string;
  unitId: string | null;
  unitName: string | null;
  termCategory: string | null;
  inPayroll: boolean;
  status: ReadinessStatus;
  findings: ReadinessFinding[];
}

export interface ReadinessUnitSummary {
  unitId: string | null;
  unitName: string | null;
  employeeCount: number;
  ready: number;
  blocking: number;
  warningOnly: number;
}

export interface ReadinessReport {
  period: { periodStart: string; periodEnd: string; payDate: string };
  canOpen: boolean;
  periodFindings: ReadinessFinding[];
  summary: {
    employeeCount: number;
    inPayrollCount: number;
    ready: number;
    blocking: number;
    warningOnly: number;
    blockingFindings: number;
    warningFindings: number;
    byCode: Record<string, number>;
  };
  units: ReadinessUnitSummary[];
  rows: ReadinessRow[];
}

export interface ReadinessScope {
  periodId: string | null;
  periodState: string | null;
  periodMonth: string;
  legalEntityKey: string | null;
  periodStart: string;
  periodEnd: string;
  payDate: string;
}

/** Same set the API accepts (routes.ts READINESS_READER_PERMISSIONS). */
export const READINESS_READER_PERMISSIONS = [
  "payroll.periods.manage",
  "payroll.profiles.manage",
  "payroll.calculate",
  "payroll.inputs.manage",
] as const;

export type ReadinessTarget = { periodId: string } | { month: string };

function query(target: ReadinessTarget, format?: "csv"): string {
  const params = new URLSearchParams();
  if ("periodId" in target) params.set("periodId", target.periodId);
  else params.set("month", target.month);
  if (format) params.set("format", format);
  return params.toString();
}

export async function getPayrollReadiness(target: ReadinessTarget) {
  const response = await fetch(`/api/payroll/readiness?${query(target)}`, { credentials: "include" });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { message?: string; code?: string } | null;
    throw new PayrollApiError(
      payload?.message ?? "Pemeriksaan kesiapan data gagal dimuat.",
      payload?.code ?? "PAYROLL_REQUEST_FAILED",
    );
  }
  return (await response.json()) as { scope: ReadinessScope; report: ReadinessReport };
}

/** The CSV the server builds; every download is recorded in the payroll audit. */
export function payrollReadinessCsvUrl(target: ReadinessTarget): string {
  return `/api/payroll/readiness?${query(target, "csv")}`;
}

export const FIX_TARGET_LABELS: Record<ReadinessFixTarget, string> = {
  PROFILE: "Profil kompensasi",
  EMPLOYMENT: "Kepegawaian & kontrak",
  PLACEMENT: "Penempatan",
  TAX_IDENTITY: "NIK/NPWP",
  POLICY: "Kebijakan payroll",
  PERIOD_INPUT: "Input periode",
};

export const STATUS_LABELS: Record<ReadinessStatus, string> = {
  BLOCKING: "Menghalangi",
  WARNING: "Peringatan",
  READY: "Siap",
};

/**
 * Where a finding is fixed. Null when there is no page for it yet (a period input
 * before the period exists, or a person without an employment record).
 */
export function fixHref(
  fix: ReadinessFixTarget,
  row: Pick<ReadinessRow, "employeeId" | "employmentId"> | null,
  periodId: string | null,
): string | null {
  switch (fix) {
    case "PROFILE":
      return row?.employmentId
        ? `/admin/payroll/reference?tab=profiles&employment=${encodeURIComponent(row.employmentId)}`
        : null;
    case "EMPLOYMENT":
      return row ? `/admin/employees/${encodeURIComponent(row.employeeId)}?tab=kepegawaian` : null;
    case "PLACEMENT":
      return row ? `/admin/employees/${encodeURIComponent(row.employeeId)}?tab=penempatan` : null;
    case "TAX_IDENTITY":
      return "/admin/payroll/pph21-annual";
    case "POLICY":
      return "/admin/payroll/reference?tab=policies";
    case "PERIOD_INPUT":
      return periodId ? `/admin/payroll/${encodeURIComponent(periodId)}` : null;
  }
}

/**
 * What writes each fix, beyond opening its page: the reference page opens for the
 * loan register too, and the PPh21 page for readers who cannot record a NIK.
 */
const FIX_WRITE_PERMISSIONS: Record<ReadinessFixTarget, readonly string[]> = {
  PROFILE: ["payroll.profiles.manage"],
  EMPLOYMENT: ["employment.manage"],
  PLACEMENT: ["employment.manage"],
  TAX_IDENTITY: ["payroll.profiles.manage"],
  POLICY: ["payroll.policies.manage"],
  PERIOD_INPUT: ["payroll.inputs.manage"],
};

/** Whether to offer the fix link at all: a link the account cannot act on only leads to a refusal. */
export function canFollowFix(session: AuthSession | null, fix: ReadinessFixTarget, href: string | null): href is string {
  if (href === null) return false;
  if (!canAccessAdminPath(session, href.split("?")[0]!)) return false;
  return FIX_WRITE_PERMISSIONS[fix].some((permission) => hasPermission(session, permission));
}

/** The month a fresh visit checks: the current one, as YYYY-MM. */
export function currentMonth(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}
