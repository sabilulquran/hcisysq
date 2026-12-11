// PAY-003 payroll client. The screens read and show; every rule about who may do
// what, and what an amount is, stays on the server (AGENTS.md section 4).

export type PayrollPeriodState =
  | "DRAFT"
  | "COLLECTING"
  | "CALCULATED"
  | "SUBMITTED"
  | "APPROVED"
  | "PAYMENT_CONFIRMED"
  | "PUBLISHED"
  | "REOPEN_REQUESTED";

export type PayrollPeriodAction =
  | "start_collecting"
  | "calculate"
  | "submit"
  | "return"
  | "approve"
  | "confirm_payment"
  | "publish"
  | "request_reopen"
  | "approve_reopen"
  | "reject_reopen";

export type PayrollPeriodOperation = "resolve_attendance" | "draft_payslips" | "publish_payslips";

export interface PayrollPeriod {
  id: string;
  legalEntityKey: string | null;
  /** PAY-003-THR: a monthly period or a THR period. Optional only for an older API build. */
  kind?: "REGULAR" | "THR";
  holidayDate?: string | null;
  holidayName?: string | null;
  periodMonth: string;
  payDate: string;
  periodStart: string;
  periodEnd: string;
  cutoffStart: string;
  cutoffEnd: string;
  state: PayrollPeriodState;
  stateBeforeReopenRequest: string | null;
  submittedByAccountId: string | null;
  submittedAt: string | null;
  approvedByAccountId: string | null;
  approvedAt: string | null;
  paymentConfirmedAt: string | null;
  publishedAt: string | null;
  reopenCount: number;
  version: number;
  resultCount: number;
  blockerCount: number;
  inputCount: number;
  hasCurrentCalculation: boolean;
  /** Lifecycle transitions this actor may take now, decided by the server. */
  availableActions: PayrollPeriodAction[];
  /** The work that is not a transition, likewise decided by the server. */
  availableOperations: PayrollPeriodOperation[];
  /** Which actions carry a reason, so the screen need not know the table. */
  reasonRequiredActions: PayrollPeriodAction[];
  /**
   * Which period inputs are typed by hand, and which of those the server will
   * refuse without a reason or a decision reference. Also decided by the
   * server: the screen keeps no copy of a payroll rule.
   */
  inputRules: {
    /** Whether this period accepts a change to its inputs at all. */
    editable: boolean;
    manual: PayrollInputKey[];
    reasonRequired: PayrollInputKey[];
    decisionRequired: PayrollInputKey[];
  };
  /**
   * Which figure panels this actor may open at all (PAY-003 section 7.3), decided by the server.
   * The state gate still applies per request; a panel marked false would always be refused, so
   * the screen does not show it. Optional only for an older API build during a release window.
   */
  readAccess?: {
    /** The aggregate report: totals per unit and per component. */
    report: boolean;
    /** Per-person figures: results, period inputs, the comparison and the PPh21 report. */
    perPerson: boolean;
    /** The transfer list with bank accounts. */
    transfers: boolean;
  };
}

export interface PayrollPeriodTransition {
  action: string;
  fromState: string;
  toState: string;
  reason: string | null;
  actorAccountId: string | null;
  occurredAt: string;
}

export interface PayrollBlocker {
  code: string;
  message: string;
}

/** Who an employment belongs to, so a reviewer reads names and not identifiers. */
export interface PayrollEmployeeIdentity {
  employmentId: string;
  employeeNumber: string;
  fullName: string;
}

/**
 * PAY-003-THR T5 (payroll-thr.md section 2.1): how an honorarium worker's month of wages for a
 * THR was arrived at. Every figure is the server's; the screen only words it.
 */
export interface PayrollThrAverageWage {
  /** SYSTEM: approved salary periods; HC_INPUT: the typed figure; NONE: neither, the row is blocked. */
  source: "SYSTEM" | "HC_INPUT" | "NONE";
  /** First and last month the rule asks for, YYYY-MM. */
  windowStart: string | null;
  windowEnd: string | null;
  requiredMonths: number;
  /** Required months the system holds an approved salary period for. */
  coveredMonths: number;
  monthsWithPay: number;
  systemTotal: number;
  /** Null unless every required month is covered. */
  systemAverage: number | null;
  /** The average over the covered months only: a reference, never the basis. */
  partialAverage: number | null;
  /** The month of wages the THR was taken from; 0 when blocked. */
  monthlyWage: number;
  hcInput: number | null;
  /**
   * The approved salary periods the system figure read, with the reopen count they were read at.
   * Optional only for an older API build; the screen shows no figure from it, but a reviewer
   * reading the row in the network tab can tell which months it rests on.
   */
  periods?: Array<{ id: string; month: string; reopenCount: number }>;
}

