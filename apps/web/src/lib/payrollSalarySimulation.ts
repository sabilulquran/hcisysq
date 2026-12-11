// PAY-007 client: what a salary-scale change or a percentage raise would cost, per unit and per
// employee. The server runs the payroll engine on both and stores nothing; this module only sends
// the scenario and reads the answer (AGENTS.md section 4).

import { PayrollApiError } from "@/lib/payroll";

export const EDUCATION_LEVELS = ["SD", "SMP", "SLTA", "D1_D2", "D3_D4", "S1", "S2_S3"] as const;
export type EducationLevel = (typeof EDUCATION_LEVELS)[number];

export const EDUCATION_LABELS: Record<EducationLevel, string> = {
  SD: "SD", SMP: "SMP", SLTA: "SLTA", D1_D2: "D1/D2", D3_D4: "D3/D4", S1: "S1", S2_S3: "S2/S3",
};

/** Same set the API accepts (routes.ts PER_PERSON_READER_PERMISSIONS). */
export const SIMULATION_READER_PERMISSIONS = [
  "payroll.results.read.organization",
  "payroll.calculate",
  "payroll.inputs.manage",
] as const;

export type SalarySimulationScenario =
  | { kind: "PERCENT"; percent: number; educations?: EducationLevel[] }
  | { kind: "SCALE"; scale: Partial<Record<EducationLevel, number[]>> };

export interface SimulationFigures {
  basic: number;
  gross: number;
  deductions: number;
  payable: number;
  employerCost: number;
  totalCost: number;
}

export interface SimulationTotals {
  employeeCount: number;
  affectedCount: number;
  current: SimulationFigures;
  simulated: SimulationFigures;
  difference: SimulationFigures;
  totalCostChange: number | null;
}

export interface SimulationUnit extends SimulationTotals {
  unitId: string | null;
  unitName: string | null;
}

export interface SimulationRow {
  employmentId: string;
  employeeId: string;
  employeeNumber: string;
  fullName: string;
  unitId: string | null;
  unitName: string | null;
  category: "PERMANENT" | "PROBATION" | "SALARIED_CONTRACT" | "HONORARIUM";
  education: EducationLevel | null;
  mkg: number;
  current: SimulationFigures;
  simulated: SimulationFigures;
  difference: SimulationFigures;
  notes: string[];
}

export interface SimulationExcluded {
  employmentId: string;
  employeeNumber: string;
  fullName: string;
  unitName: string | null;
  reason: "NOT_IN_PAYROLL" | "PAID_FROM_INPUTS" | "BLOCKED";
  blockedIn: "CURRENT" | "SIMULATED" | "BOTH" | null;
  codes: string[];
}

export interface SalarySimulationResponse {
  scope: { periodId: string | null; periodMonth: string; periodStart: string; periodEnd: string; payDate: string };
  report: {
    period: { periodStart: string; periodEnd: string; payDate: string };
    scenario: SalarySimulationScenario;
    totals: SimulationTotals;
    units: SimulationUnit[];
    rows: SimulationRow[];
    excluded: SimulationExcluded[];
  };
  rowsPage: { page: number; pageSize: number; total: number };
}

export interface SimulationRequest {
  month: string;
  scenario: SalarySimulationScenario;
  page?: number;
  pageSize?: number;
  /** A unit id, or "none" for employees without a unit. */
  unitId?: string;
}

async function failure(response: Response, fallback: string): Promise<never> {
  const payload = (await response.json().catch(() => null)) as { message?: string; code?: string } | null;
  throw new PayrollApiError(payload?.message ?? fallback, payload?.code ?? "PAYROLL_REQUEST_FAILED");
}

export async function runSalarySimulation(request: SimulationRequest): Promise<SalarySimulationResponse> {
  const response = await fetch("/api/payroll/salary-simulation", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(request),
  });
  if (!response.ok) return failure(response, "Simulasi gaji gagal dihitung.");
  return (await response.json()) as SalarySimulationResponse;
}

/** Downloads the CSV the server builds; the server records every export before sending it. */
export async function downloadSalarySimulation(
  request: Pick<SimulationRequest, "month" | "scenario">,
  view: "employees" | "units",
): Promise<void> {
  const response = await fetch("/api/payroll/salary-simulation", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...request, format: "csv", view }),
  });
  if (!response.ok) return failure(response, "Berkas simulasi gagal diunduh.");
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? `simulasi-gaji-${view}.csv`;
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

