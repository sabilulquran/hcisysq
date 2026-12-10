// LEAVE-011: the Cuti Tahunan ledger of one year — balance per period and every entry behind it.
// The employee reads their own; HC reads anyone's and, with leave.balance.adjust, posts a
// correction with a reason. The API refuses a correction of one's own balance.

import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import {
  formatLedgerDays,
  getEmployeeAnnualLedger,
  getOwnAnnualLedger,
  LEDGER_ENTRY_LABELS,
  LeaveLedgerApiError,
  postAnnualLedgerAdjustment,
  type AnnualLedgerResponse,
} from "@/lib/leaveLedger";
import type { AnnualLeavePeriodKey } from "@/lib/employeeLeave";

const STATUS_LABELS = {
  not_eligible: "Belum berhak",
  upcoming: "Akan datang",
  current: "Berjalan",
  closed: "Selesai",
} as const;

function AdjustmentForm({
  employeeId,
  ledger,
  onPosted,
}: {
  employeeId: string;
  ledger: AnnualLedgerResponse;
  onPosted: () => void;
}) {
  const [periodKey, setPeriodKey] = useState<AnnualLeavePeriodKey>(
    ledger.periods.find((period) => period.status === "current")?.key ?? ledger.periods[0]!.key,
  );
  const [days, setDays] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  // One key per correction as typed: a double click or a retry of the same content posts it once,
  // and changing any field makes it a new correction with a new key (review #460).
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const edited = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setIdempotencyKey(crypto.randomUUID());
  };

  const parsedDays = Number(days);
  const valid = Number.isInteger(parsedDays) && parsedDays !== 0 && Math.abs(parsedDays) <= 12 && reason.trim().length >= 10;

  const submit = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await postAnnualLedgerAdjustment(employeeId, {
        year: ledger.year,
        periodKey,
        days: parsedDays,
        reason: reason.trim(),
        idempotencyKey,
      });
      setDays("");
      setReason("");
      setIdempotencyKey(crypto.randomUUID());
      setMessage({ tone: "ok", text: "Penyesuaian tercatat." });
      onPosted();
    } catch (cause) {
      setMessage({
        tone: "error",
        text: cause instanceof LeaveLedgerApiError ? cause.message : "Penyesuaian belum dapat dicatat.",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="mt-4 rounded-xl border border-border bg-surface p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) void submit();
      }}
    >
      <p className="text-sm font-semibold text-brand-heading">Penyesuaian saldo</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Minus untuk cuti yang dipakai di luar HCIS, plus untuk hari yang dikembalikan. Entri lama tidak diubah; penyesuaian
        menjadi entri baru dengan alasan dan nama akun Anda.
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <label className="text-xs text-muted-foreground">
          Periode
          <select
            value={periodKey}
            onChange={(event) => edited(setPeriodKey)(event.target.value as AnnualLeavePeriodKey)}
            className="mt-1 min-h-11 w-full rounded-xl border border-border bg-surface-raised px-3 text-sm text-brand-heading"
          >
            {ledger.periods.map((period) => (
              <option key={period.key} value={period.key}>
                {period.label} {ledger.year}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-muted-foreground">
          Hari (−12 s.d. 12)
          <input
            type="number"
            inputMode="numeric"
            min={-12}
            max={12}
            step={1}
            value={days}
            onChange={(event) => edited(setDays)(event.target.value)}
            className="mt-1 min-h-11 w-full rounded-xl border border-border bg-surface-raised px-3 text-sm text-brand-heading"
          />
        </label>
        <label className="text-xs text-muted-foreground sm:col-span-3">
          Alasan (minimal 10 karakter)
          <input
            value={reason}
            maxLength={500}
            onChange={(event) => edited(setReason)(event.target.value)}
            className="mt-1 min-h-11 w-full rounded-xl border border-border bg-surface-raised px-3 text-sm text-brand-heading"
          />
        </label>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={!valid || busy}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand-primary px-4 text-xs font-bold text-surface-raised disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          Catat penyesuaian
        </button>
        {message ? (
          <p role={message.tone === "error" ? "alert" : "status"} className={message.tone === "error" ? "text-xs text-danger-ink" : "text-xs text-brand-primary-deep"}>
            {message.text}
          </p>
        ) : null}
      </div>
    </form>
  );
}

export function AnnualLeaveLedger({
  employeeId,
  onAdjusted,
}: {
  employeeId?: string;
  /** Called after a correction is posted, for figures outside the ledger that it changes. */
  onAdjusted?: () => void;
}) {
  const [ledger, setLedger] = useState<AnnualLedgerResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    const request = employeeId ? getEmployeeAnnualLedger(employeeId) : getOwnAnnualLedger();
    request
      .then(setLedger)
      .catch((cause: unknown) => {
        setLedger(null);
        setError(cause instanceof LeaveLedgerApiError ? cause.message : "Riwayat saldo belum dapat dimuat.");
      });
  }, [employeeId]);

  useEffect(() => {
    load();
  }, [load]);

  if (error) return <p className="text-sm text-muted-foreground">{error}</p>;
  if (!ledger) return <p className="text-sm text-muted-foreground">Memuat riwayat saldo…</p>;

  return (
    <section aria-label={`Riwayat saldo Cuti Tahunan ${ledger.year}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="sq-eyebrow text-muted-foreground">Riwayat saldo {ledger.year}</p>
        <p className="text-sm text-brand-heading">
          Saldo tahun ini: <span className="font-bold">{ledger.balanceDays} hari</span>
        </p>
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[32rem] text-left text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="py-2 pr-3 font-medium">Periode</th>
              <th className="py-2 pr-3 font-medium">Status</th>
              <th className="py-2 pr-3 text-right font-medium">Hak</th>
              <th className="py-2 pr-3 text-right font-medium">Dipakai</th>
              <th className="py-2 pr-3 text-right font-medium">Penyesuaian</th>
              <th className="py-2 pr-3 text-right font-medium">Kedaluwarsa</th>
              <th className="py-2 text-right font-medium">Saldo</th>
            </tr>
          </thead>
          <tbody>
            {ledger.periods.map((period) => (
              <tr key={period.key} className="border-t border-border">
                <td className="py-2 pr-3 font-semibold text-brand-heading">{period.label}</td>
                <td className="py-2 pr-3 text-muted-foreground">{STATUS_LABELS[period.status]}</td>
                <td className="py-2 pr-3 text-right">{period.accruedDays}</td>
                <td className="py-2 pr-3 text-right">{period.usedDays}</td>
                <td className="py-2 pr-3 text-right">{formatLedgerDays(period.adjustedDays)}</td>
                <td className="py-2 pr-3 text-right">{period.expiredDays}</td>
                <td className="py-2 text-right font-bold text-brand-heading">{period.balanceDays}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <details className="mt-3">
        <summary className="cursor-pointer text-xs font-semibold text-brand-heading">
          Semua entri ({ledger.entries.length})
        </summary>
        <ul className="mt-2 space-y-1 text-xs">
          {ledger.entries.map((entry) => (
            <li key={entry.id} className="flex flex-wrap gap-x-3 border-t border-border py-1.5">
              <span className="w-24 text-muted-foreground">{entry.effectiveOn}</span>
              <span className="w-12 text-right font-bold text-brand-heading">{formatLedgerDays(entry.days)}</span>
              <span>{LEDGER_ENTRY_LABELS[entry.entryType]}</span>
              {entry.reason && entry.entryType === "ADJUSTMENT" ? (
                <span className="text-muted-foreground">— {entry.reason}</span>
              ) : null}
            </li>
          ))}
        </ul>
      </details>

      {employeeId && ledger.canAdjust ? (
        <AdjustmentForm
          employeeId={employeeId}
          ledger={ledger}
          onPosted={() => {
            load();
            onAdjusted?.();
          }}
        />
      ) : null}
    </section>
  );
}
