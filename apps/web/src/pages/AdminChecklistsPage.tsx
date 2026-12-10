// EMP-014 §8.1: HC's checklist screens. The list shows every checklist started from an employment
// action; the detail shows its tasks, who holds each and why, and its history. Reading needs
// employment.read; the buttons need employment.manage, which the API checks.

import { ArrowLeft, ExternalLink, Loader2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { EmployeeSearchField, type PickedEmployee } from "@/components/attendance/workforce/EmployeeSearchField";
import { PaginationBar } from "@/components/PaginationBar";
import { AdminShell } from "@/layouts/AdminShell";
import { getCurrentSession } from "@/lib/auth";
import { hasPermission } from "@/lib/authorization";
import {
  assignTask,
  closeTask,
  formatDate,
  getChecklist,
  isOverdue,
  listChecklists,
  reopenTask,
  RUN_STATUS_LABEL,
  safeTaskLink,
  TASK_STATUS_LABEL,
  type ChecklistDetail,
  type ChecklistPage,
  type ChecklistTask,
  type RunStatus,
} from "@/lib/checklists";

const primary = "h-9 rounded-xl bg-brand-primary px-3 text-xs font-bold text-brand-foreground disabled:opacity-50";
const secondary = "h-9 rounded-xl border border-border bg-surface px-3 text-xs font-bold text-foreground disabled:opacity-50";
const FILTERS: Array<{ value: RunStatus | "ALL"; label: string }> = [
  { value: "OPEN", label: "Berjalan" },
  { value: "COMPLETED", label: "Selesai" },
  { value: "CANCELLED", label: "Dibatalkan" },
  { value: "ALL", label: "Semua" },
];

function readQuery(): { status: RunStatus | "ALL"; page: number } {
  const params = new URLSearchParams(window.location.search);
  const status = FILTERS.find((item) => item.value === params.get("status"))?.value ?? "OPEN";
  const page = Number(params.get("page") ?? "1");
  return { status, page: Number.isInteger(page) && page > 0 ? page : 1 };
}

function listHref(status: RunStatus | "ALL", page = 1): string {
  const params = new URLSearchParams();
  if (status !== "OPEN") params.set("status", status);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return `/admin/checklists${query ? `?${query}` : ""}`;
}

export function AdminChecklistsPage() {
  const [{ status, page }] = useState(readQuery);
  const [data, setData] = useState<ChecklistPage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    void listChecklists({ status, page })
      .then((result) => { if (mounted) setData(result); })
      .catch((cause: unknown) => { if (mounted) setError(cause instanceof Error ? cause.message : "Checklist tidak dapat dimuat."); });
    return () => { mounted = false; };
  }, [status, page]);

  return (
    <AdminShell
      active="checklists"
      title="Checklist Kepegawaian"
      description="Tugas orientasi pegawai baru, serah terima jabatan, dan pembebasan tanggungan pegawai keluar, dibuat otomatis dari tindakan kepegawaian."
    >
      <nav className="mb-4 flex flex-wrap gap-2" aria-label="Saring status">
        {FILTERS.map((item) => (
          <a
            key={item.value}
            href={listHref(item.value)}
            aria-current={item.value === status ? "page" : undefined}
            className={item.value === status ? primary + " inline-flex items-center" : secondary + " inline-flex items-center"}
          >
            {item.label}
          </a>
        ))}
      </nav>
      {error ? <p className="rounded-2xl border border-danger-line bg-danger-soft p-4 text-sm text-danger-ink">{error}</p> : null}
      {!data && !error ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Memuat checklist...</p> : null}
      {data ? <ChecklistTable page={data} /> : null}
      {data && data.pagination.total > data.pagination.pageSize ? (
        <div className="mt-4 overflow-hidden rounded-2xl border border-border/70">
          <PaginationBar
            page={data.pagination.page}
            pageSize={data.pagination.pageSize}
            total={data.pagination.total}
            onPageChange={(next) => window.location.assign(listHref(status, next))}
          />
        </div>
      ) : null}
    </AdminShell>
  );
}

