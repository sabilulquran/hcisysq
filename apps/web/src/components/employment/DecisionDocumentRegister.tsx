// EMP-010 S4 screen "Perjanjian Kerja & SK" (spec §13.5). Presentational and
// stateful only: required fields, the lock after an action uses a document, and
// numbering are decided by the API, and every refusal is shown as it comes back.

import { Download, FileSignature, Lock, Paperclip, Plus, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";

import { DetailDialog, useDialogParam } from "@/components/DetailDialog";
import { replaceDialogParam } from "@/components/detailDialogUrl";
import { PaginationBar } from "@/components/PaginationBar";
import { EmploymentStateNotice } from "@/components/employment/EmploymentPanels";
import {
  type Draft,
  PK_CATEGORY_LABEL,
  PK_TYPE_LABEL,
  SK_TYPE_LABEL,
  attachDecisionDocumentFile,
  publishDecisionDocument,
  correctDecisionDocument,
  decisionDocumentFileUrl,
  createDecisionDocument,
  draftFrom,
  emptyDraft,
  getDecisionDocument,
  listDecisionDocuments,
  payloadOf,
  updateDecisionDocument,
  type DecisionDocumentDetail,
  type DecisionDocumentKind,
  type DecisionDocumentPage,
  type PkCategory,
  type PkType,
  type SkType,
} from "@/lib/decision-documents";
import { ACTION_LABEL, formatDate, viewFromError, type EmploymentView } from "@/lib/employment";
import { ACCEPT_ATTRIBUTE, formatBytes, readDocumentFile } from "@/lib/employeeDocuments";

const card = "rounded-2xl border border-border/70 bg-surface-raised p-5 shadow-[var(--shadow-soft)]";
const field = "h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm outline-none focus:border-brand-primary focus:ring-2 focus:ring-brand-primary/15";
const primaryButton = "h-10 rounded-xl bg-brand-primary px-4 text-sm font-bold text-brand-foreground hover:bg-brand-primary-deep disabled:opacity-60";
const quietButton = "h-10 rounded-xl border border-border px-4 text-sm font-semibold text-foreground hover:bg-surface";

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function LockedBadge() {
  return (
    <span className="inline-flex items-center rounded-full border border-warning-line bg-warning-soft px-2.5 py-1 text-xs font-bold text-warning-ink">
      <Lock className="mr-1 h-3 w-3" aria-hidden="true" />
      Terkunci
    </span>
  );
}

export interface DecisionDocumentRegisterProps {
  kind: DecisionDocumentKind;
  onKindChange: (kind: DecisionDocumentKind) => void;
  canManage: boolean;
  canCorrect: boolean;
  employeeHref: (employeeId: string) => string;
}

export function DecisionDocumentRegister({
  kind,
  onKindChange,
  canManage,
  canCorrect,
  employeeHref,
}: DecisionDocumentRegisterProps) {
  const [view, setView] = useState<EmploymentView<DecisionDocumentPage>>({ kind: "loading" });
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [year, setYear] = useState("");
  const [type, setType] = useState("");
  const [page, setPage] = useState(1);
  // The open document, or the "Catat" form, is a pop-up kept in the URL: `?dokumen=<id>` or `?dokumen=baru`.
  const [documentParam, openDocument, closeDocument] = useDialogParam("dokumen");
  const [selected, setSelected] = useState<DecisionDocumentDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [form, setForm] = useState<{ mode: "create" | "edit" | "correction"; draft: Draft } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setView({ kind: "loading" });
    void listDecisionDocuments({
      kind,
      page,
      ...(appliedSearch ? { search: appliedSearch } : {}),
      ...(year ? { year: Number(year) } : {}),
      ...(type && kind === "PERJANJIAN_KERJA" ? { pkType: type as PkType } : {}),
      ...(type && kind === "SURAT_KEPUTUSAN" ? { skType: type as SkType } : {}),
    })
      .then((data) => setView({ kind: "ready", data }))
      .catch((cause: unknown) => setView(viewFromError(cause)));
  }, [kind, page, appliedSearch, year, type]);

  useEffect(load, [load]);

  const typeOptions = useMemo(
    () =>
      kind === "PERJANJIAN_KERJA"
        ? Object.entries(PK_TYPE_LABEL)
        : Object.entries(SK_TYPE_LABEL),
    [kind],
  );

  function switchKind(next: DecisionDocumentKind) {
    if (next === kind) return;
    setType("");
    setPage(1);
    onKindChange(next);
  }

  async function openDetail(documentId: string) {
    setForm(null);
    setDetailError(null);
    try {
      setSelected(await getDecisionDocument(documentId));
    } catch (cause) {
      const failed = viewFromError(cause);
      setDetailError(failed.kind === "error" ? failed.message : "Detail dokumen tidak dapat dimuat.");
    }
  }

  // The pop-up follows the URL: a document id loads its detail, `baru` starts the "Catat" form.
  useEffect(() => {
    setFormError(null);
    setDetailError(null);
    if (!documentParam) {
      setSelected(null);
      setForm(null);
      return;
    }
    if (documentParam === "baru") {
      setSelected(null);
      setForm({ mode: "create", draft: emptyDraft(kind) });
      return;
    }
    let active = true;
    setForm(null);
    setSelected((current) => (current?.id === documentParam ? current : null));
    getDecisionDocument(documentParam)
      .then((document) => { if (active) setSelected(document); })
      .catch((cause: unknown) => {
        if (!active) return;
        const failed = viewFromError(cause);
        setDetailError(failed.kind === "error" ? failed.message : "Detail dokumen tidak dapat dimuat.");
      });
    return () => { active = false; };
  }, [documentParam, kind]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!form) return;
    setBusy(true);
    setFormError(null);
    try {
      const payload = payloadOf(form.draft);
      if (form.mode === "create") {
        const created = await createDecisionDocument(payload);
        setNotice(`Dokumen ${created.documentNumber} tercatat.`);
        replaceDialogParam("dokumen", created.id);
      } else if (form.mode === "edit" && selected) {
        await updateDecisionDocument(selected.id, { ...payload, expectedUpdatedAt: selected.updatedAt });
        setNotice("Dokumen diperbarui.");
        await openDetail(selected.id);
      } else if (form.mode === "correction" && selected) {
        await correctDecisionDocument(selected.id, {
          ...payload,
          reason: form.draft.reason,
          expectedUpdatedAt: selected.updatedAt,
        });
        setNotice("Koreksi tercatat; nilai sebelumnya disimpan.");
        await openDetail(selected.id);
      }
      setForm(null);
      load();
    } catch (cause) {
      const failed = viewFromError(cause);
      setFormError(failed.kind === "error" ? failed.message : "Dokumen tidak dapat disimpan.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Jenis dokumen" className="flex gap-2">
        {(["PERJANJIAN_KERJA", "SURAT_KEPUTUSAN"] as const).map((option) => (
          <button
            key={option}
            type="button"
            role="tab"
            aria-selected={option === kind}
            onClick={() => switchKind(option)}
            className={`h-10 rounded-xl border px-4 text-sm font-semibold ${
              option === kind
                ? "border-brand-primary bg-brand-primary text-brand-foreground"
                : "border-border bg-surface text-foreground hover:bg-surface-raised"
            }`}
          >
            {option === "PERJANJIAN_KERJA" ? "Perjanjian Kerja" : "Surat Keputusan"}
          </button>
        ))}
      </div>

      {notice ? (
        <p role="status" className="rounded-2xl border border-success-line bg-success-soft p-4 text-sm text-success-ink">{notice}</p>
      ) : null}

      <section className={card}>
        <form
          className="grid gap-3 lg:grid-cols-[minmax(12rem,1.4fr)_repeat(2,minmax(8rem,0.6fr))_auto_auto]"
          onSubmit={(event) => {
            event.preventDefault();
            setPage(1);
            setAppliedSearch(search.trim());
          }}
        >
          <label className="relative block">
            <span className="sr-only">Cari dokumen</span>
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={kind === "PERJANJIAN_KERJA" ? "Cari nomor PK atau nama pegawai" : "Cari nomor SK atau perihal"}
              className={`${field} pl-9`}
            />
          </label>
          <label className="block">
            <span className="sr-only">Tahun tanda tangan</span>
            <input
              value={year}
              inputMode="numeric"
              onChange={(event) => {
                setYear(event.target.value.replace(/\D/g, "").slice(0, 4));
                setPage(1);
              }}
              placeholder="Tahun"
              className={field}
            />
          </label>
          <label className="block">
            <span className="sr-only">Jenis dokumen</span>
            <select
              value={type}
              onChange={(event) => {
                setType(event.target.value);
                setPage(1);
              }}
              className={field}
            >
              <option value="">Semua jenis</option>
              {typeOptions.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
          <button type="submit" className={primaryButton}>Cari</button>
          {canManage ? (
            <button
              type="button"
              className={quietButton}
              onClick={() => {
                setNotice(null);
                openDocument("baru");
              }}
            >
              <Plus className="mr-1 inline h-4 w-4" aria-hidden="true" />
              {kind === "PERJANJIAN_KERJA" ? "Catat Perjanjian Kerja" : "Catat SK"}
            </button>
          ) : null}
        </form>
      </section>

      <EmploymentStateNotice view={view} subject="daftar dokumen" />

      {view.kind === "ready" ? (
        view.data.rows.length === 0 ? (
          <p className={`${card} text-sm text-muted-foreground`}>
            Belum ada dokumen yang cocok dengan pencarian ini.
          </p>
        ) : (
          <section className="overflow-hidden rounded-2xl border border-border/70 bg-surface-raised shadow-[var(--shadow-soft)]">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="sq-eyebrow bg-surface text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">Nomor</th>
                  <th className="px-4 py-3">Jenis</th>
                  <th className="px-4 py-3">{kind === "PERJANJIAN_KERJA" ? "Pegawai" : "Perihal"}</th>
                  <th className="px-4 py-3">{kind === "PERJANJIAN_KERJA" ? "Masa kontrak" : "Berlaku"}</th>
                  <th className="px-4 py-3">Ditandatangani</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {view.data.rows.map((row) => (
                  <tr key={row.id} className="border-t border-border/60">
                    <td className="px-4 py-3 font-semibold text-foreground">
                      {row.documentNumber} {row.locked ? <LockedBadge /> : null}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {row.pkType ? PK_TYPE_LABEL[row.pkType] : row.skType ? SK_TYPE_LABEL[row.skType] : "—"}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {kind === "PERJANJIAN_KERJA"
                        ? `${row.employeeName ?? "—"}${row.category ? ` · ${PK_CATEGORY_LABEL[row.category]}` : ""}`
                        : row.subject ?? "—"}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {kind === "PERJANJIAN_KERJA"
                        ? `${formatDate(row.contractFrom)} – ${formatDate(row.contractTo)}`
                        : `${formatDate(row.effectiveOn)}${row.effectiveTo ? ` – ${formatDate(row.effectiveTo)}` : ""}`}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{formatDate(row.signedOn)}</td>
                    <td className="px-4 py-3 text-right">
                      <button type="button" className="text-sm font-semibold text-brand-primary" onClick={() => { setNotice(null); openDocument(row.id); }}>
                        Detail
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {view.data.total > view.data.pageSize ? (
              <PaginationBar page={view.data.page} pageSize={view.data.pageSize} total={view.data.total} onPageChange={setPage} />
            ) : null}
          </section>
        )
      ) : null}

      {documentParam ? (
        <DetailDialog
          title={form ? documentFormTitle(form.mode, form.draft) : selected ? `Dokumen ${selected.documentNumber}` : "Detail dokumen"}
          onClose={closeDocument}
          wide
        >
          {notice && !form ? (
            <p role="status" className="mb-4 rounded-2xl border border-success-line bg-success-soft p-4 text-sm text-success-ink">{notice}</p>
          ) : null}
          {form && (form.mode === "create" ? canManage : selected) ? (
            <DocumentForm
              bare
              mode={form.mode}
              draft={form.draft}
              busy={busy}
              error={formError}
              onChange={(draft) => setForm({ mode: form.mode, draft })}
              onCancel={() => (form.mode === "create" ? closeDocument() : setForm(null))}
              onSubmit={submit}
            />
          ) : selected ? (
            <DocumentDetail
              bare
              document={selected}
              canManage={canManage}
              canCorrect={canCorrect}
              employeeHref={employeeHref}
              onFileChanged={() => void openDetail(selected.id)}
              onEdit={() => {
                setFormError(null);
                setForm({ mode: selected.locked ? "correction" : "edit", draft: draftFrom(selected) });
              }}
            />
          ) : detailError ? (
            <p role="alert" className="rounded-xl border border-danger-line bg-danger-soft p-3 text-sm text-danger-ink">{detailError}</p>
          ) : documentParam === "baru" ? (
            <p className="text-sm text-muted-foreground">Mencatat dokumen membutuhkan izin mengelola kepegawaian.</p>
          ) : (
            <p className="text-sm text-muted-foreground">Memuat dokumen...</p>
          )}
        </DetailDialog>
      ) : null}
    </div>
  );
}

function documentFormTitle(mode: "create" | "edit" | "correction", draft: Draft) {
  if (mode === "create") return draft.documentKind === "PERJANJIAN_KERJA" ? "Catat Perjanjian Kerja" : "Catat Surat Keputusan";
  return mode === "edit" ? "Ubah dokumen" : "Koreksi dokumen terkunci";
}

export function DocumentForm({
  mode,
  draft,
  busy,
  error,
  onChange,
  onCancel,
  onSubmit,
  bare = false,
}: {
  /** Inside a pop-up: no card, and the pop-up carries the heading. */
  bare?: boolean;
  mode: "create" | "edit" | "correction";
  draft: Draft;
  busy: boolean;
  error: string | null;
  onChange: (draft: Draft) => void;
  onCancel: () => void;
  onSubmit: (event: FormEvent) => void;
}) {
  const isPk = draft.documentKind === "PERJANJIAN_KERJA";
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });

  return (
    <form onSubmit={onSubmit} className={bare ? undefined : card}>
      {bare ? null : <h2 className="text-base font-bold text-brand-heading">{documentFormTitle(mode, draft)}</h2>}
      {mode === "correction" ? (
        <p className={`${bare ? "" : "mt-1 "}text-sm text-muted-foreground`}>
          Dokumen sudah dipakai pada tindakan kepegawaian. Nilai sebelumnya disimpan bersama alasan koreksi.
        </p>
      ) : null}
      {error ? <p role="alert" className="mt-3 rounded-xl border border-danger-line bg-danger-soft p-3 text-sm text-danger-ink">{error}</p> : null}

      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <Labelled label="Nomor dokumen">
          <input value={draft.documentNumber} onChange={(event) => set({ documentNumber: event.target.value })} className={field} />
        </Labelled>
        <Labelled label="Tanggal tanda tangan">
          <input type="date" value={draft.signedOn} onChange={(event) => set({ signedOn: event.target.value })} className={field} />
        </Labelled>

        {isPk ? (
          <>
            <Labelled label="Jenis Perjanjian Kerja">
              <select value={draft.pkType ?? ""} onChange={(event) => set({ pkType: event.target.value as PkType })} className={field}>
                {Object.entries(PK_TYPE_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </Labelled>
            <Labelled label="Status kepegawaian">
              <select value={draft.category ?? ""} onChange={(event) => set({ category: event.target.value as PkCategory })} className={field}>
                {Object.entries(PK_CATEGORY_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </Labelled>
            <Labelled label="ID pegawai">
              <input
                value={draft.employeeId ?? ""}
                onChange={(event) => set({ employeeId: event.target.value || null })}
                placeholder="Salin dari detail pegawai"
                className={field}
                readOnly={mode !== "create"}
              />
            </Labelled>
            <Labelled label="Penanda tangan pemberi kerja">
              <input value={draft.signatoryEmployerLabel ?? ""} onChange={(event) => set({ signatoryEmployerLabel: event.target.value })} className={field} />
            </Labelled>
            <Labelled label="Kontrak mulai">
              <input type="date" value={draft.contractFrom ?? ""} onChange={(event) => set({ contractFrom: event.target.value })} className={field} />
            </Labelled>
            <Labelled label="Kontrak selesai">
              <input type="date" value={draft.contractTo ?? ""} onChange={(event) => set({ contractTo: event.target.value })} className={field} />
            </Labelled>
          </>
        ) : (
          <>
            <Labelled label="Jenis SK">
              <select value={draft.skType ?? ""} onChange={(event) => set({ skType: event.target.value as SkType })} className={field}>
                {Object.entries(SK_TYPE_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </Labelled>
            <Labelled label="Pejabat penerbit">
              <input value={draft.issuingAuthorityLabel ?? ""} onChange={(event) => set({ issuingAuthorityLabel: event.target.value })} className={field} />
            </Labelled>
            <Labelled label="Perihal">
              <input value={draft.subject ?? ""} onChange={(event) => set({ subject: event.target.value })} className={field} />
            </Labelled>
            <Labelled label="Berlaku mulai">
              <input type="date" value={draft.effectiveOn ?? ""} onChange={(event) => set({ effectiveOn: event.target.value })} className={field} />
            </Labelled>
            <Labelled label="Berlaku sampai (opsional)">
              <input type="date" value={draft.effectiveTo ?? ""} onChange={(event) => set({ effectiveTo: event.target.value })} className={field} />
            </Labelled>
          </>
        )}

        <Labelled label="Lokasi arsip (opsional)">
          <input value={draft.externalReference ?? ""} onChange={(event) => set({ externalReference: event.target.value })} className={field} />
        </Labelled>
        <Labelled label="Catatan (opsional)">
          <input value={draft.notes ?? ""} onChange={(event) => set({ notes: event.target.value })} className={field} />
        </Labelled>

        {mode === "correction" ? (
          <div className="md:col-span-2">
            <Labelled label="Alasan koreksi (minimal 10 karakter)">
              <input value={draft.reason} onChange={(event) => set({ reason: event.target.value })} className={field} />
            </Labelled>
          </div>
        ) : null}
      </div>

      <div className="mt-4 flex gap-2">
        <button type="submit" className={primaryButton} disabled={busy}>{busy ? "Menyimpan..." : "Simpan"}</button>
        <button type="button" className={quietButton} onClick={onCancel}>Batal</button>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Setelah disimpan, lampirkan berkas pindaian dari detail dokumen, lalu terbitkan agar pegawai terkait dapat melihat dan mengunduhnya.
      </p>
    </form>
  );
}

export function DocumentDetail({
  document,
  canManage,
  canCorrect,
  employeeHref,
  onClose,
  onEdit,
  onFileChanged,
  bare = false,
}: {
  document: DecisionDocumentDetail;
  canManage: boolean;
  canCorrect: boolean;
  employeeHref: (employeeId: string) => string;
  /** Shows a "Tutup" button; a pop-up has its own close button instead. */
  onClose?: () => void;
  /** Inside a pop-up: no card around the detail. */
  bare?: boolean;
  onEdit: () => void;
  onFileChanged: () => void;
}) {
  const isPk = document.documentKind === "PERJANJIAN_KERJA";
  const mayWrite = document.locked ? canCorrect : canManage;
  return (
    <section className={bare ? undefined : card} aria-label={`Detail dokumen ${document.documentNumber}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-brand-heading">
            <FileSignature className="mr-1 inline h-4 w-4" aria-hidden="true" />
            {document.documentNumber} {document.locked ? <LockedBadge /> : null}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {isPk
              ? `${document.pkType ? PK_TYPE_LABEL[document.pkType] : "—"} · ${document.employeeName ?? "—"}`
              : `${document.skType ? SK_TYPE_LABEL[document.skType] : "—"} · ${document.subject ?? "—"}`}
          </p>
        </div>
        <div className="flex gap-2">
          {mayWrite ? (
            <button type="button" className={quietButton} onClick={onEdit}>
              {document.locked ? "Koreksi" : "Ubah"}
            </button>
          ) : null}
          {onClose ? <button type="button" className={quietButton} onClick={onClose}>Tutup</button> : null}
        </div>
      </div>

      <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Detail label="Ditandatangani" value={formatDate(document.signedOn)} />
        {isPk ? (
          <>
            <Detail label="Masa kontrak" value={`${formatDate(document.contractFrom)} – ${formatDate(document.contractTo)}`} />
            <Detail label="Status kepegawaian" value={document.category ? PK_CATEGORY_LABEL[document.category] : "—"} />
            <Detail label="Penanda tangan" value={document.signatoryEmployerLabel ?? "—"} />
            <Detail label="PK sebelumnya" value={document.previousPkNumber ?? "—"} />
            <Detail
              label="Pegawai"
              value={
                document.employeeId ? (
                  <a className="font-semibold text-brand-primary" href={employeeHref(document.employeeId)}>
                    {document.employeeName ?? document.employeeNumber ?? "Lihat pegawai"}
                  </a>
                ) : (
                  "—"
                )
              }
            />
          </>
        ) : (
          <>
            <Detail
              label="Berlaku"
              value={`${formatDate(document.effectiveOn)}${document.effectiveTo ? ` – ${formatDate(document.effectiveTo)}` : ""}`}
            />
            <Detail label="Pejabat penerbit" value={document.issuingAuthorityLabel ?? "—"} />
          </>
        )}
        <Detail label="Lokasi arsip" value={document.externalReference ?? "—"} />
        <Detail label="Catatan" value={document.notes ?? "—"} />
      </dl>

      <DecisionDocumentFile document={document} canManage={canManage} canCorrect={canCorrect} onChanged={onFileChanged} />
      <DecisionDocumentPublication document={document} canManage={canManage} onChanged={onFileChanged} />

      <h3 className="mt-5 text-sm font-bold text-brand-heading">Dipakai pada tindakan</h3>
      {document.links.length === 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">Belum dipakai pada tindakan kepegawaian mana pun.</p>
      ) : (
        <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
          {document.links.map((link) => (
            <li key={link.actionId}>
              {ACTION_LABEL[link.actionType] ?? link.actionType} · {formatDate(link.effectiveOn)} ·{" "}
              <a className="font-semibold text-brand-primary" href={employeeHref(link.employeeId)}>
                {link.employeeName ?? link.employeeNumber ?? "Pegawai"}
              </a>
              {link.state === "REVERSED" ? " · dibatalkan" : ""}
            </li>
          ))}
        </ul>
      )}

      {document.corrections.length ? (
        <>
          <h3 className="mt-5 text-sm font-bold text-brand-heading">Riwayat koreksi</h3>
          <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
            {document.corrections.map((correction) => (
              <li key={correction.id}>
                {new Date(correction.correctedAt).toLocaleDateString("id-ID")} · {correction.reason}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

/**
 * EMP-011 D-16: the scanned original. Attaching needs employment.manage; replacing the file of a
 * locked document also needs employment.correct and a reason. The API decides; this mirrors it.
 */
function DecisionDocumentFile({
  document,
  canManage,
  canCorrect,
  onChanged,
}: {
  document: DecisionDocumentDetail;
  canManage: boolean;
  canCorrect: boolean;
  onChanged: () => void;
}) {
  const [picked, setPicked] = useState<File | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const replacingLocked = Boolean(document.file) && document.locked;
  const mayUpload = canManage && (!replacingLocked || canCorrect);

  async function upload(event: FormEvent) {
    event.preventDefault();
    if (!picked) return;
    setBusy(true);
    setError(null);
    try {
      await attachDecisionDocumentFile(document.id, await readDocumentFile(picked), replacingLocked ? reason : undefined);
      setPicked(null);
      setReason("");
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Berkas tidak dapat diunggah.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-5">
      <h3 className="text-sm font-bold text-brand-heading">Berkas dokumen</h3>
      {document.file ? (
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <Paperclip className="h-4 w-4" aria-hidden="true" />
          {document.file.contentType === "application/pdf" ? "PDF" : "Gambar"} · {formatBytes(document.file.byteSize)} · diunggah{" "}
          {new Date(document.file.uploadedAt).toLocaleDateString("id-ID")}
          <a className="inline-flex items-center gap-1 font-semibold text-brand-primary" href={decisionDocumentFileUrl(document.id)}>
            <Download className="h-3.5 w-3.5" aria-hidden="true" /> Unduh
          </a>
        </p>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">Belum ada pindaian dokumen.</p>
      )}
      {mayUpload ? (
        <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={upload}>
          <label className="block text-xs font-semibold text-muted-foreground">
            {document.file ? "Ganti berkas" : "Lampirkan berkas"} (PDF/JPG/PNG, maks 4 MB)
            <input className="mt-1 block text-sm" type="file" accept={ACCEPT_ATTRIBUTE} onChange={(event) => setPicked(event.target.files?.[0] ?? null)} />
          </label>
          {replacingLocked ? (
            <label className="block min-w-[16rem] flex-1 text-xs font-semibold text-muted-foreground">
              Alasan penggantian (min. 10 karakter)
              <input className={field} minLength={10} maxLength={500} required value={reason} onChange={(event) => setReason(event.target.value)} />
            </label>
          ) : null}
          <button type="submit" className={primaryButton} disabled={busy || !picked}>{busy ? "Mengunggah…" : "Unggah"}</button>
        </form>
      ) : null}
      {error ? <p role="alert" className="mt-1 text-sm text-danger-ink">{error}</p> : null}
    </div>
  );
}

/**
 * EMP-010 §4.5.5: publish to the employees the document concerns. The API requires a scan and at
 * least one subject, refuses an officer who is a subject, and locks the document afterwards.
 */
function DecisionDocumentPublication({
  document,
  canManage,
  onChanged,
}: {
  document: DecisionDocumentDetail;
  canManage: boolean;
  onChanged: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const subjects = document.documentKind === "PERJANJIAN_KERJA"
    ? 1
    : new Set(document.links.filter((link) => link.state === "RECORDED").map((link) => link.employeeId)).size;

  async function publish() {
    setBusy(true);
    setError(null);
    try {
      await publishDecisionDocument(document.id);
      setConfirming(false);
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Dokumen tidak dapat diterbitkan.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-5">
      <h3 className="text-sm font-bold text-brand-heading">Penerbitan ke pegawai</h3>
      {document.publishedAt ? (
        <p className="mt-1 text-sm text-muted-foreground">
          Diterbitkan {new Date(document.publishedAt).toLocaleDateString("id-ID")}. Pegawai terkait dapat melihat dan mengunduhnya;
          perubahan selanjutnya hanya lewat koreksi.
        </p>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">
          Belum diterbitkan; pegawai belum dapat melihat dokumen ini.
          {!document.file ? " Lampirkan berkas pindaian terlebih dahulu." : ""}
          {document.file && subjects === 0 ? " Tautkan SK ke tindakan pegawai terlebih dahulu." : ""}
        </p>
      )}
      {canManage && !document.publishedAt && document.file && subjects > 0 ? (
        confirming ? (
          <div className="mt-2 space-y-2 rounded-xl border border-warning-line bg-warning-soft p-3">
            <p className="text-sm font-semibold text-warning-ink">
              Terbitkan ke {subjects} pegawai? Setelah terbit, pegawai dapat mengunduh berkasnya, dan dokumen hanya dapat diubah lewat koreksi.
            </p>
            <div className="flex gap-2">
              <button type="button" className={primaryButton} disabled={busy} onClick={() => void publish()}>
                {busy ? "Menerbitkan…" : "Terbitkan"}
              </button>
              <button type="button" className={quietButton} disabled={busy} onClick={() => setConfirming(false)}>Batal</button>
            </div>
          </div>
        ) : (
          <button type="button" className={`${primaryButton} mt-2`} onClick={() => setConfirming(true)}>Terbitkan ke pegawai</button>
        )
      ) : null}
      {error ? <p role="alert" className="mt-1 text-sm text-danger-ink">{error}</p> : null}
    </div>
  );
}

function Detail({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-semibold text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-sm font-semibold text-foreground">{value}</dd>
    </div>
  );
}
