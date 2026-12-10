// EMP-014 §8.2: the employee's own checklist tasks — as the new employee, their manager, or the
// HC officer. Only tasks assigned to the caller's employee record are listed or closable.

import { ArrowLeft, ExternalLink, Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { AppShell } from "@/layouts/AppShell";
import { completeMyTask, formatDate, isOverdue, listMyChecklistTasks, safeTaskLink, TASK_STATUS_LABEL, type MyChecklistTask } from "@/lib/checklists";
import { employeeShellUser } from "@/lib/employeeIdentity";
import { getEmployeeLeaveSummary, type EmployeeLeaveSummary } from "@/lib/employeeLeave";

export function EmployeeChecklistTasksPage() {
  const [employee, setEmployee] = useState<EmployeeLeaveSummary["employee"] | null>(null);
  const [items, setItems] = useState<MyChecklistTask[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const user = useMemo(() => employeeShellUser(employee), [employee]);

  const load = useCallback(() => listMyChecklistTasks()
    .then((result) => { setItems(result.items); setError(null); })
    .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Tugas tidak dapat dimuat.")), []);

  useEffect(() => {
    void getEmployeeLeaveSummary().then((summary) => setEmployee(summary.employee)).catch(() => undefined);
    void load();
  }, [load]);

  const done = async (task: MyChecklistTask) => {
    setBusy(task.id);
    try {
      await completeMyTask(task.id);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Tugas tidak dapat ditandai.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <AppShell user={user} activeItem="Semua Layanan">
      <section className="mx-auto max-w-3xl">
        <a href="/app/services" className="inline-flex items-center gap-2 text-sm font-semibold text-muted-foreground">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />Semua layanan
        </a>
        <p className="sq-eyebrow mt-4 text-brand-primary-deep">Layanan Pegawai</p>
        <h1 className="mt-1 text-2xl font-bold text-brand-heading sm:text-3xl">Tugas Checklist</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
          Tugas untuk Anda dari checklist pegawai baru, serah terima jabatan, atau pegawai keluar.
        </p>
        {error ? <p className="mt-5 rounded-2xl border border-danger-line bg-danger-soft p-4 text-sm text-danger-ink">{error}</p> : null}
        {!items && !error ? <p className="mt-6 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Memuat tugas...</p> : null}
        {items ? <MyTaskList items={items} busy={busy} onDone={(task) => void done(task)} /> : null}
      </section>
    </AppShell>
  );
}

export function MyTaskList({ items, busy, onDone }: { items: MyChecklistTask[]; busy: string | null; onDone: (task: MyChecklistTask) => void }) {
  if (items.length === 0) {
    return <p className="mt-6 rounded-2xl border border-border/70 bg-surface-raised p-6 text-sm text-muted-foreground">Tidak ada tugas checklist untuk Anda.</p>;
  }
  return (
    <ul className="mt-6 space-y-3">
      {items.map((task) => {
        const link = safeTaskLink(task.linkUrl);
        return (
          <li key={task.id} className="rounded-2xl border border-border/70 bg-surface-raised p-4">
            <p className="font-semibold text-brand-heading">{task.title}</p>
            <p className="mt-1 text-xs text-muted-foreground">{task.checklist.name} — {task.checklist.subjectName}</p>
            <p className="mt-2 text-sm text-muted-foreground">{task.description}</p>
            <p className="mt-2 text-xs text-muted-foreground">
              Tenggat {formatDate(task.dueOn)}
              {isOverdue(task) ? <span className="ml-1 font-semibold text-danger-ink">lewat tenggat</span> : null}
              {task.status !== "OPEN" ? ` · ${TASK_STATUS_LABEL[task.status]}` : ""}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              {task.status === "OPEN" ? (
                <button
                  type="button"
                  className="min-h-11 rounded-xl bg-brand-primary px-4 text-sm font-bold text-brand-foreground disabled:opacity-50"
                  disabled={busy !== null}
                  onClick={() => onDone(task)}
                >
                  {busy === task.id ? "Menyimpan..." : "Tandai selesai"}
                </button>
              ) : null}
              {link ? (
                <a href={link} target={link.startsWith("https://") ? "_blank" : undefined} rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-primary-deep hover:underline">
                  Buka tautan <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </a>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
