import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileCheck2,
  FileUp,
  Loader2,
  Save,
  Trash2,
  Upload,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { PaginationBar } from "@/components/PaginationBar";
import { AdminShell } from "@/layouts/AdminShell";
import { getCurrentSession } from "@/lib/auth";
import { hasPermission } from "@/lib/authorization";
import { csvCell } from "@/lib/csv";
import {
  bulkCorrectPayslipImportRows,
  bulkExcludePayslipImportRows,
  commitPayslipImport,
  getPayslipImport,
  listPayslipImports,
  previewPayslipImport,
  publishPayslipImport,
  type PayslipImportBatch,
  type PayslipImportDetail,
  type PayslipImportRow,
  type PayslipSourceFormat,
} from "@/lib/payslips";
import type { AuthSession } from "@/types/hcis";

type ReviewFilter = "errors" | "all";
type RowValues = { employeeNumber: string; period: string };
/** Current input plus the value the server last returned, to know what changed. */
type RowEdit = RowValues & { original: RowValues };

function sourceFormatLabel(value: PayslipSourceFormat) {
  if (value === "tetap") return "Tetap";
  if (value === "honorer") return "Honorer";
  return "Generic";
}

function parseCsvLine(line: string) {
  const values: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      values.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  values.push(current);
  return values;
}

function rowStatusLabel(row: PayslipImportRow) {
  if (row.resolutionStatus === "drafted") return "Masuk draf";
  if (row.resolutionStatus === "excluded") return "Dihapus";
  return row.errors.length > 0 ? "Perlu tindakan" : "Siap draf";
}

function rowStatusClass(row: PayslipImportRow) {
  if (row.resolutionStatus === "drafted") return "bg-success-soft text-success-ink";
  if (row.resolutionStatus === "excluded") return "bg-border text-foreground";
  if (row.errors.length > 0) return "bg-warning-soft text-warning-ink";
  return "bg-info-soft text-info-ink";
}

