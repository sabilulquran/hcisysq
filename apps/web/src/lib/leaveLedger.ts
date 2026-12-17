// LEAVE-011: the Cuti Tahunan balance ledger — the employee's own view and HC's view with
// corrections. The balance of a period is the sum of its entries; the API posts period rights and
// expiries when the ledger is read.

import type { AnnualLeavePeriodKey } from "@/lib/employeeLeave";

export type LeaveLedgerEntryType = "OPENING" | "ACCRUAL" | "USAGE" | "USAGE_REVERSAL" | "ADJUSTMENT" | "EXPIRY";

export interface AnnualLedgerPeriodBalance {
  key: AnnualLeavePeriodKey;
  label: string;
  status: "not_eligible" | "upcoming" | "current" | "closed";
  accruedDays: number;
  usedDays: number;
  adjustedDays: number;
  expiredDays: number;
  balanceDays: number;
}

export interface AnnualLedgerBalance {
  year: number;
  balanceDays: number;
  periods: AnnualLedgerPeriodBalance[];
}

export interface LeaveLedgerEntry {
  id: string;
  leaveYear: number;
  periodKey: AnnualLeavePeriodKey;
  quarterKey: AnnualLeavePeriodKey;
  entryType: LeaveLedgerEntryType;
  days: number;
  effectiveOn: string;
  leaveRequestId: string | null;
  reason: string | null;
  createdAt: string;
  postedByPerson: boolean;
}

export interface AnnualLedgerResponse extends AnnualLedgerBalance {
  referenceDate: string;
  entries: LeaveLedgerEntry[];
  /** Admin view only: whether this account may post a correction. */
  canAdjust?: boolean;
}

export const LEDGER_ENTRY_LABELS: Record<LeaveLedgerEntryType, string> = {
  OPENING: "Saldo awal (pemakaian sebelum dicatat di HCIS)",
  ACCRUAL: "Hak periode",
  USAGE: "Pemakaian",
  USAGE_REVERSAL: "Pemakaian dikembalikan",
  ADJUSTMENT: "Penyesuaian HC",
  EXPIRY: "Kedaluwarsa akhir periode",
};

export class LeaveLedgerApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "LeaveLedgerApiError";
  }
}

async function readJson<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => null)) as T | { code?: string; message?: string } | null;
  if (response.ok) return body as T;
  const error = body as { code?: string; message?: string } | null;
  throw new LeaveLedgerApiError(
    response.status,
    error?.code ?? "REQUEST_FAILED",
    error?.message ?? "Permintaan tidak dapat diproses.",
  );
}

function yearQuery(year?: number): string {
  return year ? `?year=${year}` : "";
}

export async function getOwnAnnualLedger(year?: number): Promise<AnnualLedgerResponse> {
  return readJson(
    await fetch(`/api/leave/me/annual/ledger${yearQuery(year)}`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    }),
  );
}

export async function getEmployeeAnnualLedger(employeeId: string, year?: number): Promise<AnnualLedgerResponse> {
  return readJson(
    await fetch(`/api/admin/leave/employees/${employeeId}/annual-ledger${yearQuery(year)}`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    }),
  );
}

export async function postAnnualLedgerAdjustment(
  employeeId: string,
  input: { year: number; periodKey: AnnualLeavePeriodKey; days: number; reason: string; idempotencyKey: string },
): Promise<AnnualLedgerBalance & { entryId: string; idempotentReplay: boolean }> {
  return readJson(
    await fetch(`/api/admin/leave/employees/${employeeId}/annual-ledger/adjustments`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(input),
    }),
  );
}

/** "+3", "−2", "0" — the sign carries the meaning of an entry. */
export function formatLedgerDays(days: number): string {
  if (days > 0) return `+${days}`;
  if (days < 0) return `−${Math.abs(days)}`;
  return "0";
}
