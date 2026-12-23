// ATT-008 supervisor queue on the Persetujuan page: swaps both colleagues agreed to, waiting for the
// requester's direct supervisor. Only the supervisor stored on the request sees and decides it.

import { ArrowLeftRight, CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useEffect, useState } from "react";

import { PaginationBar } from "@/components/PaginationBar";
import { decideShiftSwapAsSupervisor, getShiftSwapApprovals, type ShiftSwapItem } from "@/lib/shiftSwap";

const timeFormat = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Jakarta" });
const dateFormat = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" });
const range = (from: string, to: string) => `${timeFormat.format(new Date(from))}–${timeFormat.format(new Date(to))}`;

export function ShiftSwapApprovalRow({ item, acting, onDecide }: {
  item: ShiftSwapItem;
  acting: string | null;
  onDecide: (decision: "approve" | "reject") => void;
}) {
  return (
    <article className="p-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <p className="text-sm font-bold text-brand-heading">{item.requesterName} ↔ {item.counterpartName}</p>
          <p className="mt-1 text-sm text-foreground">
            {dateFormat.format(new Date(`${item.workDate}T00:00:00+07:00`))}{item.requesterUnitName ? ` · ${item.requesterUnitName}` : ""}
          </p>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            {item.requesterName}: {range(item.requesterScheduledStartAt, item.requesterScheduledEndAt)} menjadi {range(item.counterpartScheduledStartAt, item.counterpartScheduledEndAt)}
          </p>
          <p className="text-xs leading-5 text-muted-foreground">
            {item.counterpartName}: {range(item.counterpartScheduledStartAt, item.counterpartScheduledEndAt)} menjadi {range(item.requesterScheduledStartAt, item.requesterScheduledEndAt)}
          </p>
          {item.note ? <p className="mt-2 max-w-2xl text-xs leading-5 text-muted-foreground">Catatan pemohon: {item.note}</p> : null}
          {item.counterpartDecisionNote ? <p className="max-w-2xl text-xs leading-5 text-muted-foreground">Catatan rekan: {item.counterpartDecisionNote}</p> : null}
        </div>
        <div className="flex shrink-0 gap-2">
          <button type="button" disabled={acting !== null} onClick={() => onDecide("reject")}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-danger-line bg-surface-raised px-4 text-sm font-semibold text-danger-ink hover:bg-danger-soft disabled:opacity-60">
            <XCircle className="h-4 w-4" aria-hidden="true" /> Tolak
          </button>
          <button type="button" disabled={acting !== null} onClick={() => onDecide("approve")}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand-primary px-4 text-sm font-bold text-brand-foreground shadow-[var(--shadow-button)] disabled:opacity-60">
            {acting === item.id ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
            Setujui
          </button>
        </div>
      </div>
    </article>
  );
}

export function ShiftSwapApprovalsSection() {
  const [items, setItems] = useState<ShiftSwapItem[]>([]);
  const [paging, setPaging] = useState<{ page: number; pageSize: number; total: number } | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async (target = page) => {
    try {
      let result = await getShiftSwapApprovals(target);
      // The last request on a later page was decided: step back instead of showing an empty page.
      if (result.items.length === 0 && target > 1) {
        result = await getShiftSwapApprovals(result.pagination.pageCount);
        setPage(result.pagination.page);
      }
      setItems(result.items);
      setPaging(result.pagination);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Antrean tukar shift tidak dapat dimuat.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const decide = async (item: ShiftSwapItem, decision: "approve" | "reject") => {
    const note = decision === "reject" ? window.prompt("Alasan penolakan (minimal 5 karakter):") : null;
    if (decision === "reject" && note === null) return;
    if (decision === "reject" && note!.trim().length < 5) {
      setError("Tukar shift belum ditolak: alasannya minimal 5 karakter.");
      return;
    }
    setActing(item.id);
    setError(null);
    try {
      await decideShiftSwapAsSupervisor(item.id, decision, note?.trim() || null);
      await load();
    } catch (cause) {
      // Reload first: a cancelled or already decided request should leave the list, the reason stays.
      await load();
      setError(cause instanceof Error ? cause.message : "Keputusan tidak dapat disimpan.");
    } finally {
      setActing(null);
    }
  };

  return (
    <section className="mt-5 overflow-hidden rounded-3xl border border-border/70 bg-surface-raised shadow-[var(--shadow-soft)]">
      <div className="flex items-center gap-3 border-b border-border/70 px-5 py-4">
        <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-brand-primary/10 text-brand-primary-deep">
          <ArrowLeftRight className="h-5 w-5" aria-hidden="true" />
        </span>
        <div>
          <h2 className="text-base font-bold text-brand-heading">Tukar Shift</h2>
          <p className="text-xs text-muted-foreground">{paging?.total ?? 0} pengajuan menunggu keputusan.</p>
        </div>
      </div>
      {error ? <p role="alert" className="px-5 py-4 text-sm text-danger-ink">{error}</p> : null}
      {loading ? (
        <div className="flex items-center gap-2 px-5 py-8 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Memuat...</div>
      ) : items.length === 0 ? (
        <p className="px-5 py-10 text-sm text-muted-foreground">Tidak ada tukar shift yang menunggu.</p>
      ) : (
        <div className="divide-y divide-border/70">
          {items.map((item) => (
            <ShiftSwapApprovalRow key={item.id} item={item} acting={acting} onDecide={(decision) => void decide(item, decision)} />
          ))}
        </div>
      )}
      {paging && paging.total > paging.pageSize ? (
        <PaginationBar page={paging.page} pageSize={paging.pageSize} total={paging.total}
          onPageChange={(next) => { setPage(next); void load(next); }} />
      ) : null}
    </section>
  );
}
