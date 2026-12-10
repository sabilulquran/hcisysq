// EMP-014 §8: HTTP surface of the employment checklists.
// HC reads with employment.read and acts with employment.manage (the EMP-005 permissions: a
// checklist is part of recording an employment action, so no new permission key exists).
// An employee sees and closes only the tasks assigned to their own employee record.

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";

import type { ApiConfig } from "../../config/env.js";
import { pageOffset, pageQuerySchema, pagination } from "../../lib/pagination.js";
import { AUTH_COOKIE_NAME, AuthService, readCookie, type AuthPrincipal } from "../auth/service.js";
import { ASSIGNMENT_LABEL, CHECKLIST_PURPOSES, FALLBACK_LABEL, PURPOSE_LABEL, type ChecklistPurpose } from "./domain.js";
import type { AssignmentKind, FallbackReason } from "./engine.js";
import { ChecklistError, ChecklistService } from "./service.js";

function send(reply: FastifyReply, status: number, body: unknown) {
  reply.header("Cache-Control", "no-store");
  return reply.status(status).send(body);
}

const idParams = z.object({ id: z.string().uuid() });
const listQuery = pageQuerySchema.extend({
  status: z.enum(["OPEN", "COMPLETED", "CANCELLED", "ALL"]).default("OPEN"),
  purpose: z.enum(CHECKLIST_PURPOSES).optional(),
});
const noteBody = z.object({ note: z.string().trim().max(1000).optional() }).strict();
const assignBody = z.object({ employeeId: z.string().uuid(), note: z.string().trim().max(1000).optional() }).strict();
const closeBody = z.object({ outcome: z.enum(["DONE", "SKIPPED"]).default("DONE"), note: z.string().trim().max(1000).optional() }).strict();

interface TaskRow {
  id: string; sequence: number; title: string; description: string; estimatedMinutes: number | null; linkUrl: string | null;
  automation: string | null; automationState: string | null; kind: AssignmentKind | null; fallback: FallbackReason | null;
  assigneeId: string | null; assigneeName: string | null; dueOn: string | null; status: string; completedAt: Date | null;
  completedByName: string | null; completedBySystem: string | null; note: string | null;
}

/** One task as both screens show it. `penugasan` says why this person has it. */
function taskView(row: TaskRow) {
  return {
    id: row.id,
    sequence: row.sequence,
    title: row.title,
    description: row.description,
    estimatedMinutes: row.estimatedMinutes,
    linkUrl: row.linkUrl,
    automation: row.automation,
    automationState: row.automationState,
    assignment: {
      kind: row.kind ?? "OWNER",
      label: ASSIGNMENT_LABEL[row.kind ?? "OWNER"],
      fallbackReason: row.fallback,
      fallbackLabel: row.fallback ? FALLBACK_LABEL[row.fallback] : null,
    },
    assignee: row.assigneeId ? { id: row.assigneeId, name: row.assigneeName ?? "" } : null,
    dueOn: row.dueOn,
    status: row.status,
    completedAt: row.completedAt?.toISOString() ?? null,
    completedBy: row.completedBySystem === "ASET_SQ_CLEARANCE" ? "Aset SQ" : row.completedByName,
    note: row.note,
  };
}

const TASK_COLUMNS = `
  task.id, task.sequence, task.title, task.description, task.estimated_minutes AS "estimatedMinutes", task.link_url AS "linkUrl",
  task.automation, task.automation_state AS "automationState", task.assignment_kind AS kind, task.fallback_reason AS fallback,
  task.assignee_employee_id AS "assigneeId", assignee.full_name AS "assigneeName", to_char(task.due_on, 'YYYY-MM-DD') AS "dueOn",
  task.status, task.completed_at AS "completedAt", completer.full_name AS "completedByName",
  task.completed_by_system AS "completedBySystem", task.note`;

const TASK_JOINS = `
  LEFT JOIN employees assignee ON assignee.id = task.assignee_employee_id
  LEFT JOIN accounts completer_account ON completer_account.id = task.completed_by_account_id
  LEFT JOIN employees completer ON completer.id = completer_account.employee_id`;

