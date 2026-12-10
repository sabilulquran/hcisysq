// PAY-007: Simulasi Kenaikan Gaji. HC or finance types a scenario — a percentage raise of the
// salary scale, or new scale rows — and sees what it would cost per unit and per employee. The
// server runs the payroll engine on today's data and the scenario and changes nothing; this
// screen only sends the scenario and shows the answer (AGENTS.md section 4).

import { Calculator, Download, Loader2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { PaginationBar } from "@/components/PaginationBar";
import { AdminShell } from "@/layouts/AdminShell";
import { getCurrentSession } from "@/lib/auth";
import { hasPermission } from "@/lib/authorization";
import { PayrollApiError } from "@/lib/payroll";
import {
  CATEGORY_LABELS,
  downloadSalarySimulation,
  EDUCATION_LABELS,
  EDUCATION_LEVELS,
  exclusionLabel,
  formatAmount,
  formatChange,
  formatDifference,
  nextMonth,
  NOTE_LABELS,
  parseScaleText,
  runSalarySimulation,
  SIMULATION_READER_PERMISSIONS,
  type EducationLevel,
  type SalarySimulationResponse,
  type SalarySimulationScenario,
  type SimulationTotals,
} from "@/lib/payrollSalarySimulation";
import type { AuthSession } from "@/types/hcis";

const inputClass = "h-9 rounded-md border bg-background px-3 text-sm";

function Figure({ label, totals }: { label: string; totals: SimulationTotals }) {
  return (
    <div className="rounded-lg border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{formatDifference(totals.difference.totalCost)}</p>
      <p className="text-xs text-muted-foreground tabular-nums">
        {formatAmount(totals.current.totalCost)} → {formatAmount(totals.simulated.totalCost)} ({formatChange(totals.totalCostChange)})
      </p>
    </div>
  );
}

export function AdminPayrollSalarySimulationPage() {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [month, setMonth] = useState(nextMonth());
  const [kind, setKind] = useState<"PERCENT" | "SCALE">("PERCENT");
  const [percent, setPercent] = useState("5");
  const [educations, setEducations] = useState<EducationLevel[]>([]);
  const [scaleText, setScaleText] = useState("");
  const [submitted, setSubmitted] = useState<{ month: string; scenario: SalarySimulationScenario } | null>(null);
  const [result, setResult] = useState<SalarySimulationResponse | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [unitId, setUnitId] = useState("");
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState<"employees" | "units" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canRead = SIMULATION_READER_PERMISSIONS.some((permission) => hasPermission(session, permission));

  useEffect(() => {
    let active = true;
    void getCurrentSession().then((value) => {
      if (active) setSession(value);
    });
    return () => {
      active = false;
    };
  }, []);

  // Only the latest request may fill the screen.
  const latestRequest = useRef(0);

  const load = useCallback(async () => {
    if (!submitted) return;
    const request = ++latestRequest.current;
    setLoading(true);
    setError(null);
    try {
      const outcome = await runSalarySimulation({
        ...submitted, page, pageSize, ...(unitId ? { unitId } : {}),
      });
      if (request !== latestRequest.current) return;
      setResult(outcome);
    } catch (cause) {
      if (request !== latestRequest.current) return;
      setResult(null);
      setError(cause instanceof PayrollApiError ? cause.message : "Simulasi gaji gagal dihitung.");
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }, [submitted, page, pageSize, unitId]);

  useEffect(() => {
    if (canRead && submitted) void load();
  }, [canRead, submitted, load]);

  const submit = () => {
    setError(null);
    let scenario: SalarySimulationScenario;
    if (kind === "PERCENT") {
      const value = Number(percent.replace(",", "."));
      if (!Number.isFinite(value) || value === 0) {
        setError("Isi persentase kenaikan, misalnya 5 atau 2,5.");
        return;
      }
      scenario = { kind: "PERCENT", percent: value, ...(educations.length > 0 ? { educations } : {}) };
    } else {
      const parsed = parseScaleText(scaleText);
      if (!parsed.ok) {
        setError(parsed.message);
        return;
      }
      scenario = { kind: "SCALE", scale: parsed.scale };
    }
    setPage(1);
    setUnitId("");
    setSubmitted({ month, scenario });
  };

  const download = async (view: "employees" | "units") => {
    if (!submitted) return;
    setDownloading(view);
    setError(null);
    try {
      await downloadSalarySimulation(submitted, view);
    } catch (cause) {
      setError(cause instanceof PayrollApiError ? cause.message : "Berkas simulasi gagal diunduh.");
    } finally {
      setDownloading(null);
    }
  };

  const report = result?.report;

  return (
    <AdminShell
      active="payroll-salary-simulation"
      title="Simulasi Kenaikan Gaji"
      description="Dampak kenaikan persentase atau skala gaji baru, per unit dan per pegawai. Simulasi tidak mengubah data apa pun."
    >
      <div className="space-y-6">
        {!canRead && session ? (
          <p className="text-sm text-muted-foreground">Akun ini tidak memiliki izin membaca angka gaji per pegawai.</p>
        ) : null}

        {canRead ? (
          <form
            className="space-y-4 rounded-lg border bg-card p-4"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-sm">
                <span className="mb-1 block text-muted-foreground">Bulan gaji</span>
                <input
                  type="month"
                  value={month}
                  onChange={(event) => {
                    if (/^\d{4}-\d{2}$/.test(event.target.value)) setMonth(event.target.value);
                  }}
                  className={inputClass}
                />
              </label>
              <fieldset className="text-sm">
                <legend className="mb-1 text-muted-foreground">Skenario</legend>
                <div className="flex gap-2">
                  {([["PERCENT", "Kenaikan persentase"], ["SCALE", "Skala baru"]] as const).map(([value, label]) => (
                    <label key={value} className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border px-3 ${kind === value ? "border-primary bg-primary/5" : ""}`}>
                      <input type="radio" name="kind" value={value} checked={kind === value} onChange={() => setKind(value)} />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>

            {kind === "PERCENT" ? (
              <div className="space-y-3">
                <label className="block text-sm">
                  <span className="mb-1 block text-muted-foreground">Kenaikan skala gaji pokok (%)</span>
                  <input
                    inputMode="decimal"
                    value={percent}
                    onChange={(event) => setPercent(event.target.value)}
                    className={`${inputClass} w-32`}
                    aria-describedby="percent-help"
                  />
                </label>
                <p id="percent-help" className="text-xs text-muted-foreground">
                  Antara -50 dan 100. Berlaku untuk semua kolom MKG pada pendidikan yang dipilih.
                </p>
                <fieldset className="text-sm">
                  <legend className="mb-1 text-muted-foreground">Pendidikan (kosong = semua)</legend>
                  <div className="flex flex-wrap gap-2">
                    {EDUCATION_LEVELS.map((level) => (
                      <label key={level} className="inline-flex items-center gap-1.5 rounded-md border px-2 py-1">
                        <input
                          type="checkbox"
                          checked={educations.includes(level)}
                          onChange={(event) => setEducations((current) => event.target.checked
                            ? [...current, level]
                            : current.filter((item) => item !== level))}
                        />
                        {EDUCATION_LABELS[level]}
                      </label>
                    ))}
                  </div>
                </fieldset>
              </div>
            ) : (
              <label className="block text-sm">
                <span className="mb-1 block text-muted-foreground">Skala baru, satu baris per pendidikan</span>
                <textarea
                  value={scaleText}
                  onChange={(event) => setScaleText(event.target.value)}
                  rows={5}
                  placeholder={"S1: 2.000.000; 2.100.000; 2.200.000\nSLTA: 1.500.000; 1.550.000"}
                  className="w-full rounded-md border bg-background px-3 py-2 font-mono text-xs"
                />
                <span className="mt-1 block text-xs text-muted-foreground">
                  Nominal per MKG mulai MKG 0, dipisah titik koma. Pendidikan yang tidak ditulis memakai skala yang berlaku.
                </span>
              </label>
            )}

            <button
              type="submit"
              disabled={loading}
              className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Calculator className="h-4 w-4" aria-hidden />}
              Hitung simulasi
            </button>
          </form>
        ) : null}

        {error ? <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{error}</p> : null}

        {report && result ? (
          <>
            <section className="space-y-3">
              <p className="text-xs text-muted-foreground">
                Tanggal gajian {result.scope.payDate}. Angka sebulan sebelum PPh21, dari data pegawai hari ini, tanpa lembur,
                kasbon, dan input periode lain. Biaya yayasan = yang diterima pegawai + iuran BPJS yang disetor + iuran
                pemberi kerja.
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg border bg-card p-3">
                  <p className="text-xs text-muted-foreground">Pegawai disimulasikan</p>
                  <p className="mt-1 text-lg font-semibold tabular-nums">{report.totals.employeeCount}</p>
                  <p className="text-xs text-muted-foreground">{report.totals.affectedCount} terdampak · {report.excluded.length} tidak disimulasikan</p>
                </div>
                <Figure label="Selisih biaya yayasan per bulan" totals={report.totals} />
                <div className="rounded-lg border bg-card p-3">
                  <p className="text-xs text-muted-foreground">Selisih gaji pokok per bulan</p>
                  <p className="mt-1 text-lg font-semibold tabular-nums">{formatDifference(report.totals.difference.basic)}</p>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {formatAmount(report.totals.current.basic)} → {formatAmount(report.totals.simulated.basic)}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {(["units", "employees"] as const).map((view) => (
                  <button
                    key={view}
                    type="button"
                    onClick={() => void download(view)}
                    disabled={downloading !== null}
                    className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm font-medium disabled:opacity-50"
                  >
                    {downloading === view ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />}
                    {view === "units" ? "Unduh CSV per unit" : "Unduh CSV per pegawai"}
                  </button>
                ))}
              </div>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-semibold">Per unit</h2>
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full min-w-[640px] text-sm">
                  <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">Unit</th>
                      <th className="px-3 py-2 text-right">Pegawai</th>
                      <th className="px-3 py-2 text-right">Terdampak</th>
                      <th className="px-3 py-2 text-right">Biaya sekarang</th>
                      <th className="px-3 py-2 text-right">Biaya simulasi</th>
                      <th className="px-3 py-2 text-right">Selisih</th>
                      <th className="px-3 py-2 text-right">Perubahan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.units.map((unit) => (
                      <tr key={unit.unitId ?? "tanpa-unit"} className="border-t">
                        <td className="px-3 py-2">{unit.unitName ?? "Tanpa unit"}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{unit.employeeCount}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{unit.affectedCount}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatAmount(unit.current.totalCost)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatAmount(unit.simulated.totalCost)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatDifference(unit.difference.totalCost)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatChange(unit.totalCostChange)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="space-y-2">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <h2 className="text-base font-semibold">Per pegawai</h2>
                <label className="text-sm">
                  <span className="mb-1 block text-muted-foreground">Unit</span>
                  <select
                    value={unitId}
                    onChange={(event) => {
                      setUnitId(event.target.value);
                      setPage(1);
                    }}
                    className={inputClass}
                  >
                    <option value="">Semua unit</option>
                    {report.units.map((unit) => (
                      <option key={unit.unitId ?? "none"} value={unit.unitId ?? "none"}>{unit.unitName ?? "Tanpa unit"}</option>
                    ))}
                  </select>
                </label>
              </div>
              {report.rows.length === 0 ? (
                <p className="text-sm text-muted-foreground">Tidak ada pegawai yang disimulasikan untuk pilihan ini.</p>
              ) : (
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full min-w-[760px] text-sm">
                    <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2">Pegawai</th>
                        <th className="px-3 py-2">Unit</th>
                        <th className="px-3 py-2">Pendidikan · MKG</th>
                        <th className="px-3 py-2 text-right">Gaji pokok</th>
                        <th className="px-3 py-2 text-right">Bruto</th>
                        <th className="px-3 py-2 text-right">Selisih biaya</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.rows.map((row) => (
                        <tr key={row.employmentId} className="border-t align-top">
                          <td className="px-3 py-2">
                            <p className="font-medium">{row.fullName}</p>
                            <p className="text-xs text-muted-foreground">{row.employeeNumber} · {CATEGORY_LABELS[row.category]}</p>
                            {row.notes.length > 0 ? (
                              <p className="text-xs text-amber-700">{row.notes.map((code) => NOTE_LABELS[code] ?? code).join("; ")}</p>
                            ) : null}
                          </td>
                          <td className="px-3 py-2">{row.unitName ?? "Tanpa unit"}</td>
                          <td className="px-3 py-2">{row.education ? EDUCATION_LABELS[row.education] : "—"} · {row.mkg}</td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {formatAmount(row.simulated.basic)}
                            <span className="block text-xs text-muted-foreground">dari {formatAmount(row.current.basic)}</span>
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {formatAmount(row.simulated.gross)}
                            <span className="block text-xs text-muted-foreground">dari {formatAmount(row.current.gross)}</span>
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">{formatDifference(row.difference.totalCost)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <PaginationBar
                page={result.rowsPage.page}
                pageSize={result.rowsPage.pageSize}
                total={result.rowsPage.total}
                loading={loading}
                onPageChange={setPage}
                onPageSizeChange={(size) => {
                  setPageSize(size);
                  setPage(1);
                }}
              />
            </section>

            {report.excluded.length > 0 ? (
              <details className="rounded-lg border bg-card p-3 text-sm">
                <summary className="cursor-pointer font-medium">{report.excluded.length} pegawai tidak disimulasikan</summary>
                <p className="mt-2 text-xs text-muted-foreground">
                  Honorer tidak dibayar dari skala gaji, jadi tidak terdampak. Data yang belum lengkap diperbaiki di
                  Kesiapan Data Payroll; yang tertolak hanya karena skenario berarti skala baru tidak mencakup MKG atau
                  pendidikan mereka.
                </p>
                <ul className="mt-2 space-y-1">
                  {report.excluded.map((item) => (
                    <li key={item.employmentId}>
                      {item.fullName} ({item.employeeNumber}) · {item.unitName ?? "Tanpa unit"} · {exclusionLabel(item)}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        ) : null}
      </div>
    </AdminShell>
  );
}
