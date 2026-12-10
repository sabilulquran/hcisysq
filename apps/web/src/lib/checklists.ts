// EMP-014 client: employment checklists (onboarding, exit clearance, handover). Shapes requests
// only; the rules live in the API. Contract: docs/api/checklists.openapi.yaml.

export type RunStatus = "OPEN" | "COMPLETED" | "CANCELLED";
export type TaskStatus = "OPEN" | "DONE" | "SKIPPED" | "CANCELLED";
export type Purpose = "ONBOARDING" | "EXIT" | "HANDOVER";

export interface ChecklistTask {
  id: string;
  sequence: number;
  title: string;
  description: string;
  estimatedMinutes: number | null;
  linkUrl: string | null;
  automation: "ASET_SQ_CLEARANCE" | null;
  automationState: "OUTSTANDING" | "UNAVAILABLE" | "MANUAL" | null;
  assignment: { kind: string; label: string; fallbackReason: string | null; fallbackLabel: string | null };
  assignee: { id: string; name: string } | null;
  dueOn: string | null;
  status: TaskStatus;
  completedAt: string | null;
  completedBy: string | null;
  note: string | null;
}

export interface ChecklistSummary {
  id: string;
  templateName: string;
  purpose: Purpose;
  purposeLabel: string;
  subject: { id: string; name: string; employeeNumber: string };
  anchorDate: string;
  status: RunStatus;
  createdAt: string;
  ownerName: string | null;
  counts: { total: number; open: number; overdue: number; unassigned: number };
}

export interface ChecklistDetail extends Omit<ChecklistSummary, "counts"> {
  actionType: string;
  completedAt: string | null;
  cancelledAt: string | null;
  tasks: ChecklistTask[];
  events: Array<{ type: string; taskTitle: string | null; actor: string; note: string | null; occurredAt: string }>;
}

export interface ChecklistPage {
  items: ChecklistSummary[];
  pagination: { page: number; pageSize: number; total: number; pageCount: number };
}

/** The employee's view: `note` and the fallback reason are always null here (EMP-014 §8). */
export type MyChecklistTask = ChecklistTask & { checklist: { id: string; name: string; subjectName: string } };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    credentials: "include",
    headers: { Accept: "application/json", ...(init?.body ? { "Content-Type": "application/json" } : {}) },
    ...init,
  });
  const body = (await response.json().catch(() => null)) as { message?: string } | null;
  if (!response.ok) throw new Error(body?.message ?? "Permintaan tidak dapat diproses.");
  return body as T;
}

const post = <T>(path: string, body: Record<string, unknown> = {}) => request<T>(path, { method: "POST", body: JSON.stringify(body) });

export function listChecklists(input: { status: RunStatus | "ALL"; page: number }): Promise<ChecklistPage> {
  return request(`/admin/checklists?${new URLSearchParams({ status: input.status, page: String(input.page) }).toString()}`);
}

export function getChecklist(id: string): Promise<ChecklistDetail> {
  return request(`/admin/checklists/${encodeURIComponent(id)}`);
}

export function closeTask(id: string, outcome: "DONE" | "SKIPPED", note?: string) {
  return post(`/admin/checklists/tasks/${encodeURIComponent(id)}/close`, note ? { outcome, note } : { outcome });
}

export function reopenTask(id: string, note?: string) {
  return post(`/admin/checklists/tasks/${encodeURIComponent(id)}/reopen`, note ? { note } : {});
}

export function assignTask(id: string, employeeId: string) {
  return post(`/admin/checklists/tasks/${encodeURIComponent(id)}/assign`, { employeeId });
}

export function listMyChecklistTasks(): Promise<{ items: MyChecklistTask[] }> {
  return request("/me/checklist-tasks");
}

export function completeMyTask(id: string) {
  return post(`/me/checklist-tasks/${encodeURIComponent(id)}/done`);
}

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  OPEN: "Terbuka",
  DONE: "Selesai",
  SKIPPED: "Dilewati",
  CANCELLED: "Dibatalkan",
};

export const RUN_STATUS_LABEL: Record<RunStatus, string> = {
  OPEN: "Berjalan",
  COMPLETED: "Selesai",
  CANCELLED: "Dibatalkan",
};

export function formatDate(date: string | null): string {
  if (!date) return "Tanpa tenggat";
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(new Date(`${date}T00:00:00+07:00`));
}

/** WIB calendar date today, for "lewat tenggat". */
export function todayWib(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function isOverdue(task: Pick<ChecklistTask, "status" | "dueOn">, today = todayWib()): boolean {
  return task.status === "OPEN" && task.dueOn !== null && task.dueOn < today;
}

/**
 * Only HCIS paths and https links are rendered as links, by the same rule as the database check
 * (EMP-014 migration 0189): no "//host" or "/\\host" (browsers read both as another site), and no
 * whitespace or control characters.
 */
const SAFE_LINK = /^(\/([^/\\]|$)|https:\/\/[^/\\])/;
// eslint-disable-next-line no-control-regex
const UNSAFE_CHAR = /[\\\s\u0000-\u001f\u007f]/;
export function safeTaskLink(link: string | null): string | null {
  if (!link || link.length > 500) return null;
  return SAFE_LINK.test(link) && !UNSAFE_CHAR.test(link) ? link : null;
}