export function AdminPayslipsPage() {
  const [items, setItems] = useState<PayslipImportBatch[] | null>(null);
  const [review, setReview] = useState<PayslipImportDetail | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fallbackPeriod, setFallbackPeriod] = useState("");
  const [session, setSession] = useState<AuthSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>("errors");
  const [rowEdits, setRowEdits] = useState<Record<number, RowEdit>>({});
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const [bulkPeriod, setBulkPeriod] = useState("");
  const [batchPage, setBatchPage] = useState(1);
  const [batchTotal, setBatchTotal] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const correctionFileInputRef = useRef<HTMLInputElement | null>(null);

  const canPublish = hasPermission(session, "payslips.publish");
  // Rows are paged on the server (ENG-LIST-001); edits and selection are kept per row number across pages.
  const reviewPageSize = 100;
  const batchPageSize = 25;

  const refresh = async (page = batchPage) => {
    const result = await listPayslipImports({ page, pageSize: batchPageSize });
    setItems(result.items);
    setBatchTotal(result.pagination.total);
  };

  const fetchReview = (batchId: string, filter: ReviewFilter, page: number) =>
    getPayslipImport(batchId, { filter, page, pageSize: reviewPageSize });
  // Only the newest page request may land, so quick clicks cannot show an older page last.
  const reviewRequest = useRef(0);

  // Remember each pending row the first time it is seen, so edits survive page changes.
  const showReviewPage = (detail: PayslipImportDetail) => {
    setReview(detail);
    setRowEdits((current) => {
      const next = { ...current };
      for (const row of detail.rows) {
        if (row.resolutionStatus !== "pending" || next[row.rowNumber]) continue;
        const original = { employeeNumber: row.employeeNumber, period: row.period ?? "" };
        next[row.rowNumber] = { ...original, original };
      }
      return next;
    });
  };

  const applyReview = (detail: PayslipImportDetail) => {
    setRowEdits({});
    setSelectedRows(new Set());
    setBulkPeriod("");
    showReviewPage(detail);
  };

  const reloadReview = async (batchId: string) => {
    const request = ++reviewRequest.current;
    let filter = reviewFilter;
    let detail = await fetchReview(batchId, filter, review?.pagination.page ?? 1);
    if (filter === "errors" && detail.unresolvedCount === 0) {
      // Nothing left to fix: show the whole batch instead of an empty queue.
      filter = "all";
      detail = await fetchReview(batchId, filter, 1);
    } else if (detail.rows.length === 0 && detail.pagination.page > detail.pagination.pageCount) {
      // Resolving rows can empty the page the user was on; fall back to the last one that exists.
      detail = await fetchReview(batchId, filter, detail.pagination.pageCount);
    }
    if (request !== reviewRequest.current) return;
    setReviewFilter(filter);
    applyReview(detail);
  };

  const goToReview = async (filter: ReviewFilter, page: number) => {
    if (!review) return;
    const request = ++reviewRequest.current;
    setBusy(true);
    setError(null);
    try {
      const detail = await fetchReview(review.id, filter, page);
      if (request !== reviewRequest.current) return;
      showReviewPage(detail);
      setReviewFilter(filter);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Baris berkas tidak dapat dimuat.");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void refresh(batchPage).catch((cause: unknown) =>
      setError(cause instanceof Error ? cause.message : "Riwayat slip gaji tidak dapat dimuat."),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh only reads batchPage
  }, [batchPage]);

  useEffect(() => {
    void getCurrentSession().then(setSession).catch(() => setSession(null));
  }, []);

  const run = async (
    action: () => Promise<unknown>,
    success: string,
    affectedBatchId?: string,
  ) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
      await refresh();
      if (affectedBatchId && review?.id === affectedBatchId) {
        await reloadReview(affectedBatchId);
      }
      setNotice(success);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Operasi slip gaji gagal diproses.");
    } finally {
      setBusy(false);
    }
  };

  const openReview = async (batchId: string) => {
    const request = ++reviewRequest.current;
    setBusy(true);
    setError(null);
    try {
      // The batch list already knows whether rows need action, so one audited page read is enough.
      const known = items?.find((item) => item.id === batchId);
      let filter: ReviewFilter = known && known.unresolvedCount === 0 ? "all" : "errors";
      let detail = await fetchReview(batchId, filter, 1);
      if (filter === "errors" && detail.unresolvedCount === 0) {
        filter = "all";
        detail = await fetchReview(batchId, filter, 1);
      }
      if (request !== reviewRequest.current) return;
      setReviewFilter(filter);
      applyReview(detail);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Rincian berkas tidak dapat dimuat.");
    } finally {
      setBusy(false);
    }
  };

  const errorSummary = review?.errorSummary ?? [];
  const pagedRows = review?.rows ?? [];
  const selectablePageRows = pagedRows.filter((row) => row.resolutionStatus === "pending");
  const pageFullySelected =
    selectablePageRows.length > 0 &&
    selectablePageRows.every((row) => selectedRows.has(row.rowNumber));

  const changedCorrections = useMemo(
    () =>
      Object.entries(rowEdits).flatMap(([rowNumber, edit]) => {
        const changed =
          edit.employeeNumber.trim() !== edit.original.employeeNumber ||
          edit.period !== edit.original.period;
        if (!changed || !edit.employeeNumber.trim() || !edit.period) return [];
        return [{ rowNumber: Number(rowNumber), employeeNumber: edit.employeeNumber.trim(), period: edit.period }];
      }),
    [rowEdits],
  );

  // The file holds every row that still needs action, read page by page from the server.
  const downloadCorrections = async () => {
    if (!review || review.unresolvedCount === 0) return;
    setBusy(true);
    setError(null);
    try {
      const errorRows: PayslipImportRow[] = [];
      for (let page = 1; ; page += 1) {
        const detail = await fetchReview(review.id, "errors", page);
        errorRows.push(...detail.rows);
        if (page >= detail.pagination.pageCount) break;
      }
      const rows = [
        ["row", "employee_number", "period", "errors"],
        ...errorRows.map((row) => [
          String(row.rowNumber),
          row.employeeNumber,
          row.period ?? "",
          row.errors.join(" | "),
        ]),
      ];
      const csv = rows.map((row) => row.map(csvCell).join(",")).join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `payslip-corrections-${review.id}.csv`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "CSV koreksi tidak dapat disiapkan.");
    } finally {
      setBusy(false);
    }
  };

  const saveCorrections = async (
    corrections: Array<{ rowNumber: number; employeeNumber: string; period: string }>,
    success: string,
  ) => {
    if (!review || corrections.length === 0) return;
    await run(async () => {
      // Each request of up to 500 rows is its own transaction. If a later one is refused
      // (for example a row was drafted after the CSV was downloaded), say what already landed.
      let applied = 0;
      for (let offset = 0; offset < corrections.length; offset += 500) {
        const chunk = corrections.slice(offset, offset + 500);
        try {
          await bulkCorrectPayslipImportRows(review.id, chunk);
        } catch (cause) {
          const reason = cause instanceof Error ? cause.message : "Koreksi ditolak.";
          if (applied === 0) throw cause;
          await reloadReview(review.id);
          throw new Error(
            `${applied} dari ${corrections.length} koreksi sudah tersimpan; sisanya ditolak: ${reason} Unduh ulang CSV koreksi untuk baris yang tersisa.`,
          );
        }
        applied += chunk.length;
      }
    }, success, review.id);
  };

  // The server accepts only rows that are still pending and refuses a request that holds any
  // other row; a refused file is fixed by downloading a fresh correction CSV.
  const uploadCorrectionFile = async (selectedFile: File) => {
    if (!review) return;
    try {
      const text = (await selectedFile.text()).replace(/^\uFEFF/, "");
      const lines = text.split(/\r?\n/).filter((line) => line.trim());
      if (lines.length < 2) throw new Error("File koreksi tidak memiliki data.");
      const headers = parseCsvLine(lines[0]).map((value) => value.trim().toLowerCase());
      const rowIndex = headers.indexOf("row");
      const employeeIndex = headers.indexOf("employee_number");
      const periodIndex = headers.indexOf("period");
      if (rowIndex < 0 || employeeIndex < 0 || periodIndex < 0) {
        throw new Error("Baris pertama berkas koreksi wajib memuat kolom row, employee_number, period.");
      }
      const corrections = lines.slice(1).map((line) => {
        const values = parseCsvLine(line);
        return {
          rowNumber: Number(values[rowIndex]),
          employeeNumber: (values[employeeIndex] ?? "").trim(),
          period: (values[periodIndex] ?? "").trim(),
        };
      }).filter((row) =>
        Number.isInteger(row.rowNumber) &&
        row.rowNumber > 0 &&
        row.employeeNumber.length > 0 &&
        /^\d{4}-(0[1-9]|1[0-2])$/.test(row.period),
      );
      if (corrections.length === 0) {
        throw new Error("Tidak ada baris koreksi yang benar di berkas itu.");
      }
      await saveCorrections(corrections, `${corrections.length} baris dari CSV koreksi sudah diperiksa ulang.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "CSV koreksi tidak dapat diproses.");
    } finally {
      if (correctionFileInputRef.current) correctionFileInputRef.current.value = "";
    }
  };

  const applyPeriodToSelected = () => {
    if (!bulkPeriod || selectedRows.size === 0) {
      setError("Pilih baris dan periode terlebih dahulu.");
      return;
    }
    setRowEdits((current) => {
      const next = { ...current };
      selectedRows.forEach((rowNumber) => {
        const currentRow = next[rowNumber];
        if (currentRow) next[rowNumber] = { ...currentRow, period: bulkPeriod };
      });
      return next;
    });
    setNotice(`Periode ${bulkPeriod} diterapkan ke ${selectedRows.size} baris. Klik Simpan semua perubahan untuk memeriksa ulang.`);
    setError(null);
  };

  const excludeSelected = async () => {
    if (!review || selectedRows.size === 0) return;
    const rowNumbers = [...selectedRows];
    if (!window.confirm(
      `Hapus ${rowNumbers.length} baris terpilih dari berkas? Baris tidak ikut slip gaji, tetapi catatannya tetap disimpan.`,
    )) return;
    await run(async () => {
      for (let offset = 0; offset < rowNumbers.length; offset += 500) {
        await bulkExcludePayslipImportRows(review.id, rowNumbers.slice(offset, offset + 500));
      }
    }, `${rowNumbers.length} baris dihapus dari berkas.`, review.id);
  };

  return (
    <AdminShell
      active="payslips"
      title="Pengelolaan Slip Gaji"
      description="Impor data gaji, masukkan baris yang benar ke draf, selesaikan baris bermasalah, lalu terbitkan. HCIS tidak menghitung ulang gaji."
    >
      <div className="space-y-6">
        <section className="rounded-2xl border border-border bg-surface-raised p-5 shadow-[var(--shadow-soft)]">
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,28rem)]">
            <div>
              <h2 className="text-base font-bold text-brand-heading">Impor & periksa CSV</h2>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                Dapat memakai format umum HCIS, gaji pegawai tetap, dan gaji honorer. Baris yang benar dapat masuk draf meskipun baris lain masih perlu diperbaiki.
              </p>
              <div className="mt-4 grid gap-2 text-xs text-muted-foreground sm:grid-cols-3">
                <div className="rounded-xl bg-muted/40 p-3"><strong className="block text-brand-heading">Generic</strong><span>employee_number, period, lines_json</span></div>
                <div className="rounded-xl bg-muted/40 p-3"><strong className="block text-brand-heading">Tetap</strong><span>Gaji Pokok, Total Bruto, Gaji Neto, dan komponen terkait.</span></div>
                <div className="rounded-xl bg-muted/40 p-3"><strong className="block text-brand-heading">Honorer</strong><span>Value Honor/Transport, Total Penghasilan, Gaji Neto, dan komponen terkait.</span></div>
              </div>
            </div>
            <div className="space-y-3 rounded-2xl border border-border bg-surface/50 p-4">
              <div>
                <p className="text-xs font-bold text-brand-heading">File CSV</p>
                <input ref={fileInputRef} type="file" accept=".csv,text/csv" onChange={(event) => setFile(event.target.files?.[0] ?? null)} className="sr-only" />
                <button type="button" onClick={() => fileInputRef.current?.click()} className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-brand-primary/40 bg-surface-raised px-4 py-3 text-sm font-bold text-brand-primary-deep shadow-sm transition hover:bg-brand-primary-pale">
                  <FileUp className="h-4 w-4" /> Pilih file CSV
                </button>
                <p className="mt-2 break-all rounded-lg bg-surface-raised px-3 py-2 text-xs text-muted-foreground">{file?.name ?? "Belum ada file dipilih"}</p>
              </div>
              <label className="block text-xs font-bold text-brand-heading">
                Periode untuk format lama yang tidak memuat periode
                <input type="month" value={fallbackPeriod} onChange={(event) => setFallbackPeriod(event.target.value)} className="mt-2 w-full rounded-xl border border-border bg-surface-raised px-3 py-2 text-sm font-normal" />
              </label>
              <p className="text-2xs leading-5 text-muted-foreground">Opsional. Dipakai bila CSV tetap/honorer tidak memiliki kolom TANGGAL.</p>
              <button type="button" disabled={!file || busy} onClick={() => file && void run(async () => { await previewPayslipImport(file, fallbackPeriod || undefined); setBatchPage(1); }, "Hasil pemeriksaan disimpan. Baris yang benar siap dimasukkan ke draf; baris yang salah dapat diperbaiki dari Tinjau.")} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-bold text-brand-foreground disabled:cursor-not-allowed disabled:opacity-50">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Periksa CSV
              </button>
            </div>
          </div>
        </section>

        {error ? <div className="rounded-2xl border border-danger-line bg-danger-soft p-4 text-sm text-danger-ink">{error}</div> : null}
        {notice ? <div className="rounded-2xl border border-success-line bg-success-soft p-4 text-sm text-success-ink">{notice}</div> : null}

        {review ? (
          <section className="overflow-hidden rounded-2xl border border-border bg-surface-raised shadow-[var(--shadow-soft)]">
            <div className="border-b border-border px-5 py-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-bold text-brand-heading">Perbaikan berkas · {review.sourceFilename}</h2>
                    <span className="rounded-full bg-brand-primary-pale px-2.5 py-1 text-2xs font-bold text-brand-primary-deep">{sourceFormatLabel(review.sourceFormat)}</span>
                    <span className="sq-eyebrow rounded-full bg-muted px-2.5 py-1">{review.status}</span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">Di sini Anda memperbaiki NIP, periode, dan kesalahan data. Nominal gaji hanya dapat dilihat dan disembunyikan sampai dibuka.</p>
                </div>
                <button type="button" onClick={() => setReview(null)} className="rounded-xl border border-border px-3 py-2 text-xs font-bold">Tutup</button>
              </div>

              <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl bg-success-soft p-3"><p className="sq-eyebrow text-success-ink">Masuk draf</p><p className="mt-1 text-xl font-extrabold text-success-ink">{review.draftedCount}</p></div>
                <div className="rounded-xl bg-info-soft p-3"><p className="sq-eyebrow text-info-ink">Siap draf</p><p className="mt-1 text-xl font-extrabold text-info-ink">{review.pendingValidCount}</p></div>
                <div className="rounded-xl bg-warning-soft p-3"><p className="sq-eyebrow text-warning-ink">Perlu tindakan</p><p className="mt-1 text-xl font-extrabold text-warning-ink">{review.unresolvedCount}</p></div>
                <div className="rounded-xl bg-muted p-3"><p className="sq-eyebrow text-muted-foreground">Dihapus</p><p className="mt-1 text-xl font-extrabold text-foreground">{review.excludedCount}</p></div>
              </div>

              {review.unresolvedCount > 0 ? (
                <div className="mt-4 rounded-xl border border-warning-line bg-warning-soft p-4">
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning-ink" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-warning-ink">{review.unresolvedCount} baris perlu keputusan sebelum diterbitkan.</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {errorSummary.map(({ message, count }) => <span key={message} className="rounded-full bg-surface-raised px-2.5 py-1 text-2xs font-semibold text-warning-ink">{count} × {message}</span>)}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mt-4 flex items-center gap-2 rounded-xl border border-success-line bg-success-soft p-3 text-sm font-semibold text-success-ink"><CheckCircle2 className="h-4 w-4" /> Tidak ada baris yang masih perlu tindakan.</div>
              )}

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex gap-2">
                  <button type="button" onClick={() => void goToReview("errors", 1)} className={`rounded-xl px-3 py-2 text-xs font-bold ${reviewFilter === "errors" ? "bg-brand-primary text-brand-foreground" : "border border-border bg-surface-raised"}`}>Perlu tindakan ({review.unresolvedCount})</button>
                  <button type="button" onClick={() => void goToReview("all", 1)} className={`rounded-xl px-3 py-2 text-xs font-bold ${reviewFilter === "all" ? "bg-brand-primary text-brand-foreground" : "border border-border bg-surface-raised"}`}>Semua ({review.rowCount})</button>
                </div>
                {review.unresolvedCount > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={busy} onClick={() => void downloadCorrections()} className="inline-flex items-center gap-2 rounded-xl border border-border bg-surface-raised px-3 py-2 text-xs font-bold"><Download className="h-4 w-4" /> Unduh CSV koreksi</button>
                    <input ref={correctionFileInputRef} type="file" accept=".csv,text/csv" className="sr-only" onChange={(event) => event.target.files?.[0] && void uploadCorrectionFile(event.target.files[0])} />
                    <button type="button" disabled={busy} onClick={() => correctionFileInputRef.current?.click()} className="inline-flex items-center gap-2 rounded-xl border border-brand-primary/30 bg-surface-raised px-3 py-2 text-xs font-bold text-brand-primary-deep disabled:opacity-50"><Upload className="h-4 w-4" /> Unggah CSV koreksi</button>
                  </div>
                ) : null}
              </div>

              <div className="mt-4 rounded-xl border border-border bg-surface/60 p-3">
                <div className="flex flex-wrap items-end gap-2">
                  <div className="mr-auto">
                    <p className="text-xs font-bold text-brand-heading">Aksi massal</p>
                    <p className="mt-0.5 text-2xs text-muted-foreground">{selectedRows.size} baris dipilih · {changedCorrections.length} perubahan belum disimpan</p>
                  </div>
                  <label className="text-2xs font-bold text-muted-foreground">
                    Set periode terpilih
                    <input type="month" value={bulkPeriod} onChange={(event) => setBulkPeriod(event.target.value)} className="mt-1 block rounded-lg border border-border bg-surface-raised px-2.5 py-2 text-xs font-normal text-brand-heading" />
                  </label>
                  <button type="button" disabled={selectedRows.size === 0 || !bulkPeriod || busy} onClick={applyPeriodToSelected} className="rounded-lg border border-border bg-surface-raised px-3 py-2 text-xs font-bold disabled:opacity-40">Terapkan periode</button>
                  <button type="button" disabled={changedCorrections.length === 0 || busy} onClick={() => void saveCorrections(changedCorrections, `${changedCorrections.length} perubahan sudah diperiksa ulang.`)} className="inline-flex items-center gap-1.5 rounded-lg bg-brand-primary px-3 py-2 text-xs font-bold text-brand-foreground disabled:opacity-40"><Save className="h-3.5 w-3.5" /> Simpan semua perubahan</button>
                  <button type="button" disabled={selectedRows.size === 0 || busy} onClick={() => void excludeSelected()} className="inline-flex items-center gap-1.5 rounded-lg border border-danger-line bg-surface-raised px-3 py-2 text-xs font-bold text-danger-ink disabled:opacity-40"><Trash2 className="h-3.5 w-3.5" /> Hapus terpilih</button>
                </div>
              </div>
            </div>

            <div className="max-h-[38rem] overflow-auto">
              <table className="w-full min-w-[62rem] table-fixed text-left text-sm">
                <thead className="sq-eyebrow sticky top-0 z-10 bg-surface text-muted-foreground">
                  <tr>
                    <th className="w-12 px-3 py-2.5">
                      <input
                        type="checkbox"
                        aria-label="Pilih semua baris pada halaman"
                        checked={pageFullySelected}
                        onChange={(event) => {
                          setSelectedRows((current) => {
                            const next = new Set(current);
                            selectablePageRows.forEach((row) => event.target.checked ? next.add(row.rowNumber) : next.delete(row.rowNumber));
                            return next;
                          });
                        }}
                      />
                    </th>
                    <th className="w-16 px-3 py-2.5">Baris</th>
                    <th className="w-28 px-3 py-2.5">Status</th>
                    <th className="w-52 px-3 py-2.5">NIP / Pegawai</th>
                    <th className="w-40 px-3 py-2.5">Periode</th>
                    <th className="px-3 py-2.5">Masalah</th>
                    <th className="w-44 px-3 py-2.5">Data sumber</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {pagedRows.map((row) => {
                    const editable = row.resolutionStatus === "pending";
                    const values = { employeeNumber: row.employeeNumber, period: row.period ?? "" };
                    const edit = rowEdits[row.rowNumber] ?? { ...values, original: values };
                    return (
                      <tr key={row.rowNumber} className={row.errors.length > 0 && row.resolutionStatus === "pending" ? "bg-warning-soft/30" : undefined}>
                        <td className="px-3 py-2.5 align-top">
                          {editable ? (
                            <input
                              type="checkbox"
                              checked={selectedRows.has(row.rowNumber)}
                              aria-label={`Pilih baris ${row.rowNumber}`}
                              onChange={(event) =>
                                setSelectedRows((current) => {
                                  const next = new Set(current);
                                  if (event.target.checked) {
                                    next.add(row.rowNumber);
                                  } else {
                                    next.delete(row.rowNumber);
                                  }
                                  return next;
                                })
                              }
                            />
                          ) : null}
                        </td>
                        <td className="px-3 py-2.5 align-top font-semibold">{row.rowNumber}</td>
                        <td className="px-3 py-2.5 align-top"><span className={`inline-flex rounded-full px-2 py-1 text-2xs font-bold ${rowStatusClass(row)}`}>{rowStatusLabel(row)}</span></td>
                        <td className="px-3 py-2.5 align-top">
                          {editable ? <input value={edit.employeeNumber} onChange={(event) => setRowEdits((current) => ({ ...current, [row.rowNumber]: { ...edit, employeeNumber: event.target.value } }))} className="w-full rounded-lg border border-border bg-surface-raised px-2.5 py-1.5 text-xs" aria-label={`NIP baris ${row.rowNumber}`} /> : <span className="font-semibold">{row.employeeNumber || "—"}</span>}
                        </td>
                        <td className="px-3 py-2.5 align-top">
                          {editable ? <input type="month" value={edit.period} onChange={(event) => setRowEdits((current) => ({ ...current, [row.rowNumber]: { ...edit, period: event.target.value } }))} className="w-full rounded-lg border border-border bg-surface-raised px-2.5 py-1.5 text-xs" aria-label={`Periode baris ${row.rowNumber}`} /> : row.period?.slice(0, 7) ?? "—"}
                        </td>
                        <td className="px-3 py-2.5 align-top">
                          {row.errors.length === 0 ? <span className="text-xs font-semibold text-success-ink">{row.resolutionStatus === "drafted" ? "Sudah masuk draf" : row.resolutionStatus === "excluded" ? "Dihapus dari berkas" : "Benar"}</span> : <div className="space-y-1">{row.errors.map((message) => <div key={message} className="rounded-md bg-danger-soft px-2 py-1 text-2xs font-medium leading-4 text-danger-ink">{message}</div>)}</div>}
                        </td>
                        <td className="px-3 py-2.5 align-top">
                          {row.lines?.length ? (
                            <details className="text-xs">
                              <summary className="cursor-pointer font-semibold text-brand-primary-deep">Lihat {row.lines.length} komponen</summary>
                              <div className="mt-2 max-h-44 space-y-1 overflow-auto rounded-lg border border-border bg-surface-raised p-2">
                                {row.lines.map((line, index) => <div key={`${line.label}-${index}`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 text-2xs"><span className="text-muted-foreground">{line.label}</span><strong className="break-all text-right">{line.value}</strong></div>)}
                              </div>
                            </details>
                          ) : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {pagedRows.length === 0 ? <div className="p-8 text-center text-sm text-muted-foreground">Tidak ada baris pada filter ini.</div> : null}
            </div>

            {review.pagination.pageCount > 1 ? (
              <PaginationBar
                page={review.pagination.page}
                pageSize={review.pagination.pageSize}
                total={review.pagination.total}
                onPageChange={(page) => void goToReview(reviewFilter, page)}
              />
            ) : null}
          </section>
        ) : null}

        <section className="overflow-hidden rounded-2xl border border-border bg-surface-raised shadow-[var(--shadow-soft)]">
          <div className="border-b border-border px-5 py-4">
            <h2 className="text-base font-bold text-brand-heading">Riwayat impor slip gaji</h2>
            <p className="mt-1 text-xs text-muted-foreground">Baris yang benar boleh masuk draf lebih dulu. Slip baru terlihat pegawai setelah semua baris diselesaikan dan diterbitkan.</p>
          </div>
          {items === null ? (
            <div className="flex min-h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin" /></div>
          ) : items.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground">Belum ada impor slip gaji.</div>
          ) : (
            <div className="divide-y divide-border">
              {items.map((item) => {
                const hasPending = item.pendingValidCount > 0 || item.unresolvedCount > 0;
                const canPublishBatch = item.status === "committed" && item.pendingValidCount === 0 && item.unresolvedCount === 0 && item.draftedCount > 0;
                return (
                  <div key={item.id} className="grid gap-4 p-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <FileCheck2 className="h-4 w-4 text-brand-primary" />
                        <p className="font-bold">{item.sourceFilename}</p>
                        <span className="rounded-full bg-brand-primary-pale px-2 py-1 text-2xs font-bold text-brand-primary-deep">{sourceFormatLabel(item.sourceFormat)}</span>
                        <span className="sq-eyebrow rounded-full bg-muted px-2 py-1">{item.status}</span>
                      </div>
                      <p className="mt-2 text-sm text-muted-foreground">{item.rowCount} baris · {item.draftedCount} draf · {item.pendingValidCount} siap draf · {item.unresolvedCount} perlu tindakan · {item.excludedCount} dihapus</p>
                      {item.status === "committed" && hasPending ? <p className="mt-1 text-xs font-semibold text-warning-ink">Draf sudah tersimpan. Selesaikan baris yang tertunda sebelum menerbitkan.</p> : null}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" disabled={busy} onClick={() => void openReview(item.id)} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-bold disabled:opacity-50"><Eye className="h-4 w-4" /> Tinjau</button>
                      {item.status !== "published" && item.pendingValidCount > 0 ? <button type="button" disabled={busy} onClick={() => void run(() => commitPayslipImport(item.id), `${item.pendingValidCount} baris dimasukkan ke draf. Baris yang salah tetap ada di Perlu tindakan.`, item.id)} className="rounded-xl bg-info-ink px-3 py-2 text-sm font-bold text-surface-raised disabled:opacity-50">Masukkan {item.pendingValidCount} baris ke draf</button> : null}
                      {item.status === "committed" && canPublish ? <button type="button" disabled={busy || !canPublishBatch} onClick={() => void run(() => publishPayslipImport(item.id), "Slip gaji diterbitkan dan pegawai diberi tahu.", item.id)} className="rounded-xl bg-brand-primary px-3 py-2 text-sm font-bold text-brand-foreground disabled:opacity-50">Terbitkan</button> : null}
                      {item.status === "committed" && canPublish && !canPublishBatch ? <span className="self-center text-xs font-semibold text-muted-foreground">Belum dapat diterbitkan: selesaikan {item.pendingValidCount + item.unresolvedCount} baris tertunda</span> : null}
                      {item.status === "committed" && !canPublish ? <span className="self-center text-xs font-semibold text-muted-foreground">Menunggu akun yang berwenang menerbitkan</span> : null}
                    </div>
                  </div>
                );
              })}
              <PaginationBar page={batchPage} pageSize={batchPageSize} total={batchTotal} onPageChange={setBatchPage} />
            </div>
          )}
        </section>
      </div>
    </AdminShell>
  );
}
