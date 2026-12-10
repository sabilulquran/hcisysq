import { AlertTriangle, Download, Loader2, RefreshCcw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "@tanstack/react-router";

import { PeriodInputsPanel } from "@/components/payroll/PeriodInputsPanel";
import { Pph21ReportPanel } from "@/components/payroll/Pph21ReportPanel";
import { AdminShell } from "@/layouts/AdminShell";
import { getCurrentSession } from "@/lib/auth";
import { canAccessAdminPath, hasPermission } from "@/lib/authorization";
import {
  draftPayrollPayslips,
  formatRupiah,
  getPayrollPeriod,
  employeeLabel,
  getPayrollReport,
  getPayrollResults,
  getPayrollTransfers,
  getPayrollVariance,
  payrollActionLabel,
  payrollPeriodTitle,
  payrollOperationLabel,
  payrollStateLabel,
  payrollTransfersCsvUrl,
  publishPayrollPayslips,
  resolvePayrollAttendanceInputs,
  thrAverageWageNote,
  transitionPayrollPeriod,
  PayrollApiError,
  type PayrollEmployeeIdentity,
  type PayrollPeriod,
  type PayrollPeriodAction,
  type PayrollPeriodOperation,
  type PayrollPeriodTransition,
  type PayrollReport,
  type PayrollResult,
  type PayrollTransferRow,
  type PayrollVarianceRow,
} from "@/lib/payroll";
import type { AuthSession } from "@/types/hcis";

/** Not an API code: the screen did not ask, because readAccess says the answer is always 403. */
const PANEL_HIDDEN = "PANEL_HIDDEN";

/**
 * What to say when a panel came back refused. A period still being worked on is
 * not an error, and neither is a permission someone does not hold; both are
 * facts a reviewer needs rather than a blank space.
 */
function panelNote(key: string, outcome: PromiseSettledResult<unknown>): Record<string, string> {
  if (outcome.status === "fulfilled") return {};
  const reason = outcome.reason;
  if (reason instanceof PayrollApiError) {
    // A panel the actor may never open is hidden, not explained.
    if (reason.code === PANEL_HIDDEN) return {};
    if (reason.code === "PAYROLL_NOT_APPROVED_YET") {
      return { [key]: "Angka periode ini baru terbuka setelah periode disahkan." };
    }
    if (reason.code === "PAYROLL_FORBIDDEN") {
      return { [key]: "Anda tidak memiliki akses untuk bagian ini." };
    }
    return { [key]: reason.message };
  }
  return { [key]: "Bagian ini gagal dimuat." };
}

const VARIANCE_LABELS: Record<PayrollVarianceRow["kind"], string> = {
  COMPONENT: "Komponen berubah",
  NEW_EMPLOYEE: "Pegawai baru",
  LEAVING_EMPLOYEE: "Pegawai keluar",
  LARGE_MANUAL_INPUT: "Input manual besar",
};

const NO_READ_ACCESS = { report: false, perPerson: false, transfers: false };

/**
 * PAY-003 §7.6: the PAYSLIP_LAYOUT version in force on this period's pay date does not parse.
 * The rekap falls back to the earlier layout, but "Siapkan slip" refuses, so the screen says it
 * here instead of letting HC find out at drafting time.
 */
export const payslipLayoutUnreadableNote =
  "Kebijakan tata letak slip (PAYSLIP_LAYOUT) yang berlaku pada tanggal gajian periode ini tidak terbaca. "
  + "Siapkan slip akan ditolak sampai isi kebijakan itu diperbaiki di /admin/payroll/reference → Kebijakan.";

/**
 * PAY-003 §7.6.6 S9: where the slip totals of the rekap come from. HC has to be able to tell a
 * figure read from the slips in the employees' hands from one derived from the policy in force,
 * because only the first is what a pegawai can check against their own slip.
 */
export const payslipTotalsSourceNote: Record<"SLIP" | "KEBIJAKAN", string> = {
  SLIP: "Total di slip dibaca dari slip periode ini yang sudah disiapkan.",
  KEBIJAKAN:
    "Slip periode ini belum disiapkan untuk semua penerima, sehingga total di slip diturunkan dari kebijakan tata letak "
    + "yang berlaku pada tanggal gajian — bukan dibaca dari slip — dan dapat berbeda dari slip yang sudah dipegang pegawai.",
};

export function AdminPayrollPeriodPage() {
  const { periodId } = useParams({ from: "/admin/payroll/$periodId" });
  const [session, setSession] = useState<AuthSession | null>(null);
  const [period, setPeriod] = useState<PayrollPeriod | null>(null);
  const [transitions, setTransitions] = useState<PayrollPeriodTransition[]>([]);
  const [results, setResults] = useState<PayrollResult[]>([]);
  const [report, setReport] = useState<PayrollReport | null>(null);
  const [variances, setVariances] = useState<PayrollVarianceRow[]>([]);
  const [transfers, setTransfers] = useState<PayrollTransferRow[] | null>(null);
  const [identities, setIdentities] = useState<Map<string, PayrollEmployeeIdentity>>(new Map());
  const [panelNotes, setPanelNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Which panels this actor may open at all is the server's answer (PAY-003 section 7.3), so the
  // screen keeps no copy of the permission table. A panel the actor may never read is not shown;
  // one that is only closed for now (not approved yet) still says why.
  const access = period?.readAccess ?? NO_READ_ACCESS;
  const canReadTransfers = access.transfers;
  const canManageInputs = hasPermission(session, "payroll.inputs.manage");
  const canOpenPph21 = access.perPerson;
  // PAY-005: a monthly period is checked before it opens; the check has its own screen.
  const canOpenReadiness = canAccessAdminPath(session, "/admin/payroll/readiness");
  const readinessHref = `/admin/payroll/readiness?periodId=${encodeURIComponent(periodId)}`;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const detail = await getPayrollPeriod(periodId);
      setPeriod(detail.period);
      setTransitions(detail.transitions);

      // Each of these is refused on its own terms (not approved yet, no
      // permission), so one closed door must not blank the whole screen — and a
      // closed door must say so, or a director approves a period that looks
      // empty rather than unreadable. The transfer list is not fetched here: it
      // carries account numbers and every read of it is recorded, so it is
      // opened deliberately.
      // A panel this actor may never open is not requested at all (section 7.3): asking would
      // only earn a 403 and a note about a door that is not theirs. An older API build without
      // readAccess is asked for everything, as before.
      const allowed = detail.period.readAccess ?? { report: true, perPerson: true, transfers: true };
      const skipped = Promise.reject(new PayrollApiError("", PANEL_HIDDEN));
      skipped.catch(() => undefined);
      const [resultsOutcome, reportOutcome, varianceOutcome] = await Promise.allSettled([
        allowed.perPerson ? getPayrollResults(periodId) : skipped,
        allowed.report ? getPayrollReport(periodId) : skipped,
        allowed.perPerson ? getPayrollVariance(periodId) : skipped,
      ]);
      setResults(resultsOutcome.status === "fulfilled" ? resultsOutcome.value.results : []);
      // Results and variance carry the same identity list; whichever the actor
      // is allowed to read names the people on the other.
      const named = [
        ...(resultsOutcome.status === "fulfilled" ? (resultsOutcome.value.employees ?? []) : []),
        ...(varianceOutcome.status === "fulfilled" ? (varianceOutcome.value.employees ?? []) : []),
      ];
      setIdentities(new Map(named.map((entry) => [entry.employmentId, entry])));
      setReport(reportOutcome.status === "fulfilled" ? reportOutcome.value.report : null);
      setVariances(varianceOutcome.status === "fulfilled" ? varianceOutcome.value.variances : []);
      setTransfers(null);
      setPanelNotes({
        ...panelNote("results", resultsOutcome),
        ...panelNote("report", reportOutcome),
        ...panelNote("variance", varianceOutcome),
      });
    } catch (cause) {
      setError(cause instanceof PayrollApiError ? cause.message : "Periode gagal dimuat.");
    } finally {
      setLoading(false);
    }
  }, [periodId]);

  useEffect(() => {
    let active = true;
    void getCurrentSession().then((value) => {
      if (active) setSession(value);
    });
    void load();
    return () => {
      active = false;
    };
  }, [load]);

  async function run(label: string, work: () => Promise<string | null>) {
    setBusy(label);
    setError(null);
    setErrorCode(null);
    setNotice(null);
    try {
      const message = await work();
      if (message) setNotice(message);
      await load();
    } catch (cause) {
      setError(cause instanceof PayrollApiError ? cause.message : "Tindakan gagal diproses.");
      setErrorCode(cause instanceof PayrollApiError ? cause.code : null);
    } finally {
      setBusy(null);
    }
  }

  function handleAction(action: PayrollPeriodAction) {
    let reason: string | undefined;
    // Which actions carry a reason is the server's table, not the screen's.
    if (period?.reasonRequiredActions.includes(action)) {
      const answer = window.prompt(`Alasan untuk "${payrollActionLabel(action)}"`);
      if (answer === null || answer.trim().length === 0) return;
      reason = answer.trim();
    }
    void run(action, async () => {
      const outcome = await transitionPayrollPeriod(periodId, action, reason);
      return `Periode sekarang ${payrollStateLabel(outcome.period.state)}.`;
    });
  }

  function handleOperation(operation: PayrollPeriodOperation) {
    void run(operation, async () => {
      if (operation === "resolve_attendance") {
        const outcome = await resolvePayrollAttendanceInputs(periodId);
        return `Lembur ${outcome.overtimeCount} pegawai, kehadiran ${outcome.attendanceCount} pegawai; ${outcome.clearedCount} baris lama dihapus.`;
      }
      if (operation === "draft_payslips") {
        const outcome = await draftPayrollPayslips(periodId);
        const conflicts = outcome.importConflicts.length;
        return `Slip disiapkan: ${outcome.drafted} baru, ${outcome.revised} revisi, ${outcome.alreadyCurrent} tidak berubah${
          conflicts > 0 ? `; ${conflicts} pegawai memakai slip batch impor dan dilewati.` : "."
        }`;
      }
      const outcome = await publishPayrollPayslips(periodId);
      return `${outcome.published} slip diterbitkan.`;
    });
  }

  if (loading && !period) {
    return (
      <AdminShell active="payroll" title="Payroll" description="Memuat periode…">
        <p className="text-sm text-muted-foreground">Memuat periode…</p>
      </AdminShell>
    );
  }

  if (!period) {
    return (
      <AdminShell active="payroll" title="Payroll" description="Periode tidak ditemukan.">
        <p className="text-sm text-muted-foreground">{error ?? "Periode tidak ditemukan."}</p>
      </AdminShell>
    );
  }

  return (
    <AdminShell
      active="payroll"
      title={payrollPeriodTitle(period)}
      description={
        period.kind === "THR"
          ? `Tanggal bayar ${period.payDate} · hari raya ${period.holidayDate ?? "—"} · upah satu bulan, proporsional bila masa kerja di bawah 12 bulan`
          : `Tanggal gajian ${period.payDate} · cutoff ${period.cutoffStart} s.d. ${period.cutoffEnd}`
      }
    >
      <div className="space-y-6">
        {error ? (
          <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <p>
              {error}
              {errorCode === "PAYROLL_READINESS_BLOCKED" && canOpenReadiness ? (
                <>
                  {" "}
                  <a href={readinessHref} className="font-medium underline">Buka Kesiapan Data Payroll</a>
                </>
              ) : null}
            </p>
          </div>
        ) : null}
        {period.kind !== "THR" && period.state === "DRAFT" && canOpenReadiness ? (
          <p className="rounded-md border bg-card p-3 text-sm text-muted-foreground">
            Sebelum periode ini dibuka untuk input, data pegawai diperiksa lebih dulu; periode tidak dapat dibuka
            selama ada data yang menghalangi perhitungan.{" "}
            <a href={readinessHref} className="font-medium text-primary underline">Periksa kesiapan data</a>
          </p>
        ) : null}
        {period.kind !== "THR" && (period.state === "COLLECTING" || period.state === "CALCULATED") && canOpenReadiness ? (
          <p className="text-sm text-muted-foreground">
            Data pegawai diperiksa lagi setiap kali gaji dihitung dan saat periode diajukan; pengajuan ditolak
            selama ada data yang menghalangi. Setelah mengubah profil atau kepegawaian,{" "}
            <a href={readinessHref} className="font-medium text-primary underline">periksa ulang kesiapan data</a>{" "}
            lalu hitung ulang.
          </p>
        ) : null}
        {notice ? (
          <p role="status" className="rounded-md border border-emerald-500/40 bg-emerald-500/5 p-3 text-sm text-emerald-700 dark:text-emerald-400">
            {notice}
          </p>
        ) : null}

        <section className="rounded-lg border bg-card p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border px-2 py-0.5 text-xs">{payrollStateLabel(period.state)}</span>
            <span className="text-xs text-muted-foreground">{period.resultCount} pegawai dihitung</span>
            {period.blockerCount > 0 ? (
              <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs text-destructive">
                {period.blockerCount} blocker
              </span>
            ) : null}
            {period.resultCount > 0 && !period.hasCurrentCalculation ? (
              <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-400">
                input berubah sejak perhitungan terakhir
              </span>
            ) : null}
            {period.reopenCount > 0 ? (
              <span className="text-xs text-muted-foreground">dibuka ulang {period.reopenCount}×</span>
            ) : null}
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            {period.availableActions.map((action) => (
              <button
                key={action}
                type="button"
                onClick={() => handleAction(action)}
                disabled={busy !== null}
                aria-busy={busy === action}
                className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm disabled:opacity-50"
              >
                {busy === action ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                {payrollActionLabel(action)}
              </button>
            ))}
            {period.availableOperations.map((operation) => (
              <button
                key={operation}
                type="button"
                onClick={() => handleOperation(operation)}
                disabled={busy !== null}
                aria-busy={busy === operation}
                className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm disabled:opacity-50"
              >
                {busy === operation ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : operation === "resolve_attendance" ? (
                  <RefreshCcw className="h-4 w-4" aria-hidden />
                ) : null}
                {payrollOperationLabel(operation)}
              </button>
            ))}
          </div>
        </section>

        {/* Each input row is one person's rapel or penyesuaian, so the panel follows the
            per-person read (section 7.3). */}
        {access.perPerson || canManageInputs ? (
          <PeriodInputsPanel
            period={period}
            identities={identities}
            canManage={canManageInputs}
            onChanged={() => void load()}
          />
        ) : null}

        {panelNotes.report ? (
          <p className="rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground">{panelNotes.report}</p>
        ) : null}
        {report ? (
          <section className="rounded-lg border bg-card p-4">
            <h2 className="text-sm font-semibold">Rekap periode</h2>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-muted-foreground">Penerima</dt>
                <dd className="font-medium">{report.totals.employeeCount}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Bruto</dt>
                <dd className="font-medium">{formatRupiah(report.totals.gross)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Potongan</dt>
                <dd className="font-medium">{formatRupiah(report.totals.deductions)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Netto</dt>
                <dd className="font-medium">{formatRupiah(report.totals.net)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Dibayar</dt>
                <dd className="font-medium">{formatRupiah(report.totals.payable)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Biaya yayasan</dt>
                <dd className="font-medium">{formatRupiah(report.totals.employerCost)}</dd>
              </div>
              {report.employerCostSummary ? (
                <>
                  <div>
                    <dt className="text-muted-foreground">BPJS Kesehatan ditanggung yayasan</dt>
                    <dd className="font-medium">{formatRupiah(report.employerCostSummary.bpjsKesehatan)}</dd>
                  </div>
                  {report.employerCostSummary.bpjsKetenagakerjaan &&
                  report.employerCostSummary.bpjsKetenagakerjaan !== "0" ? (
                    <div>
                      <dt className="text-muted-foreground">BPJS Ketenagakerjaan ditanggung yayasan</dt>
                      <dd className="font-medium">{formatRupiah(report.employerCostSummary.bpjsKetenagakerjaan)}</dd>
                    </div>
                  ) : null}
                  <div>
                    <dt className="text-muted-foreground">PPh21 ditanggung yayasan</dt>
                    <dd className="font-medium">{formatRupiah(report.employerCostSummary.pph21)}</dd>
                  </div>
                </>
              ) : null}
              {report.payslipTotals?.employerBlock ? (
                <>
                  <div>
                    <dt className="text-muted-foreground">Total pendapatan di slip</dt>
                    <dd className="font-medium">{formatRupiah(report.payslipTotals.gross)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Total potongan di slip</dt>
                    <dd className="font-medium">{formatRupiah(report.payslipTotals.deductions)}</dd>
                  </div>
                </>
              ) : null}
            </dl>
            {report.payslipTotals?.employerBlock ? (
              <p className="mt-3 text-xs text-muted-foreground">
                Bruto dan potongan hasil perhitungan masih memuat tunjangan dan iuran BPJS Kesehatan yang ditanggung
                yayasan. Slip periode ini menampilkannya di blok "Ditanggung yayasan", sehingga total di slip lebih
                kecil sebesar iuran itu; netto dan nilai dibayar sama.
              </p>
            ) : null}
            {/* Only where the rekap actually makes a claim about the slips: with the earlier
                layout everywhere, the slip totals and the calculation's are the same figure. */}
            {report.payslipTotals?.source
            && (report.payslipTotals.employerBlock || report.payslipTotals.layoutUnreadable) ? (
              <p
                className={`mt-3 text-xs ${
                  report.payslipTotals.source === "SLIP" ? "text-muted-foreground" : "text-warning-ink"
                }`}
              >
                {payslipTotalsSourceNote[report.payslipTotals.source]}
              </p>
            ) : null}
            {report.payslipTotals?.layoutUnreadable ? (
              <p className="mt-3 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
                {payslipLayoutUnreadableNote}
              </p>
            ) : null}
          </section>
        ) : null}

        {panelNotes.variance ? (
          <p className="rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground">{panelNotes.variance}</p>
        ) : null}
        {variances.length > 0 ? (
          <section className="rounded-lg border bg-card">
            <header className="border-b px-4 py-3">
              <h2 className="text-sm font-semibold">Perlu ditinjau</h2>
              <p className="text-xs text-muted-foreground">
                Perbandingan dengan periode sebelumnya, disaring ambang kebijakan.
              </p>
            </header>
            <ul className="divide-y text-sm">
              {variances.map((row) => (
                <li key={`${row.employmentId}-${row.componentCode ?? row.kind}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                  <span>
                    <span className="font-medium">{employeeLabel(row.employmentId, identities)}</span>
                    <span className="block text-xs text-muted-foreground">
                      {VARIANCE_LABELS[row.kind]}
                      {row.componentCode ? ` · ${row.componentCode}` : ""}
                    </span>
                  </span>
                  <span className="text-muted-foreground">
                    {formatRupiah(row.previousAmount)} → {formatRupiah(row.currentAmount)}{" "}
                    <span className="font-medium text-foreground">({formatRupiah(row.delta)})</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {panelNotes.results ? (
          <p className="rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground">{panelNotes.results}</p>
        ) : null}
        {results.length > 0 ? (
          <section className="rounded-lg border bg-card">
            <header className="border-b px-4 py-3">
              <h2 className="text-sm font-semibold">Hasil per pegawai</h2>
            </header>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="sq-eyebrow bg-muted/50 text-left text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-4 py-2">Pegawai</th>
                    <th scope="col" className="px-4 py-2 text-right">Bruto</th>
                    <th scope="col" className="px-4 py-2 text-right">Potongan</th>
                    <th scope="col" className="px-4 py-2 text-right">Dibayar</th>
                    <th scope="col" className="px-4 py-2">Catatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {results.map((result) => (
                    <tr key={result.employmentId}>
                      <td className="px-4 py-2">{employeeLabel(result.employmentId, identities)}</td>
                      <td className="px-4 py-2 text-right">{formatRupiah(result.gross)}</td>
                      <td className="px-4 py-2 text-right">{formatRupiah(result.deductions)}</td>
                      <td className="px-4 py-2 text-right font-medium">{formatRupiah(result.payable)}</td>
                      <td className="px-4 py-2">
                        {result.blockers.length > 0 ? (
                          <span className="text-destructive">{result.blockers.map((blocker) => blocker.code).join(", ")}</span>
                        ) : result.payFactorReason !== "none" ? (
                          <span className="text-muted-foreground">
                            {result.payFactorReason === "proration" ? "Prorata" : "Masa kerja awal"}
                          </span>
                        ) : null}
                        {/* PAY-003-THR T5: an honorarium worker's THR rests on an average wage; the
                            row says where it came from and what the system covers. A blocked row
                            also says, in words, what is missing. */}
                        {result.thrAverageWage ? (
                          <span className="mt-1 block text-xs text-muted-foreground">
                            {result.blockers
                              .filter((blocker) =>
                                [
                                  "THR_AVERAGE_WAGE_INCOMPLETE",
                                  "THR_AVERAGE_WAGE_NO_PAID_MONTH",
                                ].includes(blocker.code),
                              )
                              .map((blocker) => blocker.message)
                              .concat(thrAverageWageNote(result.thrAverageWage))
                              .join(" ")}
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}

        {canReadTransfers ? (
          <section className="rounded-lg border bg-card">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold">Daftar transfer</h2>
                <p className="text-xs text-muted-foreground">
                  {transfers === null
                    ? "Berisi nomor rekening; setiap pembukaan dicatat sebagai akses sensitif."
                    : `${transfers.length} penerima.`}
                </p>
              </div>
              <span className="flex gap-2">
                {transfers === null ? (
                  <button
                    type="button"
                    onClick={() =>
                      void run("transfers", async () => {
                        const outcome = await getPayrollTransfers(periodId);
                        setTransfers(outcome.transfers);
                        return null;
                      })
                    }
                    disabled={busy !== null}
                    aria-busy={busy === "transfers"}
                    className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm disabled:opacity-50"
                  >
                    {busy === "transfers" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                    Buka daftar transfer
                  </button>
                ) : null}
                <a
                  href={payrollTransfersCsvUrl(periodId)}
                  className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm"
                >
                  <Download className="h-4 w-4" aria-hidden />
                  Unduh CSV
                </a>
              </span>
            </header>
            <div className={transfers === null ? "hidden" : "overflow-x-auto"}>
              <table className="w-full text-sm">
                <caption className="sr-only">Daftar penerima transfer periode ini</caption>
                <thead className="sq-eyebrow bg-muted/50 text-left text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-4 py-2">NIP</th>
                    <th scope="col" className="px-4 py-2">Nama</th>
                    <th scope="col" className="px-4 py-2">Bank</th>
                    <th scope="col" className="px-4 py-2">Rekening</th>
                    <th scope="col" className="px-4 py-2 text-right">Dibayar</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(transfers ?? []).map((row) => (
                    <tr key={row.employeeNumber}>
                      <td className="px-4 py-2 font-mono text-xs">{row.employeeNumber}</td>
                      <td className="px-4 py-2">{row.fullName}</td>
                      <td className="px-4 py-2">{row.bankName ?? "—"}</td>
                      <td className="px-4 py-2 font-mono text-xs">{row.bankAccountNumber ?? "—"}</td>
                      <td className="px-4 py-2 text-right font-medium">{formatRupiah(row.payable)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}

        {/* Keyed by version: a transition closes the panel again, so a report
            opened before a reopen never stays on screen after it. */}
        {canOpenPph21 ? <Pph21ReportPanel key={`${periodId}:${period.version}`} periodId={periodId} /> : null}

        {transitions.length > 0 ? (
          <section className="rounded-lg border bg-card">
            <header className="border-b px-4 py-3">
              <h2 className="text-sm font-semibold">Riwayat keputusan</h2>
            </header>
            <ul className="divide-y text-sm">
              {transitions.map((entry) => (
                <li key={`${entry.occurredAt}-${entry.action}`} className="px-4 py-2">
                  <span className="font-medium">{payrollActionLabel(entry.action as PayrollPeriodAction)}</span>
                  <span className="text-muted-foreground">
                    {" "}
                    · {entry.fromState} → {entry.toState}
                  </span>
                  {entry.reason ? <p className="text-muted-foreground">“{entry.reason}”</p> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </AdminShell>
  );
}
