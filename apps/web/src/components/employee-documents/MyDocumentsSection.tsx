// EMP-011 §10, D-17/D-18: Profil Saya → "Dokumen Pribadi". The profile shows one row per document
// type; each type has its own archive and upload flow at /app/profile/dokumen/{jenis}. A single
// type (KTP, KK, …) holds one current document and offers "Ganti"; a repeatable type (sertifikat,
// ijazah, …) offers "Tambah … lainnya". One HC officer verifies each proposal (D-06). The API
// derives the employee from the session, so nothing here can name another person.

import { ChevronRight, Download, FileText, Upload } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { DetailDialog, useDialogParam } from "@/components/DetailDialog";
import { PaginationBar } from "@/components/PaginationBar";
import { DocumentForm } from "@/components/employee-documents/DocumentForm";
import { formatDate } from "@/lib/employment";
import {
  STATUS_LABEL,
  expiryText,
  getMyDocuments,
  myDocumentFileUrl,
  proposeMyDocument,
  statusTone,
  typeSlug,
  typeSummaryText,
  uploadActionFor,
  withdrawMyDocument,
  type DocumentTypeCode,
  type MyDocumentList,
} from "@/lib/employeeDocuments";

type View = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; data: MyDocumentList };

const quietButton = "inline-flex min-h-11 items-center gap-1 rounded-xl border border-border px-3 text-xs font-bold text-foreground hover:bg-surface";
const primaryButton = "inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand-primary-deep px-4 text-sm font-bold text-white disabled:opacity-60";

export const myDocumentTypeHref = (code: DocumentTypeCode) => `/app/profile/dokumen/${typeSlug(code)}`;