export async function registerChecklistRoutes(
  app: FastifyInstance,
  pool: Pool,
  config: ApiConfig,
  dependencies: { auth?: Pick<AuthService, "getSession" | "getAuthorizationContext"> } = {},
) {
  if (!config.AUTH_ENCRYPTION_KEY) throw new Error("AUTH_ENCRYPTION_KEY is required for checklist routes");
  const auth = dependencies.auth ?? new AuthService(
    pool, config.AUTH_ENCRYPTION_KEY, config.AUTH_SESSION_TTL_HOURS, config.NODE_ENV === "production",
  );
  const service = new ChecklistService(pool);

  async function authenticate(request: FastifyRequest, reply: FastifyReply): Promise<AuthPrincipal | null> {
    const session = await auth.getSession(readCookie(request.headers.cookie, AUTH_COOKIE_NAME));
    if (!session) {
      await send(reply, 401, { code: "UNAUTHENTICATED", message: "Sesi tidak ditemukan atau sudah berakhir." });
      return null;
    }
    return session.principal;
  }

  async function requirePermission(request: FastifyRequest, reply: FastifyReply, permission: "employment.read" | "employment.manage") {
    const principal = await authenticate(request, reply);
    if (!principal) return null;
    const context = await auth.getAuthorizationContext(principal);
    if (!context.organizationPermissions.includes(permission)) {
      await send(reply, 403, { code: "EMPLOYMENT_FORBIDDEN", message: "Anda tidak memiliki akses untuk tindakan ini." });
      return null;
    }
    return principal;
  }

  /** The caller's own employee record; the employee always comes from the session. */
  async function requireEmployee(request: FastifyRequest, reply: FastifyReply) {
    const principal = await authenticate(request, reply);
    if (!principal) return null;
    if (principal.principalType !== "EMPLOYEE") {
      await send(reply, 403, { code: "FORBIDDEN", message: "Tugas checklist hanya tersedia untuk pegawai." });
      return null;
    }
    const linked = await pool.query<{ employeeId: string }>(
      `SELECT account.employee_id AS "employeeId"
         FROM accounts account JOIN employees employee ON employee.id = account.employee_id
        WHERE account.id = $1 AND account.principal_type = 'EMPLOYEE' AND account.status = 'active' AND employee.removed_at IS NULL
        LIMIT 1`,
      [principal.id],
    );
    const employeeId = linked.rows[0]?.employeeId;
    if (!employeeId) {
      await send(reply, 404, { code: "EMPLOYEE_NOT_LINKED", message: "Akun ini tidak tertaut ke data pegawai." });
      return null;
    }
    return { principal, employeeId };
  }

  async function handle(reply: FastifyReply, work: () => Promise<unknown>, status = 200) {
    try {
      return send(reply, status, await work());
    } catch (error) {
      if (error instanceof ChecklistError) return send(reply, error.statusCode, { code: error.code, message: error.message });
      throw error;
    }
  }

  const invalid = (reply: FastifyReply, message = "Permintaan tidak valid.") => send(reply, 400, { code: "INVALID_REQUEST", message });

  // ── HC ────────────────────────────────────────────────────────

  /** §8.1: checklists, open ones first by default, ENG-LIST-001 pages. */
  app.get("/admin/checklists", async (request, reply) => {
    if (!(await requirePermission(request, reply, "employment.read"))) return;
    const query = listQuery.safeParse(request.query);
    if (!query.success) return invalid(reply);
    const result = await pool.query<{
      id: string; templateName: string; purpose: ChecklistPurpose; subjectId: string; subjectName: string; employeeNumber: string;
      anchorDate: string; status: string; createdAt: Date; ownerName: string | null; total: number; open: number; overdue: number;
      unassigned: number; fullCount: number;
    }>(
      `SELECT run.id, template.name AS "templateName", template.purpose, subject.id AS "subjectId", subject.full_name AS "subjectName",
              subject.employee_number AS "employeeNumber", to_char(run.anchor_date, 'YYYY-MM-DD') AS "anchorDate", run.status,
              run.created_at AS "createdAt", owner.full_name AS "ownerName",
              counts.total, counts.open, counts.overdue, counts.unassigned,
              count(*) OVER ()::int AS "fullCount"
         FROM checklist_runs run
         JOIN checklist_templates template ON template.id = run.template_id
         JOIN employees subject ON subject.id = run.subject_employee_id
         LEFT JOIN employees owner ON owner.id = run.owner_employee_id
         CROSS JOIN LATERAL (
           SELECT count(*)::int AS total,
                  count(*) FILTER (WHERE task.status = 'OPEN')::int AS open,
                  count(*) FILTER (WHERE task.status = 'OPEN' AND task.due_on < (now() AT TIME ZONE 'Asia/Jakarta')::date)::int AS overdue,
                  count(*) FILTER (WHERE task.status = 'OPEN' AND task.assignee_employee_id IS NULL)::int AS unassigned
             FROM checklist_run_tasks task WHERE task.run_id = run.id
         ) counts
        WHERE ($1::text = 'ALL' OR run.status = $1::text)
          AND ($2::text IS NULL OR template.purpose = $2::text)
        ORDER BY run.status = 'OPEN' DESC, run.anchor_date ASC, run.created_at DESC, run.id
        LIMIT $3 OFFSET $4`,
      [query.data.status, query.data.purpose ?? null, query.data.pageSize, pageOffset(query.data)],
    );
    return send(reply, 200, {
      items: result.rows.map((row) => ({
        id: row.id,
        templateName: row.templateName,
        purpose: row.purpose,
        purposeLabel: PURPOSE_LABEL[row.purpose],
        subject: { id: row.subjectId, name: row.subjectName, employeeNumber: row.employeeNumber },
        anchorDate: row.anchorDate,
        status: row.status,
        createdAt: row.createdAt.toISOString(),
        ownerName: row.ownerName,
        counts: { total: row.total, open: row.open, overdue: row.overdue, unassigned: row.unassigned },
      })),
      pagination: pagination(query.data, result.rows[0]?.fullCount ?? 0),
    });
  });

  /** §8.1: one checklist with its tasks and history. */
  app.get("/admin/checklists/:id", async (request, reply) => {
    if (!(await requirePermission(request, reply, "employment.read"))) return;
    const params = idParams.safeParse(request.params);
    if (!params.success) return invalid(reply);
    const run = (await pool.query<{
      id: string; templateName: string; purpose: ChecklistPurpose; subjectId: string; subjectName: string; employeeNumber: string;
      anchorDate: string; status: string; actionType: string; createdAt: Date; completedAt: Date | null; cancelledAt: Date | null;
      ownerName: string | null;
    }>(
      `SELECT run.id, template.name AS "templateName", template.purpose, subject.id AS "subjectId", subject.full_name AS "subjectName",
              subject.employee_number AS "employeeNumber", to_char(run.anchor_date, 'YYYY-MM-DD') AS "anchorDate", run.status,
              action.action_type AS "actionType", run.created_at AS "createdAt", run.completed_at AS "completedAt",
              run.cancelled_at AS "cancelledAt", owner.full_name AS "ownerName"
         FROM checklist_runs run
         JOIN checklist_templates template ON template.id = run.template_id
         JOIN employees subject ON subject.id = run.subject_employee_id
         JOIN employment_actions action ON action.id = run.employment_action_id
         LEFT JOIN employees owner ON owner.id = run.owner_employee_id
        WHERE run.id = $1`,
      [params.data.id],
    )).rows[0];
    if (!run) return send(reply, 404, { code: "CHECKLIST_NOT_FOUND", message: "Checklist tidak ditemukan." });
    const [tasks, events] = await Promise.all([
      pool.query<TaskRow>(`SELECT ${TASK_COLUMNS} FROM checklist_run_tasks task ${TASK_JOINS} WHERE task.run_id = $1 ORDER BY task.sequence`, [run.id]),
      pool.query<{ type: string; taskTitle: string | null; actorName: string | null; actorSystem: string | null; details: Record<string, unknown>; occurredAt: Date }>(
        `SELECT event.event_type AS type, task.title AS "taskTitle", actor.full_name AS "actorName", event.actor_system AS "actorSystem",
                event.details, event.occurred_at AS "occurredAt"
           FROM checklist_task_events event
           LEFT JOIN checklist_run_tasks task ON task.id = event.run_task_id
           LEFT JOIN accounts actor_account ON actor_account.id = event.actor_account_id
           LEFT JOIN employees actor ON actor.id = actor_account.employee_id
          WHERE event.run_id = $1
          ORDER BY event.occurred_at DESC, event.id DESC
          LIMIT 100`,
        [run.id],
      ),
    ]);
    return send(reply, 200, {
      id: run.id,
      templateName: run.templateName,
      purpose: run.purpose,
      purposeLabel: PURPOSE_LABEL[run.purpose],
      actionType: run.actionType,
      subject: { id: run.subjectId, name: run.subjectName, employeeNumber: run.employeeNumber },
      anchorDate: run.anchorDate,
      status: run.status,
      ownerName: run.ownerName,
      createdAt: run.createdAt.toISOString(),
      completedAt: run.completedAt?.toISOString() ?? null,
      cancelledAt: run.cancelledAt?.toISOString() ?? null,
      tasks: tasks.rows.map(taskView),
      events: events.rows.map((event) => ({
        type: event.type,
        taskTitle: event.taskTitle,
        actor: event.actorSystem === "ASET_SQ_CLEARANCE" ? "Aset SQ" : event.actorSystem ? "HCIS" : event.actorName ?? "Petugas HC",
        note: typeof event.details.note === "string" ? event.details.note : null,
        occurredAt: event.occurredAt.toISOString(),
      })),
    });
  });

  /** §8.1: the templates as seeded (read-only in this release; EMP-014 §9). */
  app.get("/admin/checklists/templates", async (request, reply) => {
    if (!(await requirePermission(request, reply, "employment.read"))) return;
    const result = await pool.query<{
      id: string; code: string; name: string; purpose: ChecklistPurpose; triggers: string[]; staffType: string | null; active: boolean;
      sequence: number; title: string; kind: AssignmentKind | null; offsetDays: number | null; automation: string | null;
    }>(
      `SELECT template.id, template.code, template.name, template.purpose, template.trigger_action_types AS triggers,
              template.staff_type AS "staffType", template.active, task.sequence, library.title, task.assignment_kind AS kind,
              task.offset_days AS "offsetDays", library.automation
         FROM checklist_templates template
         JOIN checklist_template_tasks task ON task.template_id = template.id
         JOIN checklist_library_tasks library ON library.id = task.library_task_id
        ORDER BY template.purpose, template.code, task.sequence`,
    );
    const templates = new Map<string, Record<string, unknown> & { tasks: unknown[] }>();
    for (const row of result.rows) {
      const entry = templates.get(row.id) ?? {
        id: row.id, code: row.code, name: row.name, purpose: row.purpose, purposeLabel: PURPOSE_LABEL[row.purpose],
        triggers: row.triggers, staffType: row.staffType, active: row.active, tasks: [],
      };
      entry.tasks.push({ sequence: row.sequence, title: row.title, assignmentLabel: ASSIGNMENT_LABEL[row.kind ?? "OWNER"], offsetDays: row.offsetDays, automation: row.automation });
      templates.set(row.id, entry);
    }
    return send(reply, 200, { items: [...templates.values()] });
  });

  app.post("/admin/checklists/tasks/:id/close", async (request, reply) => {
    const principal = await requirePermission(request, reply, "employment.manage");
    if (!principal) return;
    const params = idParams.safeParse(request.params);
    const body = closeBody.safeParse(request.body ?? {});
    if (!params.success || !body.success) return invalid(reply);
    return handle(reply, () => service.close(params.data.id, body.data.outcome, { accountId: principal.id, note: body.data.note }));
  });

  app.post("/admin/checklists/tasks/:id/reopen", async (request, reply) => {
    const principal = await requirePermission(request, reply, "employment.manage");
    if (!principal) return;
    const params = idParams.safeParse(request.params);
    const body = noteBody.safeParse(request.body ?? {});
    if (!params.success || !body.success) return invalid(reply);
    return handle(reply, () => service.reopen(params.data.id, { accountId: principal.id, note: body.data.note }));
  });

  app.post("/admin/checklists/tasks/:id/assign", async (request, reply) => {
    const principal = await requirePermission(request, reply, "employment.manage");
    if (!principal) return;
    const params = idParams.safeParse(request.params);
    const body = assignBody.safeParse(request.body ?? {});
    if (!params.success || !body.success) return invalid(reply);
    return handle(reply, () => service.reassign(params.data.id, body.data.employeeId, { accountId: principal.id, note: body.data.note }));
  });

  // ── the employee ──────────────────────────────────────────────

  /** §8.2: my open tasks first, then the last 20 I closed. */
  app.get("/me/checklist-tasks", async (request, reply) => {
    const me = await requireEmployee(request, reply);
    if (!me) return;
    const result = await pool.query<TaskRow & { checklistName: string; subjectName: string; runId: string }>(
      `SELECT ${TASK_COLUMNS}, template.name AS "checklistName", subject.full_name AS "subjectName", run.id AS "runId"
         FROM checklist_run_tasks task
         JOIN checklist_runs run ON run.id = task.run_id
         JOIN checklist_templates template ON template.id = run.template_id
         JOIN employees subject ON subject.id = run.subject_employee_id
         ${TASK_JOINS}
        WHERE task.assignee_employee_id = $1
          AND ((task.status = 'OPEN' AND run.status = 'OPEN')
               OR (task.status IN ('DONE', 'SKIPPED') AND task.completed_at > now() - interval '30 days'))
        ORDER BY task.status = 'OPEN' DESC, task.due_on ASC NULLS LAST, task.completed_at DESC NULLS LAST, task.id
        LIMIT 100`,
      [me.employeeId],
    );
    return send(reply, 200, {
      items: result.rows.map((row) => {
        const view = taskView(row);
        // HC's notes and why a task fell to the owner stay on the HC screen: a skip note on a
        // manager's exit task can say more than the assignee should read.
        return {
          ...view,
          note: null,
          assignment: { ...view.assignment, fallbackReason: null, fallbackLabel: null },
          checklist: { id: row.runId, name: row.checklistName, subjectName: row.subjectName },
        };
      }),
    });
  });

  app.post("/me/checklist-tasks/:id/done", async (request, reply) => {
    const me = await requireEmployee(request, reply);
    if (!me) return;
    const params = idParams.safeParse(request.params);
    const body = noteBody.safeParse(request.body ?? {});
    if (!params.success || !body.success) return invalid(reply);
    return handle(reply, () => service.close(params.data.id, "DONE", { accountId: me.principal.id, note: body.data.note }, me.employeeId));
  });
}