export interface PayrollResult {
  employmentId: string;
  revision: number;
  gross: string;
  deductions: string;
  net: string;
  payable: string;
  employerCost: string;
  payFactor: string;
  payFactorReason: "none" | "proration" | "early_service";
  bpjsBase: string;
  blockers: PayrollBlocker[];
  calculatedAt: string;
  /** Set on a THR period for an honorarium or daily worker; absent from an older API build. */
  thrAverageWage?: PayrollThrAverageWage | null;
}

export interface PayrollResultLine {
  employmentId: string;
  componentCode: string;
  category: "EARNING" | "DEDUCTION" | "EMPLOYER_COST";
  amount: string;
  basis: string | null;
  displayOrder: number;
}

export interface PayrollReport {
  totals: {
    employeeCount: number;
    gross: string;
    deductions: string;
    net: string;
    payable: string;
    employerCost: string;
    blockerCount: number;
  };
  byUnit: Array<{ unitRef: string | null; employeeCount: number; payable: string }>;
  byComponent: Array<{
    componentCode: string;
    category: string;
    employeeCount: number;
    amount: string;
  }>;
  /** BPJS Kesehatan and PPh21 the yayasan bears (§7, §7.5); optional for older servers. */
  employerCostSummary?: { bpjsKesehatan: string; bpjsKetenagakerjaan?: string; pph21: string; total: string };
  /**
   * Total pendapatan and total potongan as this period's payslips state them (§7.6).
   * With `employerBlock` the slips leave the employer-borne BPJS Kesehatan pair out,
   * so both are lower than `totals` by that amount; optional for older servers.
   */
  payslipTotals?: {
    employerBlock: boolean;
    gross: string;
    deductions: string;
    /** `SLIP` when read from the drafted slips, `KEBIJAKAN` when derived from the layout in force. */
    source?: "SLIP" | "KEBIJAKAN";
    /** The PAYSLIP_LAYOUT version in force does not parse: "Siapkan slip" will refuse. */
    layoutUnreadable?: boolean;
  };
}

export interface PayrollTransferRow {
  employeeNumber: string;
  fullName: string;
  unitRef: string | null;
  payable: string;
  bankName: string | null;
  bankAccountNumber: string | null;
  bankAccountName: string | null;
  paymentConfirmedAt: string | null;
}

export type PayrollPph21Flag =
  | "PTKP_MISSING"
  | "PTKP_CONFLICT"
  | "EXCLUDED"
  | "ANNUAL_CALCULATION_REQUIRED"
  | "NON_PERMANENT_TERMS"
  | "DAILY_DAYS_MISSING"
  | "DAILY_ABOVE_CEILING"
  | "MIXED_TERMS";

/**
 * One person on the PPh21 TER report: two employments in the period are one row
 * on their combined gross. Figures and flags are the server's.
 */
export interface PayrollPph21Row {
  employeeId: string;
  employmentIds: string[];
  employeeNumber: string;
  fullName: string;
  ptkpStatus: string | null;
  terCategory: "A" | "B" | "C" | null;
  gross: string;
  rate: number | null;
  tax: string | null;
  flags: PayrollPph21Flag[];
  exclusionReason: string | null;
  /** 21-100-01, or 21-100-03 for daily TER (§7.5); absent from older servers. */
  objectCode?: string;
  attendanceDays?: number | null;
  /** Employer-paid BPJS Kesehatan premium inside `gross` (§7.6); absent from older servers. */
  employerHealthPremium?: string;
  /** What the flags mean, in the same words as the CSV. */
  note: string;
}

