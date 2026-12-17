export type PayslipSourceFormat = "generic" | "tetap" | "honorer";
/**
 * "employer" is the block "Ditanggung yayasan" of a PAY-003 slip (PAY-003 §7.6):
 * what the yayasan pays on the employee's behalf, outside the pay itself.
 */
export type PayslipLineSection = "identity" | "income" | "deduction" | "summary" | "employer" | "other";
export type PayslipRowResolutionStatus = "pending" | "drafted" | "excluded";

export interface PayslipSummary {
  id: string;
  period: string;
  /** PAY-003-THR T13: a salary slip or a THR slip; absent from an older API build. */
  kind?: "REGULAR" | "THR";
  sourceFormat: PayslipSourceFormat;
  employmentStatus: string | null;
  publishedAt: string;
}

export interface PayslipLine {
  label: string;
  value: string;
  section?: PayslipLineSection;
}

export interface PayslipDetail extends PayslipSummary {
  lines: PayslipLine[];
  signer: {
    title: "Kepala Human Capital Management" | "Direktur";
    name: string | null;
  };
}

export interface PayslipImportBatch {
  id: string;
  sourceFilename: string;
  sourceFormat: PayslipSourceFormat;
  status: "previewed" | "committed" | "published";
  rowCount: number;
  validCount: number;
  errorCount: number;
  draftedCount: number;
  pendingValidCount: number;
  unresolvedCount: number;
  excludedCount: number;
  createdAt: string;
  committedAt: string | null;
  publishedAt: string | null;
}

export interface PayslipImportRow {
  rowNumber: number;
  employeeNumber: string;
  period: string | null;
  lines: PayslipLine[] | null;
  errors: string[];
  resolutionStatus: PayslipRowResolutionStatus;
  draftPayslipId: string | null;
  excludedAt: string | null;
}

export interface PayslipPagination {
  page: number;
  pageSize: number;
  total: number;
  pageCount: number;
}

/** Batch counters plus one page of rows; errorSummary covers every pending row (ENG-LIST-001). */
export interface PayslipImportDetail extends PayslipImportBatch {
  rows: PayslipImportRow[];
  pagination: PayslipPagination;
  errorSummary: Array<{ message: string; count: number }>;
}

export type PayslipImportRowFilter = "all" | "errors";

function pageParams(query: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  return params.size ? `?${params.toString()}` : "";
}

export class PayslipApiError extends Error {}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: "include", ...init });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new PayslipApiError(payload?.message ?? "Permintaan slip gaji gagal diproses.");
  }
  return (await response.json()) as T;
}

/** One year of own published slips plus the years that have any, newest first (ENG-LIST-001). */
export interface MyPayslipYear {
  items: PayslipSummary[];
  year: number | null;
  years: Array<{ year: number; count: number }>;
}

export function getMyPayslips(year?: number) {
  return request<MyPayslipYear>(`/api/payslips${year ? `?year=${year}` : ""}`);
}

export function getMyPayslip(id: string) {
  return request<PayslipDetail>(`/api/payslips/${encodeURIComponent(id)}`);
}

export function listPayslipImports(query: { page?: number; pageSize?: number } = {}) {
  return request<{ items: PayslipImportBatch[]; pagination: PayslipPagination }>(
    `/api/admin/payslip-imports${pageParams(query)}`,
  );
}

export function getPayslipImport(
  batchId: string,
  query: { page?: number; pageSize?: number; filter?: PayslipImportRowFilter } = {},
) {
  return request<PayslipImportDetail>(
    `/api/admin/payslip-imports/${encodeURIComponent(batchId)}${pageParams(query)}`,
  );
}

export function previewPayslipImport(file: File, fallbackPeriod?: string) {
  const headers: Record<string, string> = {
    "Content-Type": "text/csv",
    "X-File-Name": encodeURIComponent(file.name),
  };
  if (fallbackPeriod) headers["X-Payslip-Period"] = fallbackPeriod;
  return request<{
    batchId: string;
    sourceFormat: PayslipSourceFormat;
    status: string;
    rowCount: number;
    validCount: number;
    errorCount: number;
  }>("/api/admin/payslip-imports/preview", {
    method: "POST",
    headers,
    body: file,
  });
}

export function correctPayslipImportRow(
  batchId: string,
  rowNumber: number,
  input: { employeeNumber: string; period: string },
) {
  return request<PayslipImportRow>(
    `/api/admin/payslip-imports/${encodeURIComponent(batchId)}/rows/${rowNumber}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
}

export function excludePayslipImportRow(batchId: string, rowNumber: number) {
  return request<PayslipImportRow>(
    `/api/admin/payslip-imports/${encodeURIComponent(batchId)}/rows/${rowNumber}`,
    { method: "DELETE" },
  );
}

export function bulkCorrectPayslipImportRows(
  batchId: string,
  rows: Array<{ rowNumber: number; employeeNumber: string; period: string }>,
) {
  return request<{ updatedCount: number; rows: PayslipImportRow[] }>(
    `/api/admin/payslip-imports/${encodeURIComponent(batchId)}/rows`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rows }),
    },
  );
}

export function bulkExcludePayslipImportRows(batchId: string, rowNumbers: number[]) {
  return request<{ excludedCount: number }>(
    `/api/admin/payslip-imports/${encodeURIComponent(batchId)}/rows/exclude`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rowNumbers }),
    },
  );
}

export function commitPayslipImport(batchId: string) {
  return request<{
    batchId: string;
    status: string;
    draftedNow: number;
    draftedCount: number;
    pendingValidCount: number;
    unresolvedCount: number;
    excludedCount: number;
  }>(`/api/admin/payslip-imports/${batchId}/commit`, { method: "POST" });
}

export function publishPayslipImport(batchId: string) {
  return request<{ batchId: string; status: string }>(`/api/admin/payslip-imports/${batchId}/publish`, { method: "POST" });
}
