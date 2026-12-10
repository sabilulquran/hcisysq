// EMP-014 §3–§6: checklists started from employment actions, and what people do with their tasks.
// The employment module is not changed: a recorded action is read here after it committed, so
// recording an action never waits on, or fails because of, a checklist (ADR-0016 D7).

import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";

import { notifyAccount, notifyEmployee } from "../notifications/service.js";
import { endOfSendWindow, insideSendWindow, jakartaClock } from "../reminders/domain.js";
import { REMINDER_HOUR, reminderBody, reminderTitle, remindersDue, type ReminderEvent } from "./domain.js";
import { dueDate, resolveAssignee, type AssignmentKind, type FallbackReason } from "./engine.js";
import { employeeIdOf, employeeRef, loadOrgFacts } from "./org-facts.js";

export class ChecklistError extends Error {
  constructor(readonly statusCode: number, readonly code: string, message: string) {
    super(message);
    this.name = "ChecklistError";
  }
}

/** Self-service and HC links (in_app_notifications accepts /app/ and /admin/). */
export const SELF_HREF = "/app/checklists";
export const runHref = (runId: string) => `/admin/checklists/${runId}`;

async function inTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function recordEvent(
  db: PoolClient,
  event: {
    runId: string; taskId?: string | null; type: string; actorAccountId?: string | null;
    actorSystem?: "CHECKLIST_RUNNER" | "ASET_SQ_CLEARANCE" | null; details?: Record<string, unknown>;
  },
) {
  await db.query(
    `INSERT INTO checklist_task_events (id, run_id, run_task_id, event_type, actor_account_id, actor_system, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [randomUUID(), event.runId, event.taskId ?? null, event.type, event.actorAccountId ?? null, event.actorSystem ?? null,
      JSON.stringify(event.details ?? {})],
  );
}

export interface ActionNote {
  accountId: string;
  note?: string | null | undefined;
}

type DueTask = {
  id: string; runId: string; title: string; dueOn: string; assigneeId: string | null; assigneeName: string | null;
  assigneeActive: boolean; ownerEmployeeId: string | null; ownerActive: boolean; ownerAccountId: string | null;
  checklistName: string; subjectName: string;
};

/**
 * A-09: an action whose effective date is more than this many days before the day it was recorded
 * starts no checklist. Entering history (last year's transfer, a late baseline) would otherwise
 * open checklists with every task already overdue and send their reminders at once.
 */
export const BACKDATED_LIMIT_DAYS = 30;

export class ChecklistService {
  constructor(private readonly pool: Pool) {}

  /**
   * §3: actions that should have a checklist and do not have one yet. Only RECORDED actions with a
   * date, recorded after the migration and not backdated (A-09), while the employment rollout is
   * AUTHORITATIVE; a HIRE without a staff type takes the KEPENDIDIKAN template (A-07).
   * `skipActionIds`: actions whose start failed recently, so they cannot hold the queue up.
   */
  async pendingStarts(limit = 20, skipActionIds: readonly string[] = []): Promise<Array<{ actionId: string; templateId: string }>> {
    const result = await this.pool.query<{ actionId: string; templateId: string }>(
      `SELECT action.id AS "actionId", template.id AS "templateId"
         FROM employment_actions action
         JOIN employments employment ON employment.id = action.employment_id
         JOIN checklist_templates template
           ON template.active
          AND action.action_type = ANY (template.trigger_action_types)
          AND (template.staff_type IS NULL OR template.staff_type = COALESCE(employment.staff_type, 'KEPENDIDIKAN'))
         CROSS JOIN checklist_runner_state state
        WHERE state.id = 1
          AND action.state = 'RECORDED'
          AND action.effective_on IS NOT NULL
          AND action.recorded_at >= state.actions_since
          AND action.effective_on >= (action.recorded_at AT TIME ZONE 'Asia/Jakarta')::date - $2::int
          AND NOT (action.id = ANY ($3::uuid[]))
          AND EXISTS (SELECT 1 FROM employment_rollout_settings rollout WHERE rollout.id = 1 AND rollout.mode = 'AUTHORITATIVE')
          AND NOT EXISTS (
            SELECT 1 FROM checklist_runs run WHERE run.employment_action_id = action.id AND run.template_id = template.id)
        ORDER BY action.recorded_at ASC, action.id ASC, template.code ASC
        LIMIT $1`,
      [limit, BACKDATED_LIMIT_DAYS, skipActionIds],
    );
    return result.rows;
  }

  /** §4: one checklist, in one transaction. Null when it already exists or the action no longer qualifies. */
  async start(actionId: string, templateId: string): Promise<string | null> {
    return inTransaction(this.pool, async (client) => {
      const action = (await client.query<{
        employeeId: string; actionType: string; effectiveOn: string | null; state: string; recordedBy: string | null;
        ownerEmployeeId: string | null; subjectName: string;
      }>(
        `SELECT action.employee_id AS "employeeId", action.action_type AS "actionType",
                to_char(action.effective_on, 'YYYY-MM-DD') AS "effectiveOn", action.state,
                action.recorded_by_account_id AS "recordedBy",
                CASE WHEN owner_employee.status = 'active' AND owner_employee.removed_at IS NULL THEN owner_employee.id END AS "ownerEmployeeId",
                subject.full_name AS "subjectName"
           FROM employment_actions action
           JOIN employees subject ON subject.id = action.employee_id
           LEFT JOIN accounts owner ON owner.id = action.recorded_by_account_id
           LEFT JOIN employees owner_employee ON owner_employee.id = owner.employee_id
          WHERE action.id = $1
          FOR SHARE OF action`,
        [actionId],
      )).rows[0];
      if (!action || action.state !== "RECORDED" || !action.effectiveOn) return null;
      const template = (await client.query<{ code: string; name: string }>(
        "SELECT code, name FROM checklist_templates WHERE id = $1 AND active", [templateId],
      )).rows[0];
      if (!template) return null;

      const runId = randomUUID();
      const inserted = await client.query(
        `INSERT INTO checklist_runs (id, template_id, employment_action_id, subject_employee_id, anchor_date, owner_account_id, owner_employee_id)
         VALUES ($1, $2, $3, $4, $5::date, $6, $7)
         ON CONFLICT (employment_action_id, template_id) DO NOTHING
         RETURNING id`,
        [runId, templateId, actionId, action.employeeId, action.effectiveOn, action.recordedBy, action.ownerEmployeeId],
      );
      if (inserted.rowCount === 0) return null;

      const facts = await loadOrgFacts(client, action.employeeId);
      const owner = action.ownerEmployeeId;
      const tasks = (await client.query<{
        id: string; sequence: number; kind: AssignmentKind | null; ref: string | null; offsetDays: number | null;
        title: string; description: string; estimatedMinutes: number | null; linkUrl: string | null; automation: string | null;
      }>(
        `SELECT task.id, task.sequence, task.assignment_kind AS kind, task.assignment_ref AS ref, task.offset_days AS "offsetDays",
                library.title, library.description, library.estimated_minutes AS "estimatedMinutes",
                library.link_url AS "linkUrl", library.automation
           FROM checklist_template_tasks task
           JOIN checklist_library_tasks library ON library.id = task.library_task_id
          WHERE task.template_id = $1
          ORDER BY task.sequence`,
        [templateId],
      )).rows;
      const assignees = new Map<string, number>();
      for (const task of tasks) {
        let assignee: string | null = owner;
        let fallback: FallbackReason | null = null;
        if (task.kind) {
          const resolution = resolveAssignee(
            { kind: task.kind, ref: task.ref },
            { subjectId: employeeRef(action.employeeId), ownerId: owner ? employeeRef(owner) : null, facts },
          );
          assignee = employeeIdOf(resolution.assigneeId);
          fallback = resolution.fallback;
        }
        await client.query(
          `INSERT INTO checklist_run_tasks
             (id, run_id, sequence, template_task_id, title, description, estimated_minutes, link_url, automation,
              assignment_kind, assignment_ref, assignee_employee_id, fallback_reason, due_on)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::date)`,
          [randomUUID(), runId, task.sequence, task.id, task.title, task.description, task.estimatedMinutes, task.linkUrl,
            task.automation, task.kind, task.ref, assignee, fallback, dueDate(action.effectiveOn, task.offsetDays)],
        );
        if (assignee) assignees.set(assignee, (assignees.get(assignee) ?? 0) + 1);
      }
      await recordEvent(client, {
        runId, type: "RUN_STARTED", actorSystem: "CHECKLIST_RUNNER",
        details: { actionId, actionType: action.actionType, template: template.code, tasks: tasks.length },
      });
      for (const [employeeId, count] of assignees) {
        await notifyEmployee(client, employeeId, {
          eventKey: `checklist.run.${runId}.assigned`,
          category: "system",
          title: "Tugas checklist baru",
          body: `${count} tugas pada "${template.name}" untuk ${action.subjectName}.`,
          href: SELF_HREF,
        });
      }
      return runId;
    });
  }

  /** §3: a reversed action cancels its open checklist; work already done stays in the history. */
  async cancelReversed(limit = 20): Promise<number> {
    return inTransaction(this.pool, async (client) => {
      const runs = await client.query<{ id: string }>(
        `SELECT run.id FROM checklist_runs run
           JOIN employment_actions action ON action.id = run.employment_action_id
          WHERE run.status = 'OPEN' AND action.state = 'REVERSED'
          ORDER BY run.created_at, run.id
          LIMIT $1
          FOR UPDATE OF run SKIP LOCKED`,
        [limit],
      );
      for (const run of runs.rows) {
        await client.query("UPDATE checklist_runs SET status = 'CANCELLED', cancelled_at = now() WHERE id = $1", [run.id]);
        await client.query(
          "UPDATE checklist_run_tasks SET status = 'CANCELLED', updated_at = now() WHERE run_id = $1 AND status = 'OPEN'",
          [run.id],
        );
        await recordEvent(client, { runId: run.id, type: "RUN_CANCELLED", actorSystem: "CHECKLIST_RUNNER", details: { reason: "ACTION_REVERSED" } });
      }
      return runs.rows.length;
    });
  }

  // ── tasks (§6) ────────────────────────────────────────────────

  private async lockTask(client: PoolClient, taskId: string) {
    const row = (await client.query<{
      id: string; runId: string; status: string; runStatus: string; assigneeEmployeeId: string | null;
      automation: string | null; automationState: string | null;
    }>(
      `SELECT task.id, task.run_id AS "runId", task.status, run.status AS "runStatus", task.assignee_employee_id AS "assigneeEmployeeId",
              task.automation, task.automation_state AS "automationState"
         FROM checklist_run_tasks task JOIN checklist_runs run ON run.id = task.run_id
        WHERE task.id = $1
        FOR UPDATE OF task, run`,
      [taskId],
    )).rows[0];
    if (!row) throw new ChecklistError(404, "CHECKLIST_TASK_NOT_FOUND", "Tugas checklist tidak ditemukan.");
    return row;
  }

  /** Closes the checklist when nothing is open any more, and reopens it when something is again. */
  private async settleRun(client: PoolClient, runId: string, actor: { accountId?: string | null; system?: "ASET_SQ_CLEARANCE" | null }) {
    const state = (await client.query<{ status: string; open: number }>(
      `SELECT run.status, (SELECT count(*)::int FROM checklist_run_tasks task WHERE task.run_id = run.id AND task.status = 'OPEN') AS open
         FROM checklist_runs run WHERE run.id = $1`,
      [runId],
    )).rows[0]!;
    if (state.status === "OPEN" && state.open === 0) {
      await client.query("UPDATE checklist_runs SET status = 'COMPLETED', completed_at = now() WHERE id = $1", [runId]);
      await recordEvent(client, { runId, type: "RUN_COMPLETED", actorAccountId: actor.accountId ?? null, actorSystem: actor.system ?? null });
    } else if (state.status === "COMPLETED" && state.open > 0) {
      await client.query("UPDATE checklist_runs SET status = 'OPEN', completed_at = NULL WHERE id = $1", [runId]);
      await recordEvent(client, { runId, type: "RUN_REOPENED", actorAccountId: actor.accountId ?? null });
    }
  }

  /**
   * Done or skipped. `onlyAssignee`: the self-service path, where the task must be the caller's.
   * Skipping needs a note, so the history says why a step was not done.
   */
  async close(taskId: string, outcome: "DONE" | "SKIPPED", actor: ActionNote, onlyAssignee?: string) {
    const note = actor.note?.trim() || null;
    if (outcome === "SKIPPED" && !note) throw new ChecklistError(400, "CHECKLIST_NOTE_REQUIRED", "Tulis alasan tugas ini dilewati.");
    return inTransaction(this.pool, async (client) => {
      const task = await this.lockTask(client, taskId);
      if (onlyAssignee !== undefined && task.assigneeEmployeeId !== onlyAssignee) {
        throw new ChecklistError(404, "CHECKLIST_TASK_NOT_FOUND", "Tugas checklist tidak ditemukan.");
      }
      if (task.runStatus !== "OPEN" || task.status !== "OPEN") {
        throw new ChecklistError(409, "CHECKLIST_TASK_NOT_OPEN", "Tugas ini sudah tidak terbuka. Muat ulang halaman.");
      }
      await client.query(
        `UPDATE checklist_run_tasks
            SET status = $2, completed_at = now(), completed_by_account_id = $3, completed_by_system = NULL, note = $4, updated_at = now()
          WHERE id = $1`,
        [taskId, outcome, actor.accountId, note],
      );
      await recordEvent(client, {
        runId: task.runId, taskId, type: outcome === "DONE" ? "TASK_DONE" : "TASK_SKIPPED", actorAccountId: actor.accountId,
        details: note ? { note } : {},
      });
      await this.settleRun(client, task.runId, { accountId: actor.accountId });
      return { id: taskId, status: outcome };
    });
  }

  /**
   * HC reopens a task closed by mistake. A task the automation can close (Aset SQ) becomes manual
   * from then on: HC reopened it because the automation's answer was not enough, so the next check
   * must not close it again.
   */
  async reopen(taskId: string, actor: ActionNote) {
    const note = actor.note?.trim() || null;
    return inTransaction(this.pool, async (client) => {
      const task = await this.lockTask(client, taskId);
      if (task.runStatus === "CANCELLED" || (task.status !== "DONE" && task.status !== "SKIPPED")) {
        throw new ChecklistError(409, "CHECKLIST_TASK_NOT_CLOSED", "Hanya tugas yang sudah selesai atau dilewati yang bisa dibuka kembali.");
      }
      await client.query(
        `UPDATE checklist_run_tasks
            SET status = 'OPEN', completed_at = NULL, completed_by_account_id = NULL, completed_by_system = NULL,
                note = $2, automation_state = CASE WHEN automation IS NULL THEN NULL ELSE 'MANUAL' END, updated_at = now()
          WHERE id = $1`,
        [taskId, note],
      );
      await recordEvent(client, {
        runId: task.runId, taskId, type: "TASK_REOPENED", actorAccountId: actor.accountId,
        details: { ...(note ? { note } : {}), ...(task.automation ? { automation: "MANUAL" } : {}) },
      });
      await this.settleRun(client, task.runId, { accountId: actor.accountId });
      return { id: taskId, status: "OPEN" };
    });
  }

  /** HC hands an open task to another active employee (for example when the fallback chose HC). */
  async reassign(taskId: string, employeeId: string, actor: ActionNote) {
    return inTransaction(this.pool, async (client) => {
      const task = await this.lockTask(client, taskId);
      if (task.runStatus !== "OPEN" || task.status !== "OPEN") {
        throw new ChecklistError(409, "CHECKLIST_TASK_NOT_OPEN", "Tugas ini sudah tidak terbuka. Muat ulang halaman.");
      }
      const target = (await client.query<{ name: string }>(
        "SELECT full_name AS name FROM employees WHERE id = $1 AND status = 'active' AND removed_at IS NULL", [employeeId],
      )).rows[0];
      if (!target) throw new ChecklistError(400, "CHECKLIST_ASSIGNEE_INVALID", "Pilih pegawai aktif.");
      if (task.assigneeEmployeeId === employeeId) return { id: taskId, assigneeEmployeeId: employeeId };
      await client.query(
        "UPDATE checklist_run_tasks SET assignee_employee_id = $2, fallback_reason = NULL, updated_at = now() WHERE id = $1",
        [taskId, employeeId],
      );
      await recordEvent(client, {
        runId: task.runId, taskId, type: "TASK_REASSIGNED", actorAccountId: actor.accountId,
        details: { from: task.assigneeEmployeeId, to: employeeId, ...(actor.note?.trim() ? { note: actor.note.trim() } : {}) },
      });
      await notifyEmployee(client, employeeId, {
        eventKey: `checklist.task.${taskId}.assigned.${randomUUID()}`,
        category: "system",
        title: "Tugas checklist untuk Anda",
        body: "Petugas HC menyerahkan satu tugas checklist kepada Anda.",
        href: SELF_HREF,
        actorAccountId: actor.accountId,
      });
      return { id: taskId, assigneeEmployeeId: employeeId };
    });
  }

  // ── Aset SQ (§5) ──────────────────────────────────────────────

  /**
   * Open ASET_SQ_CLEARANCE tasks due by `today` (WIB) and not checked in the last six hours. Not
   * before the due date: a clear answer a week before someone leaves says nothing about what they
   * are handed in that week. Not once HC made the task manual.
   */
  async clearanceCandidates(today: string, limit = 10): Promise<Array<{ taskId: string; employeeId: string }>> {
    const result = await this.pool.query<{ taskId: string; employeeId: string }>(
      `SELECT task.id AS "taskId", run.subject_employee_id AS "employeeId"
         FROM checklist_run_tasks task JOIN checklist_runs run ON run.id = task.run_id
        WHERE task.status = 'OPEN' AND run.status = 'OPEN' AND task.automation = 'ASET_SQ_CLEARANCE'
          AND task.automation_state IS DISTINCT FROM 'MANUAL'
          AND task.due_on <= $2::date
          AND (task.automation_checked_at IS NULL OR task.automation_checked_at < now() - interval '6 hours')
        ORDER BY task.automation_checked_at ASC NULLS FIRST, task.id
        LIMIT $1`,
      [limit, today],
    );
    return result.rows;
  }

  async recordClearance(taskId: string, outcome: "CLEAR" | "OUTSTANDING" | "UNAVAILABLE", outstanding = 0) {
    return inTransaction(this.pool, async (client) => {
      const task = await this.lockTask(client, taskId);
      if (task.runStatus !== "OPEN" || task.status !== "OPEN" || task.automationState === "MANUAL") return false;
      if (outcome !== "CLEAR") {
        await client.query(
          "UPDATE checklist_run_tasks SET automation_checked_at = now(), automation_state = $2, updated_at = now() WHERE id = $1",
          [taskId, outcome],
        );
        return false;
      }
      await client.query(
        `UPDATE checklist_run_tasks
            SET status = 'DONE', completed_at = now(), completed_by_account_id = NULL, completed_by_system = 'ASET_SQ_CLEARANCE',
                automation_checked_at = now(), automation_state = NULL, updated_at = now()
          WHERE id = $1`,
        [taskId],
      );
      await recordEvent(client, { runId: task.runId, taskId, type: "TASK_DONE", actorSystem: "ASET_SQ_CLEARANCE", details: { outstanding } });
      await this.settleRun(client, task.runId, { system: "ASET_SQ_CLEARANCE" });
      return true;
    });
  }

  // ── reminders (§7, A-06) ──────────────────────────────────────

  /**
   * Makes the reminders due now: an in-app notification for an account holder, and one queued
   * WhatsApp row per reminder for everyone (the hand-over skips people without a number). Open
   * due tasks are read in pages of `pageSize`, so none is starved behind the first page.
   */
  async enqueueReminders(now: Date, pageSize = 200): Promise<number> {
    const clock = jakartaClock(now);
    if (!insideSendWindow(now) || clock.hour < REMINDER_HOUR) return 0;
    const expiresAt = endOfSendWindow(now).toISOString();
    return inTransaction(this.pool, async (client) => {
      let made = 0;
      let after: { dueOn: string; id: string } | null = null;
      for (;;) {
        const page: { rows: DueTask[] } = await client.query<DueTask>(
          `SELECT task.id, run.id AS "runId", task.title, to_char(task.due_on, 'YYYY-MM-DD') AS "dueOn",
                  task.assignee_employee_id AS "assigneeId", assignee.full_name AS "assigneeName",
                  COALESCE(assignee.status = 'active' AND assignee.removed_at IS NULL, false) AS "assigneeActive",
                  run.owner_employee_id AS "ownerEmployeeId", run.owner_account_id AS "ownerAccountId",
                  COALESCE(owner.status = 'active' AND owner.removed_at IS NULL, false) AS "ownerActive",
                  template.name AS "checklistName", subject.full_name AS "subjectName"
             FROM checklist_run_tasks task
             JOIN checklist_runs run ON run.id = task.run_id
             JOIN checklist_templates template ON template.id = run.template_id
             JOIN employees subject ON subject.id = run.subject_employee_id
             LEFT JOIN employees assignee ON assignee.id = task.assignee_employee_id
             LEFT JOIN employees owner ON owner.id = run.owner_employee_id
            WHERE task.status = 'OPEN' AND run.status = 'OPEN' AND task.due_on <= $1::date
              AND ($3::date IS NULL OR (task.due_on, task.id) > ($3::date, $4::uuid))
            ORDER BY task.due_on, task.id
            LIMIT $2`,
          [clock.date, pageSize, after?.dueOn ?? null, after?.id ?? null],
        );
        for (const task of page.rows) {
          for (const reminder of remindersDue(task.dueOn, clock.date)) {
            const owner = reminder.event === "OWNER_OVERDUE";
            const recipient = owner ? task.ownerEmployeeId : task.assigneeId;
            // The owner hears once, unless the owner is the assignee and already hears it. Nobody
            // who has left hears anything (a leaving employee's own tasks stop at the exit).
            if (!recipient || (owner && recipient === task.assigneeId)) continue;
            if (!(owner ? task.ownerActive : task.assigneeActive)) continue;
            const key = `checklist:${task.id}:${recipient}:${reminder.event}:${reminder.periodKey}`;
            const inserted = await client.query(
              `INSERT INTO checklist_reminders (id, run_task_id, employee_id, event, period_key, idempotency_key, expires_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7)
               ON CONFLICT DO NOTHING RETURNING id`,
              [randomUUID(), task.id, recipient, reminder.event, reminder.periodKey, key, expiresAt],
            );
            if (inserted.rowCount === 0) continue;
            made += 1;
            await this.notifyInApp(client, reminder.event, task, recipient, key);
          }
        }
        const last = page.rows.at(-1);
        if (!last || page.rows.length < pageSize) return made;
        after = { dueOn: last.dueOn, id: last.id };
      }
    });
  }

  private async notifyInApp(
    client: PoolClient,
    event: ReminderEvent,
    task: { runId: string; title: string; dueOn: string; assigneeName: string | null; ownerAccountId: string | null; checklistName: string; subjectName: string },
    recipient: string,
    key: string,
  ) {
    const input = {
      eventKey: key,
      category: "system" as const,
      title: reminderTitle(event),
      body: reminderBody(event, { ...task }),
    };
    if (event === "OWNER_OVERDUE" && task.ownerAccountId) {
      await notifyAccount(client, { ...input, recipientAccountId: task.ownerAccountId, href: runHref(task.runId) });
      return;
    }
    await notifyEmployee(client, recipient, { ...input, href: SELF_HREF });
  }
}
