// ORG-012 D-21 / ORG-017 §4 butir 7: bagian "Kepanitiaan" di paling bawah Jabatan Saya
// (keputusan owner 2027-01-02). Hanya tampil bagi pegawai yang pernah ditetapkan sebagai panitia;
// bagi yang lain bagian ini tidak dirender sama sekali (ORG-017 P-04).
//
// Keanggotaan adalah aturan aksesnya: API menjawab 404 untuk kepanitiaan yang bukan milik saya.
// Detailnya terbuka sebagai pop-up dari ?committee=<id>, parameter yang juga dipakai tautan
// notifikasi, jadi tautan itu tetap membuka detail walau ringkasannya belum selesai dimuat.

import { ChevronDown, Flag, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { CommitteeDetailPanel } from "@/components/committees/CommitteeDetailPanel";
import { DetailDialog, useDialogParam } from "@/components/DetailDialog";
import { DialogLoading, DialogMessages } from "@/components/DetailDialogParts";
import { PaginationBar } from "@/components/PaginationBar";
import {
  CATEGORY_LABELS,
  CommitteeRequestError,
  formatPeriod,
  getMyCommittee,
  getMyCommitteesOverview,
  listMyCommittees,
  participationLine,
  roleLabel,
  STATUS_LABELS,
  type CommitteeDetail,
  type MyCommittee,
  type MyCommitteesOverview,
  type Paged,
} from "@/lib/committees";
import { cn } from "@/lib/utils";

const CARD = "rounded-3xl border border-border/75 bg-surface-raised shadow-[var(--shadow-soft)]";

type ListState = { data: Paged<MyCommittee> | null; loading: boolean; error: string | null };
const IDLE: ListState = { data: null, loading: false, error: null };

function CommitteeRows({ state, empty, selectedId, onOpen, onPage }: {
  state: ListState;
  empty: string;
  selectedId: string | null;
  onOpen: (id: string) => void;
  onPage: (page: number) => void;
}) {
  if (state.error) {
    return <p role="alert" className="rounded-2xl border border-danger-line bg-danger-soft p-3 text-sm text-danger-ink">{state.error}</p>;
  }
  if (!state.data) {
    return (
      <p className="flex items-center gap-2 py-3 text-sm text-muted-foreground" aria-busy="true">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Memuat...
      </p>
    );
  }
  if (state.data.items.length === 0) return <p className="py-2 text-sm text-muted-foreground">{empty}</p>;
  const { pagination } = state.data;
  return (
    <div aria-busy={state.loading}>
      <ul className="space-y-2">
        {state.data.items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              onClick={() => onOpen(item.id)}
              className={cn(
                "flex min-h-11 w-full flex-col items-start rounded-2xl border border-border/60 bg-surface p-3 text-left hover:bg-muted/50",
                selectedId === item.id && "border-brand-primary",
              )}
            >
              <span className="text-sm font-bold text-brand-heading">{item.name}</span>
              <span className="mt-0.5 text-sm text-foreground">{roleLabel(item.role, item.section)}</span>
              <span className="mt-0.5 text-xs text-muted-foreground">
                {formatPeriod(item.startOn, item.endOn)} · {CATEGORY_LABELS[item.category]}
                {item.status !== "ACTIVE" ? ` · ${STATUS_LABELS[item.status]}` : ""}
              </span>
              {item.decreeNumber ? <span className="mt-0.5 text-xs text-muted-foreground">SK {item.decreeNumber}</span> : null}
            </button>
          </li>
        ))}
      </ul>
      {pagination.total > pagination.pageSize ? (
        <PaginationBar page={pagination.page} pageSize={pagination.pageSize} total={pagination.total} onPageChange={onPage} />
      ) : null}
    </div>
  );
}

/**
 * Tampilan tanpa pengambilan data, supaya aturan tampil/sembunyi dapat diuji langsung. Tidak
 * merender apa pun selama ringkasan belum ada atau pegawai belum pernah menjadi panitia.
 */
