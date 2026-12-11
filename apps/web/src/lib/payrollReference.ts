// PAY-003 reference data: the versioned statutory policy, compensation
// profiles and the loan register.
//
// Every write opens a new effective-dated row rather than editing one, which is
// the server's rule; this module only carries the request and the refusal back.

import { PayrollApiError } from "@/lib/payroll";

export interface PayrollPolicyVersion {
  id: string;
  policyKey: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  payload: Record<string, unknown>;
  source: string;
  note: string | null;
  createdAt: string;
}

export interface PayrollEmployment {
  employmentId: string;
  employeeId: string;
  employeeNumber: string;
  fullName: string;
  startedOn: string;
  endedOn: string | null;
  profileCount: number;
}

export interface PayrollCompensationProfile {
  id: string;
  employmentId: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  education: string | null;
  workPattern: string | null;
  teachingHoursPerWeek: string | null;
  spouseCount: number;
  childCount: number;
  registeredDependants: number;
  specialQualificationTarget: string | null;
  annualPerformanceRate: string | null;
  monthlyPerformanceRate: string | null;
  /** PAY-003 section 5.6: honorarium per approved Pj. Media content, whole rupiah. */
  pjMediaRatePerContent: string | null;
  bpjsSegment: string;
  /** PAY-006: BPJS Ketenagakerjaan participant from this date; null is not a participant. */
  bpjsTkActiveFrom?: string | null;
  /** PAY-006: false leaves Jaminan Pensiun out (past pension age, or not enrolled). */
  bpjsTkPensionActive?: boolean;
  ptkpStatus: string | null;
  /** PAY-003 section 5.3: kept out of the PPh21 report while this profile applies. */
  pph21ReportExcluded: boolean;
  pph21ReportExclusionReason: string | null;
  bankName: string | null;
  bankAccountNumber: string | null;
  bankAccountName: string | null;
}

