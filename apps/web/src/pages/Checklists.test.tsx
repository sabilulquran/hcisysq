// EMP-014: the checklist screens as markup, the link guard, and who may open the HC screen.
// Synthetic data.

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { canAccessAdminPath } from "@/lib/authorization";
import { isOverdue, safeTaskLink, type ChecklistTask, type MyChecklistTask } from "@/lib/checklists";
import { getEmployeeService } from "@/lib/employeeServices";
import { ChecklistTable, ChecklistTaskList } from "@/pages/AdminChecklistsPage";
import { MyTaskList } from "@/pages/EmployeeChecklistTasksPage";
import type { AuthSession } from "@/types/hcis";

function session(permissions: string[]): AuthSession {
  return {
    principal: { id: "actor", email: "actor@example.invalid", principalType: "EMPLOYEE" },
    expiresAt: "2099-01-01T00:00:00Z",
    authorization: { organizationPermissions: permissions },
  };
}

function task(overrides: Partial<ChecklistTask> = {}): ChecklistTask {
  return {
    id: "30000000-0000-4000-8000-000000000001",
    sequence: 1,
    title: "Kembalikan aset yayasan",
    description: "Laptop, kunci, dan kartu akses.",
    estimatedMinutes: 30,
    linkUrl: null,
    automation: null,
    automationState: null,
    assignment: { kind: "SUBJECT_MANAGER", label: "Atasan langsung", fallbackReason: null, fallbackLabel: null },
    assignee: { id: "e1", name: "Ustadzah Contoh" },
    dueOn: "2026-12-10",
    status: "OPEN",
    completedAt: null,
    completedBy: null,
    note: null,
    ...overrides,
  };
}

const noop = () => undefined;

describe("EMP-014 HC screens", () => {
  it("opens with employment.read only", () => {
    expect(canAccessAdminPath(session(["employment.read"]), "/admin/checklists")).toBe(true);
    expect(canAccessAdminPath(session(["employees.manage"]), "/admin/checklists")).toBe(false);
  });

  it("lists checklists with open and overdue counts, or says how they start", () => {
    const empty = renderToStaticMarkup(<ChecklistTable page={{ items: [], pagination: { page: 1, pageSize: 25, total: 0, pageCount: 0 } }} />);
    expect(empty).toContain("dibuat otomatis");
    const html = renderToStaticMarkup(
      <ChecklistTable
        page={{
          items: [{
            id: "r1", templateName: "Pegawai keluar", purpose: "EXIT", purposeLabel: "Pegawai keluar",
            subject: { id: "e9", name: "Fulan", employeeNumber: "NIP-9" }, anchorDate: "2026-12-31", status: "OPEN",
            createdAt: "2026-12-10T01:00:00Z", ownerName: "Petugas HC", counts: { total: 8, open: 5, overdue: 2, unassigned: 0 },
          }],
          pagination: { page: 1, pageSize: 25, total: 1, pageCount: 1 },
        }}
      />,
    );
    expect(html).toContain('href="/admin/checklists/r1"');
    expect(html).toContain("5 dari 8");
    expect(html).toContain("2 lewat tenggat");
  });

  it("says why a task fell to the recorder and what Aset SQ reported", () => {
    const html = renderToStaticMarkup(
      <ChecklistTaskList
        tasks={[
          task({ assignment: { kind: "SUBJECT_MANAGER", label: "Atasan langsung", fallbackReason: "NO_MANAGER", fallbackLabel: "atasannya tidak tercatat" } }),
          task({ id: "t2", automation: "ASET_SQ_CLEARANCE", automationState: "OUTSTANDING" }),
          task({ id: "t3", status: "DONE", completedBy: "Aset SQ" }),
        ]}
        editable
        busy={false}
        onClose={noop}
        onReopen={noop}
        onAssign={noop}
      />,
    );
    expect(html).toContain("jatuh ke pencatat: atasannya tidak tercatat");
    expect(html).toContain("masih ada aset yang dipegang");
    expect(html).toContain("Selesai · Aset SQ");
    expect(html).toContain("Buka kembali");
    // A cancelled checklist has no buttons.
    const cancelled = renderToStaticMarkup(<ChecklistTaskList tasks={[task()]} editable={false} busy={false} onClose={noop} onReopen={noop} onAssign={noop} />);
    expect(cancelled).not.toContain("Tandai selesai");
  });
});

describe("EMP-014 employee screen", () => {
  it("is listed among the employee services", () => {
    expect(getEmployeeService("checklists")?.href).toBe("/app/checklists");
  });

  it("shows the employee's tasks with the checklist they belong to", () => {
    const mine: MyChecklistTask = { ...task({ linkUrl: "/app/services/assets" }), checklist: { id: "r1", name: "Pegawai keluar", subjectName: "Fulan" } };
    const html = renderToStaticMarkup(<MyTaskList items={[mine]} busy={null} onDone={noop} />);
    expect(html).toContain("Pegawai keluar — Fulan");
    expect(html).toContain("Tandai selesai");
    expect(html).toContain('href="/app/services/assets"');
    expect(renderToStaticMarkup(<MyTaskList items={[]} busy={null} onDone={noop} />)).toContain("Tidak ada tugas checklist");
  });

  it("links only to HCIS paths and https, and knows when a task is late", () => {
    expect(safeTaskLink("/admin/x")).toBe("/admin/x");
    expect(safeTaskLink("https://hub.sabilulquran.or.id/admin")).toBe("https://hub.sabilulquran.or.id/admin");
    expect(safeTaskLink("//evil.example")).toBeNull();
    expect(safeTaskLink("javascript:alert(1)")).toBeNull();
    expect(safeTaskLink("/\\evil.example")).toBeNull();
    expect(safeTaskLink("https:///evil.example")).toBeNull();
    expect(safeTaskLink("/admin/x\njavascript:")).toBeNull();
    expect(safeTaskLink("http://hub.sabilulquran.or.id")).toBeNull();
    expect(isOverdue(task({ dueOn: "2026-12-09" }), "2026-12-10")).toBe(true);
    expect(isOverdue(task({ dueOn: "2026-12-10" }), "2026-12-10")).toBe(false);
    expect(isOverdue(task({ dueOn: "2026-12-09", status: "DONE" }), "2026-12-10")).toBe(false);
  });
});
