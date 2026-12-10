// LEAVE-012: the Cuti Tahunan term rule as versions HC keeps, instead of a figure in the code. The
// API checks every rule again (future 1 January or 1 July, at most 12 days a year, no counted
// request re-read); this component only collects the version and shows what the API answers.

import { Loader2, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";

import { AdminApiError } from "@/lib/adminEmployees";
import {
  addAnnualQuotaRule,
  annualQuotaDaysPerTerm,
  type AnnualQuotaRuleVersion,
  describeAnnualQuotaRule,
  nextAnnualQuotaStartDates,
  removeAnnualQuotaRule,
} from "@/lib/adminLeave";
import { formatQuotaDate } from "@/lib/employeeLeave";

type Scheme = "QUARTER" | "SEMESTER";

export function AnnualQuotaRuleVersions({
  rules,
  currentEffectiveFrom,
  today,
  onChanged,
}: {
  rules: AnnualQuotaRuleVersion[];
  currentEffectiveFrom: string | null;
  /** Jakarta date, YYYY-MM-DD. */
  today: string;
  onChanged: () => void;
}) {
  const startDates = useMemo(
    () => nextAnnualQuotaStartDates(today, rules.map((rule) => rule.effectiveFrom)),
    [today, rules],
  );
  const [adding, setAdding] = useState(false);
  const [effectiveFrom, setEffectiveFrom] = useState(startDates[0] ?? "");
  const [scheme, setScheme] = useState<Scheme>("SEMESTER");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "error" | "ok"; text: string } | null>(null);

  // DRAFT Q-6: a version divides the 12-day annual right differently; the days follow the terms.
  const periodLimitDays = annualQuotaDaysPerTerm(scheme);

  const submit = async () => {
    setBusy("add");
    setMessage(null);
    try {
      await addAnnualQuotaRule({ effectiveFrom, scheme, periodLimitDays, note: note.trim() });
      setAdding(false);
      setNote("");
      setMessage({ tone: "ok", text: `Aturan baru berlaku untuk tanggal cuti sejak ${formatQuotaDate(effectiveFrom)}.` });
      onChanged();
    } catch (cause) {
      setMessage({
        tone: "error",
        text: cause instanceof AdminApiError ? cause.message : "Aturan termin belum dapat disimpan.",
      });
    } finally {
      setBusy(null);
    }
  };

  const remove = async (rule: AnnualQuotaRuleVersion) => {
    if (!window.confirm(`Hapus aturan yang mulai ${formatQuotaDate(rule.effectiveFrom)}? Tanggal cuti sejak itu kembali memakai aturan sebelumnya.`)) {
      return;
    }
    setBusy(rule.effectiveFrom);
    setMessage(null);
    try {
      await removeAnnualQuotaRule(rule.effectiveFrom);
      setMessage({ tone: "ok", text: `Aturan yang mulai ${formatQuotaDate(rule.effectiveFrom)} dihapus.` });
      onChanged();
    } catch (cause) {
      setMessage({
        tone: "error",
        text: cause instanceof AdminApiError ? cause.message : "Aturan termin belum dapat dihapus.",
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mt-4">
      <h3 className="text-sm font-bold text-brand-heading">Aturan termin</h3>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        Aturan dibaca menurut tanggal cuti, bukan tanggal pengajuan. Sisa hari tidak dibawa ke termin berikutnya.
        Aturan baru hanya bisa mulai 1 Januari atau 1 Juli yang akan datang; aturan yang sudah berjalan tidak diubah.
      </p>
      <ul className="mt-3 divide-y divide-border/70 rounded-xl border border-border/70">
        {rules.map((rule) => (
          <li key={rule.effectiveFrom} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-sm">
            <div className="min-w-0">
              <p className="font-semibold text-brand-heading">
                {rule.effectiveFrom <= "1900-01-01" ? "Sejak awal" : `Mulai ${formatQuotaDate(rule.effectiveFrom)}`}
                {rule.effectiveFrom === currentEffectiveFrom ? (
                  <span className="ml-2 rounded-full bg-brand-primary-pale px-2 py-0.5 text-xs text-brand-primary-deep">
                    Berlaku hari ini
                  </span>
                ) : null}
              </p>
              <p className="mt-0.5 text-muted-foreground">{describeAnnualQuotaRule(rule)}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{rule.note}</p>
            </div>
            {rule.removable ? (
              <button
                type="button"
                onClick={() => void remove(rule)}
                disabled={busy !== null}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-border px-3 text-xs font-bold text-brand-heading disabled:opacity-60"
              >
                {busy === rule.effectiveFrom ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                )}
                Hapus
              </button>
            ) : null}
          </li>
        ))}
      </ul>

      {message ? (
        <p
          role={message.tone === "error" ? "alert" : "status"}
          className={`mt-3 text-xs ${message.tone === "error" ? "text-danger-ink" : "text-brand-primary-deep"}`}
        >
          {message.text}
        </p>
      ) : null}

      {!adding ? (
        <button
          type="button"
          onClick={() => {
            setEffectiveFrom(startDates[0] ?? "");
            setAdding(true);
          }}
          className="mt-3 inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-border px-3 text-xs font-bold text-brand-heading"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Tambah aturan
        </button>
      ) : (
        <form
          className="mt-3 grid gap-3 rounded-xl border border-border bg-surface p-4 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <label className="text-xs font-semibold text-brand-heading">
            Mulai berlaku untuk tanggal cuti
            <select
              value={effectiveFrom}
              onChange={(event) => setEffectiveFrom(event.target.value)}
              className="mt-1 min-h-11 w-full rounded-xl border border-border bg-surface-raised px-3 text-sm"
            >
              {startDates.map((date) => (
                <option key={date} value={date}>
                  {formatQuotaDate(date)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-brand-heading">
            Susunan termin
            <select
              value={scheme}
              onChange={(event) => setScheme(event.target.value as Scheme)}
              className="mt-1 min-h-11 w-full rounded-xl border border-border bg-surface-raised px-3 text-sm"
            >
              <option value="SEMESTER">Dua semester (Januari-Juni, Juli-Desember)</option>
              <option value="QUARTER">Empat termin tiga bulan</option>
            </select>
          </label>
          <p className="text-xs leading-5 text-muted-foreground sm:col-span-2">
            {describeAnnualQuotaRule({ scheme, periodLimitDays })}. Hak setahun tetap 12 hari kerja.
          </p>
          <label className="text-xs font-semibold text-brand-heading sm:col-span-2">
            Dasar keputusan
            <textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={500}
              rows={2}
              placeholder="Misalnya: keputusan pengurus tanggal ..."
              className="mt-1 w-full rounded-xl border border-border bg-surface-raised px-3 py-2 text-sm"
            />
          </label>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <button
              type="submit"
              disabled={busy !== null || !note.trim() || !effectiveFrom}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-brand-primary px-4 text-xs font-bold text-brand-foreground disabled:opacity-60"
            >
              {busy === "add" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              Simpan aturan
            </button>
            <button
              type="button"
              onClick={() => setAdding(false)}
              className="min-h-11 rounded-xl border border-border px-4 text-xs font-bold text-brand-heading"
            >
              Batal
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