/** The profile's overview: one row per type with its count and status, linking to the type's archive. */
export function MyDocumentTypesOverview() {
  const [view, setView] = useState<View>({ kind: "loading" });

  useEffect(() => {
    let mounted = true;
    // Only the per-type summary is used here; the list itself lives on each type's page.
    void getMyDocuments(1)
      .then((data) => { if (mounted) setView({ kind: "ready", data }); })
      .catch((cause: unknown) => {
        if (mounted) setView({ kind: "error", message: cause instanceof Error ? cause.message : "Dokumen tidak dapat dimuat." });
      });
    return () => { mounted = false; };
  }, []);

  return (
    <section aria-labelledby="my-documents-title" className="space-y-3 rounded-2xl border border-border/70 bg-surface-raised p-4">
      <div>
        <h2 id="my-documents-title" className="text-base font-bold text-brand-heading">Dokumen Pribadi</h2>
        <p className="text-xs text-muted-foreground">
          Setiap jenis dokumen punya arsipnya sendiri. Hanya Anda dan petugas HC yang berwenang dapat membukanya.
        </p>
      </div>
      {view.kind === "loading" ? <p className="text-sm text-muted-foreground">Memuat dokumen…</p> : null}
      {view.kind === "error" ? <p role="alert" className="text-sm text-danger-ink">{view.message}</p> : null}
      {view.kind === "ready" ? (
        <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/70">
          {view.data.types.map((type) => {
            const summary = view.data.byType.find((row) => row.documentType === type.code);
            return (
              <li key={type.code}>
                <a
                  href={myDocumentTypeHref(type.code)}
                  className="flex min-h-14 items-center justify-between gap-3 px-3 py-2 hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-bold text-brand-heading">{type.label}</span>
                    <span className={`block text-xs ${summary?.nextExpired ? "text-danger-ink" : "text-muted-foreground"}`}>
                      {typeSummaryText(summary, formatDate)}
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </a>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

/** One type's own archive and upload flow (the deep route). */
export function MyDocumentTypeArchive({ documentType }: { documentType: DocumentTypeCode }) {
  const [view, setView] = useState<View>({ kind: "loading" });
  const [page, setPage] = useState(1);
  // The upload form opens as a pop-up named in the URL: ?dokumen=unggah or ?dokumen=ganti-<id>.
  const [documentParam, openUpload, closeUpload] = useDialogParam("dokumen");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    void getMyDocuments(page, documentType)
      .then((data) => setView({ kind: "ready", data }))
      .catch((cause: unknown) => setView({ kind: "error", message: cause instanceof Error ? cause.message : "Dokumen tidak dapat dimuat." }));
  }, [page, documentType]);

  useEffect(load, [load]);

  const data = view.kind === "ready" ? view.data : null;
  const rule = data?.types.find((type) => type.code === documentType) ?? null;
  const summary = data?.byType.find((row) => row.documentType === documentType);
  const verifiedCount = summary?.verified ?? 0;
  const replacingId = documentParam?.startsWith("ganti-") ? documentParam.slice("ganti-".length) : null;
  const uploading = documentParam === "unggah" || replacingId !== null;
  const actionLabel = rule ? uploadActionFor(rule, verifiedCount) : "Unggah dokumen";

  return (
    <section aria-labelledby="type-archive-title" className="space-y-3 rounded-2xl border border-border/70 bg-surface-raised p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="type-archive-title" className="text-base font-bold text-brand-heading">{rule?.label ?? "Dokumen"}</h2>
          {rule ? (
            <p className="text-xs text-muted-foreground">
              {rule.repeatable
                ? "Anda dapat menyimpan beberapa dokumen jenis ini."
                : "Satu dokumen yang berlaku; versi baru menggantikan yang lama setelah diverifikasi HC."}
              {rule.expiry === "REQUIRED" ? " Tanggal berlaku wajib diisi." : ""}
            </p>
          ) : null}
        </div>
        {data?.canPropose && rule ? (
          <button type="button" className={primaryButton} onClick={() => { setNotice(null); openUpload("unggah"); }}>
            <Upload className="h-4 w-4" aria-hidden="true" /> {actionLabel}
          </button>
        ) : null}
      </div>

      {notice ? <p role="status" className="rounded-xl bg-success-soft px-3 py-2 text-sm text-success-ink">{notice}</p> : null}
      {error ? <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger-ink">{error}</p> : null}
      {view.kind === "loading" ? <p className="text-sm text-muted-foreground">Memuat dokumen…</p> : null}
      {view.kind === "error" ? <p role="alert" className="text-sm text-danger-ink">{view.message}</p> : null}

      {data?.canPropose && rule && uploading ? (
        <DetailDialog
          title={replacingId ? `Ganti ${rule.label}` : actionLabel}
          description={`Dokumen yang Anda unggah menunggu verifikasi HC sebelum tercatat. Paling banyak ${data.maxPending} usulan menunggu sekaligus.`}
          onClose={closeUpload}
        >
          <DocumentForm
            key={documentParam ?? "unggah"}
            mode="self-upload"
            types={data.types}
            replaceable={data.items}
            fixedType={documentType}
            {...(replacingId ? { presetReplacesId: replacingId } : {})}
            onCancel={closeUpload}
            onSubmit={async (draft, file) => {
              await proposeMyDocument(draft, file!);
              closeUpload();
              setNotice("Dokumen terkirim dan menunggu verifikasi HC.");
              load();
            }}
          />
        </DetailDialog>
      ) : null}

      {data ? (
        data.items.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            <FileText className="mx-auto mb-2 h-6 w-6" aria-hidden="true" />
            Belum ada {rule?.label ?? "dokumen"} tersimpan.
          </div>
        ) : (
          <ul className="space-y-2">
            {data.items.map((document) => {
              const expiry = expiryText(document, formatDate);
              return (
                <li key={document.id} className="rounded-xl border border-border/70 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-brand-heading">{document.title ?? document.typeLabel}</p>
                      <p className="text-xs text-muted-foreground">
                        {[document.numberMasked, document.issuer, document.issuedOn ? `terbit ${formatDate(document.issuedOn)}` : null].filter(Boolean).join(" · ") || "—"}
                      </p>
                      {expiry ? <p className="mt-1 text-xs font-semibold">{expiry}</p> : null}
                      {document.status === "REJECTED" && document.decisionReason ? (
                        <p className="mt-1 text-xs text-danger-ink">Ditolak HC: {document.decisionReason}</p>
                      ) : null}
                    </div>
                    <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${statusTone(document)}`}>{STATUS_LABEL[document.status]}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {document.status === "VERIFIED" || document.status === "PENDING_REVIEW" ? (
                      <a className={quietButton} href={myDocumentFileUrl(document.id)}>
                        <Download className="h-3.5 w-3.5" aria-hidden="true" /> Unduh
                      </a>
                    ) : null}
                    {data.canPropose && document.status === "VERIFIED" && rule?.repeatable ? (
                      <button type="button" className={quietButton} onClick={() => { setNotice(null); openUpload(`ganti-${document.id}`); }}>
                        Ganti
                      </button>
                    ) : null}
                    {document.status === "PENDING_REVIEW" ? (
                      <button
                        type="button"
                        className={quietButton}
                        onClick={() => {
                          setError(null);
                          void withdrawMyDocument(document.id)
                            .then(() => { setNotice("Usulan ditarik dan berkasnya dihapus."); load(); })
                            .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Usulan tidak dapat ditarik."));
                        }}
                      >
                        Tarik usulan
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )
      ) : null}
      {data && data.pagination.total > data.pagination.pageSize ? (
        <PaginationBar page={data.pagination.page} pageSize={data.pagination.pageSize} total={data.pagination.total} onPageChange={setPage} />
      ) : null}
    </section>
  );
}
