// PERF-001 Human Capital surface: cycles and their rubric, participants, the recap table, review
// validation, rater assignment, and per-employee history. Spec: docs/domain/performance-review.md.
// The API authorizes every call and computes every score and predicate.

import { Loader2, Plus, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { EmployeeSearchField, type PickedEmployee } from "@/components/attendance/workforce/EmployeeSearchField";
import { DetailDialog, useDialogParam } from "@/components/DetailDialog";
import { PaginationBar } from "@/components/PaginationBar";
import { ReviewDetailPanel } from "@/components/performance/ReviewDetailPanel";
import { AdminShell } from "@/layouts/AdminShell";
import { getCurrentSession } from "@/lib/auth";
import { hasPermission } from "@/lib/authorization";
import {
  addParticipants,
  assignRater,
  cancelCycle,
  closeCycle,
  createCycle,
  createRubricVersion,
  CYCLE_KIND_LABELS,
  decideObjection,
  CYCLE_STATUS_LABELS,
  finalizeReview,
  formatPeriod,
  formatScore,
  getAdminReview,
  getCycle,
  getCycleReviews,
  getCycles,
  getEmployeeHistory,
  getJobClassifications,
  getRubricVersions,
  cycleDefaults,
  jakartaToday,
  openCycle,
  PerformanceApiError,
  raterSourceLabel,
  removeReview,
  returnReview,
  REVIEW_STATUS_LABELS,
  reviewStatusLabel,
  updateCycle,
  type CycleDetail,
  type CycleInput,
  type CycleKind,
  type CycleStatus,
  type CycleSummary,
  type JobClassification,
  type Pagination,
  type ReviewDetail,
  type ReviewStatus,
  type ReviewSummary,
  type Rubric,
  type RubricScope,
  type RubricVersion,
  type RubricVersionInput,
} from "@/lib/performance";
import type { AuthSession } from "@/types/hcis";

const card = "rounded-3xl border border-border/75 bg-surface-raised shadow-[var(--shadow-soft)]";
const field = "mt-1 h-11 w-full rounded-xl border bg-surface px-3 text-sm text-foreground";
const primary = "min-h-11 rounded-xl bg-brand-primary px-3 text-sm font-bold text-brand-foreground disabled:opacity-50";
const secondary = "min-h-11 rounded-xl border border-border px-3 text-sm font-bold text-brand-heading disabled:opacity-50";
const danger = "min-h-11 rounded-xl border border-danger-line px-3 text-sm font-bold text-danger-ink disabled:opacity-50";

function message(cause: unknown, fallback: string) {
  return cause instanceof Error ? cause.message : fallback;
}

export function AdminPerformancePage() {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [cycles, setCycles] = useState<CycleSummary[]>([]);
  const [cyclePaging, setCyclePaging] = useState<Pagination | null>(null);
  const [cyclePage, setCyclePage] = useState(1);
  const [cycleStatus, setCycleStatus] = useState<CycleStatus | "">("");
  const [cycle, setCycle] = useState<CycleDetail | null>(null);
  // "Siklus baru" and one review open as pop-ups (`?siklus=baru`, `?penilaian=<id>`); the chosen
  // cycle stays the page's workspace.
  const [creatingParam, openCreating, closeCreating] = useDialogParam("siklus");
  const [reviewId, openReview, closeReview] = useDialogParam("penilaian");
  // PERF-002: the rubric version form is a pop-up of its own (`?rubrik=baru`).
  const [rubricParam, openRubricForm, closeRubricForm] = useDialogParam("rubrik");
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const canManage = hasPermission(session, "performance.manage");
  // The employee picker reads the employee register, which performance.* alone does not open.
  const canSearchEmployees = hasPermission(session, "employees.manage");
  const creating = creatingParam === "baru" && canManage;

  const loadCycles = async () => {
    setLoading(true);
    try {
      const result = await getCycles(cyclePage, cycleStatus);
      setCycles(result.items);
      setCyclePaging(result.pagination);
      setError(null);
    } catch (cause) {
      if (cause instanceof PerformanceApiError && cause.status === 403) setForbidden(true);
      setError(message(cause, "Siklus penilaian tidak dapat dimuat."));
    } finally {
      setLoading(false);
    }
  };

  const openCycleDetail = async (id: string) => {
    try {
      setCycle(await getCycle(id));
    } catch (cause) {
      setError(message(cause, "Siklus tidak dapat dibuka."));
    }
  };

  // A link to one review opens its cycle as the workspace first, so the pop-up has its context.
  useEffect(() => {
    if (!reviewId || cycle) return;
    void getAdminReview(reviewId).then((found) => openCycleDetail(found.cycleId)).catch((cause: unknown) => {
      setError(message(cause, "Penilaian tidak dapat dibuka."));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewId]);

  useEffect(() => {
    void loadCycles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cyclePage, cycleStatus]);
  useEffect(() => {
    void getCurrentSession().then(setSession).catch(() => {
      setSession(null);
      setError("Izin akun tidak dapat dibaca, sehingga tombol tindakan disembunyikan. Muat ulang halaman.");
    });
  }, []);

  /** Runs one action, shows its notice, and reloads the list and the open cycle. */
  const run = async (action: () => Promise<string>) => {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      setNotice(await action());
      await loadCycles();
      if (cycle) await openCycleDetail(cycle.id);
    } catch (cause) {
      setError(message(cause, "Tindakan belum dapat diselesaikan."));
    } finally {
      setBusy(false);
    }
  };

  // Shown inside an open pop-up too, so the result of an action there is not hidden behind it.
  const banners = (
    <>
      {error ? <div className="mb-4 rounded-2xl border border-danger-line bg-danger-soft p-4 text-sm text-danger-ink">{error}</div> : null}
      {notice ? <div className="mb-4 rounded-2xl border border-border bg-surface p-4 text-sm text-brand-heading">{notice}</div> : null}
    </>
  );

  return (
    <AdminShell active="services" title="Penilaian Kinerja" description="Siklus penilaian, rubrik, pengesahan hasil, dan rekap predikat.">
      {error ? <div className="mb-5 rounded-2xl border border-danger-line bg-danger-soft p-4 text-sm text-danger-ink">{error}</div> : null}
      {notice ? <div className="mb-5 rounded-2xl border border-border bg-surface p-4 text-sm text-brand-heading">{notice}</div> : null}

      {forbidden ? null : (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,0.8fr)_minmax(0,2fr)]">
          <section className={`overflow-hidden ${card}`}>
            <div className="space-y-3 p-5">
              <label className="block text-xs font-semibold text-muted-foreground">
                Status siklus
                <select value={cycleStatus} onChange={(event) => { setCyclePage(1); setCycleStatus(event.target.value as CycleStatus | ""); }} className={field}>
                  <option value="">Semua status</option>
                  {(Object.keys(CYCLE_STATUS_LABELS) as CycleStatus[]).map((key) => <option key={key} value={key}>{CYCLE_STATUS_LABELS[key]}</option>)}
                </select>
              </label>
              {canManage ? (
                <button type="button" className={`${secondary} inline-flex w-full items-center justify-center gap-2`} onClick={() => { setNotice(null); openCreating("baru"); }}>
                  <Plus className="h-4 w-4" aria-hidden="true" /> Siklus baru
                </button>
              ) : null}
            </div>
            {loading ? (
              <div className="flex items-center gap-2 px-5 py-8 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Memuat siklus...</div>
            ) : cycles.length === 0 ? (
              <p className="px-5 py-8 text-sm text-muted-foreground">Belum ada siklus penilaian.</p>
            ) : (
              <ul className="divide-y divide-border/70 border-t border-border/70">
                {cycles.map((item) => (
                  <li key={item.id}>
                    <button type="button" onClick={() => void openCycleDetail(item.id)}
                      className={`w-full px-5 py-3 text-left hover:bg-muted/50 ${cycle?.id === item.id ? "bg-muted/60" : ""}`}>
                      <span className="block font-semibold text-brand-heading">{item.name}</span>
                      <span className="block text-xs text-muted-foreground">{CYCLE_KIND_LABELS[item.kind]} · {formatPeriod(item.periodStart, item.periodEnd)}</span>
                      <span className="mt-1 block text-2xs font-semibold text-muted-foreground">
                        {CYCLE_STATUS_LABELS[item.status]}{item.participantCount !== undefined ? ` · ${item.participantCount} peserta` : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {cyclePaging && cyclePaging.total > 0 ? (
              <PaginationBar page={cyclePaging.page} pageSize={cyclePaging.pageSize} total={cyclePaging.total} onPageChange={setCyclePage} />
            ) : null}
          </section>

          <div className="min-w-0 space-y-6">
            {cycle ? (
              <CycleWorkspace key={cycle.id} cycle={cycle} canManage={canManage} canSearchEmployees={canSearchEmployees} busy={busy} run={run}
                reviewId={reviewId} onOpenReview={(id) => { setNotice(null); openReview(id); }} onCloseReview={closeReview} banners={banners} />
            ) : (
              <p className={`${card} p-5 text-sm text-muted-foreground`}>Pilih siklus untuk melihat rekap dan penilaiannya.</p>
            )}
          </div>
        </div>
      )}

      {forbidden ? null : (
        <RubricVersionsSection canManage={canManage} creating={rubricParam === "baru"}
          onOpenForm={() => openRubricForm("baru")} onCloseForm={closeRubricForm} />
      )}

      {creating && !forbidden ? (
        <DetailDialog title="Siklus penilaian baru" onClose={closeCreating}>
          {banners}
          <CycleForm busy={busy} onSubmit={(input) => void run(async () => {
            const created = await createCycle(input);
            closeCreating();
            await openCycleDetail(created.id);
            return "Siklus draf dibuat. Atur rubrik dan tambahkan peserta sebelum membuka siklus.";
          })} />
        </DetailDialog>
      ) : null}
    </AdminShell>
  );
}

function CycleForm({ busy, onSubmit }: { busy: boolean; onSubmit: (input: CycleInput) => void }) {
  const [form, setForm] = useState<CycleInput>(() => cycleDefaults("MONTHLY"));
  const update = (patch: Partial<CycleInput>) => setForm((current) => ({ ...current, ...patch }));
  // D-18: each kind owns its period shape, so switching refills the dates the API would reject.
  const switchKind = (kind: CycleKind) => setForm(cycleDefaults(kind));
  return (
    <form onSubmit={(event) => { event.preventDefault(); onSubmit({ ...form, name: form.name.trim() }); }}>
      <p className="text-xs text-muted-foreground">
        Bulanan memakai satu bulan kalender penuh; semesteran mengikuti kalender pendidikan (ganjil 1 Juli–31 Desember, genap
        1 Januari–30 Juni); tahunan memakai satu tahun ajaran (1 Juli–30 Juni). Rubrik yang dipakai setiap peserta mengikuti
        versi rubrik yang berlaku untuk kelompok jabatannya; rubrik siklus di bawah ini menjadi cadangan bagi jabatan yang
        belum dicakup, dan dapat diubah selama draf.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-semibold text-muted-foreground sm:col-span-2">
          Nama
          <input required minLength={3} maxLength={120} value={form.name} onChange={(event) => update({ name: event.target.value })} className={field} />
        </label>
        <label className="text-xs font-semibold text-muted-foreground">
          Jenis
          <select value={form.kind} onChange={(event) => switchKind(event.target.value as CycleKind)} className={field}>
            {(Object.keys(CYCLE_KIND_LABELS) as CycleKind[]).map((key) => <option key={key} value={key}>{CYCLE_KIND_LABELS[key]}</option>)}
          </select>
        </label>
        <span className="hidden sm:block" />
        {([
          ["periodStart", "Awal periode"], ["periodEnd", "Akhir periode"],
          ["selfDueOn", "Batas penilaian diri"], ["reviewDueOn", "Batas penilaian atasan"],
        ] as const).map(([key, label]) => (
          <label key={key} className="text-xs font-semibold text-muted-foreground">
            {label}
            <input type="date" required value={form[key]} onChange={(event) => update({ [key]: event.target.value })} className={field} />
          </label>
        ))}
      </div>
      <button type="submit" disabled={busy || form.name.trim().length < 3} className={`${primary} mt-4`}>Buat siklus draf</button>
    </form>
  );
}

function CycleWorkspace({ cycle, canManage, canSearchEmployees, busy, run, reviewId, onOpenReview, onCloseReview, banners }: {
  cycle: CycleDetail;
  canManage: boolean;
  canSearchEmployees: boolean;
  busy: boolean;
  run: (action: () => Promise<string>) => Promise<void>;
  /** The review open in the pop-up (`?penilaian=<id>`). */
  reviewId: string | null;
  onOpenReview: (id: string) => void;
  onCloseReview: () => void;
  /** The page's error and notice, repeated inside the pop-up. */
  banners: ReactNode;
}) {
  const [items, setItems] = useState<ReviewSummary[]>([]);
  const [paging, setPaging] = useState<Pagination | null>(null);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<ReviewStatus | "">(cycle.status === "OPEN" ? "HC_VALIDATION" : "");
  const [predicate, setPredicate] = useState("");
  const [raterMissing, setRaterMissing] = useState(false);
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [participant, setParticipant] = useState<PickedEmployee | null>(null);
  const [review, setReview] = useState<ReviewDetail | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const editable = cycle.status === "DRAFT" || cycle.status === "OPEN";

  useEffect(() => {
    const timer = window.setTimeout(() => { setPage(1); setDebounced(search); }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = async () => {
    setLoading(true);
    try {
      const result = await getCycleReviews(cycle.id, { page, status, predicate, q: debounced, raterMissing: raterMissing ? true : null });
      setItems(result.items);
      setPaging(result.pagination);
      setListError(null);
    } catch (cause) {
      setListError(message(cause, "Penilaian tidak dapat dimuat."));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, status, predicate, raterMissing, debounced, cycle]);

  const openReview = async (id: string) => {
    try {
      setReview(await getAdminReview(id));
      setReviewError(null);
    } catch (cause) {
      setReviewError(message(cause, "Penilaian tidak dapat dibuka."));
    }
  };

  useEffect(() => {
    setReview(null);
    setReviewError(null);
    if (reviewId) void openReview(reviewId);
  }, [reviewId]);

  /** Review actions reload the review itself as well as the cycle. */
  const act = (action: () => Promise<string>) => void run(async () => {
    const text = await action();
    if (review) await openReview(review.id);
    return text;
  });

  return (
    <>
      <section className={`${card} p-5`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-muted-foreground">{CYCLE_KIND_LABELS[cycle.kind]} · {formatPeriod(cycle.periodStart, cycle.periodEnd)}</p>
            <h2 className="mt-1 text-lg font-bold text-brand-heading">{cycle.name}</h2>
            <p className="text-xs text-muted-foreground">
              {CYCLE_STATUS_LABELS[cycle.status]} · penilaian diri sampai {cycle.selfDueOn} · penilai sampai {cycle.reviewDueOn}
            </p>
          </div>
          {canManage ? (
            <div className="flex flex-wrap gap-2">
              {cycle.status === "DRAFT" ? (
                <>
                  <button type="button" disabled={busy} className={primary} onClick={() => {
                    if (!window.confirm("Buka siklus? Rubrik dikunci dan peserta mendapat notifikasi.")) return;
                    void run(async () => `Siklus dibuka untuk ${(await openCycle(cycle.id)).participants} peserta.`);
                  }}>Buka siklus</button>
                  <button type="button" disabled={busy} className={danger} onClick={() => {
                    const reason = window.prompt("Alasan membatalkan siklus draf (minimal 10 karakter)");
                    if (!reason || reason.trim().length < 10) return;
                    void run(async () => { await cancelCycle(cycle.id, reason.trim()); return "Siklus dibatalkan."; });
                  }}>Batalkan</button>
                </>
              ) : null}
              {cycle.status === "OPEN" ? (
                <button type="button" disabled={busy} className={secondary} onClick={() => {
                  if (!window.confirm("Tutup siklus? Penilaian yang belum dinilai menjadi Tidak dinilai dan siklus tidak dapat dibuka lagi.")) return;
                  void run(async () => {
                    const result = await closeCycle(cycle.id);
                    return `Siklus ditutup: ${result.finalized} final, ${result.unrated} tidak dinilai.`;
                  });
                }}>Tutup siklus</button>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <Stat label="Peserta" value={cycle.recap.participants} />
          <Stat label="Menunggu pengesahan" value={cycle.recap.byStatus.HC_VALIDATION} />
          <Stat label="Final" value={cycle.recap.byStatus.FINALIZED} />
          <Stat label="Tanpa penilai" value={cycle.recap.raterMissing} warn={cycle.recap.raterMissing > 0} />
          <Stat label="Keberatan terbuka" value={cycle.recap.objectionsOpen} warn={cycle.recap.objectionsOpen > 0} />
        </div>
        {cycle.recap.raterAccountNotReady > 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">{cycle.recap.raterAccountNotReady} penilaian menunggu penilai yang akunnya belum aktif.</p>
        ) : null}
        {cycle.recap.byRubricVersion.length > 1 ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Rubrik yang dipakai siklus ini:{" "}
            {cycle.recap.byRubricVersion
              .map((item) => `${item.name ?? "rubrik siklus"}${item.version ? ` (v${item.version})` : ""}: ${item.count}`)
              .join(" · ")}
          </p>
        ) : null}
        <div className="mt-4 flex flex-wrap gap-2 text-xs">
          {cycle.recap.byPredicate.map((item) => (
            <span key={item.code} className="rounded-full bg-muted px-3 py-1 font-semibold text-brand-heading">
              {item.code} {item.label}: {item.count}
            </span>
          ))}
        </div>

        {cycle.status === "DRAFT" && canManage ? <RubricEditor cycle={cycle} busy={busy} run={run} /> : <RubricView rubric={cycle.rubric} />}

        {canManage && editable ? (
          <div className="mt-5 rounded-2xl border border-border/70 bg-surface p-4">
            <h3 className="text-sm font-bold text-brand-heading">Peserta</h3>
            <p className="mt-1 text-xs text-muted-foreground">Penilai diambil dari atasan langsung menurut struktur saat pegawai ditambahkan.</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
              {canSearchEmployees ? <EmployeeSearchField value={participant} onChange={setParticipant} label="Tambah satu pegawai" /> : <span />}
              <div className="flex flex-wrap gap-2">
                {canSearchEmployees ? (
                  <button type="button" disabled={busy || !participant} className={secondary} onClick={() => participant && void run(async () => {
                    const result = await addParticipants(cycle.id, { employeeIds: [participant.id] });
                    setParticipant(null);
                    return participantNotice(result);
                  })}>Tambah</button>
                ) : null}
                <button type="button" disabled={busy} className={secondary} onClick={() => {
                  if (!window.confirm("Tambahkan semua pegawai aktif yang belum menjadi peserta?")) return;
                  void run(async () => participantNotice(await addParticipants(cycle.id, { allActive: true })));
                }}>Semua pegawai aktif</button>
              </div>
            </div>
          </div>
        ) : null}
      </section>

      <section className={`overflow-hidden ${card}`}>
        <div className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs font-semibold text-muted-foreground">
            Cari pegawai
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Nama atau NIP (min. 2 huruf)" className={field} />
          </label>
          <label className="text-xs font-semibold text-muted-foreground">
            Status
            <select value={status} onChange={(event) => { setPage(1); setStatus(event.target.value as ReviewStatus | ""); }} className={field}>
              <option value="">Semua status</option>
              {(Object.keys(REVIEW_STATUS_LABELS) as ReviewStatus[]).map((key) => <option key={key} value={key}>{REVIEW_STATUS_LABELS[key]}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-muted-foreground">
            Predikat (final)
            <select value={predicate} onChange={(event) => { setPage(1); setPredicate(event.target.value); }} className={field}>
              <option value="">Semua predikat</option>
              {cycle.rubric.predicates.map((item) => <option key={item.code} value={item.code}>{item.code} {item.label}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 self-end text-xs font-semibold text-muted-foreground sm:h-11">
            <input type="checkbox" checked={raterMissing} onChange={(event) => { setPage(1); setRaterMissing(event.target.checked); }} />
            Hanya tanpa penilai
          </label>
        </div>
        {listError ? <p className="px-5 pb-3 text-sm text-danger-ink">{listError}</p> : null}
        {loading ? (
          <div className="flex items-center gap-2 px-5 py-8 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Memuat penilaian...</div>
        ) : items.length === 0 ? (
          <p className="px-5 py-8 text-sm text-muted-foreground">Tidak ada penilaian pada filter ini.</p>
        ) : (
          <div className="overflow-x-auto border-t border-border/70">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr><th className="px-5 py-2">Pegawai</th><th className="px-3 py-2">Penilai</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Nilai</th></tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {items.map((item) => (
                  <tr key={item.id} onClick={() => onOpenReview(item.id)}
                    className={`cursor-pointer hover:bg-muted/50 ${reviewId === item.id ? "bg-muted/60" : ""}`}>
                    <td className="px-5 py-2">
                      <button type="button" className="text-left font-semibold text-brand-heading" onClick={(event) => { event.stopPropagation(); onOpenReview(item.id); }}>
                        {item.employeeName}
                      </button>
                      <span className="block text-xs text-muted-foreground">{item.employeeNumber}{item.unitName ? ` · ${item.unitName}` : ""}</span>
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {item.raterName ?? <span className="text-danger-ink">Belum ada</span>}
                      <span className="block text-muted-foreground">{raterSourceLabel(item.raterSource)}{item.raterName && item.raterAccountReady === false ? " · akun belum aktif" : ""}</span>
                    </td>
                    <td className="px-3 py-2 text-xs">{reviewStatusLabel(item.status)}</td>
                    <td className="px-3 py-2 text-xs">{item.predicateCode ? `${item.predicateCode} · ${formatScore(item.finalScore)}` : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {paging && paging.total > 0 ? (
          <PaginationBar page={paging.page} pageSize={paging.pageSize} total={paging.total} onPageChange={setPage} />
        ) : null}
      </section>

      {reviewId ? (
        <DetailDialog wide title="Detail penilaian" description={review ? `${review.employeeName} · ${review.cycleName}` : undefined} onClose={onCloseReview}>
          {banners}
          {reviewError ? (
            <p className="text-sm text-danger-ink">{reviewError}</p>
          ) : review?.id === reviewId ? (
            <>
              <ReviewDetailPanel
                review={review}
                form={canManage && review.allowedActions.includes("assign-rater") && canSearchEmployees ? (
                  <RaterPicker key={review.id} busy={busy} onAssign={(rater, reason) => act(async () => {
                    await assignRater(review.id, rater.id, reason);
                    return `${rater.fullName} ditunjuk sebagai penilai.`;
                  })} />
                ) : null}
                actions={canManage ? (
                  <>
                    {review.allowedActions.includes("uphold-objection") ? (
                      <button type="button" disabled={busy} className={primary} onClick={() => {
                        const reason = window.prompt("Alasan menerima keberatan pegawai (minimal 10 karakter). Penilaian kembali ke penilai.");
                        if (!reason || reason.trim().length < 10) return;
                        act(async () => {
                          await decideObjection(review.id, "uphold", reason.trim());
                          return "Keberatan diterima; penilaian dikembalikan ke penilai.";
                        });
                      }}>Terima keberatan</button>
                    ) : null}
                    {review.allowedActions.includes("reject-objection") ? (
                      <button type="button" disabled={busy} className={secondary} onClick={() => {
                        const reason = window.prompt("Alasan menolak keberatan pegawai (minimal 10 karakter). Alasan ini dibaca pegawai.");
                        if (!reason || reason.trim().length < 10) return;
                        act(async () => {
                          await decideObjection(review.id, "reject", reason.trim());
                          return "Keberatan ditolak; nilai penilai tetap berlaku.";
                        });
                      }}>Tolak keberatan</button>
                    ) : null}
                    {review.allowedActions.includes("finalize") ? (
                      <button type="button" disabled={busy} className={primary} onClick={() => act(async () => {
                        await finalizeReview(review.id);
                        return `Penilaian ${review.employeeName} disahkan.`;
                      })}>Sahkan</button>
                    ) : null}
                    {review.allowedActions.includes("return") ? (
                      <button type="button" disabled={busy} className={secondary} onClick={() => {
                        const reason = window.prompt("Alasan mengembalikan ke penilai (minimal 10 karakter)");
                        if (!reason || reason.trim().length < 10) return;
                        act(async () => { await returnReview(review.id, reason.trim()); return "Penilaian dikembalikan ke penilai."; });
                      }}>Kembalikan ke penilai</button>
                    ) : null}
                    {review.allowedActions.includes("remove") ? (
                      <button type="button" disabled={busy} className={`${danger} inline-flex items-center gap-1`} onClick={() => {
                        const reason = window.prompt("Alasan mengeluarkan pegawai dari siklus (minimal 5 karakter)");
                        if (!reason || reason.trim().length < 5) return;
                        act(async () => { await removeReview(review.id, reason.trim()); return "Pegawai dikeluarkan dari siklus."; });
                      }}><Trash2 className="h-4 w-4" aria-hidden="true" />Keluarkan</button>
                    ) : null}
                  </>
                ) : null}
              />
              <EmployeeHistory key={review.employeeId} employeeId={review.employeeId} />
            </>
          ) : (
            <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Memuat penilaian...</div>
          )}
        </DetailDialog>
      ) : null}
    </>
  );
}

function participantNotice(result: { added: number; readded: number; alreadyIn: number; withoutRater: number }) {
  const parts = [`${result.added + result.readded} pegawai ditambahkan`];
  if (result.alreadyIn) parts.push(`${result.alreadyIn} sudah menjadi peserta`);
  if (result.withoutRater) parts.push(`${result.withoutRater} belum punya penilai dan perlu ditunjuk`);
  return `${parts.join(", ")}.`;
}

function Stat({ label, value, warn = false }: { label: string; value: number; warn?: boolean }) {
  return (
    <div className="rounded-2xl border border-border/70 bg-surface p-3">
      <p className="text-xs font-semibold text-muted-foreground">{label}</p>
      <p className={`mt-1 text-xl font-bold ${warn ? "text-danger-ink" : "text-brand-heading"}`}>{value}</p>
    </div>
  );
}

function RubricView({ rubric }: { rubric: Rubric }) {
  return (
    <details className="mt-5 rounded-2xl border border-border/70 bg-surface p-4 text-sm">
      <summary className="cursor-pointer font-bold text-brand-heading">Rubrik (terkunci)</summary>
      <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
        {rubric.indicators.map((item) => <li key={item.code}>{item.label} · {item.weight}%</li>)}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">
        Predikat: {rubric.predicates.map((item) => `${item.code} ${item.label} ≥ ${formatScore(item.minScore)}`).join("; ")}
      </p>
    </details>
  );
}

function codeFrom(label: string, taken: string[]) {
  const base = label.toUpperCase().normalize("NFD").replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30) || "INDIKATOR";
  let candidate = /^[A-Z]/.test(base) ? base : `I_${base}`;
  for (let index = 2; taken.includes(candidate); index += 1) candidate = `${base}_${index}`;
  return candidate;
}

/**
 * The indicator and predicate rows themselves, shared by the cycle's own rubric (D-05) and by a
 * dated rubric version (D-19), because both obey exactly the same rules on the server.
 */
function RubricFields({ rubric, setRubric }: { rubric: Rubric; setRubric: (update: (current: Rubric) => Rubric) => void }) {
  const setIndicator = (index: number, patch: Partial<Rubric["indicators"][number]>) =>
    setRubric((current) => ({ ...current, indicators: current.indicators.map((item, at) => (at === index ? { ...item, ...patch } : item)) }));
  const setPredicate = (index: number, patch: Partial<Rubric["predicates"][number]>) =>
    setRubric((current) => ({ ...current, predicates: current.predicates.map((item, at) => (at === index ? { ...item, ...patch } : item)) }));

  return (
    <>
      <div className="mt-3 space-y-2">
        {rubric.indicators.map((item, index) => (
          <div key={item.code} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_5rem_auto]">
            <input aria-label="Nama indikator" value={item.label} onChange={(event) => setIndicator(index, { label: event.target.value })} className={field} />
            <input aria-label="Keterangan indikator" value={item.description} onChange={(event) => setIndicator(index, { description: event.target.value })} className={field} />
            <input aria-label="Bobot" type="number" min={1} max={100} value={item.weight}
              onChange={(event) => setIndicator(index, { weight: Number(event.target.value) })} className={field} />
            <button type="button" aria-label={`Hapus ${item.label}`} disabled={rubric.indicators.length <= 1} className="rounded-lg p-2 hover:bg-muted disabled:opacity-40"
              onClick={() => setRubric((current) => ({ ...current, indicators: current.indicators.filter((_, at) => at !== index) }))}>
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
        <button type="button" className={`${secondary} inline-flex items-center gap-1`} onClick={() => setRubric((current) => ({
          ...current,
          indicators: [...current.indicators, { code: codeFrom("Indikator baru", current.indicators.map((item) => item.code)), label: "Indikator baru", description: "", weight: 0 }],
        }))}><Plus className="h-4 w-4" aria-hidden="true" />Indikator</button>
      </div>
      <h4 className="mt-4 text-xs font-bold text-muted-foreground">Predikat dan batas bawah nilai akhir</h4>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {rubric.predicates.map((item, index) => (
          <div key={item.code} className="grid grid-cols-[3rem_minmax(0,1fr)_6rem] items-center gap-2">
            <span className="text-sm font-bold text-brand-heading">{item.code}</span>
            <input aria-label={`Label predikat ${item.code}`} value={item.label} onChange={(event) => setPredicate(index, { label: event.target.value })} className={field} />
            <input aria-label={`Batas bawah ${item.code}`} type="number" step="0.01" min={1} max={4} value={item.minScore}
              onChange={(event) => setPredicate(index, { minScore: Number(event.target.value) })} className={field} />
          </div>
        ))}
      </div>
    </>
  );
}

function rubricWeightTotal(rubric: Rubric) {
  return rubric.indicators.reduce((sum, item) => sum + (Number.isFinite(item.weight) ? item.weight : 0), 0);
}

function trimIndicators(rubric: Rubric): Rubric {
  return { ...rubric, indicators: rubric.indicators.map((item) => ({ ...item, label: item.label.trim(), description: item.description.trim() })) };
}

/** Editing a DRAFT rubric; the server validates weights and boundaries on save. */
function RubricEditor({ cycle, busy, run }: { cycle: CycleDetail; busy: boolean; run: (action: () => Promise<string>) => Promise<void> }) {
  const [rubric, setRubric] = useState<Rubric>(cycle.rubric);
  const total = rubricWeightTotal(rubric);

  return (
    <div className="mt-5 rounded-2xl border border-border/70 bg-surface p-4">
      <h3 className="text-sm font-bold text-brand-heading">Rubrik (draf)</h3>
      <p className="mt-1 text-xs text-muted-foreground">Skala nilai 1–4. Jumlah bobot harus 100; saat ini {total}.</p>
      <RubricFields rubric={rubric} setRubric={setRubric} />
      <button type="button" disabled={busy} className={`${primary} mt-4`} onClick={() => void run(async () => {
        await updateCycle(cycle.id, { rubric: trimIndicators(rubric) });
        return "Rubrik disimpan.";
      })}>Simpan rubrik</button>
    </div>
  );
}

const SCOPE_LABELS: Record<RubricScope, string> = {
  DEFAULT: "Semua jabatan (dasar)",
  JOB_GROUP: "Kelompok jabatan",
};

/** The starting point when no version exists yet; the server still validates whatever HC saves. */
const STARTER_RUBRIC: Rubric = {
  indicators: [
    { code: "TASK_RESULT", label: "Hasil kerja", description: "Mutu dan ketuntasan tugas pokok pada periode ini.", weight: 30 },
    { code: "DISCIPLINE", label: "Disiplin dan kehadiran", description: "Ketepatan waktu, kehadiran, dan kepatuhan pada aturan kerja.", weight: 25 },
    { code: "AKHLAK", label: "Akhlak dan adab", description: "Adab kepada santri, rekan, dan atasan; amanah dan kejujuran.", weight: 20 },
    { code: "TEAMWORK", label: "Kerja sama dan komunikasi", description: "Kesediaan membantu, koordinasi, dan cara menyampaikan informasi.", weight: 15 },
    { code: "INITIATIVE", label: "Inisiatif dan pengembangan diri", description: "Usulan perbaikan, belajar hal baru, dan tanggung jawab di luar tugas pokok.", weight: 10 },
  ],
  predicates: [
    { code: "A", label: "Sangat baik", minScore: 3.5 },
    { code: "B", label: "Baik", minScore: 2.5 },
    { code: "C", label: "Cukup", minScore: 1.5 },
    { code: "D", label: "Kurang", minScore: 1 },
  ],
};

/**
 * PERF-002 P-B1: the rubric versions themselves (D-19/D-20). They belong to the foundation, not to
 * one cycle, so they sit outside the cycle workspace. Versions are append-only: there is no edit
 * and no delete here because the API has none — a correction is a new version.
 */
function RubricVersionsSection({ canManage, creating, onOpenForm, onCloseForm }: {
  canManage: boolean;
  creating: boolean;
  onOpenForm: () => void;
  onCloseForm: () => void;
}) {
  const [items, setItems] = useState<RubricVersion[]>([]);
  // The newest version, kept from page 1 only: the list is ordered version DESC, so items[0] on a
  // later page is an old version and would seed the form with the wrong rubric and the wrong
  // earliest date (the server would then refuse it as backdated, with no hint why).
  const [latest, setLatest] = useState<RubricVersion | null>(null);
  const [paging, setPaging] = useState<Pagination | null>(null);
  const [defaultVersion, setDefaultVersion] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const result = await getRubricVersions(page);
      setItems(result.items);
      if (page === 1) setLatest(result.items[0] ?? null);
      setPaging(result.pagination);
      setDefaultVersion(result.defaultVersion);
      setError(null);
    } catch (cause) {
      setError(message(cause, "Versi rubrik tidak dapat dimuat."));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  const save = async (input: RubricVersionInput) => {
    setBusy(true);
    setError(null);
    try {
      const created = await createRubricVersion(input);
      setNotice(`Versi rubrik ${created.version} tersimpan dan tidak dapat diubah lagi.`);
      onCloseForm();
      // One reload, never two: off page 1 the page change itself reloads the list.
      if (page === 1) await load();
      else setPage(1);
    } catch (cause) {
      setError(message(cause, "Versi rubrik belum dapat disimpan."));
    } finally {
      setBusy(false);
    }
  };

  const banners = (
    <>
      {error ? <div className="mb-4 rounded-2xl border border-danger-line bg-danger-soft p-4 text-sm text-danger-ink">{error}</div> : null}
      {notice ? <div className="mb-4 rounded-2xl border border-border bg-surface p-4 text-sm text-brand-heading">{notice}</div> : null}
    </>
  );

  return (
    <section className={`mt-6 overflow-hidden ${card}`}>
      <div className="flex flex-wrap items-start justify-between gap-3 p-5">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-brand-heading">Versi rubrik</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Rubrik milik yayasan, bukan milik satu siklus. Rubrik satu peserta dipilih saat ia masuk siklus: versi kelompok
            jabatan lebih dulu, lalu rubrik siklus, lalu versi dasar. Versi yang tersimpan tidak dapat diubah atau dihapus —
            perbaikan dilakukan dengan menambah versi baru.
            {defaultVersion !== null ? ` Versi dasar yang berlaku hari ini: ${defaultVersion}.` : ""}
          </p>
        </div>
        {canManage ? (
          <button type="button" className={`${secondary} inline-flex items-center gap-2`} onClick={() => { setNotice(null); onOpenForm(); }}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Versi rubrik baru
          </button>
        ) : null}
      </div>
      <div className="px-5 pb-2">{banners}</div>
      {loading ? (
        <div className="flex items-center gap-2 px-5 py-8 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Memuat versi rubrik...</div>
      ) : items.length === 0 ? (
        <p className="px-5 py-8 text-sm text-muted-foreground">
          Belum ada versi rubrik. Selama belum ada, setiap siklus memakai rubrik yang diketik pada siklus itu sendiri.
        </p>
      ) : (
        <div className="overflow-x-auto border-t border-border/70">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-5 py-2">Versi</th>
                <th className="px-5 py-2">Cakupan</th>
                <th className="px-5 py-2">Berlaku</th>
                <th className="px-5 py-2">Indikator</th>
                <th className="px-5 py-2">Dipakai</th>
                <th className="px-5 py-2">Dibuat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="px-5 py-3 align-top">
                    <span className="font-semibold text-brand-heading">{item.version}</span>
                    <span className="block text-xs text-muted-foreground">{item.name}</span>
                  </td>
                  <td className="px-5 py-3 align-top text-xs">
                    {SCOPE_LABELS[item.scope]}
                    {item.jobClassificationCodes.length > 0 ? (
                      <span className="mt-1 block text-muted-foreground">{item.jobClassificationCodes.join(", ")}</span>
                    ) : null}
                  </td>
                  <td className="px-5 py-3 align-top text-xs">{item.effectiveFrom}</td>
                  <td className="px-5 py-3 align-top text-xs text-muted-foreground">
                    {item.rubric.indicators.map((indicator) => `${indicator.label} ${indicator.weight}%`).join(" · ")}
                  </td>
                  <td className="px-5 py-3 align-top text-xs">{item.reviewCount} penilaian</td>
                  <td className="px-5 py-3 align-top text-xs text-muted-foreground">
                    {item.createdByName ?? "—"}
                    <span className="block">{item.source}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {paging && paging.total > 0 ? (
        <PaginationBar page={paging.page} pageSize={paging.pageSize} total={paging.total} onPageChange={setPage} />
      ) : null}

      {creating && canManage && !loading ? (
        <DetailDialog title="Versi rubrik baru" onClose={onCloseForm}>
          {banners}
          <RubricVersionForm busy={busy} starter={latest?.rubric ?? STARTER_RUBRIC} earliestDate={latest?.effectiveFrom ?? null} onSubmit={save} />
        </DetailDialog>
      ) : null}
    </section>
  );
}

function RubricVersionForm({ busy, starter, earliestDate, onSubmit }: {
  busy: boolean;
  starter: Rubric;
  /** D-19: a new version may not start before the newest one, so the date input says so. */
  earliestDate: string | null;
  onSubmit: (input: RubricVersionInput) => void;
}) {
  const [rubric, setRubric] = useState<Rubric>(starter);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<RubricScope>("JOB_GROUP");
  const [effectiveFrom, setEffectiveFrom] = useState(earliestDate && earliestDate > jakartaToday() ? earliestDate : jakartaToday());
  const [source, setSource] = useState("");
  const [note, setNote] = useState("");
  const [codes, setCodes] = useState<string[]>([]);
  const [catalog, setCatalog] = useState<JobClassification[] | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogTotal, setCatalogTotal] = useState(0);
  const [manualCodes, setManualCodes] = useState("");
  const total = rubricWeightTotal(rubric);

  useEffect(() => {
    void getJobClassifications()
      .then((result) => {
        setCatalog(result.classifications.filter((item) => item.active));
        setCatalogTotal(result.pagination.total);
      })
      .catch(() => {
        // §9: without job_classifications.read the picker falls back to typing the codes. The
        // screen keeps working, but nothing can check the codes then — see `unknown` below.
        setCatalog([]);
        setCatalogError("Katalog klasifikasi jabatan tidak dapat dibaca, jadi kode jabatan diketik manual dan tidak dapat diperiksa di sini.");
      });
  }, []);

  const typed = manualCodes.split(/[\s,]+/).map((item) => item.trim().toUpperCase()).filter(Boolean);
  const chosen = scope === "JOB_GROUP" ? [...new Set([...codes, ...typed])] : [];
  /**
   * A typed code the catalog does not know never matches an employee, so the version would be
   * saved, look right, and quietly score nobody — and versions are append-only, so the typo
   * cannot be edited away. Neither the API nor the database checks this (migration 0175 leaves
   * out the foreign key on purpose), so the check belongs here, while the catalog is readable.
   */
  const unknown = catalog && catalog.length > 0
    ? typed.filter((code) => !catalog.some((item) => item.code === code))
    : [];
  const ready = name.trim().length >= 3 && source.trim().length > 0 && unknown.length === 0
    && (scope === "DEFAULT" ? chosen.length === 0 : chosen.length > 0);

  return (
    <form onSubmit={(event) => {
      event.preventDefault();
      const clean = trimIndicators(rubric);
      onSubmit({
        name: name.trim(),
        scope,
        effectiveFrom,
        source: source.trim(),
        note: note.trim() ? note.trim() : null,
        indicators: clean.indicators,
        predicates: clean.predicates,
        jobClassificationCodes: chosen,
      });
    }}>
      <p className="text-xs text-muted-foreground">
        Jumlah bobot harus 100; saat ini {total}. Satu predikat harus mulai dari 1,00 supaya setiap nilai mendapat predikat.
        {earliestDate ? ` Versi baru berlaku paling awal ${earliestDate}, tanggal berlaku versi terakhir.` : ""}
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-semibold text-muted-foreground sm:col-span-2">
          Nama rubrik
          <input required minLength={3} maxLength={120} value={name} onChange={(event) => setName(event.target.value)}
            placeholder="Contoh: Rubrik guru 2026/2027" className={field} />
        </label>
        <label className="text-xs font-semibold text-muted-foreground">
          Cakupan
          <select value={scope} onChange={(event) => setScope(event.target.value as RubricScope)} className={field}>
            {(Object.keys(SCOPE_LABELS) as RubricScope[]).map((key) => <option key={key} value={key}>{SCOPE_LABELS[key]}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-muted-foreground">
          Berlaku mulai
          <input type="date" required value={effectiveFrom} min={earliestDate ?? undefined}
            onChange={(event) => setEffectiveFrom(event.target.value)} className={field} />
        </label>
        <label className="text-xs font-semibold text-muted-foreground sm:col-span-2">
          Dasar penetapan
          <input required maxLength={200} value={source} onChange={(event) => setSource(event.target.value)}
            placeholder="Contoh: Keputusan owner 17 Des 2026 (PERF-002)" className={field} />
        </label>
        <label className="text-xs font-semibold text-muted-foreground sm:col-span-2">
          Catatan (opsional)
          <input maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} className={field} />
        </label>
      </div>

      {scope === "JOB_GROUP" ? (
        <div className="mt-4 rounded-2xl border border-border/70 bg-surface p-4">
          <h4 className="text-xs font-bold text-muted-foreground">Kode klasifikasi jabatan yang dicakup</h4>
          {catalogError ? <p className="mt-1 text-xs text-danger-ink">{catalogError}</p> : null}
          {catalog === null ? (
            <p className="mt-2 text-xs text-muted-foreground">Memuat katalog jabatan...</p>
          ) : catalog.length > 0 ? (
            <div className="mt-2 grid gap-1 sm:grid-cols-2">
              {catalog.map((item) => (
                <label key={item.id} className="flex items-start gap-2 text-xs text-brand-heading">
                  <input type="checkbox" checked={codes.includes(item.code)} className="mt-0.5"
                    onChange={(event) => setCodes((current) => (event.target.checked
                      ? [...current, item.code]
                      : current.filter((code) => code !== item.code)))} />
                  <span>{item.name}<span className="block text-muted-foreground">{item.code}</span></span>
                </label>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">Katalog klasifikasi jabatan masih kosong.</p>
          )}
          {catalog !== null && catalogTotal > catalog.length ? (
            <p className="mt-2 text-xs text-muted-foreground">
              Menampilkan {catalog.length} dari {catalogTotal} klasifikasi. Kode yang tidak tampil dapat diketik di bawah.
            </p>
          ) : null}
          <label className="mt-3 block text-xs font-semibold text-muted-foreground">
            Kode lain, dipisah koma
            <input value={manualCodes} onChange={(event) => setManualCodes(event.target.value)} placeholder="GURU_TAHFIZH, GURU_KELAS" className={field} />
          </label>
          {unknown.length > 0 ? (
            <p className="mt-2 text-xs text-danger-ink">
              Kode ini tidak ada di katalog jabatan, jadi tidak akan cocok dengan pegawai mana pun: {unknown.join(", ")}. Perbaiki
              ejaannya atau tambahkan klasifikasinya lebih dulu di Klasifikasi Jabatan.
            </p>
          ) : null}
          <p className="mt-2 text-xs text-muted-foreground">Dipilih: {chosen.length > 0 ? chosen.join(", ") : "belum ada"}</p>
        </div>
      ) : (
        <p className="mt-4 text-xs text-muted-foreground">
          Rubrik dasar dipakai setiap pegawai yang jabatannya tidak dicakup versi kelompok mana pun.
        </p>
      )}

      <RubricFields rubric={rubric} setRubric={setRubric} />
      <button type="submit" disabled={busy || !ready} className={`${primary} mt-4`}>Simpan versi rubrik</button>
    </form>
  );
}

function RaterPicker({ busy, onAssign }: { busy: boolean; onAssign: (rater: PickedEmployee, reason: string) => void }) {
  const [rater, setRater] = useState<PickedEmployee | null>(null);
  const [reason, setReason] = useState("");
  return (
    <div className="rounded-2xl border border-border/70 bg-surface p-4">
      <h3 className="text-sm font-bold text-brand-heading">Tunjuk penilai</h3>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <EmployeeSearchField value={rater} onChange={setRater} label="Penilai" />
        <label className="text-xs font-semibold text-muted-foreground">
          Alasan
          <input value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} placeholder="Contoh: atasan belum tercatat di struktur" className={field} />
        </label>
      </div>
      <button type="button" disabled={busy || !rater || reason.trim().length < 5} className={`${secondary} mt-3`}
        onClick={() => rater && onAssign(rater, reason.trim())}>Simpan penilai</button>
    </div>
  );
}

function EmployeeHistory({ employeeId }: { employeeId: string }) {
  const [items, setItems] = useState<ReviewSummary[]>([]);
  const [paging, setPaging] = useState<Pagination | null>(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void getEmployeeHistory(employeeId, page)
      .then((result) => { setItems(result.items); setPaging(result.pagination); setError(null); })
      .catch((cause) => setError(message(cause, "Riwayat tidak dapat dimuat.")));
  }, [employeeId, page]);

  return (
    <section className="mt-6 border-t border-border/70 pt-4">
      <h3 className="sq-eyebrow text-muted-foreground">Riwayat penilaian pegawai</h3>
      {error ? <p className="mt-2 text-sm text-danger-ink">{error}</p> : null}
      <ul className="mt-2 divide-y divide-border/70 text-sm">
        {items.map((item) => (
          <li key={item.id} className="flex flex-wrap justify-between gap-2 py-2">
            <span>{item.cycleName}<span className="block text-xs text-muted-foreground">{formatPeriod(item.periodStart, item.periodEnd)}</span></span>
            <span className="text-xs font-semibold text-brand-heading">
              {item.predicateCode && item.status === "FINALIZED" ? `${item.predicateCode} ${item.predicateLabel} · ${formatScore(item.finalScore)}` : reviewStatusLabel(item.status)}
            </span>
          </li>
        ))}
      </ul>
      {paging && paging.total > paging.pageSize ? (
        <PaginationBar page={paging.page} pageSize={paging.pageSize} total={paging.total} onPageChange={setPage} />
      ) : null}
    </section>
  );
}
