import { AlertTriangle, ArrowLeft, CheckCircle2, Download, FileSpreadsheet, Upload } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { PaginationBar } from "@/components/PaginationBar";
import { WizardDone } from "@/components/wizard/WizardDone";
import { WizardSteps } from "@/components/wizard/WizardSteps";
import { AdminShell } from "@/layouts/AdminShell";
import {
  AdminApiError,
  commitEmployeeImport,
  getEmployeeImport,
  previewEmployeeImport,
  type EmployeeImportCommitResult,
  type EmployeeImportPreview,
  type EmployeeImportRowFilter,
} from "@/lib/adminEmployees";
import { useWizardStep } from "@/lib/useWizardStep";

/** UX-FLOW-001: unggah → periksa → selesai, one step per screen (`?langkah=`). */
const STEPS = ["unggah", "periksa", "selesai"] as const;
const STEP_LABELS = ["Unggah berkas", "Periksa", "Selesai"] as const;

const CSV_TEMPLATE = [
  "NIP,NAMA,STATUS AKTIF,STATUS KEPEGAWAIAN,UNIT,JABATAN,JENIS KEPEGAWAIAN,JABATAN FUNGSIONAL,JABATAN STRUKTURAL,EMAIL,NO HP,PENDIDIKAN TERAKHIR,TMT,TAHUN KELUAR (TTTT-BB)",
  "YSQ-DEMO-001,Pegawai Contoh,Aktif,Tetap,Unit Contoh,Jabatan Contoh,Tetap,-,-,pegawai.contoh@example.test,081234567890,S1,2026-01-01,",
].join("\r\n");

function summaryCard(label: string, value: number, tone: "neutral" | "good" | "warn" | "error") {
  const toneClass =
    tone === "good"
      ? "bg-success-soft text-success-ink"
      : tone === "warn"
        ? "bg-warning-soft text-warning-ink"
        : tone === "error"
          ? "bg-danger-soft text-danger-ink"
          : "bg-surface text-foreground";
  return (
    <div className={`rounded-xl px-4 py-3 ${toneClass}`}>
      <p className="text-xs font-semibold opacity-70">{label}</p>
      <p className="mt-1 text-xl font-bold">{value}</p>
    </div>
  );
}

