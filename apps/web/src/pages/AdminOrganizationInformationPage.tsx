// ORG-017 Paket 3: layar pengisian "Informasi organisasi".
// Spesifikasi: docs/domain/organization-information.md §7.
//
// Keputusan owner 26 Des 2026: "Harus ada antar mukanya, jangan via code lgsg." Semua yang dibaca
// pegawai pada "Jabatan Saya" — visi, misi, nilai, arah unit, uraian jabatan — ditulis di sini.
//
// Bentuk layar: tiga pilihan di atas (Yayasan, Unit, Jabatan); kiri daftar unit atau jabatan
// dengan penanda Belum diisi / Draf / Terbit; kanan formulirnya. Di ponsel daftar dulu, formulir
// menyusul setelah satu baris dipilih (UX-FLOW-001: satu langkah per layar).

import {
  AlertTriangle,
  ArrowLeft,
  BookOpenText,
  Check,
  CircleAlert,
  Copy,
  Download,
  Eye,
  FileSpreadsheet,
  History,
  LoaderCircle,
  Plus,
  Save,
  Search,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { type ChangeEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { PaginationBar } from "@/components/PaginationBar";
import { AdminShell } from "@/layouts/AdminShell";
import {
  type FoundationContent,
  type InformationContent,
  type InformationImportReport,
  type InformationRecord,
  type InformationRevision,
  type InformationScope,
  type InformationSubject,
  type PositionContent,
  STATUS_LABEL,
  type SubjectStatus,
  type UnitContent,
  archiveRecord,
  emptyContent,
  listSubjects,
  readRecord,
  readRevisions,
  saveRecord,
  templateUrl,
  uploadImport,
} from "@/lib/organizationInformation";

const PAGE_SIZE = 25;

const TABS: Array<{ scope: InformationScope; label: string; hint: string }> = [
  { scope: "FOUNDATION", label: "Yayasan", hint: "Visi, misi, dan nilai yayasan" },
  { scope: "UNIT", label: "Unit", hint: "Visi dan misi tiap unit kerja" },
  { scope: "POSITION", label: "Jabatan", hint: "Uraian jabatan dan ukuran khususnya" },
];

const STATUS_TONE: Record<SubjectStatus, string> = {
  EMPTY: "bg-muted text-muted-foreground",
  DRAFT: "bg-amber-100 text-amber-900",
  PUBLISHED: "bg-emerald-100 text-emerald-900",
  ARCHIVED: "bg-slate-200 text-slate-700",
};

export function StatusBadge({ status }: { status: SubjectStatus }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold ${STATUS_TONE[status]}`}>
      {STATUS_LABEL[status]}
    </span>
  );
}

/** Satu daftar butir yang bisa ditambah dan dihapus. Satu baris kosong selalu tersedia di bawah. */
export function BulletEditor(props: {
  label: string;
  hint?: string;
  items: string[];
  onChange: (items: string[]) => void;
  placeholder?: string;
}) {
  const rows = [...props.items, ""];
  const update = (index: number, value: string) => {
    const next = [...props.items];
    if (index >= next.length) next.push(value); else next[index] = value;
    props.onChange(next.filter((item, position) => item.trim() !== "" || position < next.length - 1));
  };
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-bold text-foreground">{props.label}</legend>
      {props.hint ? <p className="text-xs text-muted-foreground">{props.hint}</p> : null}
      {rows.map((item, index) => (
        <div key={`${props.label}-${index}`} className="flex items-start gap-2">
          <span aria-hidden="true" className="mt-3 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-primary/60" />
          <textarea
            value={item}
            rows={2}
            aria-label={`${props.label} butir ${index + 1}`}
            placeholder={index === props.items.length ? (props.placeholder ?? "Tambah butir…") : undefined}
            onChange={(event) => update(index, event.target.value)}
            className="min-h-11 w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
          />
          {index < props.items.length ? (
            <button
              type="button"
              aria-label={`Hapus ${props.label.toLowerCase()} butir ${index + 1}`}
              onClick={() => props.onChange(props.items.filter((_, position) => position !== index))}
              className="mt-1 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border text-muted-foreground hover:bg-muted"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            <span className="mt-1 inline-flex h-11 w-11 shrink-0 items-center justify-center text-muted-foreground/40">
              <Plus className="h-4 w-4" aria-hidden="true" />
            </span>
          )}
        </div>
      ))}
    </fieldset>
  );
}

function Field(props: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-bold text-foreground">{props.label}</span>
      {props.hint ? <span className="block text-xs text-muted-foreground">{props.hint}</span> : null}
      {props.children}
    </label>
  );
}

/** Formulir per jenis. Dipisah agar aturan tampilnya dapat diuji tanpa router dan tanpa jaringan. */
export function InformationFields(props: {
  scope: InformationScope;
  content: InformationContent;
  onChange: (content: InformationContent) => void;
}) {
  const { scope, content, onChange } = props;
  if (scope === "POSITION") {
    const value = content as PositionContent;
    return (
      <div className="space-y-5">
        <Field label="Tujuan jabatan" hint="Satu atau dua kalimat: untuk apa jabatan ini ada.">
          <textarea
            rows={3}
            value={value.purpose}
            onChange={(event) => onChange({ ...value, purpose: event.target.value })}
            className="min-h-11 w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
          />
        </Field>
        <BulletEditor
          label="Tanggung jawab utama" items={value.responsibilities}
          onChange={(items) => onChange({ ...value, responsibilities: items })}
        />
        <BulletEditor
          label="Wewenang" items={value.authorities}
          onChange={(items) => onChange({ ...value, authorities: items })}
        />
        <BulletEditor
          label="Ukuran khusus jabatan"
          hint="Tampil di bawah rubrik penilaian sebagai catatan. Tidak mengubah perhitungan nilai."
          items={value.targets}
          onChange={(items) => onChange({ ...value, targets: items })}
        />
      </div>
    );
  }
  if (scope === "UNIT") {
    const value = content as UnitContent;
    return (
      <div className="space-y-5">
        <Field label="Visi unit">
          <textarea
            rows={3} value={value.vision}
            onChange={(event) => onChange({ ...value, vision: event.target.value })}
            className="min-h-11 w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
          />
        </Field>
        <BulletEditor label="Misi unit" items={value.mission} onChange={(items) => onChange({ ...value, mission: items })} />
      </div>
    );
  }
  const value = content as FoundationContent;
  return (
    <div className="space-y-5">
      <Field label="Visi yayasan">
        <textarea
          rows={3} value={value.vision}
          onChange={(event) => onChange({ ...value, vision: event.target.value })}
          className="min-h-11 w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
        />
      </Field>
      <BulletEditor label="Misi yayasan" items={value.mission} onChange={(items) => onChange({ ...value, mission: items })} />
      <fieldset className="space-y-2">
        <legend className="text-sm font-bold text-foreground">Nilai yayasan</legend>
        {[...value.values, { title: "", description: "" }].map((item, index) => (
          <div key={`nilai-${index}`} className="space-y-1.5 rounded-xl border border-border p-3">
            <input
              value={item.title}
              aria-label={`Nama nilai ${index + 1}`}
              placeholder="Nama nilai"
              onChange={(event) => {
                const next = [...value.values];
                if (index >= next.length) next.push({ title: event.target.value, description: "" });
                else next[index] = { ...next[index]!, title: event.target.value };
                onChange({ ...value, values: next });
              }}
              className="min-h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-bold"
            />
            <textarea
              rows={2}
              value={item.description}
              aria-label={`Penjelasan nilai ${index + 1}`}
              placeholder="Penjelasan singkat (boleh kosong)"
              onChange={(event) => {
                const next = [...value.values];
                if (index >= next.length) next.push({ title: "", description: event.target.value });
                else next[index] = { ...next[index]!, description: event.target.value };
                onChange({ ...value, values: next });
              }}
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
            />
            {index < value.values.length ? (
              <button
                type="button"
                onClick={() => onChange({ ...value, values: value.values.filter((_, position) => position !== index) })}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-xs font-bold text-muted-foreground hover:bg-muted"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Hapus nilai ini
              </button>
            ) : null}
          </div>
        ))}
      </fieldset>
    </div>
  );
}

/** Tampilan "Lihat sebagai pegawai": persis bagian yang muncul di Jabatan Saya, tanpa yang kosong. */
export function EmployeePreview(props: { scope: InformationScope; content: InformationContent }) {
  const { scope, content } = props;
  const blocks: ReactNode[] = [];
  if (scope === "POSITION") {
    const value = content as PositionContent;
    if (value.purpose) blocks.push(<p key="purpose" className="text-sm text-foreground">{value.purpose}</p>);
    for (const [label, items] of [
      ["Tanggung jawab utama", value.responsibilities],
      ["Wewenang", value.authorities],
      ["Ukuran khusus jabatan", value.targets],
    ] as const) {
      if (items.length === 0) continue;
      blocks.push(
        <div key={label}>
          <h4 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{label}</h4>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-foreground">
            {items.map((item, index) => <li key={`${label}-${index}`}>{item}</li>)}
          </ul>
        </div>,
      );
    }
  } else {
    const value = content as FoundationContent | UnitContent;
    if (value.vision) blocks.push(<p key="vision" className="text-sm text-foreground">{value.vision}</p>);
    if (value.mission.length > 0) {
      blocks.push(
        <div key="mission">
          <h4 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Misi</h4>
          <ul className="mt-1 list-decimal space-y-1 pl-5 text-sm text-foreground">
            {value.mission.map((item, index) => <li key={`misi-${index}`}>{item}</li>)}
          </ul>
        </div>,
      );
    }
    const values = (value as FoundationContent).values ?? [];
    if (values.length > 0) {
      blocks.push(
        <div key="values">
          <h4 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Nilai</h4>
          <ul className="mt-1 space-y-1 text-sm text-foreground">
            {values.map((item, index) => (
              <li key={`nilai-${index}`}>
                <span className="font-bold">{item.title}</span>
                {item.description ? <span className="text-muted-foreground"> — {item.description}</span> : null}
              </li>
            ))}
          </ul>
        </div>,
      );
    }
  }
  if (blocks.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Belum ada yang tampil. Bagian yang kosong memang tidak muncul sama sekali di layar pegawai.
      </p>
    );
  }
  return <div className="space-y-3">{blocks}</div>;
}

/** Ringkasan pratinjau impor: satu baris per subjek, lalu baris berkas yang bermasalah. */
export function ImportReportView(props: { report: InformationImportReport }) {
  const { report } = props;
  const errors = report.rows.filter((row) => row.outcome === "error");
  return (
    <div className="space-y-3">
      <p className="text-sm text-foreground">
        {report.applied
          ? `Tersimpan sebagai draf: ${report.summary.subjects} subjek dari ${report.summary.filled} baris terisi.`
          : report.summary.error > 0
            ? `Belum ada yang disimpan. ${report.summary.error} baris perlu diperbaiki dulu.`
            : `Pratinjau: ${report.summary.subjects} subjek akan terisi dari ${report.summary.filled} baris.`}
      </p>
      {report.summary.overPublished > 0 ? (
        <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {report.summary.overPublished} subjek sudah terbit. Impor hanya mengubah drafnya; yang dibaca
            pegawai tetap kalimat lama sampai Anda menekan Terbitkan.
          </span>
        </p>
      ) : null}
      {errors.length > 0 ? (
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Baris yang perlu diperbaiki</h4>
          <ul className="mt-1 space-y-1 text-sm">
            {errors.slice(0, 50).map((row, index) => (
              <li key={`galat-${index}`} className="flex items-start gap-2">
                <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
                <span>
                  <span className="font-bold">
                    {row.sheet}{row.line > 0 ? ` baris ${row.line}` : ""}
                  </span>{" "}
                  {row.message}
                </span>
              </li>
            ))}
          </ul>
          {errors.length > 50 ? (
            <p className="mt-1 text-xs text-muted-foreground">
              {errors.length - 50} baris bermasalah lainnya tidak ditampilkan.
            </p>
          ) : null}
        </div>
      ) : null}
      {report.subjects.length > 0 ? (
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Subjek pada berkas</h4>
          <ul className="mt-1 space-y-1 text-sm text-foreground">
            {report.subjects.slice(0, 100).map((subject) => (
              <li key={`${subject.sheet}-${subject.subjectKey ?? "yayasan"}`}>
                <span className="font-bold">{subject.subject}</span>
                <span className="text-muted-foreground"> — {subject.note}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function toolButtonClass(tone: "primary" | "plain" = "plain") {
  return tone === "primary"
    ? "inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-brand-primary px-3 text-sm font-bold text-brand-foreground disabled:opacity-50"
    : "inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-border px-3 text-sm font-bold text-foreground hover:bg-muted disabled:opacity-50";
}

export function AdminOrganizationInformationPage() {
  const [scope, setScope] = useState<InformationScope>("FOUNDATION");
  const [subjects, setSubjects] = useState<InformationSubject[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [chartPublished, setChartPublished] = useState(true);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<InformationSubject | null>(null);
  const [record, setRecord] = useState<InformationRecord | null>(null);
  const [content, setContent] = useState<InformationContent>(emptyContent("FOUNDATION"));
  const [changeNote, setChangeNote] = useState("");
  const [loadingList, setLoadingList] = useState(false);
  const [loadingForm, setLoadingForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [preview, setPreview] = useState(false);
  const [revisions, setRevisions] = useState<InformationRevision[] | null>(null);
  const [copyOpen, setCopyOpen] = useState(false);
  const [importReport, setImportReport] = useState<InformationImportReport | null>(null);
  const [importFile, setImportFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const subjectKey = scope === "FOUNDATION" ? null : selected?.key ?? null;
  const subjectTitle = scope === "FOUNDATION"
    ? "Yayasan Sabilul Qur'an"
    : selected ? selected.name : null;

  const loadList = useCallback(async () => {
    if (scope === "FOUNDATION") return;
    setLoadingList(true);
    try {
      const data = await listSubjects({ scope, page, pageSize: PAGE_SIZE, q: query || undefined });
      setSubjects(data.items);
      setTotal(data.pagination.total);
      setChartPublished(data.chartPublished);
    } catch (error) {
      setMessage({ tone: "bad", text: error instanceof Error ? error.message : "Daftar tidak dapat dimuat." });
    } finally {
      setLoadingList(false);
    }
  }, [scope, page, query]);

  const loadRecord = useCallback(async (nextScope: InformationScope, key: string | null) => {
    setLoadingForm(true);
    setRevisions(null);
    setPreview(false);
    try {
      const data = await readRecord(nextScope, key);
      setRecord(data.record);
      setContent(data.record ? data.record.content : emptyContent(nextScope));
      setChangeNote("");
    } catch (error) {
      setMessage({ tone: "bad", text: error instanceof Error ? error.message : "Isi tidak dapat dimuat." });
    } finally {
      setLoadingForm(false);
    }
  }, []);

  useEffect(() => { void loadList(); }, [loadList]);
  useEffect(() => {
    if (scope === "FOUNDATION") void loadRecord("FOUNDATION", null);
  }, [scope, loadRecord]);

  const save = async (publish: boolean) => {
    setBusy(true);
    setMessage(null);
    try {
      const data = await saveRecord({
        scope, subjectKey, content,
        expectedVersion: record ? record.version : null,
        changeNote: changeNote.trim() || null,
        publish,
      });
      setRecord(data.record);
      setContent(data.record.content);
      setChangeNote("");
      setMessage({
        tone: "ok",
        text: publish ? "Diterbitkan. Pegawai sudah melihatnya." : "Draf tersimpan. Pegawai belum melihat perubahan ini.",
      });
      if (scope !== "FOUNDATION") void loadList();
    } catch (error) {
      setMessage({ tone: "bad", text: error instanceof Error ? error.message : "Penyimpanan gagal." });
    } finally {
      setBusy(false);
    }
  };

  const cancelImport = () => {
    setImportFile(null);
    setImportReport(null);
    if (fileRef.current) fileRef.current.value = "";
  };

  const archive = async () => {
    setBusy(true);
    try {
      const data = await archiveRecord(scope, subjectKey, record?.version ?? null);
      setRecord(data.record);
      setMessage({ tone: "ok", text: "Ditarik. Pegawai tidak lagi melihat isi ini." });
      if (scope !== "FOUNDATION") void loadList();
    } catch (error) {
      setMessage({ tone: "bad", text: error instanceof Error ? error.message : "Penarikan gagal." });
    } finally {
      setBusy(false);
    }
  };

  const openHistory = async () => {
    try {
      const data = await readRevisions(scope, subjectKey);
      setRevisions(data.items);
    } catch (error) {
      setMessage({ tone: "bad", text: error instanceof Error ? error.message : "Riwayat tidak dapat dimuat." });
    }
  };

  const copyFrom = async (source: InformationSubject) => {
    try {
      const data = await readRecord(scope, source.key);
      if (!data.record) {
        setMessage({ tone: "bad", text: `${source.name} belum ada isinya.` });
        return;
      }
      setContent(data.record.content);
      setCopyOpen(false);
      setMessage({ tone: "ok", text: `Disalin dari ${source.name}. Belum tersimpan — periksa dulu, lalu simpan.` });
    } catch (error) {
      setMessage({ tone: "bad", text: error instanceof Error ? error.message : "Penyalinan gagal." });
    }
  };

  const runImport = async (dryRun: boolean) => {
    if (!importFile) return;
    setBusy(true);
    setMessage(null);
    try {
      const kind = importFile.name.toLowerCase().endsWith(".xlsx")
        ? undefined
        : scope === "FOUNDATION" ? "YAYASAN" as const : scope === "UNIT" ? "UNIT" as const : "JABATAN" as const;
      const report = await uploadImport(importFile, { dryRun, ...(kind ? { kind } : {}) });
      setImportReport(report);
      if (report.applied) {
        setImportFile(null);
        if (fileRef.current) fileRef.current.value = "";
        if (scope !== "FOUNDATION") void loadList();
        if (subjectKey || scope === "FOUNDATION") void loadRecord(scope, subjectKey);
      }
    } catch (error) {
      setMessage({ tone: "bad", text: error instanceof Error ? error.message : "Berkas tidak dapat dibaca." });
    } finally {
      setBusy(false);
    }
  };

  const onPickFile = (event: ChangeEvent<HTMLInputElement>) => {
    setImportReport(null);
    setImportFile(event.target.files?.[0] ?? null);
  };

  const formVisible = scope === "FOUNDATION" || selected !== null;
  const canPublish = useMemo(() => {
    if (scope === "POSITION") {
      const value = content as PositionContent;
      return Boolean(value.purpose.trim() || value.responsibilities.length || value.authorities.length || value.targets.length);
    }
    const value = content as FoundationContent | UnitContent;
    return Boolean(value.vision.trim() || value.mission.length || ((value as FoundationContent).values?.length ?? 0));
  }, [scope, content]);

  return (
    <AdminShell
      active="organization-information"
      title="Informasi organisasi"
      description={'Visi, misi, nilai, arah unit, dan uraian jabatan yang dibaca pegawai di menu "Jabatan Saya". Hanya yang berstatus Terbit yang mereka lihat.'}
    >
      <div className="space-y-4 p-4 sm:p-6">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <p className="flex items-center gap-2 text-sm font-bold text-foreground">
            <BookOpenText className="h-5 w-5 text-brand-primary" aria-hidden="true" />
            Isi dan terbitkan dari sini
          </p>
          <div className="flex flex-wrap gap-2">
            <a href={templateUrl("xlsx")} className={toolButtonClass()} download>
              <Download className="h-4 w-4" aria-hidden="true" /> Unduh templat
            </a>
            <label className={`${toolButtonClass()} cursor-pointer`}>
              <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
              Impor Excel atau CSV
              <input
                ref={fileRef}
                type="file"
                accept=".xlsx,.csv,text/csv"
                className="sr-only"
                onChange={onPickFile}
              />
            </label>
          </div>
        </header>

        {/*
          UX-FLOW-001: dua langkah, satu layar masing-masing. Langkah "periksa" menggantikan
          langkah "pilih berkas"; tombol simpan baru ada sesudah hasil pemeriksaan tampil, dan
          sisa layar ini disembunyikan selama impor berjalan supaya tidak ada yang bertumpuk.
        */}
        {importFile ? (
          <section className="space-y-3 rounded-2xl border border-border bg-surface p-4" aria-label="Impor berkas">
            <p className="text-sm font-bold text-foreground">Berkas: {importFile.name}</p>
            {importReport ? (
              <>
                <ImportReportView report={importReport} />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={toolButtonClass("primary")}
                    disabled={busy || importReport.summary.error > 0}
                    onClick={() => void runImport(false)}
                  >
                    <Check className="h-4 w-4" aria-hidden="true" /> Simpan sebagai draf
                  </button>
                  <button type="button" className={toolButtonClass()} disabled={busy} onClick={cancelImport}>
                    <X className="h-4 w-4" aria-hidden="true" /> Batal
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">
                  Berkas diperiksa dulu. Tidak ada yang tersimpan sebelum Anda menyetujuinya.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={toolButtonClass("primary")}
                    disabled={busy}
                    onClick={() => void runImport(true)}
                  >
                    <Eye className="h-4 w-4" aria-hidden="true" /> Periksa berkas
                  </button>
                  <button type="button" className={toolButtonClass()} disabled={busy} onClick={cancelImport}>
                    <X className="h-4 w-4" aria-hidden="true" /> Batal
                  </button>
                </div>
              </>
            )}
          </section>
        ) : null}

        {importFile ? null : (
        <>
        <nav className="flex flex-wrap gap-2" aria-label="Jenis informasi">
          {TABS.map((tab) => (
            <button
              key={tab.scope}
              type="button"
              aria-current={scope === tab.scope ? "page" : undefined}
              onClick={() => {
                setScope(tab.scope);
                setSelected(null);
                setRecord(null);
                setContent(emptyContent(tab.scope));
                setPage(1);
                setQuery("");
                setMessage(null);
              }}
              className={`min-h-11 rounded-xl px-4 text-sm font-bold ${
                scope === tab.scope ? "bg-brand-primary text-brand-foreground" : "border border-border text-foreground hover:bg-muted"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        {message ? (
          <p
            role="status"
            className={`rounded-xl p-3 text-sm ${message.tone === "ok" ? "bg-emerald-50 text-emerald-900" : "bg-rose-50 text-rose-900"}`}
          >
            {message.text}
          </p>
        ) : null}

        {/* Yayasan tidak punya daftar di kiri, jadi formulirnya memakai seluruh lebar. */}
        <div className={`grid gap-4 ${scope === "FOUNDATION" ? "" : "lg:grid-cols-[22rem_1fr]"}`}>
          {scope !== "FOUNDATION" ? (
            <section
              aria-label={scope === "UNIT" ? "Daftar unit" : "Daftar jabatan"}
              className={`space-y-3 rounded-2xl border border-border bg-surface p-3 ${formVisible ? "hidden lg:block" : ""}`}
            >
              <div className="flex items-center gap-2 rounded-xl border border-border px-3">
                <Search className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <input
                  value={query}
                  onChange={(event) => { setQuery(event.target.value); setPage(1); }}
                  placeholder={scope === "UNIT" ? "Cari unit…" : "Cari jabatan…"}
                  aria-label={scope === "UNIT" ? "Cari unit" : "Cari jabatan"}
                  className="min-h-11 w-full bg-transparent text-sm outline-none"
                />
              </div>
              {!chartPublished ? (
                <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                  Bagan organisasi belum diterbitkan, jadi belum ada unit atau jabatan yang bisa diisi.
                </p>
              ) : null}
              {loadingList ? (
                <p className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
                  <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> Memuat…
                </p>
              ) : subjects.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">Tidak ada yang cocok dengan pencarian ini.</p>
              ) : (
                <ul className="space-y-1">
                  {subjects.map((subject) => (
                    <li key={subject.key}>
                      <button
                        type="button"
                        onClick={() => { setSelected(subject); void loadRecord(scope, subject.key); }}
                        aria-current={selected?.key === subject.key ? "true" : undefined}
                        className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm ${
                          selected?.key === subject.key ? "bg-brand-primary/10 font-bold" : "hover:bg-muted"
                        }`}
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-foreground">{subject.name}</span>
                          {subject.context ? (
                            <span className="block truncate text-xs text-muted-foreground">{subject.context}</span>
                          ) : null}
                        </span>
                        <StatusBadge status={subject.status} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <PaginationBar
                page={page}
                pageSize={PAGE_SIZE}
                total={total}
                onPageChange={setPage}
              />
            </section>
          ) : null}

          {formVisible ? (
            <section aria-label="Formulir informasi" className="space-y-4 rounded-2xl border border-border bg-surface p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  {scope !== "FOUNDATION" ? (
                    <button
                      type="button"
                      onClick={() => setSelected(null)}
                      className="mb-1 inline-flex min-h-11 items-center gap-1.5 text-sm font-bold text-brand-primary lg:hidden"
                    >
                      <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Kembali ke daftar
                    </button>
                  ) : null}
                  <h2 className="truncate text-lg font-black text-foreground">{subjectTitle}</h2>
                  <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <StatusBadge status={record ? record.status : "EMPTY"} />
                    {record?.hasUnpublishedChanges ? <span>Ada draf yang belum diterbitkan.</span> : null}
                    {record?.publishedAt ? <span>Terbit sejak {record.publishedAt.slice(0, 10)}.</span> : null}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={toolButtonClass()} onClick={() => setPreview((value) => !value)}>
                    <Eye className="h-4 w-4" aria-hidden="true" /> Lihat sebagai pegawai
                  </button>
                  {scope !== "FOUNDATION" ? (
                    <button type="button" className={toolButtonClass()} onClick={() => setCopyOpen((value) => !value)}>
                      <Copy className="h-4 w-4" aria-hidden="true" />
                      {scope === "UNIT" ? "Salin dari unit lain" : "Salin dari jabatan lain"}
                    </button>
                  ) : null}
                  <button type="button" className={toolButtonClass()} onClick={() => void openHistory()}>
                    <History className="h-4 w-4" aria-hidden="true" /> Riwayat perubahan
                  </button>
                </div>
              </div>

              {copyOpen ? (
                <div className="space-y-2 rounded-xl border border-border p-3">
                  <p className="text-sm font-bold text-foreground">Salin isi dari mana?</p>
                  <ul className="max-h-48 space-y-1 overflow-auto">
                    {subjects.filter((subject) => subject.key !== subjectKey && subject.status !== "EMPTY").map((subject) => (
                      <li key={`salin-${subject.key}`}>
                        <button
                          type="button"
                          onClick={() => void copyFrom(subject)}
                          className="min-h-11 w-full rounded-lg px-3 text-left text-sm hover:bg-muted"
                        >
                          {subject.name}
                          {subject.context ? <span className="text-muted-foreground"> · {subject.context}</span> : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground">
                    Hanya yang sudah ada isinya, dari halaman daftar yang sedang terbuka.
                  </p>
                </div>
              ) : null}

              {preview ? (
                <div className="rounded-xl bg-muted/50 p-3">
                  <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                    Tampilan di layar pegawai
                  </h3>
                  <EmployeePreview scope={scope} content={content} />
                </div>
              ) : null}

              {revisions ? (
                <div className="rounded-xl border border-border p-3">
                  <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">Riwayat perubahan</h3>
                  {revisions.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Belum ada riwayat.</p>
                  ) : (
                    <ul className="space-y-1 text-sm">
                      {revisions.map((revision) => (
                        <li key={revision.version} className="flex flex-wrap gap-2">
                          <span className="font-bold">v{revision.version}</span>
                          <span>{STATUS_LABEL[revision.status]}</span>
                          <span className="text-muted-foreground">{revision.createdAt.slice(0, 10)}</span>
                          {revision.origin === "IMPORT" ? <span className="text-muted-foreground">· impor</span> : null}
                          {revision.changeNote ? <span className="text-muted-foreground">· {revision.changeNote}</span> : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}

              {loadingForm ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> Memuat isi…
                </p>
              ) : (
                <InformationFields scope={scope} content={content} onChange={setContent} />
              )}

              <Field label="Catatan perubahan" hint="Boleh kosong. Tersimpan di riwayat, tidak dilihat pegawai.">
                <input
                  value={changeNote}
                  maxLength={300}
                  onChange={(event) => setChangeNote(event.target.value)}
                  className="min-h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm"
                />
              </Field>

              <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                <button type="button" className={toolButtonClass()} disabled={busy} onClick={() => void save(false)}>
                  <Save className="h-4 w-4" aria-hidden="true" /> Simpan draf
                </button>
                <button
                  type="button"
                  className={toolButtonClass("primary")}
                  disabled={busy || !canPublish}
                  onClick={() => void save(true)}
                >
                  <Send className="h-4 w-4" aria-hidden="true" /> Terbitkan
                </button>
                {record?.status === "PUBLISHED" ? (
                  <button type="button" className={toolButtonClass()} disabled={busy} onClick={() => void archive()}>
                    <X className="h-4 w-4" aria-hidden="true" /> Tarik dari pegawai
                  </button>
                ) : null}
              </div>
            </section>
          ) : (
            <section className="rounded-2xl border border-dashed border-border p-6 text-sm text-muted-foreground">
              Pilih {scope === "UNIT" ? "satu unit" : "satu jabatan"} di daftar untuk mengisinya.
            </section>
          )}
        </div>
        </>
        )}
      </div>
    </AdminShell>
  );
}

export default AdminOrganizationInformationPage;