export function MyCommitteesView({
  overview, current, history, historyOpen, selectedId, onToggleHistory, onOpen, onCurrentPage, onHistoryPage,
}: {
  overview: MyCommitteesOverview | null;
  current: ListState;
  history: ListState;
  historyOpen: boolean;
  selectedId: string | null;
  onToggleHistory: () => void;
  onOpen: (id: string) => void;
  onCurrentPage: (page: number) => void;
  onHistoryPage: (page: number) => void;
}) {
  if (!overview || overview.currentTotal + overview.historyTotal === 0) return null;
  const recap = participationLine(overview);
  return (
    <section id="kepanitiaan" className={cn(CARD, "mt-4 scroll-mt-24 p-5")} aria-labelledby="kepanitiaan-judul">
      <div className="flex items-center gap-2">
        <Flag className="h-4 w-4 text-brand-primary-deep" aria-hidden="true" />
        <h2 id="kepanitiaan-judul" className="text-lg font-bold text-brand-heading">Kepanitiaan</h2>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        Kepanitiaan yang menetapkan Anda sebagai panitia, beserta susunan panitia dan SK-nya. Dicatat oleh Human Capital.
      </p>
      {recap ? <p className="mt-2 text-sm font-semibold text-brand-heading">{recap}</p> : null}

      {overview.currentTotal > 0 ? (
        <div className="mt-4">
          <h3 className="text-sm font-bold text-brand-heading">Sedang berjalan</h3>
          <div className="mt-2">
            <CommitteeRows state={current} empty="Tidak ada kepanitiaan yang sedang berjalan." selectedId={selectedId}
              onOpen={onOpen} onPage={onCurrentPage} />
          </div>
        </div>
      ) : null}

      {overview.historyTotal > 0 ? (
        <div className={cn("mt-4", overview.currentTotal > 0 && "border-t border-border/60 pt-3")}>
          <button
            type="button"
            aria-expanded={historyOpen}
            aria-controls="kepanitiaan-riwayat"
            onClick={onToggleHistory}
            className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-sm font-bold text-brand-heading"
          >
            <span>Riwayat ({overview.historyTotal})</span>
            <ChevronDown className={cn("h-4 w-4 transition-transform", historyOpen && "rotate-180")} aria-hidden="true" />
          </button>
          {historyOpen ? (
            <div id="kepanitiaan-riwayat" className="mt-2">
              <CommitteeRows state={history} empty="Belum ada riwayat kepanitiaan." selectedId={selectedId}
                onOpen={onOpen} onPage={onHistoryPage} />
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

export function MyCommitteesSection() {
  const [overview, setOverview] = useState<MyCommitteesOverview | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [current, setCurrent] = useState<ListState>(IDLE);
  const [history, setHistory] = useState<ListState>(IDLE);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [committeeId, showCommittee, closeCommittee] = useDialogParam("committee");
  const [selected, setSelected] = useState<CommitteeDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const scrolled = useRef(false);

  const loadList = async (scope: "current" | "history", page = 1) => {
    const set = scope === "current" ? setCurrent : setHistory;
    set((state) => ({ ...state, loading: true, error: null }));
    try {
      const data = await listMyCommittees(scope, page);
      set({ data, loading: false, error: null });
    } catch (cause) {
      set({ data: null, loading: false, error: cause instanceof Error ? cause.message : "Kepanitiaan tidak dapat dimuat." });
    }
  };

  useEffect(() => {
    void getMyCommitteesOverview()
      .then((value) => {
        setOverview(value);
        if (value.currentTotal > 0) void loadList("current");
        // Yang hanya punya riwayat langsung melihatnya; tidak ada daftar lain untuk ditampilkan.
        if (value.currentTotal === 0 && value.historyTotal > 0) {
          setHistoryOpen(true);
          void loadList("history");
        }
      })
      .catch((cause: unknown) => {
        // 403: akun belum terhubung ke pegawai aktif. Halaman Jabatan Saya sudah mengatakannya.
        if (cause instanceof CommitteeRequestError && cause.status === 403) return;
        setOverviewError("Bagian Kepanitiaan tidak dapat dimuat. Muat ulang halaman ini untuk mencoba lagi.");
      });
  }, []);

  useEffect(() => {
    if (!committeeId) {
      setSelected(null);
      setDetailError(null);
      return;
    }
    let cancelled = false;
    setDetailError(null);
    void getMyCommittee(committeeId)
      .then((detail) => { if (!cancelled) setSelected(detail); })
      .catch((cause: unknown) => {
        if (!cancelled) setDetailError(cause instanceof Error ? cause.message : "Kepanitiaan tidak dapat dibuka.");
      });
    return () => { cancelled = true; };
  }, [committeeId]);

  // Tautan lama (/app/committees) dan #kepanitiaan mendarat di bagian ini, sekali saja.
  useEffect(() => {
    if (!overview || scrolled.current || window.location.hash !== "#kepanitiaan") return;
    scrolled.current = true;
    document.getElementById("kepanitiaan")?.scrollIntoView({ block: "start" });
  }, [overview]);

  const toggleHistory = () => {
    const next = !historyOpen;
    setHistoryOpen(next);
    if (next && !history.data && !history.loading) void loadList("history");
  };

  return (
    <>
      {overviewError ? (
        <div role="alert" className={cn(CARD, "mt-4 p-5 text-sm leading-6 text-muted-foreground")}>{overviewError}</div>
      ) : null}
      <MyCommitteesView
        overview={overview}
        current={current}
        history={history}
        historyOpen={historyOpen}
        selectedId={committeeId}
        onToggleHistory={toggleHistory}
        onOpen={showCommittee}
        onCurrentPage={(page) => void loadList("current", page)}
        onHistoryPage={(page) => void loadList("history", page)}
      />
      {committeeId ? (
        <DetailDialog title="Detail kepanitiaan" onClose={closeCommittee} wide>
          <DialogMessages error={detailError} />
          {selected?.id === committeeId ? (
            <CommitteeDetailPanel detail={selected} />
          ) : detailError ? null : <DialogLoading label="Membuka..." />}
        </DetailDialog>
      ) : null}
    </>
  );
}
