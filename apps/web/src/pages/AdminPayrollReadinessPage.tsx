// PAY-005: Kesiapan Data Payroll. Whether every employee a monthly period will pay has the
// data the PAY-003 calculation reads, summarised per unit and listed per employee with a
// link to where each finding is fixed. The server decides every finding and whether the
// period may be opened; this screen only shows the answer (AGENTS.md section 4).

import { AlertTriangle, CheckCircle2, Download, ExternalLink, Loader2, RefreshCcw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { AdminShell } from "@/layouts/AdminShell";
import { getCurrentSession } from "@/lib/auth";
import { canAccessAdminPath, hasPermission } from "@/lib/authorization";
import { PayrollApiError } from "@/lib/payroll";
import {
  canFollowFix,
  currentMonth,
  FIX_TARGET_LABELS,
  fixHref,
  getPayrollReadiness,
  payrollReadinessCsvUrl,
  READINESS_READER_PERMISSIONS,
  STATUS_LABELS,
  type ReadinessFinding,
  type ReadinessReport,
  type ReadinessRow,
  type ReadinessScope,
  type ReadinessStatus,
  type ReadinessTarget,
} from "@/lib/payrollReadiness";
import type { AuthSession } from "@/types/hcis";

type StatusFilter = "ISSUES" | ReadinessStatus | "ALL";

const STATUS_FILTERS: Array<[StatusFilter, string]> = [
  ["ISSUES", "Perlu perbaikan"],
  ["BLOCKING", "Menghalangi"],
  ["WARNING", "Peringatan saja"],
  ["READY", "Siap"],
  ["ALL", "Semua"],
];

const NO_UNIT = "__tanpa_unit__";

/** The month or period being checked lives in the query string, so the screen can be shared. */
function readTarget(): ReadinessTarget {
  const params = new URLSearchParams(window.location.search);
  const periodId = params.get("periodId");
  if (periodId && /^[0-9a-f-]{36}$/i.test(periodId)) return { periodId };
  const month = params.get("month");
  return { month: month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : currentMonth() };
}

function writeTarget(target: ReadinessTarget) {
  const url = new URL(window.location.href);
  url.searchParams.delete("periodId");
  url.searchParams.delete("month");
  if ("periodId" in target) url.searchParams.set("periodId", target.periodId);
  else url.searchParams.set("month", target.month);
  window.history.replaceState(null, "", url);
}

function severityClass(severity: ReadinessStatus): string {
  if (severity === "BLOCKING") return "bg-destructive/10 text-destructive";
  if (severity === "WARNING") return "bg-amber-500/10 text-amber-700 dark:text-amber-400";
  return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400";
}

function Badge({ status, label }: { status: ReadinessStatus; label?: string }) {
  return (
    <span className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${severityClass(status)}`}>
      {label ?? STATUS_LABELS[status]}
    </span>
  );
}

export function ReadinessFindingItem({
  finding,
  row,
  periodId,
  session,
}: {
  finding: ReadinessFinding;
  row: ReadinessRow | null;
  periodId: string | null;
  session: AuthSession | null;
}) {
  const href = fixHref(finding.fix, row, periodId);
  // A link the account may not open or act on would only lead to a refusal, so it is not shown.
  const reachable = canFollowFix(session, finding.fix, href);
  return (
    <li className="flex flex-col gap-1 py-2 sm:flex-row sm:items-start sm:gap-3">
      <Badge status={finding.severity} />
      <div className="min-w-0 flex-1">
        <p className="text-sm">{finding.message}</p>
        <p className="text-xs text-muted-foreground">
          <code>{finding.code}</code> · diperbaiki di {FIX_TARGET_LABELS[finding.fix]}
        </p>
      </div>
      {reachable ? (
        <a
          href={href!}
          className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-primary underline"
        >
          Perbaiki <ExternalLink className="h-3 w-3" aria-hidden />
        </a>
      ) : null}
    </li>
  );
}

function SummaryCard({ label, value, tone }: { label: string; value: number; tone?: ReadinessStatus }) {
  return (
    <div className="rounded-lg border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 text-2xl font-semibold tabular-nums ${tone ? severityClass(tone).split(" ").slice(1).join(" ") : ""}`}>
        {value}
      </p>
    </div>
  );
}