export function AdminEmployeeImportPage() {
  const { step, index, goTo } = useWizardStep(STEPS);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<EmployeeImportPreview | null>(null);
  const [committed, setCommitted] = useState<EmployeeImportCommitResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [rowFilter, setRowFilter] = useState<EmployeeImportRowFilter>("all");
  const [rowsLoading, setRowsLoading] = useState(false);
  // Only the newest page request may land, so quick clicks cannot show an older page last.
  const rowsRequest = useRef(0);

  // A later step cannot open without the data of the step before it (e.g. after a refresh).
  useEffect(() => {
    if (step === "periksa" && !preview) goTo("unggah", { replace: true });
    if (step === "selesai" && !committed) goTo("unggah", { replace: true });
  }, [step, preview, committed, goTo]);

  // The file input is re-created on the upload step, so a file chosen earlier is no longer shown there.
  useEffect(() => {
    if (step === "unggah") setFile(null);
  }, [step]);

  const showError = (message: string) => {
    setError(message);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Counts come from the server for the whole import; only the row table is paged (ENG-LIST-001).
  const validationSummary = preview?.issueSummary ?? [];
  const skipCount = preview?.skipCount ?? 0;

  const loadRows = async (page: number, filter: EmployeeImportRowFilter, pageSize = preview?.pagination.pageSize) => {
    if (!preview) return;
    const request = ++rowsRequest.current;
    setRowsLoading(true);
    setError(null);
    try {
      const next = await getEmployeeImport(preview.importId, { page, pageSize, filter });
      if (request !== rowsRequest.current) return;
      // Keep the commit outcome this screen already knows about.
      setPreview((current) => (current ? { ...next, status: current.status, committedAt: current.committedAt } : next));
      setRowFilter(filter);
    } catch (cause) {
      setError(cause instanceof AdminApiError ? cause.message : "Baris yang diperiksa tidak dapat dimuat.");
    } finally {
      setRowsLoading(false);
    }
  };

  const handlePreview = async (event: FormEvent) => {
    event.preventDefault();
    if (!file) return;

    setLoading(true);
    setError(null);
    setPreview(null);
    setCommitted(null);
    setRowFilter("all");
    try {
      setPreview(await previewEmployeeImport(file));
      goTo("periksa");
    } catch (cause) {
      showError(
        cause instanceof AdminApiError
          ? cause.message
          : "Berkas impor tidak dapat diperiksa.",
      );
    } finally {
      setLoading(false);
    }
  };

  const handleCommit = async () => {
    if (!preview || preview.errorCount > 0 || preview.status !== "previewed") return;

    setCommitting(true);
    setError(null);
    try {
      const result = await commitEmployeeImport(preview.importId);
      setCommitted(result);
      setPreview((current) =>
        current
          ? { ...current, status: result.status, committedAt: result.committedAt }
          : current,
      );
      goTo("selesai", { replace: true });
    } catch (cause) {
      showError(
        cause instanceof AdminApiError
          ? cause.message
          : "Impor tidak dapat disimpan.",
      );
    } finally {
      setCommitting(false);
    }
  };

  const changeFile = () => {
    setPreview(null);
    setCommitted(null);
    setError(null);
    goTo("unggah");
  };

  const startOver = () => {
    setPreview(null);
    setCommitted(null);
    setError(null);
    goTo("unggah", { replace: true });
  };

  return (
    <AdminShell
      active="import"
      title="Impor Pegawai"
      description="Format yang disarankan adalah CSV UTF-8; XLSX tetap dapat dipakai. Data pegawai tidak berubah sebelum Anda mengonfirmasi."
    >
      <WizardSteps steps={STEP_LABELS} current={index} />

      {error ? (
        <div role="alert" className="mt-4 flex gap-3 rounded-2xl border border-danger-line bg-danger-soft p-4 text-sm text-danger-ink">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <p>{error}</p>
        </div>
      ) : null}

      {step === "unggah" ? (
        <section className="mt-5 rounded-2xl border border-border/70 bg-surface-raised p-5 shadow-[var(--shadow-soft)]">
          <div className="mb-4 flex flex-col gap-3 rounded-xl border border-brand-primary/20 bg-brand-primary-pale/60 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-bold text-brand-heading">Gunakan CSV untuk impor rutin</p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                CSV lebih aman karena tidak membawa rumus, format tanggal Excel, sel gabungan, atau baris tersembunyi. XLSX tetap dapat dipakai untuk berkas lama.
              </p>
            </div>
            <a
              href={`data:text/csv;charset=utf-8,${encodeURIComponent(CSV_TEMPLATE)}`}
              download="template-import-pegawai.csv"
              className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-brand-primary/30 bg-surface-raised px-4 text-sm font-bold text-brand-primary-deep"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Template CSV
            </a>
          </div>

          <form onSubmit={handlePreview} className="grid gap-4 lg:grid-cols-[1fr_auto] lg:items-end">
            <label className="block">
              <span className="mb-2 block text-sm font-bold text-foreground">File pegawai (.csv / .xlsx)</span>
              <input
                type="file"
                accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={(event) => {
                  setFile(event.target.files?.[0] ?? null);
                  setPreview(null);
                  setCommitted(null);
                  setError(null);
                }}
                className="block w-full rounded-xl border border-border bg-surface p-2 text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-brand-primary-pale file:px-3 file:py-2 file:text-xs file:font-bold file:text-brand-primary-deep"
              />
              <p className="mt-2 text-xs leading-5 text-muted-foreground">
                Baris pertama CSV berisi nama kolom. Untuk XLSX, HCIS membaca lembar <strong>Master Data SDM YSQ</strong>. Berkas yang diunggah tidak disimpan.
              </p>
            </label>
            <button
              type="submit"
              disabled={!file || loading}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-brand-primary px-5 text-sm font-bold text-brand-foreground hover:bg-brand-primary-deep disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              {loading ? "Memproses..." : "Periksa berkas"}
            </button>
          </form>
        </section>
      ) : null}

      {step === "periksa" && preview ? (
        <>
          <section className="mt-5 rounded-2xl border border-border/70 bg-surface-raised p-5 shadow-[var(--shadow-soft)]">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-primary-pale text-brand-primary-deep">
                  <FileSpreadsheet className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-bold text-brand-heading">{preview.sourceFilename}</p>
                  <p className="mt-1 text-xs text-muted-foreground">Sumber: {preview.sourceSheet}</p>
                  <p className="mt-1 text-xs text-muted-foreground">Nomor impor: {preview.importId}</p>
                  <p className="mt-1 text-xs text-muted-foreground">Sidik berkas: {preview.checksumSha256.slice(0, 16)}…</p>
                </div>
              </div>
              <a href="/admin/employees/imports" className="text-sm font-bold text-brand-primary-deep hover:underline">Lihat riwayat impor</a>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {summaryCard("Baris", preview.rowCount, "neutral")}
              {summaryCard("Baru", preview.insertCount, "good")}
              {summaryCard("Diperbarui", preview.updateCount, "neutral")}
              {summaryCard("Dilewati", skipCount, "neutral")}
              {summaryCard("Peringatan", preview.warningCount, "warn")}
              {summaryCard("Kesalahan", preview.errorCount, "error")}
            </div>

            {validationSummary.length ? (
              <div className="mt-4 rounded-2xl border border-border/70 bg-surface p-4">
                <p className="text-sm font-bold text-foreground">Ringkasan validasi</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {validationSummary.map((item) => (
                    <span
                      key={item.code}
                      className={item.severity === "error"
                        ? "rounded-full bg-danger-soft px-3 py-1 text-xs font-semibold text-danger-ink"
                        : "rounded-full bg-warning-soft px-3 py-1 text-xs font-semibold text-warning-ink"}
                    >
                      {item.code} · {item.count}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="mt-5 rounded-2xl border border-border/70 bg-surface p-4">
              <p className="text-sm font-bold text-foreground">
                {preview.errorCount > 0 ? "Berkas belum dapat disimpan" : "Berkas siap dikonfirmasi"}
              </p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {preview.errorCount > 0
                  ? "Perbaiki kesalahannya, lalu periksa ulang berkas. Peringatan dan baris yang dilewati tidak menghalangi penyimpanan."
                  : "Bila satu NIP muncul beberapa kali, yang dipakai adalah baris yang benar, lalu yang aktif, lalu TMT terbaru, lalu baris terakhir. Baris lainnya dilewati."}
              </p>
              <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                <button
                  type="button"
                  onClick={changeFile}
                  disabled={committing}
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-border bg-surface-raised px-4 text-sm font-semibold disabled:opacity-50"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  Ganti berkas
                </button>
                <button
                  type="button"
                  onClick={() => void handleCommit()}
                  disabled={preview.errorCount > 0 || preview.status !== "previewed" || committing}
                  className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-brand-primary px-5 text-sm font-bold text-brand-foreground hover:bg-brand-primary-deep disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  {committing ? "Mengimpor..." : "Konfirmasi impor"}
                </button>
              </div>
            </div>
          </section>

          <section className="mt-4 overflow-hidden rounded-2xl border border-border/70 bg-surface-raised shadow-[var(--shadow-soft)]">
            <div className="border-b border-border/70 px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-brand-heading">Hasil validasi per baris</h2>
                  <p className="mt-1 text-xs text-muted-foreground">Semua baris file dapat ditelusuri per halaman.</p>
                </div>
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>Tampilkan</span>
                  <select
                    value={rowFilter}
                    disabled={rowsLoading}
                    onChange={(event) => void loadRows(1, event.target.value as EmployeeImportRowFilter)}
                    className="h-8 rounded-lg border border-border bg-surface-raised px-2 text-xs text-brand-heading"
                    aria-label="Saring baris yang diperiksa"
                  >
                    <option value="all">Semua baris</option>
                    <option value="issues">Hanya yang ada peringatan/kesalahan</option>
                  </select>
                </label>
              </div>
            </div>
            <div className="max-h-[34rem] overflow-auto">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="sticky top-0 bg-surface text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Baris</th>
                    <th className="px-4 py-3 font-semibold">Aksi</th>
                    <th className="px-4 py-3 font-semibold">Validasi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {preview.rows.map((row) => (
                    <tr key={row.rowNumber}>
                      <td className="px-4 py-3 font-semibold">{row.rowNumber}</td>
                      <td className="px-4 py-3">
                        <span className="sq-eyebrow rounded-full bg-muted px-2.5 py-1 text-foreground">{row.action}</span>
                      </td>
                      <td className="px-4 py-3">
                        {row.issues.length ? (
                          <div className="space-y-1.5">
                            {row.issues.map((issue) => (
                              <p key={`${row.rowNumber}-${issue.code}`} className={issue.severity === "error" ? "text-xs text-danger-ink" : "text-xs text-warning-ink"}>
                                <strong>{issue.code}</strong> · {issue.message}
                              </p>
                            ))}
                          </div>
                        ) : (
                          <span className="text-xs text-success-ink">Benar</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.rows.length === 0 ? (
                <p className="p-6 text-center text-sm text-muted-foreground">Tidak ada baris pada saringan ini.</p>
              ) : null}
            </div>
            <PaginationBar
              page={preview.pagination.page}
              pageSize={preview.pagination.pageSize}
              total={preview.pagination.total}
              onPageChange={(page) => void loadRows(page, rowFilter)}
              onPageSizeChange={(size) => void loadRows(1, rowFilter, size)}
            />
          </section>
        </>
      ) : null}

      {step === "selesai" && committed ? (
        <WizardDone
          title="Impor sudah berhasil disimpan"
          message={`${committed.committedCount} employee diproses. Buka Daftar Pegawai untuk melihat hasilnya.`}
        >
          <a
            href="/admin/employees"
            className="inline-flex h-11 items-center justify-center rounded-xl bg-brand-primary px-5 text-sm font-bold text-brand-foreground"
          >
            Buka Daftar Pegawai
          </a>
          <a
            href="/admin/employees/imports"
            className="inline-flex h-11 items-center justify-center rounded-xl border border-border bg-surface-raised px-5 text-sm font-semibold"
          >
            Lihat riwayat impor
          </a>
          <button
            type="button"
            onClick={startOver}
            className="inline-flex h-11 items-center justify-center rounded-xl border border-border bg-surface-raised px-5 text-sm font-semibold"
          >
            Impor berkas lain
          </button>
        </WizardDone>
      ) : null}
    </AdminShell>
  );
}
