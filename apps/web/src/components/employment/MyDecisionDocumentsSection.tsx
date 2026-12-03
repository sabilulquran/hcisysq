// EMP-010 §4.5.5: the Perjanjian Kerja and SK that HC published to this employee. Read and
// download only: an employee has no route that deletes or replaces a published document.

import { Download, FileSignature } from "lucide-react";
import { useEffect, useState } from "react";

import { PaginationBar } from "@/components/PaginationBar";
import {
  DOCUMENT_KIND_LABEL,
  PK_TYPE_LABEL,
  SK_TYPE_LABEL,
  getMyDecisionDocuments,
  myDecisionDocumentFileUrl,
  type MyDecisionDocument,
} from "@/lib/decision-documents";
import { EmploymentApiError, formatDate } from "@/lib/employment";

type View =
  | { kind: "loading" }
  | { kind: "disabled" }
  | { kind: "error"; message: string }
  | { kind: "ready"; rows: MyDecisionDocument[]; total: number; page: number; pageSize: number };

const quietButton = "inline-flex min-h-11 items-center gap-1 rounded-xl border border-border px-3 text-xs font-bold text-foreground hover:bg-surface";

/** The WIB calendar day of a timestamp (Indonesia has no daylight saving). */
const wibDay = (iso: string) => new Date(Date.parse(iso) + 7 * 3_600_000).toISOString().slice(0, 10);

function detailOf(document: MyDecisionDocument): string {
  if (document.documentKind === "PERJANJIAN_KERJA") {
    return [
      document.pkType ? PK_TYPE_LABEL[document.pkType] : null,
      document.contractFrom && document.contractTo ? `${formatDate(document.contractFrom)} – ${formatDate(document.contractTo)}` : null,
    ].filter(Boolean).join(" · ");
  }
  return [
    document.skType ? SK_TYPE_LABEL[document.skType] : null,
    document.subject,
    document.effectiveOn ? `berlaku ${formatDate(document.effectiveOn)}` : null,
  ].filter(Boolean).join(" · ");
}

export function MyDecisionDocumentsSection() {
  const [view, setView] = useState<View>({ kind: "loading" });
  const [page, setPage] = useState(1);

  useEffect(() => {
    let mounted = true;
    setView({ kind: "loading" });
    void getMyDecisionDocuments(page)
      .then((data) => { if (mounted) setView({ kind: "ready", ...data }); })
      .catch((cause: unknown) => {
        if (!mounted) return;
        if (cause instanceof EmploymentApiError && cause.code === "EMPLOYMENT_HISTORY_DISABLED") setView({ kind: "disabled" });
        else setView({ kind: "error", message: cause instanceof Error ? cause.message : "Dokumen tidak dapat dimuat." });
      });
    return () => { mounted = false; };
  }, [page]);

  return (
    <section aria-labelledby="my-decision-documents-title" className="space-y-3 rounded-2xl border border-border/70 bg-surface-raised p-4">
      <div>
        <h2 id="my-decision-documents-title" className="text-base font-bold text-brand-heading">Perjanjian Kerja &amp; SK</h2>
        <p className="text-xs text-muted-foreground">Diterbitkan oleh Human Capital. Anda dapat melihat dan mengunduhnya.</p>
      </div>
      {view.kind === "loading" ? <p className="text-sm text-muted-foreground">Memuat dokumen…</p> : null}
      {view.kind === "disabled" ? <p className="text-sm text-muted-foreground">Riwayat kepegawaian belum diaktifkan.</p> : null}
      {view.kind === "error" ? <p role="alert" className="text-sm text-danger-ink">{view.message}</p> : null}
      {view.kind === "ready" && view.rows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          <FileSignature className="mx-auto mb-2 h-6 w-6" aria-hidden="true" />
          Belum ada Perjanjian Kerja atau SK yang diterbitkan untuk Anda.
        </div>
      ) : null}
      {view.kind === "ready" && view.rows.length > 0 ? (
        <ul className="space-y-2">
          {view.rows.map((document) => (
            <li key={document.id} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-border/70 p-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-brand-heading">
                  {DOCUMENT_KIND_LABEL[document.documentKind]} · {document.documentNumber}
                </p>
                <p className="text-xs text-muted-foreground">{detailOf(document) || "—"}</p>
                <p className="text-xs text-muted-foreground">
                  Ditandatangani {formatDate(document.signedOn)} · diterbitkan {formatDate(wibDay(document.publishedAt))}
                </p>
              </div>
              {document.file ? (
                <a className={quietButton} href={myDecisionDocumentFileUrl(document.id)}>
                  <Download className="h-3.5 w-3.5" aria-hidden="true" /> Unduh
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {view.kind === "ready" && view.total > view.pageSize ? (
        <PaginationBar page={view.page} pageSize={view.pageSize} total={view.total} onPageChange={setPage} />
      ) : null}
    </section>
  );
}