export interface PayrollPph21Report {
  /** YYYY-MM. */
  taxPeriod: string;
  objectCode: string;
  policy: { versionId: string; effectiveFrom: string; source: string };
  /** Whether the employer-paid BPJS Kesehatan premium is in the gross (§7.6); absent from older servers. */
  settings?: { versionId: string | null; employerHealthPremiumTaxable: boolean };
  totals: {
    employeeCount: number;
    gross: string;
    tax: string;
    /** Employer-paid BPJS Kesehatan premium inside `gross`; absent from older servers. */
    employerHealthPremium?: string;
    excludedCount: number;
    ptkpMissingCount: number;
    annualCalculationCount: number;
    nonPermanentCount: number;
    skippedBlockedCount: number;
  };
  rows: PayrollPph21Row[];
}

export interface PayrollVarianceRow {
  employmentId: string;
  componentCode: string | null;
  previousAmount: string;
  currentAmount: string;
  delta: string;
  kind: "COMPONENT" | "NEW_EMPLOYEE" | "LEAVING_EMPLOYEE" | "LARGE_MANUAL_INPUT";
}

export type PayrollInputKey =
  | "OVERTIME_HOURS"
  | "CONTRACT_ATTENDANCE_DAYS"
  | "CONTRACT_TEACHING_HOURS"
  | "CHILD_EDUCATION"
  | "PJ_MEDIA"
  | "PJ_MEDIA_CONTENT_COUNT"
  | "ARREARS"
  | "ADJUSTMENT"
  | "PRORATION_FACTOR"
  | "FULL_PAY_DESPITE_LEAVING"
  | "OTHER_INCOME"
  | "TEACHING_HOURS_PER_WEEK_OVERRIDE"
  | "ANNUAL_PERFORMANCE_OVERRIDE"
  | "MONTHLY_PERFORMANCE_OVERRIDE"
  | "THR_AVERAGE_WAGE";

export interface PayrollPeriodInput {
  employmentId: string;
  inputKey: PayrollInputKey;
  value: string;
  origin: "ATTENDANCE" | "MANUAL" | "IMPORT";
  reason: string | null;
  decisionReference: string | null;
  recordedAt: string;
}

/** How a period is named on screen: the month, or THR and its holiday. */
export function payrollPeriodTitle(period: Pick<PayrollPeriod, "kind" | "holidayName" | "periodMonth">): string {
  if (period.kind === "THR") return `THR ${period.holidayName ?? ""}`.trim();
  return `Payroll ${period.periodMonth.slice(0, 7)}`;
}

export class PayrollApiError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = "PayrollApiError";
    this.code = code;
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: "include",
    ...init,
    ...(init?.body === undefined ? {} : { headers: { "Content-Type": "application/json", ...init.headers } }),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as
      | { message?: string; code?: string }
      | null;
    throw new PayrollApiError(
      payload?.message ?? "Permintaan payroll gagal diproses.",
      payload?.code ?? "PAYROLL_REQUEST_FAILED",
    );
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export function listPayrollPeriods(query: { page?: number; pageSize?: number } = {}) {
  const params = new URLSearchParams();
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  const suffix = params.toString() ? `?${params.toString()}` : "";
  return request<{ page: number; pageSize: number; total: number; periods: PayrollPeriod[] }>(
    `/api/payroll/periods${suffix}`,
  );
}