export interface PayrollLoan {
  id: string;
  employeeId: string;
  employeeNumber: string;
  fullName: string;
  grantedOn: string;
  principal: string;
  instalment: string | null;
  note: string | null;
  closedAt: string | null;
  deducted: string;
  outstanding: string;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: "include",
    ...init,
    ...(init?.body === undefined ? {} : { headers: { "Content-Type": "application/json", ...init.headers } }),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { message?: string; code?: string } | null;
    throw new PayrollApiError(
      payload?.message ?? "Permintaan payroll gagal diproses.",
      payload?.code ?? "PAYROLL_REQUEST_FAILED",
    );
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export function listPayrollPolicies(policyKey?: string) {
  const query = policyKey ? `?policyKey=${encodeURIComponent(policyKey)}` : "";
  return request<{ policies: PayrollPolicyVersion[] }>(`/api/payroll/policies${query}`);
}

export function openPayrollPolicyVersion(body: {
  policyKey: string;
  effectiveFrom: string;
  payload: Record<string, unknown>;
  source: string;
  note?: string;
  backdateReason?: string;
}) {
  return request<{ policy: PayrollPolicyVersion }>("/api/payroll/policies", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

/** ENG-LIST-001: a picker over employees searches, it never lists everyone. */
export function searchPayrollEmployments(
  query: { q?: string; employmentId?: string; page?: number; pageSize?: number } = {},
) {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  // PAY-005: the readiness screen links to one employment's profiles.
  if (query.employmentId) params.set("employmentId", query.employmentId);
  params.set("page", String(query.page ?? 1));
  params.set("pageSize", String(query.pageSize ?? 25));
  return request<{
    employments: PayrollEmployment[];
    total: number;
    page: number;
    pageSize: number;
  }>(`/api/payroll/employments?${params.toString()}`);
}

export function listCompensationProfiles(employmentId: string) {
  return request<{ profiles: PayrollCompensationProfile[] }>(
    `/api/payroll/employments/${encodeURIComponent(employmentId)}/compensation-profiles`,
  );
}

export function openCompensationProfile(employmentId: string, body: Record<string, unknown>) {
  return request<{ profile: PayrollCompensationProfile }>(
    `/api/payroll/employments/${encodeURIComponent(employmentId)}/compensation-profiles`,
    { method: "POST", body: JSON.stringify(body) },
  );
}

export function listPayrollLoans(query: { employeeId?: string; page?: number; pageSize?: number } = {}) {
  const params = new URLSearchParams();
  if (query.employeeId) params.set("employeeId", query.employeeId);
  params.set("page", String(query.page ?? 1));
  params.set("pageSize", String(query.pageSize ?? 25));
  return request<{ loans: PayrollLoan[]; total: number; page: number; pageSize: number }>(
    `/api/payroll/loans?${params.toString()}`,
  );
}

export function createPayrollLoan(body: {
  employeeId: string;
  grantedOn: string;
  principal: number;
  instalment?: number | null;
  note?: string;
}) {
  return request<{ loan: PayrollLoan }>("/api/payroll/loans", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

const POLICY_LABELS: Record<string, string> = {
  BPJS_KESEHATAN: "BPJS Kesehatan",
  BPJS_KETENAGAKERJAAN: "BPJS Ketenagakerjaan",
  PPH21_TER: "PPh21 TER",
  PPH21_ANNUAL: "PPh21 tahunan (Pasal 17)",
  PPH21_SETTINGS: "PPh21: ditanggung yayasan, premi BPJS & pegawai tidak tetap",
  PAYSLIP_LAYOUT: "Tata letak slip (blok Ditanggung yayasan)",
  OVERTIME: "Lembur",
  EARLY_SERVICE: "Masa kerja awal",
  MKG_SCALE: "Skala masa kerja golongan",
  EDUCATION_ALLOWANCE: "Tunjangan pendidikan",
  FUNCTIONAL_ALLOWANCE: "Tunjangan fungsional",
  STRUCTURAL_ALLOWANCE: "Tunjangan struktural",
  UNIT_MULTIPLIER: "Pengali unit",
  WORK_PATTERN: "Pola kerja",
  TRANSPORT_PKWT: "Transport PKWT",
  PJ_MEDIA: "Pj. Media",
  CHILD_EDUCATION: "Pendidikan anak",
  VARIANCE_THRESHOLD: "Ambang perlu ditinjau",
  PERFORMANCE_PERCENT: "Predikat kinerja ke persentase",
  THR: "THR (Tunjangan Hari Raya)",
};

/** The policy key as an operator reads it; an unknown key is shown as it is. */
export function policyLabel(policyKey: string): string {
  return POLICY_LABELS[policyKey] ?? policyKey;
}

/**
 * PAY-006: the BPJS Ketenagakerjaan part of a new profile. "carry" sends nothing, so the server
 * carries the participation in force; "join" needs a date; "stop" clears it on purpose.
 */
export type BpjsTkChoice = "carry" | "join" | "stop";
export type BpjsTkPensionChoice = "carry" | "on" | "off";

export function bpjsTkProfileFields(
  choice: BpjsTkChoice,
  activeFrom: string,
  pension: BpjsTkPensionChoice,
): { ok: true; fields: Record<string, unknown> } | { ok: false; message: string } {
  const fields: Record<string, unknown> = {};
  if (choice === "join") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(activeFrom)) {
      return { ok: false, message: "Isi tanggal mulai kepesertaan BPJS Ketenagakerjaan." };
    }
    fields.bpjsTkActiveFrom = activeFrom;
  } else if (choice === "stop") {
    fields.bpjsTkActiveFrom = null;
  }
  if (pension !== "carry") fields.bpjsTkPensionActive = pension === "on";
  return { ok: true, fields };
}

/**
 * The PPh21 reporting choice on a new profile. "carry" sends nothing, so the
 * server carries the current profile's choice and reason forward.
 */
export type Pph21ReportingChoice = "carry" | "reported" | "excluded";

/**
 * The PPh21 part of a new profile's request body. Left untouched it says
 * nothing, so nothing is cleared; the server requires the reason, this only
 * avoids sending an exclusion that is bound to be refused.
 */
export function pph21ProfileFields(
  choice: Pph21ReportingChoice,
  reason: string,
): { ok: true; fields: Record<string, unknown> } | { ok: false; message: string } {
  if (choice === "carry") return { ok: true, fields: {} };
  if (choice === "reported") return { ok: true, fields: { pph21ReportExcluded: false } };
  const trimmed = reason.trim();
  if (trimmed.length === 0) {
    return { ok: false, message: "Pengecualian dari laporan PPh21 membutuhkan alasan." };
  }
  return { ok: true, fields: { pph21ReportExcluded: true, pph21ReportExclusionReason: trimmed } };
}

export const BPJS_SEGMENTS = ["PPU_YAYASAN", "PBI", "MANDIRI", "BELUM_TERDAFTAR"] as const;
export const EDUCATION_LEVELS = ["SD", "SMP", "SLTA", "D1_D2", "D3_D4", "S1", "S2_S3"] as const;
export const WORK_PATTERNS = ["FULL", "HALF_DAY", "HALF_DAY_II"] as const;