export function AdminPayrollReadinessPage() {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [target, setTarget] = useState<ReadinessTarget>(() => readTarget());
  const [scope, setScope] = useState<ReadinessScope | null>(null);
  const [report, setReport] = useState<ReadinessReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ISSUES");
  const [unitFilter, setUnitFilter] = useState<string>("");
  const [codeFilter, setCodeFilter] = useState<string>("");
  const [search, setSearch] = useState("");

  const canRead = READINESS_READER_PERMISSIONS.some((permission) => hasPermission(session, permission));

  useEffect(() => {
    let active = true;
    void getCurrentSession().then((value) => {
      if (active) setSession(value);
    });
    return () => {
      active = false;
    };
  }, []);

  // Only the latest request may fill the screen: switching months quickly must not
  // leave an earlier month's answer on display.
  const latestRequest = useRef(0);

  const load = useCallback(async () => {
    const request = ++latestRequest.current;
    setLoading(true);
    setError(null);
    try {
      const outcome = await getPayrollReadiness(target);
      if (request !== latestRequest.current) return;
      setScope(outcome.scope);
      setReport(outcome.report);
    } catch (cause) {
      if (request !== latestRequest.current) return;
      setScope(null);
      setReport(null);
      setError(cause instanceof PayrollApiError ? cause.message : "Pemeriksaan kesiapan data gagal dimuat.");
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }, [target]);

  useEffect(() => {
    writeTarget(target);
    if (canRead) void load();
  }, [canRead, load, target]);

  const rows = useMemo(() => {
    if (!report) return [];
    const needle = search.trim().toLowerCase();
    return report.rows.filter((row) => {
      if (statusFilter === "ISSUES" && row.status === "READY") return false;
      if (statusFilter !== "ISSUES" && statusFilter !== "ALL" && row.status !== statusFilter) return false;
      if (unitFilter && (row.unitId ?? NO_UNIT) !== unitFilter) return false;
      if (codeFilter && !row.findings.some((finding) => finding.code === codeFilter)) return false;
      if (needle && !`${row.fullName} ${row.employeeNumber}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [report, search, statusFilter, unitFilter, codeFilter]);

  const codes = useMemo(
    () => Object.entries(report?.summary.byCode ?? {}).sort((left, right) => right[1] - left[1]),
    [report],
  );

  const periodId = scope?.periodId ?? null;
  const month = "month" in target ? target.month : scope?.periodMonth.slice(0, 7) ?? currentMonth();

  return (
    <AdminShell
      active="payroll-readiness"
      title="Kesiapan Data Payroll"
      description="Data pegawai yang dibaca perhitungan gaji, diperiksa sebelum periode bulanan dibuka."
    >
      <div className="space-y-6">
        {!canRead && session ? (
          <p className="text-sm text-muted-foreground">Akun ini tidak memiliki izin membaca kesiapan data payroll.</p>
        ) : null}

        {canRead ? (
          <section className="space-y-3 rounded-lg border bg-card p-4">
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-sm">
                <span className="mb-1 block text-muted-foreground">Bulan gaji</span>
                <input
                  type="month"
                  value={month}
                  onChange={(event) => {
                    if (/^\d{4}-\d{2}$/.test(event.target.value)) setTarget({ month: event.target.value });
                  }}
                  className="h-9 rounded-md border bg-background px-3 text-sm"
                />
              </label>
              <button
                type="button"
                onClick={() => void load()}
                disabled={loading}
                className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm disabled:opacity-50"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <RefreshCcw className="h-4 w-4" aria-hidden />}
                Periksa ulang
              </button>
              {report ? (
                <a
                  href={payrollReadinessCsvUrl(target)}
                  className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm font-medium"
                >
                  <Download className="h-4 w-4" aria-hidden /> Unduh CSV
                </a>
              ) : null}
            </div>
            {scope ? (
              <p className="text-xs text-muted-foreground">
                {scope.periodId ? (
                  <>
                    Periode{" "}
                    {canAccessAdminPath(session, `/admin/payroll/${scope.periodId}`) ? (
                      <a href={`/admin/payroll/${scope.periodId}`} className="text-primary underline">
                        {scope.periodMonth.slice(0, 7)}
                      </a>
                    ) : (
                      scope.periodMonth.slice(0, 7)
                    )}{" "}
                    ({scope.periodState}) ·{" "}
                  </>
                ) : (
                  "Belum ada periode untuk bulan ini; dipakai tanggal gajian bawaan · "
                )}
                masa {scope.periodStart} s.d. {scope.periodEnd} · tanggal gajian {scope.payDate}
              </p>
            ) : null}
          </section>
        ) : null}

        {error ? (
          <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <p>{error}</p>
          </div>
        ) : null}

        {report ? (
          <>
            {report.canOpen ? (
              <div role="status" className="flex items-start gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/5 p-3 text-sm text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <p>
                  Tidak ada data penghalang: periode bulan ini dapat dibuka.
                  {report.summary.warningFindings > 0
                    ? ` Masih ada ${report.summary.warningFindings} peringatan yang sebaiknya diperiksa.`
                    : ""}
                </p>
              </div>
            ) : (
              <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <p>
                  Periode belum dapat dibuka.{" "}
                  {report.summary.blocking > 0 ? `${report.summary.blocking} pegawai masih memiliki data penghalang. ` : ""}
                  Selesaikan semua temuan "Menghalangi", lalu periksa ulang.
                </p>
              </div>
            )}

            <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              <SummaryCard label="Pegawai diperiksa" value={report.summary.employeeCount} />
              <SummaryCard label="Ikut perhitungan" value={report.summary.inPayrollCount} />
              <SummaryCard label="Siap" value={report.summary.ready} tone="READY" />
              <SummaryCard label="Menghalangi" value={report.summary.blocking} tone="BLOCKING" />
              <SummaryCard label="Peringatan saja" value={report.summary.warningOnly} tone="WARNING" />
            </section>

            {report.periodFindings.length > 0 ? (
              <section className="rounded-lg border bg-card p-4">
                <h2 className="text-sm font-semibold">Temuan tingkat periode</h2>
                <ul className="mt-2 divide-y">
                  {report.periodFindings.map((finding, index) => (
                    <ReadinessFindingItem
                      key={`${finding.code}-${index}`}
                      finding={finding}
                      row={null}
                      periodId={periodId}
                      session={session}
                    />
                  ))}
                </ul>
              </section>
            ) : null}

            <section className="rounded-lg border bg-card p-4">
              <h2 className="text-sm font-semibold">Ringkasan per unit</h2>
              {report.units.length === 0 ? (
                <p className="mt-2 text-sm text-muted-foreground">Tidak ada pegawai pada bulan ini.</p>
              ) : (
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[28rem] text-sm">
                    <thead>
                      <tr className="border-b text-left text-xs text-muted-foreground">
                        <th className="py-2 pr-3 font-medium">Unit</th>
                        <th className="py-2 pr-3 text-right font-medium">Pegawai</th>
                        <th className="py-2 pr-3 text-right font-medium">Siap</th>
                        <th className="py-2 pr-3 text-right font-medium">Menghalangi</th>
                        <th className="py-2 text-right font-medium">Peringatan</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.units.map((unit) => {
                        const key = unit.unitId ?? NO_UNIT;
                        return (
                          <tr key={key} className="border-b last:border-0">
                            <td className="py-2 pr-3">
                              <button
                                type="button"
                                onClick={() => {
                                  setUnitFilter(key);
                                  setStatusFilter("ALL");
                                }}
                                className="text-left text-primary underline"
                              >
                                {unit.unitName ?? (unit.unitId ? "Unit tidak dikenal" : "Tanpa unit")}
                              </button>
                            </td>
                            <td className="py-2 pr-3 text-right tabular-nums">{unit.employeeCount}</td>
                            <td className="py-2 pr-3 text-right tabular-nums">{unit.ready}</td>
                            <td className={`py-2 pr-3 text-right tabular-nums ${unit.blocking > 0 ? "font-semibold text-destructive" : ""}`}>
                              {unit.blocking}
                            </td>
                            <td className="py-2 text-right tabular-nums">{unit.warningOnly}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="space-y-3 rounded-lg border bg-card p-4">
              <h2 className="text-sm font-semibold">Per pegawai</h2>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="text-sm">
                  <span className="mb-1 block text-muted-foreground">Status</span>
                  <select
                    value={statusFilter}
                    onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
                    className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                  >
                    {STATUS_FILTERS.map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-muted-foreground">Unit</span>
                  <select
                    value={unitFilter}
                    onChange={(event) => setUnitFilter(event.target.value)}
                    className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                  >
                    <option value="">Semua unit</option>
                    {report.units.map((unit) => (
                      <option key={unit.unitId ?? NO_UNIT} value={unit.unitId ?? NO_UNIT}>
                        {unit.unitName ?? (unit.unitId ? "Unit tidak dikenal" : "Tanpa unit")}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-muted-foreground">Jenis temuan</span>
                  <select
                    value={codeFilter}
                    onChange={(event) => setCodeFilter(event.target.value)}
                    className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                  >
                    <option value="">Semua temuan</option>
                    {codes.map(([code, count]) => (
                      <option key={code} value={code}>{code} ({count})</option>
                    ))}
                  </select>
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-muted-foreground">Cari nama atau NIP</span>
                  <input
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                  />
                </label>
              </div>
              <p className="text-xs text-muted-foreground">
                {rows.length} dari {report.rows.length} pegawai ditampilkan.
              </p>
              {rows.length === 0 ? (
                <p className="text-sm text-muted-foreground">Tidak ada pegawai yang cocok dengan saringan ini.</p>
              ) : (
                <ul className="space-y-3">
                  {rows.map((row) => (
                    <li key={row.employmentId ?? `employee-${row.employeeId}`} className="rounded-md border p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-medium">{row.fullName}</p>
                          <p className="text-xs text-muted-foreground">
                            {row.employeeNumber} · {row.unitName ?? "Tanpa unit"} · {row.termCategory ?? "tanpa kategori"}
                            {row.inPayroll ? "" : " · tidak ikut perhitungan"}
                          </p>
                        </div>
                        <Badge status={row.status} />
                      </div>
                      {row.findings.length > 0 ? (
                        <ul className="mt-2 divide-y border-t">
                          {row.findings.map((finding, index) => (
                            <ReadinessFindingItem
                              // The engine can raise one code twice (functional and structural position).
                              key={`${finding.code}-${index}`}
                              finding={finding}
                              row={row}
                              periodId={periodId}
                              session={session}
                            />
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        ) : null}
      </div>
    </AdminShell>
  );
}