export function createPayrollPeriod(body: {
  periodMonth: string;
  payDate?: string;
  cutoffStart?: string;
  cutoffEnd?: string;
  kind?: "REGULAR" | "THR";
  holidayDate?: string;
  holidayName?: string;
}) {
  return request<{ period: PayrollPeriod }>("/api/payroll/periods", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function getPayrollPeriod(periodId: string) {
  return request<{ period: PayrollPeriod; transitions: PayrollPeriodTransition[] }>(
    `/api/payroll/periods/${encodeURIComponent(periodId)}`,
  );
}

export function transitionPayrollPeriod(
  periodId: string,
  action: PayrollPeriodAction,
  reason?: string,
) {
  return request<{ period: PayrollPeriod; applied: boolean }>(
    `/api/payroll/periods/${encodeURIComponent(periodId)}/transitions`,
    { method: "POST", body: JSON.stringify(reason ? { action, reason } : { action }) },
  );
}

export function resolvePayrollAttendanceInputs(periodId: string) {
  return request<{
    overtimeCount: number;
    attendanceCount: number;
    clearedCount: number;
    skippedOwnCount: number;
  }>(`/api/payroll/periods/${encodeURIComponent(periodId)}/inputs/from-attendance`, {
    method: "POST",
  });
}

export function getPayrollResults(periodId: string) {
  return request<{
    results: PayrollResult[];
    lines: PayrollResultLine[];
    employees: PayrollEmployeeIdentity[];
  }>(
    `/api/payroll/periods/${encodeURIComponent(periodId)}/results`,
  );
}

export function getPayrollReport(periodId: string) {
  return request<{ report: PayrollReport }>(
    `/api/payroll/periods/${encodeURIComponent(periodId)}/report`,
  );
}

export function getPayrollVariance(periodId: string) {
  return request<{
    previousPeriodId: string | null;
    threshold: { relative: number; absolute: number; manualInput: number } | null;
    variances: PayrollVarianceRow[];
    employees: PayrollEmployeeIdentity[];
  }>(`/api/payroll/periods/${encodeURIComponent(periodId)}/variance`);
}

export function getPayrollTransfers(periodId: string) {
  return request<{ transfers: PayrollTransferRow[] }>(
    `/api/payroll/periods/${encodeURIComponent(periodId)}/transfers`,
  );
}

/** The CSV the server builds, so the file a bank sees is the server's, not the browser's. */
export function payrollTransfersCsvUrl(periodId: string) {
  return `/api/payroll/periods/${encodeURIComponent(periodId)}/transfers?format=csv`;
}

export function getPayrollPph21Report(periodId: string) {
  return request<{ report: PayrollPph21Report }>(
    `/api/payroll/periods/${encodeURIComponent(periodId)}/pph21`,
  );
}

/** The PPh21 CSV the server builds; every download is recorded as sensitive access. */
export function payrollPph21CsvUrl(periodId: string) {
  return `/api/payroll/periods/${encodeURIComponent(periodId)}/pph21?format=csv`;
}

const PPH21_FLAG_LABELS: Record<PayrollPph21Flag, string> = {
  PTKP_MISSING: "PTKP belum terpetakan",
  PTKP_CONFLICT: "PTKP berbeda antar-employment",
  EXCLUDED: "Dikecualikan",
  ANNUAL_CALCULATION_REQUIRED: "Masa pajak terakhir — bukan angka final",
  NON_PERMANENT_TERMS: "Honorer/lepas — TER bulanan",
  DAILY_DAYS_MISSING: "TER harian — hari hadir kosong",
  DAILY_ABOVE_CEILING: "TER harian — di atas batas harian",
  MIXED_TERMS: "Campuran tetap dan tidak tetap — TER bulanan",
};

export function payrollPph21FlagLabel(flag: PayrollPph21Flag): string {
  return PPH21_FLAG_LABELS[flag] ?? flag;
}

/** A TER rate as a percentage with a decimal comma: 0.0025 reads "0,25%". */
export function formatPph21Rate(rate: number | null): string {
  if (rate === null) return "—";
  return `${String(Number((rate * 100).toPrecision(12))).replace(".", ",")}%`;
}

/**
 * What the PPh21 panel says when the server refused it. A period not yet
 * approved, a permission not held and a TER table not yet loaded are expected
 * states a reader needs explained ("info"); anything else is an error.
 */
export function payrollPph21Refusal(error: unknown): { tone: "info" | "error"; note: string } {
  if (error instanceof PayrollApiError) {
    if (error.code === "PAYROLL_NOT_APPROVED_YET") {
      return {
        tone: "info",
        note: "Laporan PPh21 baru tersedia setelah periode disahkan, karena dibangun dari hasil final.",
      };
    }
    if (error.code === "PAYROLL_FORBIDDEN") {
      return { tone: "info", note: "Anda tidak memiliki akses untuk laporan PPh21." };
    }
    if (error.code === "PPH21_TER_POLICY_MISSING") {
      return {
        tone: "info",
        note: "Tabel TER belum dimuat untuk tanggal gajian periode ini. Kebijakan PPH21_TER dimuat lebih dulu setelah diverifikasi dari lampiran PP 58/2023.",
      };
    }
    return { tone: "error", note: error.message };
  }
  return { tone: "error", note: "Laporan PPh21 gagal dimuat." };
}

export function draftPayrollPayslips(periodId: string) {
  return request<{
    drafted: number;
    revised: number;
    alreadyCurrent: number;
    importConflicts: string[];
  }>(`/api/payroll/periods/${encodeURIComponent(periodId)}/payslips`, { method: "POST" });
}

export function publishPayrollPayslips(periodId: string) {
  return request<{ published: number }>(
    `/api/payroll/periods/${encodeURIComponent(periodId)}/payslips/publish`,
    { method: "POST" },
  );
}

const STATE_LABELS: Record<PayrollPeriodState, string> = {
  DRAFT: "Draft",
  COLLECTING: "Pengumpulan input",
  CALCULATED: "Sudah dihitung",
  SUBMITTED: "Diajukan",
  APPROVED: "Disahkan",
  PAYMENT_CONFIRMED: "Pembayaran dikonfirmasi",
  PUBLISHED: "Slip terbit",
  REOPEN_REQUESTED: "Menunggu keputusan buka ulang",
};

export function payrollStateLabel(state: PayrollPeriodState): string {
  return STATE_LABELS[state] ?? state;
}

const ACTION_LABELS: Record<PayrollPeriodAction, string> = {
  start_collecting: "Mulai kumpulkan input",
  calculate: "Hitung periode",
  submit: "Ajukan untuk pengesahan",
  return: "Kembalikan ke HC",
  approve: "Sahkan periode",
  confirm_payment: "Konfirmasi pembayaran",
  publish: "Tandai periode terbit",
  request_reopen: "Minta buka ulang",
  approve_reopen: "Setujui buka ulang",
  reject_reopen: "Tolak buka ulang",
};

export function payrollActionLabel(action: PayrollPeriodAction): string {
  return ACTION_LABELS[action] ?? action;
}

const OPERATION_LABELS: Record<PayrollPeriodOperation, string> = {
  resolve_attendance: "Ambil lembur & kehadiran",
  draft_payslips: "Siapkan slip",
  publish_payslips: "Terbitkan slip",
};

export function payrollOperationLabel(operation: PayrollPeriodOperation): string {
  return OPERATION_LABELS[operation] ?? operation;
}

/**
 * Amounts arrive as strings because they are exact rupiah the server computed.
 * The screen only groups the thousands; it never does arithmetic on them.
 *
 * Payroll amounts are whole rupiah by specification (section 5), but a few
 * columns are numeric, so a value may still arrive with a decimal part. Only the
 * rupiah are shown, and the fraction is dropped rather than folded into the
 * digits, which would multiply the amount by a hundred.
 */
export function formatRupiah(amount: string): string {
  const text = amount.trim();
  const negative = text.startsWith("-");
  const rupiah = text.split(/[.,]/)[0] ?? "";
  const digits = rupiah.replace(/[^0-9]/g, "");
  if (digits.length === 0) return amount;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${negative ? "-" : ""}Rp${grouped}`;
}

/**
 * The name to print for an employment. Falling back to the identifier keeps a
 * row visible when an employment has no employee record to read, which is a
 * data problem the reviewer should see rather than an empty cell.
 */
export function employeeLabel(
  employmentId: string,
  identities: ReadonlyMap<string, PayrollEmployeeIdentity>,
): string {
  const identity = identities.get(employmentId);
  if (!identity) return employmentId.slice(0, 8);
  return identity.employeeNumber ? `${identity.fullName} · ${identity.employeeNumber}` : identity.fullName;
}

export function getPayrollInputs(periodId: string) {
  return request<{ inputs: PayrollPeriodInput[] }>(
    `/api/payroll/periods/${encodeURIComponent(periodId)}/inputs`,
  );
}

export function savePayrollInputs(
  periodId: string,
  inputs: ReadonlyArray<{
    employmentId: string;
    inputKey: PayrollInputKey;
    value: number;
    reason?: string;
    decisionReference?: string;
  }>,
) {
  return request<{ inputs: PayrollPeriodInput[] }>(
    `/api/payroll/periods/${encodeURIComponent(periodId)}/inputs`,
    { method: "PUT", body: JSON.stringify({ inputs }) },
  );
}

export function deletePayrollInput(periodId: string, employmentId: string, inputKey: PayrollInputKey) {
  // The route answers 204 with no body.
  return request<void>(
    `/api/payroll/periods/${encodeURIComponent(periodId)}/inputs/${encodeURIComponent(employmentId)}/${encodeURIComponent(inputKey)}`,
    { method: "DELETE" },
  );
}

const INPUT_LABELS: Record<PayrollInputKey, string> = {
  OVERTIME_HOURS: "Jam lembur",
  CONTRACT_ATTENDANCE_DAYS: "Hari hadir PKWT",
  CONTRACT_TEACHING_HOURS: "Jam mengajar PKWT",
  CHILD_EDUCATION: "Pendidikan anak",
  // Rupiah, and said so: it is the path for someone whose profile carries no rate per content.
  PJ_MEDIA: "Insentif Pj. Media (rupiah)",
  PJ_MEDIA_CONTENT_COUNT: "Jumlah konten Pj. Media",
  ARREARS: "Rapel",
  ADJUSTMENT: "Penyesuaian",
  PRORATION_FACTOR: "Faktor prorata",
  FULL_PAY_DESPITE_LEAVING: "Bayar penuh meski berhenti",
  OTHER_INCOME: "Penghasilan lain",
  TEACHING_HOURS_PER_WEEK_OVERRIDE: "Override jam mengajar/minggu",
  ANNUAL_PERFORMANCE_OVERRIDE: "Override kinerja tahunan",
  MONTHLY_PERFORMANCE_OVERRIDE: "Override kinerja bulanan",
  THR_AVERAGE_WAGE: "Rata-rata upah THR (honorer/lepas)",
};

export function payrollInputLabel(key: PayrollInputKey): string {
  return INPUT_LABELS[key] ?? key;
}

/** The keys whose value is an amount of rupiah; the rest are factors or counts. */
const RUPIAH_INPUT_KEYS: readonly PayrollInputKey[] = [
  "CHILD_EDUCATION",
  "PJ_MEDIA",
  "ARREARS",
  "ADJUSTMENT",
  "OTHER_INCOME",
  "THR_AVERAGE_WAGE",
];

/** One input's value as an operator reads it: rupiah where it is rupiah. */
export function payrollInputValue(key: PayrollInputKey, value: string): string {
  if (RUPIAH_INPUT_KEYS.includes(key)) return formatRupiah(value);
  // A trailing numeric scale is noise on a factor or an hour count.
  const trimmed = value.includes(".") ? value.replace(/\.?0+$/, "") : value;
  return trimmed === "" ? "0" : trimmed;
}

/**
 * One sentence on where an honorarium worker's THR wage came from and how much of the window the
 * system covers (payroll-thr.md section 5). It words the server's figures and computes none.
 */
export function thrAverageWageNote(wage: PayrollThrAverageWage): string {
  const window =
    wage.windowStart && wage.windowEnd
      ? wage.windowStart === wage.windowEnd
        ? ` (${wage.windowStart})`
        : ` (${wage.windowStart} s.d. ${wage.windowEnd})`
      : "";
  const coverage =
    `Sistem mencakup ${wage.coveredMonths} dari ${wage.requiredMonths} bulan${window}`
    + `, berisi upah pada ${wage.monthsWithPay} bulan`;
  // Covered months that paid nothing are the reason a figure can look complete and still be too
  // low, so the gap is said out loud rather than left to be read off two numbers.
  const gap =
    wage.monthsWithPay < wage.coveredMonths
      ? " Periksa bulan tanpa upah bila pegawai ini dibayar di luar HCIS."
      : "";
  const reference =
    wage.systemAverage !== null
      ? `rata-rata sistem ${formatRupiah(String(wage.systemAverage))}`
      : wage.partialAverage !== null
        ? `rata-rata ${wage.coveredMonths} bulan itu ${formatRupiah(String(wage.partialAverage))} (pembanding)`
        : "belum ada angka sistem";
  if (wage.source === "SYSTEM") {
    return `Rata-rata upah ${formatRupiah(String(wage.monthlyWage))} dari sistem. ${coverage}.${gap}`;
  }
  if (wage.source === "HC_INPUT") {
    return `Rata-rata upah ${formatRupiah(String(wage.monthlyWage))} dari input HC. ${coverage}; ${reference}.`;
  }
  return `${coverage}; ${reference}. Isi input “Rata-rata upah THR” untuk pegawai ini.`;
}