/** The list as markup, so every state is testable without a server. */
export function ChecklistTable({ page }: { page: ChecklistPage }) {
  if (page.items.length === 0) {
    return (
      <p className="rounded-2xl border border-border/70 bg-surface-raised p-6 text-sm text-muted-foreground">
        Belum ada checklist di sini. Checklist dibuat otomatis saat pegawai baru, keluar, atau pindah jabatan dicatat di Riwayat Kepegawaian.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto rounded-2xl border border-border/70">
      <table className="w-full text-left text-sm">
        <thead className="bg-muted/60 text-xs uppercase text-muted-foreground">
          <tr>
            <th className="px-3 py-2">Pegawai</th>
            <th className="px-3 py-2">Checklist</th>
            <th className="px-3 py-2">Hari H</th>
            <th className="px-3 py-2">Tugas terbuka</th>
            <th className="px-3 py-2">Status</th>
          </tr>
        </thead>
        <tbody>
          {page.items.map((item) => (
            <tr key={item.id} className="border-t border-border/60">
              <td className="px-3 py-2">
                <a href={`/admin/checklists/${item.id}`} className="font-semibold text-brand-primary-deep hover:underline">{item.subject.name}</a>
                <div className="text-xs text-muted-foreground">{item.subject.employeeNumber}</div>
              </td>
              <td className="px-3 py-2">{item.templateName}</td>
              <td className="px-3 py-2">{formatDate(item.anchorDate)}</td>
              <td className="px-3 py-2">
                {item.counts.open} dari {item.counts.total}
                {item.counts.overdue > 0 ? <span className="ml-2 font-semibold text-danger-ink">{item.counts.overdue} lewat tenggat</span> : null}
                {item.counts.unassigned > 0 ? <span className="ml-2 font-semibold text-danger-ink">{item.counts.unassigned} tanpa penanggung jawab</span> : null}
              </td>
              <td className="px-3 py-2">{RUN_STATUS_LABEL[item.status]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function runIdFromPath(): string {
  return decodeURIComponent(window.location.pathname.split("/").filter(Boolean).at(-1) ?? "");
}

export function AdminChecklistDetailPage() {
  const [runId] = useState(runIdFromPath);
  const [data, setData] = useState<ChecklistDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // UI only: the buttons follow employment.manage; the API checks it on every change.
  const [canManage, setCanManage] = useState(false);

  useEffect(() => {
    let mounted = true;
    void getCurrentSession().then((session) => { if (mounted) setCanManage(hasPermission(session, "employment.manage")); });
    return () => { mounted = false; };
  }, []);

  const load = useCallback(() => getChecklist(runId)
    .then((result) => { setData(result); setError(null); })
    .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Checklist tidak dapat dimuat.")), [runId]);

  useEffect(() => { void load(); }, [load]);

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Permintaan tidak dapat diproses.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminShell active="checklists" title={data ? `${data.templateName} — ${data.subject.name}` : "Checklist"} description="Tugas, penanggung jawab, dan riwayatnya.">
      <a href="/admin/checklists" className="mb-4 inline-flex items-center gap-2 text-sm font-semibold text-muted-foreground">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />Semua checklist
      </a>
      {error ? <p className="mb-4 rounded-2xl border border-danger-line bg-danger-soft p-4 text-sm text-danger-ink">{error}</p> : null}
      {!data && !error ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Memuat checklist...</p> : null}
      {data ? (
        <>
          <p className="mb-4 text-sm text-muted-foreground">
            {data.purposeLabel} · Hari H {formatDate(data.anchorDate)} · {RUN_STATUS_LABEL[data.status]}
            {data.ownerName ? ` · dicatat oleh ${data.ownerName}` : ""}
          </p>
          <ChecklistTaskList
            tasks={data.tasks}
            editable={canManage && data.status !== "CANCELLED"}
            busy={busy}
            onClose={(task, outcome, note) => act(() => closeTask(task.id, outcome, note))}
            onReopen={(task) => act(() => reopenTask(task.id))}
            onAssign={(task, employeeId) => act(() => assignTask(task.id, employeeId))}
          />
          <h2 className="mt-8 text-base font-bold text-brand-heading">Riwayat</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {data.events.map((event, index) => (
              <li key={`${event.occurredAt}-${index}`} className="text-muted-foreground">
                {new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(event.occurredAt))}
                {" · "}{EVENT_LABEL[event.type] ?? event.type}{event.taskTitle ? ` "${event.taskTitle}"` : ""} · {event.actor}
                {event.note ? ` — ${event.note}` : ""}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </AdminShell>
  );
}

const EVENT_LABEL: Record<string, string> = {
  RUN_STARTED: "Checklist dibuat",
  RUN_COMPLETED: "Checklist selesai",
  RUN_REOPENED: "Checklist dibuka kembali",
  RUN_CANCELLED: "Checklist dibatalkan (tindakan kepegawaiannya dibatalkan)",
  TASK_DONE: "Tugas selesai",
  TASK_SKIPPED: "Tugas dilewati",
  TASK_REOPENED: "Tugas dibuka kembali",
  TASK_REASSIGNED: "Tugas diserahkan",
};

export function ChecklistTaskList({ tasks, editable, busy, onClose, onReopen, onAssign }: {
  tasks: ChecklistTask[];
  editable: boolean;
  busy: boolean;
  onClose: (task: ChecklistTask, outcome: "DONE" | "SKIPPED", note?: string) => void;
  onReopen: (task: ChecklistTask) => void;
  onAssign: (task: ChecklistTask, employeeId: string) => void;
}) {
  const [assigning, setAssigning] = useState<string | null>(null);
  const [picked, setPicked] = useState<PickedEmployee | null>(null);
  return (
    <ol className="space-y-3">
      {tasks.map((task) => {
        const link = safeTaskLink(task.linkUrl);
        return (
          <li key={task.id} className="rounded-2xl border border-border/70 bg-surface-raised p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold text-brand-heading">{task.sequence}. {task.title}</p>
                <p className="mt-1 text-sm text-muted-foreground">{task.description}</p>
                <p className="mt-2 text-xs text-muted-foreground">
                  {task.assignee ? task.assignee.name : "Belum ada penanggung jawab"} · {task.assignment.label}
                  {task.assignment.fallbackLabel ? ` (jatuh ke pencatat: ${task.assignment.fallbackLabel})` : ""}
                  {" · "}Tenggat {formatDate(task.dueOn)}
                  {isOverdue(task) ? <span className="ml-1 font-semibold text-danger-ink">lewat tenggat</span> : null}
                </p>
                {task.automation === "ASET_SQ_CLEARANCE" && task.status === "OPEN" ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {task.automationState === "OUTSTANDING"
                      ? "Aset SQ: masih ada aset yang dipegang. Tugas ini selesai sendiri setelah semua aset kembali."
                      : task.automationState === "UNAVAILABLE"
                        ? "Aset SQ belum dapat dihubungi; HCIS mencoba lagi berkala. Tandai manual bila sudah diperiksa."
                        : task.automationState === "MANUAL"
                          ? "Dibuka kembali oleh HC: tidak lagi ditutup otomatis oleh Aset SQ."
                          : "Diperiksa otomatis ke Aset SQ mulai tanggal tenggat."}
                  </p>
                ) : null}
                {task.note ? <p className="mt-1 text-xs text-muted-foreground">Catatan: {task.note}</p> : null}
                {link ? (
                  <a href={link} target={link.startsWith("https://") ? "_blank" : undefined} rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-brand-primary-deep hover:underline">
                    Buka tautan <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                ) : null}
              </div>
              <span className="text-xs font-semibold text-muted-foreground">
                {TASK_STATUS_LABEL[task.status]}{task.completedBy && task.status !== "OPEN" ? ` · ${task.completedBy}` : ""}
              </span>
            </div>
            {editable ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {task.status === "OPEN" ? (
                  <>
                    <button type="button" className={primary} disabled={busy} onClick={() => onClose(task, "DONE")}>Tandai selesai</button>
                    <button
                      type="button"
                      className={secondary}
                      disabled={busy}
                      onClick={() => {
                        const note = window.prompt("Alasan tugas ini dilewati:")?.trim();
                        if (note) onClose(task, "SKIPPED", note);
                      }}
                    >
                      Lewati
                    </button>
                    <button type="button" className={secondary} disabled={busy} onClick={() => { setAssigning(assigning === task.id ? null : task.id); setPicked(null); }}>
                      Serahkan
                    </button>
                  </>
                ) : task.status === "DONE" || task.status === "SKIPPED" ? (
                  <button type="button" className={secondary} disabled={busy} onClick={() => onReopen(task)}>Buka kembali</button>
                ) : null}
              </div>
            ) : null}
            {assigning === task.id ? (
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <div className="min-w-64 flex-1">
                  <EmployeeSearchField label="Serahkan kepada" value={picked} onChange={setPicked} />
                </div>
                <button type="button" className={primary} disabled={busy || !picked} onClick={() => { if (picked) { onAssign(task, picked.id); setAssigning(null); } }}>
                  Serahkan
                </button>
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