/**
 * Reads the "Skala baru" box: one line per education, "S1: 2.000.000; 2.100.000; ...", the
 * amounts by MKG from 0. Dots and spaces inside an amount are thousands separators; a comma is the
 * decimal mark (the legacy scale is not whole rupiah). Returns the rows or the first problem.
 */
export function parseScaleText(text: string):
  | { ok: true; scale: Partial<Record<EducationLevel, number[]>> }
  | { ok: false; message: string } {
  const scale: Partial<Record<EducationLevel, number[]>> = {};
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0);
  if (lines.length === 0) return { ok: false, message: "Isi paling sedikit satu baris skala." };
  for (const line of lines) {
    const match = /^([A-Za-z0-9_/]+)\s*:\s*(.+)$/.exec(line);
    const key = match?.[1]?.toUpperCase().replace("/", "_");
    const education = EDUCATION_LEVELS.find((level) => level === key);
    if (!match || !education) {
      return { ok: false, message: `Baris "${line.slice(0, 40)}" harus diawali pendidikan (${EDUCATION_LEVELS.map((level) => EDUCATION_LABELS[level]).join(", ")}) dan titik dua.` };
    }
    if (scale[education]) return { ok: false, message: `Pendidikan ${EDUCATION_LABELS[education]} ditulis lebih dari sekali.` };
    const cells = match[2]!.split(";").map((cell) => cell.trim()).filter((cell) => cell.length > 0);
    const amounts = cells.map((cell) => Number(cell.replace(/[.\s]/g, "").replace(",", ".")));
    if (amounts.length === 0 || amounts.some((amount) => !Number.isFinite(amount) || amount < 0)) {
      return { ok: false, message: `Skala ${EDUCATION_LABELS[education]} harus berupa angka tidak negatif, dipisah titik koma.` };
    }
    if (amounts.length > 60) return { ok: false, message: `Skala ${EDUCATION_LABELS[education]} paling banyak 60 kolom MKG.` };
    scale[education] = amounts;
  }
  return { ok: true, scale };
}

export function formatAmount(value: number): string {
  const rounded = Math.round(value);
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${rounded < 0 ? "-" : ""}Rp${digits}`;
}

export function formatDifference(value: number): string {
  return value > 0 ? `+${formatAmount(value)}` : formatAmount(value);
}

export function formatChange(ratio: number | null): string {
  if (ratio === null) return "—";
  const percent = Math.round(ratio * 10_000) / 100;
  return `${percent > 0 ? "+" : ""}${percent.toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
}

export const CATEGORY_LABELS: Record<SimulationRow["category"], string> = {
  PERMANENT: "Tetap",
  PROBATION: "Masa percobaan",
  SALARIED_CONTRACT: "Kontrak bergaji",
  HONORARIUM: "Honorer",
};

export const NOTE_LABELS: Record<string, string> = {
  BANK_ACCOUNT_MISSING: "Rekening belum terisi",
  LEAVING_WITHOUT_PRORATION: "Berhenti di tengah periode",
  SPECIAL_QUALIFICATION_CAPPED: "Ditahan pada target kualifikasi khusus",
  LOAN_EXCEEDS_BALANCE: "Kasbon melebihi sisa",
  PJ_MEDIA_COUNT_MISSING: "Jumlah konten Pj. Media diisi per periode",
};

/** Why an employee is not in the simulation, in words HC can act on. */
export function exclusionLabel(item: SimulationExcluded): string {
  if (item.reason === "PAID_FROM_INPUTS") return "honorer, dibayar dari kehadiran dan jam mengajar, tidak dari skala";
  if (item.reason === "NOT_IN_PAYROLL") return "tidak masuk penggajian";
  const codes = item.codes.join(", ");
  return item.blockedIn === "SIMULATED" ? `${codes} (hanya karena skenario)` : `data payroll belum lengkap: ${codes}`;
}

/** The month a fresh visit simulates: next month, as YYYY-MM. */
export function nextMonth(now: Date = new Date()): string {
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
}
