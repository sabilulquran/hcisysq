// EMP-014 acceptance against a real schema (SQ Hub ADR-0016). Synthetic employees only; every
// test runs inside one rolled-back transaction, and the routes' own transactions become savepoints.

import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { ApiConfig } from "../src/config/env.js";
import type { AuthPrincipal } from "../src/modules/auth/service.js";
import { registerChecklistRoutes } from "../src/modules/checklists/routes.js";
import { ChecklistRunner } from "../src/modules/checklists/runner.js";
import { ChecklistService } from "../src/modules/checklists/service.js";
import type { WhatsAppSender } from "../src/modules/notifications/whatsapp.js";

const databaseUrl = process.env.DATABASE_URL;
const allowed = (() => {
  if (!databaseUrl || process.env.NODE_ENV !== "test") return false;
  const url = new URL(databaseUrl);
  return ["127.0.0.1", "localhost"].includes(url.hostname) && url.pathname === "/hcis_pr";
})();

function savepointPool(client: PoolClient): Pool {
  let depth = 0;
  const run = async (text: string, values?: unknown[]) => {
    const statement = String(text).trim().toUpperCase();
    if (statement.startsWith("BEGIN")) return client.query(`SAVEPOINT test_sp_${++depth}`);
    if (statement.startsWith("COMMIT")) {
      const name = `test_sp_${depth}`;
      depth -= 1;
      return client.query(`RELEASE SAVEPOINT ${name}`);
    }
    if (statement.startsWith("ROLLBACK")) {
      const name = `test_sp_${depth}`;
      depth -= 1;
      await client.query(`ROLLBACK TO SAVEPOINT ${name}`);
      return client.query(`RELEASE SAVEPOINT ${name}`);
    }
    return client.query(text, values);
  };
  const handle = { query: run, release: () => {} };
  return { query: run, connect: async () => handle } as unknown as Pool;
}

function jakartaDate(offsetDays: number): string {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const base = new Date(`${today}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + offsetDays);
  return base.toISOString().slice(0, 10);
}

const config = { NODE_ENV: "test", AUTH_ENCRYPTION_KEY: "11".repeat(32), AUTH_SESSION_TTL_HOURS: 8 } as ApiConfig;
type Who = "hc" | "baru" | "atasan" | "keluar" | "lain";
type Person = { employeeId: string; accountId: string; name: string };

describe.skipIf(!allowed)("EMP-014 employment checklists (PostgreSQL)", () => {
  let pool: Pool;
  let client: PoolClient;
  let db: Pool;
  let app: ReturnType<typeof Fastify>;
  let principal: AuthPrincipal;
  let permissions: string[];
  let people: Record<Who, Person>;
  let service: ChecklistService;
  const today = jakartaDate(0);

  async function seed() {
    const tag = randomUUID().slice(0, 6);
    const unitId = randomUUID();
    await client.query("INSERT INTO organizational_units(id, normalized_name, name) VALUES ($1,$2,'Unit Checklist Sintetis')", [unitId, `unit-chk-${unitId}`]);
    people = {} as Record<Who, Person>;
    const phones: Record<Who, string | null> = { hc: "081200000101", baru: "081200000102", atasan: null, keluar: "081200000104", lain: "081200000105" };
    for (const who of ["hc", "baru", "atasan", "keluar", "lain"] as const) {
      const employeeId = randomUUID();
      const accountId = randomUUID();
      const name = `Chk ${tag} ${who}`;
      await client.query(
        `INSERT INTO employees(id, employee_number, full_name, status, started_on, organizational_unit_id, phone)
         VALUES ($1,$2,$3,'active','2020-01-06',$4,$5)`,
        [employeeId, `CHK-${employeeId.slice(0, 8)}`, name, unitId, phones[who]],
      );
      await client.query(
        "INSERT INTO accounts(id, employee_id, email, principal_type, status) VALUES ($1,$2,$3,'EMPLOYEE','active')",
        [accountId, employeeId, `chk-${accountId}@example.invalid`],
      );
      people[who] = { employeeId, accountId, name };
    }
    // Structure in force today: the head seat leads the school; the staff seat reports to it.
    const changeSet = randomUUID();
    const node = randomUUID();
    const head = randomUUID();
    const staff = randomUUID();
    const tu = randomUUID();
    await client.query(
      `INSERT INTO organization_change_sets (id, name, effective_on, status, created_by_account_id, validated_at, published_at)
       VALUES ($1, 'Struktur checklist', $3::date, 'PUBLISHED', $2, now(), now() + interval '1 day')`,
      [changeSet, people.hc.accountId, today],
    );
    await client.query(
      `INSERT INTO organization_nodes (id, change_set_id, stable_key, name, node_type, parent_node_key, effective_from)
       VALUES ($1, $2, $3, 'Sekolah Checklist', 'UNIT', NULL, '2020-01-01')`,
      [randomUUID(), changeSet, node],
    );
    await client.query(
      `INSERT INTO organization_positions (id, change_set_id, stable_key, node_key, title, parent_position_key, effective_from)
       VALUES ($1, $2, $3, $4, 'Kepala Sekolah', NULL, '2020-01-01'), ($5, $2, $6, $4, 'Guru', $3, '2020-01-01'),
              ($7, $2, $8, $4, 'Staf Tata Usaha', $3, '2020-01-01')`,
      [randomUUID(), changeSet, head, node, randomUUID(), staff, randomUUID(), tu],
    );
    await client.query(
      `INSERT INTO organization_incumbencies (id, change_set_id, position_key, employee_id, kind, effective_from)
       VALUES ($1, $2, $3, $4, 'PRIMARY', '2020-01-01'), ($5, $2, $6, $7, 'PRIMARY', '2020-01-01'), ($8, $2, $10, $9, 'PRIMARY', '2020-01-01')`,
      [randomUUID(), changeSet, head, people.atasan.employeeId, randomUUID(), staff, people.baru.employeeId, randomUUID(), people.keluar.employeeId, tu],
    );
    await client.query(
      `INSERT INTO organization_authority_bindings (id, change_set_id, subject_kind, subject_key, binding_type, target_position_key, effective_from)
       VALUES ($1, $2, 'NODE', $3, 'LEADER', $4, '2020-01-01')`,
      [randomUUID(), changeSet, node, head],
    );
    await setRollout("AUTHORITATIVE");
  }

  async function setRollout(mode: "OFF" | "AUTHORITATIVE") {
    await client.query(
      `INSERT INTO employment_rollout_settings (id, mode, reason) VALUES (1, $1, 'uji EMP-014')
       ON CONFLICT (id) DO UPDATE SET mode = EXCLUDED.mode`,
      [mode],
    );
  }

  /** An employment and one recorded action on it, as EMP-005 writes them. */
  async function record(who: Who, actionType: "HIRE" | "TERMINATION" | "TRANSFER", effectiveOn: string, staffType: "PENDIDIK" | null = "PENDIDIK") {
    const employmentId = randomUUID();
    const baseline = randomUUID();
    await client.query(
      `INSERT INTO employments(id, employee_id, staff_type, started_on, start_basis, service_start_on, source, opened_by_action_id)
       VALUES ($1, $2, $3, '2020-01-06', 'RECORDED', '2020-01-06', 'BASELINE_FROM_MASTER', $4)`,
      [employmentId, people[who].employeeId, staffType, baseline],
    );
    await client.query(
      "INSERT INTO employment_actions(id, employee_id, employment_id, action_type, recorded_at) VALUES ($1, $2, $3, 'BASELINE', now())",
      [baseline, people[who].employeeId, employmentId],
    );
    const actionId = randomUUID();
    await client.query(
      `INSERT INTO employment_actions(id, employee_id, employment_id, action_type, effective_on, reason_code, recorded_by_account_id)
       VALUES ($1, $2, $3, $4, $5::date, $6, $7)`,
      [actionId, people[who].employeeId, employmentId, actionType, effectiveOn, actionType === "TERMINATION" ? "RESIGN" : null, people.hc.accountId],
    );
    return { actionId, employmentId };
  }

  async function startAll() {
    const started: string[] = [];
    for (const pending of await service.pendingStarts()) {
      const runId = await service.start(pending.actionId, pending.templateId);
      if (runId) started.push(runId);
    }
    return started;
  }

  async function tasks(runId: string) {
    return (await client.query<{
      id: string; kind: string | null; assignee: string | null; fallback: string | null; dueOn: string | null; status: string;
      automation: string | null; automationState: string | null; completedBySystem: string | null;
    }>(
      `SELECT id, assignment_kind AS kind, assignee_employee_id AS assignee, fallback_reason AS fallback,
              to_char(due_on, 'YYYY-MM-DD') AS "dueOn", status, automation, automation_state AS "automationState",
              completed_by_system AS "completedBySystem"
         FROM checklist_run_tasks WHERE run_id = $1 ORDER BY sequence`,
      [runId],
    )).rows;
  }

  async function templateOffsets(code: string) {
    return (await client.query<{ offset: number | null }>(
      `SELECT task.offset_days AS offset FROM checklist_template_tasks task JOIN checklist_templates template ON template.id = task.template_id
        WHERE template.code = $1 ORDER BY task.sequence`,
      [code],
    )).rows.map((row) => row.offset);
  }

  async function runOf(runId: string) {
    return (await client.query<{ status: string; template: string; anchor: string }>(
      `SELECT run.status, template.code AS template, to_char(run.anchor_date, 'YYYY-MM-DD') AS anchor
         FROM checklist_runs run JOIN checklist_templates template ON template.id = run.template_id WHERE run.id = $1`,
      [runId],
    )).rows[0]!;
  }

  function actAs(who: Who, perms: string[] = []) {
    principal = { id: people[who].accountId, email: `${who}@example.invalid`, principalType: "EMPLOYEE" } as AuthPrincipal;
    permissions = perms;
  }

  beforeAll(() => { pool = new Pool({ connectionString: databaseUrl!, max: 1 }); });
  afterAll(async () => { await pool?.end(); });

  beforeEach(async () => {
    client = await pool.connect();
    /**
     * Sesi sengaja dijalankan di UTC, bukan di zona mesin yang menjalankan uji ini.
     *
     * Berkas ini menyemai struktur organisasi yang mulai berlaku pada tanggal kerja Jakarta
     * hari ini. Kode yang memakai `current_date` membaca tanggal menurut zona sesi database,
     * sehingga di UTC struktur itu belum dianggap berlaku antara 00:00 dan 07:00 WIB: atasan
     * tidak ketemu dan setiap tugas SUBJECT_MANAGER jatuh ke pemilik checklist. Tanpa baris
     * ini, uji-uji di bawah hanya menangkapnya tujuh jam sehari — dan memang begitulah
     * caranya lolos sampai sekarang, lalu memerahkan CI setiap lewat tengah malam WIB.
     */
    await client.query("SET TIME ZONE 'UTC'");
    await client.query("BEGIN");
    await seed();
    db = savepointPool(client);
    service = new ChecklistService(db);
    actAs("hc", ["employment.read", "employment.manage"]);
    app = Fastify({ logger: false });
    await registerChecklistRoutes(app, db, config, {
      auth: {
        getSession: async () => ({ principal, expiresAt: "2099-01-01T00:00:00Z" }),
        getAuthorizationContext: async () => ({ organizationPermissions: permissions }),
      } as never,
    });
  });

  afterEach(async () => {
    try { await app?.close(); } finally {
      if (client) { await client.query("ROLLBACK"); client.release(); }
    }
  });

  it("§3, §4: a HIRE starts the teacher onboarding once, with every task resolved and dated from the start date", async () => {
    const start = jakartaDate(5);
    const { actionId } = await record("baru", "HIRE", start);
    const [runId, ...rest] = await startAll();
    expect(rest).toEqual([]);
    expect(await runOf(runId!)).toEqual({ status: "OPEN", template: "ONBOARDING_PENDIDIK", anchor: start });
    // Idempotent: nothing is pending any more, and a repeated start adds nothing.
    expect(await service.pendingStarts()).toEqual([]);
    const templateId = (await client.query<{ id: string }>("SELECT id FROM checklist_templates WHERE code = 'ONBOARDING_PENDIDIK'")).rows[0]!.id;
    expect(await service.start(actionId, templateId)).toBeNull();

    const list = await tasks(runId!);
    const offsets = await templateOffsets("ONBOARDING_PENDIDIK");
    expect(list).toHaveLength(offsets.length);
    const expected: Record<string, string> = { OWNER: people.hc.employeeId, SUBJECT: people.baru.employeeId, SUBJECT_MANAGER: people.atasan.employeeId };
    for (const [index, task] of list.entries()) {
      expect(task.assignee, `task ${index + 1}`).toBe(expected[task.kind ?? "OWNER"]);
      expect(task.fallback).toBeNull();
      const offset = offsets[index]!;
      const due = new Date(`${start}T00:00:00Z`);
      due.setUTCDate(due.getUTCDate() + offset);
      expect(task.dueOn).toBe(due.toISOString().slice(0, 10));
    }
    const titles = await client.query<{ recipient: string; title: string }>(
      "SELECT recipient_account_id AS recipient, title FROM in_app_notifications WHERE event_key = $1",
      [`checklist.run.${runId}.assigned`],
    );
    expect(titles.rows.map((row) => row.recipient).sort()).toEqual([people.hc.accountId, people.baru.accountId, people.atasan.accountId].sort());
    const events = await client.query<{ type: string }>("SELECT event_type AS type FROM checklist_task_events WHERE run_id = $1", [runId]);
    expect(events.rows.map((row) => row.type)).toEqual(["RUN_STARTED"]);
  });

  it("§3: nothing starts while the employment rollout is not AUTHORITATIVE; a HIRE without a staff type takes the staff onboarding (A-07)", async () => {
    await setRollout("OFF");
    await record("baru", "HIRE", jakartaDate(1), null);
    expect(await service.pendingStarts()).toEqual([]);
    await setRollout("AUTHORITATIVE");
    const [runId] = await startAll();
    expect((await runOf(runId!)).template).toBe("ONBOARDING_KEPENDIDIKAN");
  });

  it("§4, §5: a manager who left falls through the vacant seat to the owner, with the reason kept", async () => {
    await client.query("UPDATE employees SET status = 'inactive' WHERE id = $1", [people.atasan.employeeId]);
    await record("baru", "HIRE", jakartaDate(3));
    const [runId] = await startAll();
    const managerTasks = (await tasks(runId!)).filter((task) => task.kind === "SUBJECT_MANAGER");
    expect(managerTasks.length).toBeGreaterThan(0);
    for (const task of managerTasks) expect([task.assignee, task.fallback]).toEqual([people.hc.employeeId, "NO_MANAGER"]);
  });

  it("§3, §5: a TERMINATION starts exit clearance, Aset SQ closes the asset task when clear, and a reversal cancels the rest", async () => {
    const { actionId, employmentId } = await record("keluar", "TERMINATION", jakartaDate(7));
    const [runId] = await startAll();
    expect((await runOf(runId!)).template).toBe("EXIT_CLEARANCE");
    const asset = (await tasks(runId!)).find((task) => task.automation === "ASET_SQ_CLEARANCE")!;
    expect(asset.dueOn).toBe(jakartaDate(7));

    let clearance: "CLEAR" | "OUTSTANDING" = "OUTSTANDING";
    let clock = new Date(`${today}T09:00:00+07:00`);
    const read = vi.fn(async () => ({ clearance, counts: { outstanding: clearance === "CLEAR" ? 0 : 2 } }));
    const runner = new ChecklistRunner(db, { name: "log", send: vi.fn() } as unknown as WhatsAppSender, {
      allowlist: null, origin: null, custody: { read } as never, now: () => clock,
    });
    // Before the due date Aset SQ is not asked: a clear answer a week early proves nothing.
    expect(await runner.checkClearance()).toBe(0);
    expect(read).not.toHaveBeenCalled();
    clock = new Date(`${jakartaDate(7)}T09:00:00+07:00`);
    expect(await runner.checkClearance()).toBe(0);
    expect((await tasks(runId!)).find((task) => task.id === asset.id)).toMatchObject({ status: "OPEN", automationState: "OUTSTANDING" });
    // Checked less than six hours ago: Aset SQ is not asked again.
    expect(await runner.checkClearance()).toBe(0);
    expect(read).toHaveBeenCalledTimes(1);
    await client.query("UPDATE checklist_run_tasks SET automation_checked_at = now() - interval '7 hours' WHERE id = $1", [asset.id]);
    clearance = "CLEAR";
    expect(await runner.checkClearance()).toBe(1);
    expect(read).toHaveBeenLastCalledWith(people.keluar.employeeId);
    expect((await tasks(runId!)).find((task) => task.id === asset.id)).toMatchObject({ status: "DONE", completedBySystem: "ASET_SQ_CLEARANCE" });

    // The leaving person's own tasks go to them even though their exit is recorded.
    expect((await tasks(runId!)).filter((task) => task.kind === "SUBJECT").every((task) => task.assignee === people.keluar.employeeId)).toBe(true);

    await client.query(
      `INSERT INTO employment_actions(id, employee_id, employment_id, action_type, effective_on, reason_code, reverses_action_id)
       VALUES ($1, $2, $3, 'REVERSAL', $4::date, 'KOREKSI', $5)`,
      [randomUUID(), people.keluar.employeeId, employmentId, today, actionId],
    );
    await client.query("UPDATE employment_actions SET state = 'REVERSED' WHERE id = $1", [actionId]);
    expect(await service.cancelReversed()).toBe(1);
    expect((await runOf(runId!)).status).toBe("CANCELLED");
    const after = await tasks(runId!);
    expect(after.find((task) => task.id === asset.id)!.status).toBe("DONE");
    expect(after.filter((task) => task.id !== asset.id).every((task) => task.status === "CANCELLED")).toBe(true);
    // A cancelled checklist is not started again for the same action.
    expect(await service.pendingStarts()).toEqual([]);
  });

  it("§7 (A-06): reminders on the due date and once overdue, the owner told once, handed to Kirim SQ with a link", async () => {
    await record("baru", "HIRE", today);
    const [runId] = await startAll();
    const at = new Date(`${today}T08:00:00+07:00`);
    expect(await service.enqueueReminders(new Date(`${today}T06:30:00+07:00`))).toBe(0); // before 07:00 WIB
    // Read in pages of two, so every due task past the first page is still reached.
    const made = await service.enqueueReminders(at, 2);
    const rows = (await client.query<{ employeeId: string; event: string; periodKey: string }>(
      `SELECT reminder.employee_id AS "employeeId", reminder.event, reminder.period_key AS "periodKey"
         FROM checklist_reminders reminder JOIN checklist_run_tasks task ON task.id = reminder.run_task_id WHERE task.run_id = $1`,
      [runId],
    )).rows;
    expect(rows).toHaveLength(made);
    const count = (who: Who, event: string) => rows.filter((row) => row.employeeId === people[who].employeeId && row.event === event).length;
    // Offsets −3, −1 (owner), −1 (manager) are overdue; 0 ×2 (owner) and 0 ×2 (manager) are due today.
    expect([count("hc", "OVERDUE"), count("hc", "DUE_TODAY"), count("hc", "OWNER_OVERDUE")]).toEqual([2, 2, 1]);
    expect([count("atasan", "OVERDUE"), count("atasan", "DUE_TODAY"), count("atasan", "OWNER_OVERDUE")]).toEqual([1, 2, 0]);
    expect(count("baru", "DUE_TODAY") + count("baru", "OVERDUE")).toBe(0);
    expect(await service.enqueueReminders(new Date(at.getTime() + 3_600_000))).toBe(0);

    const send = vi.fn(async () => ({ id: `kirim-${randomUUID()}`, dryRun: false }));
    const runner = new ChecklistRunner(db, { name: "kirim", send } as unknown as WhatsAppSender, {
      device: "hcis", allowlist: null, origin: "https://hcis.example", custody: null, now: () => at,
    });
    let delivered = 0;
    for (let round = 0; round < 5; round += 1) delivered += await runner.handOverReminders();
    expect(delivered).toBe(5); // the manager has no phone
    const statuses = (await client.query<{ status: string; errorCode: string | null; n: number }>(
      `SELECT reminder.status, reminder.error_code AS "errorCode", count(*)::int AS n FROM checklist_reminders reminder
         JOIN checklist_run_tasks task ON task.id = reminder.run_task_id WHERE task.run_id = $1 GROUP BY 1, 2 ORDER BY 1`,
      [runId],
    )).rows;
    expect(statuses).toEqual([{ status: "HANDED_OVER", errorCode: null, n: 5 }, { status: "SKIPPED", errorCode: "no_phone", n: 3 }]);
    const texts = send.mock.calls.map((call) => (call as unknown as [{ text: string; ref: string; idempotencyKey: string }])[0]);
    expect(texts.some((message) => message.text.includes("https://hcis.example/app/checklists"))).toBe(true);
    expect(texts.some((message) => message.text.includes(`https://hcis.example/admin/checklists/${runId}`))).toBe(true);
    expect(texts.every((message) => message.ref.startsWith("chk:") && message.idempotencyKey.startsWith("checklist:"))).toBe(true);
    expect(texts.every((message) => !message.text.includes("CHK-"))).toBe(true); // no employee number in the text
  });

  it("§8: HC reads with employment.read, acts with employment.manage, and a checklist closes and reopens with its tasks", async () => {
    await record("baru", "HIRE", jakartaDate(2));
    const [runId] = await startAll();
    actAs("hc", []);
    expect((await app.inject({ method: "GET", url: "/admin/checklists" })).statusCode).toBe(403);
    actAs("hc", ["employment.read"]);
    const listed = await app.inject({ method: "GET", url: "/admin/checklists" });
    expect(listed.statusCode, listed.body).toBe(200);
    const item = listed.json().items.find((row: { id: string }) => row.id === runId);
    expect(item).toMatchObject({ purpose: "ONBOARDING", status: "OPEN", subject: { id: people.baru.employeeId } });
    expect(item.counts.open).toBe(item.counts.total);
    const detail = await app.inject({ method: "GET", url: `/admin/checklists/${runId}` });
    expect(detail.statusCode).toBe(200);
    const first = detail.json().tasks[0];
    expect((await app.inject({ method: "GET", url: "/admin/checklists/templates" })).json().items.map((row: { code: string }) => row.code).sort())
      .toEqual(["EXIT_CLEARANCE", "HANDOVER", "ONBOARDING_KEPENDIDIKAN", "ONBOARDING_PENDIDIK"]);
    expect((await app.inject({ method: "POST", url: `/admin/checklists/tasks/${first.id}/close`, payload: {} })).statusCode).toBe(403);

    actAs("hc", ["employment.read", "employment.manage"]);
    const skipNoNote = await app.inject({ method: "POST", url: `/admin/checklists/tasks/${first.id}/close`, payload: { outcome: "SKIPPED" } });
    expect([skipNoNote.statusCode, skipNoNote.json().code]).toEqual([400, "CHECKLIST_NOTE_REQUIRED"]);
    expect((await app.inject({ method: "POST", url: `/admin/checklists/tasks/${first.id}/close`, payload: { outcome: "SKIPPED", note: "Sudah ada" } })).statusCode).toBe(200);
    const again = await app.inject({ method: "POST", url: `/admin/checklists/tasks/${first.id}/close`, payload: {} });
    expect([again.statusCode, again.json().code]).toEqual([409, "CHECKLIST_TASK_NOT_OPEN"]);

    const second = detail.json().tasks[1];
    const assign = await app.inject({ method: "POST", url: `/admin/checklists/tasks/${second.id}/assign`, payload: { employeeId: people.lain.employeeId } });
    expect(assign.statusCode, assign.body).toBe(200);
    expect((await app.inject({ method: "POST", url: `/admin/checklists/tasks/${second.id}/assign`, payload: { employeeId: randomUUID() } })).statusCode).toBe(400);

    for (const task of await tasks(runId!)) {
      if (task.status === "OPEN") expect((await app.inject({ method: "POST", url: `/admin/checklists/tasks/${task.id}/close`, payload: {} })).statusCode).toBe(200);
    }
    expect((await runOf(runId!)).status).toBe("COMPLETED");
    expect((await app.inject({ method: "POST", url: `/admin/checklists/tasks/${first.id}/reopen`, payload: { note: "Salah tandai" } })).statusCode).toBe(200);
    expect((await runOf(runId!)).status).toBe("OPEN");
    const history = (await app.inject({ method: "GET", url: `/admin/checklists/${runId}` })).json().events.map((event: { type: string }) => event.type);
    expect(history).toEqual(expect.arrayContaining(["RUN_STARTED", "TASK_SKIPPED", "TASK_REASSIGNED", "TASK_DONE", "RUN_COMPLETED", "TASK_REOPENED", "RUN_REOPENED"]));
  });

  it("§8.2: an employee sees and closes only their own tasks", async () => {
    await record("baru", "HIRE", jakartaDate(2));
    const [runId] = await startAll();
    const all = await tasks(runId!);
    const mine = all.filter((task) => task.assignee === people.baru.employeeId);
    const theirs = all.find((task) => task.assignee === people.hc.employeeId)!;
    actAs("baru");
    const listed = await app.inject({ method: "GET", url: "/me/checklist-tasks" });
    expect(listed.statusCode).toBe(200);
    expect(listed.json().items.map((item: { id: string }) => item.id).sort()).toEqual(mine.map((task) => task.id).sort());
    expect(listed.json().items[0].checklist).toMatchObject({ id: runId, subjectName: people.baru.name });
    expect((await app.inject({ method: "POST", url: `/me/checklist-tasks/${theirs.id}/done`, payload: {} })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/me/checklist-tasks/${mine[0]!.id}/done`, payload: { note: "Sudah" } })).statusCode).toBe(200);
    expect((await tasks(runId!)).find((task) => task.id === mine[0]!.id)!.status).toBe("DONE");
    // HC's notes and fallback reasons are not part of the employee's view.
    const again = (await app.inject({ method: "GET", url: "/me/checklist-tasks" })).json().items as Array<{
      id: string; note: string | null; assignment: { fallbackReason: string | null; fallbackLabel: string | null };
    }>;
    expect(again.find((item) => item.id === mine[0]!.id)).toMatchObject({ note: null, assignment: { fallbackReason: null, fallbackLabel: null } });
    // A cancelled checklist's task cannot be closed any more.
    await client.query("UPDATE checklist_runs SET status = 'CANCELLED', cancelled_at = now() WHERE id = $1", [runId]);
    expect((await app.inject({ method: "POST", url: `/me/checklist-tasks/${mine[1]!.id}/done`, payload: {} })).statusCode).toBe(409);
    // The admin list is not open to an employee without employment.read.
    expect((await app.inject({ method: "GET", url: `/admin/checklists/${runId}` })).statusCode).toBe(403);
  });

  it("§3 (A-09): a TRANSFER starts the handover; an action dated more than 30 days before it was recorded starts nothing", async () => {
    await record("baru", "TRANSFER", jakartaDate(-30));
    await record("keluar", "TRANSFER", jakartaDate(-31));
    const runs = await startAll();
    expect(runs).toHaveLength(1);
    expect(await runOf(runs[0]!)).toMatchObject({ template: "HANDOVER", anchor: jakartaDate(-30) });
    expect(await service.pendingStarts()).toEqual([]);
  });

  it("§5: a task HC reopens after Aset SQ closed it stays manual, and the reopen note is in the history", async () => {
    await record("keluar", "TERMINATION", today);
    const [runId] = await startAll();
    const asset = (await tasks(runId!)).find((task) => task.automation === "ASET_SQ_CLEARANCE")!;
    const read = vi.fn(async () => ({ clearance: "CLEAR" as const, counts: { outstanding: 0 } }));
    const runner = new ChecklistRunner(db, { name: "log", send: vi.fn() } as unknown as WhatsAppSender, {
      allowlist: null, origin: null, custody: { read } as never, now: () => new Date(`${today}T09:00:00+07:00`),
    });
    expect(await runner.checkClearance()).toBe(1);
    await service.reopen(asset.id, { accountId: people.hc.accountId, note: "Laptop belum tercatat di Aset SQ" });
    expect((await tasks(runId!)).find((task) => task.id === asset.id)).toMatchObject({ status: "OPEN", automationState: "MANUAL" });
    await client.query("UPDATE checklist_run_tasks SET automation_checked_at = now() - interval '7 hours' WHERE id = $1", [asset.id]);
    expect(await runner.checkClearance()).toBe(0);
    expect(read).toHaveBeenCalledTimes(1);
    expect(await service.recordClearance(asset.id, "CLEAR")).toBe(false);
    expect((await tasks(runId!)).find((task) => task.id === asset.id)!.status).toBe("OPEN");
    const reopened = await client.query<{ details: Record<string, unknown> }>(
      "SELECT details FROM checklist_task_events WHERE run_task_id = $1 AND event_type = 'TASK_REOPENED'", [asset.id],
    );
    expect(reopened.rows[0]!.details).toEqual({ note: "Laptop belum tercatat di Aset SQ", automation: "MANUAL" });
  });

  it("§7: a queued reminder is dropped once the task is handed to someone else, and nobody who left is reminded", async () => {
    await record("baru", "HIRE", today);
    const [runId] = await startAll();
    const at = new Date(`${today}T08:00:00+07:00`);
    await service.enqueueReminders(at);
    const hcToday = (await tasks(runId!)).find((task) => task.assignee === people.hc.employeeId && task.dueOn === today)!;
    await expect(service.reassign(hcToday.id, people.keluar.employeeId, { accountId: people.hc.accountId }))
      .resolves.toMatchObject({ assigneeEmployeeId: people.keluar.employeeId });
    // An inactive or unknown employee cannot be given a task.
    await client.query("UPDATE employees SET status = 'inactive' WHERE id = $1", [people.lain.employeeId]);
    await expect(service.reassign(hcToday.id, people.lain.employeeId, { accountId: people.hc.accountId }))
      .rejects.toMatchObject({ statusCode: 400, code: "CHECKLIST_ASSIGNEE_INVALID" });
    await expect(service.reassign(hcToday.id, randomUUID(), { accountId: people.hc.accountId }))
      .rejects.toMatchObject({ statusCode: 400 });

    const send = vi.fn(async () => ({ id: `kirim-${randomUUID()}`, dryRun: false }));
    const runner = new ChecklistRunner(db, { name: "kirim", send } as unknown as WhatsAppSender, {
      device: "hcis", allowlist: null, origin: null, custody: null, now: () => at,
    });
    for (let round = 0; round < 5; round += 1) await runner.handOverReminders();
    const forTask = async (taskId: string) => (await client.query<{ employeeId: string; status: string; errorCode: string | null }>(
      `SELECT employee_id AS "employeeId", status, error_code AS "errorCode" FROM checklist_reminders WHERE run_task_id = $1`, [taskId],
    )).rows;
    expect(await forTask(hcToday.id)).toEqual([{ employeeId: people.hc.employeeId, status: "SKIPPED", errorCode: "superseded" }]);

    // The new assignee leaves before the next pass: no reminder is made for them, and one already
    // queued is not sent.
    await client.query("UPDATE employees SET status = 'inactive' WHERE id = $1", [people.keluar.employeeId]);
    const tomorrow = new Date(at.getTime() + 86_400_000);
    await service.enqueueReminders(tomorrow);
    expect((await forTask(hcToday.id)).filter((row) => row.employeeId === people.keluar.employeeId)).toEqual([]);
    await client.query(
      `INSERT INTO checklist_reminders (id, run_task_id, employee_id, event, period_key, idempotency_key, expires_at)
       VALUES ($1, $2, $3, 'OVERDUE', 'w9', $4, now() + interval '1 hour')`,
      [randomUUID(), hcToday.id, people.keluar.employeeId, `checklist:${hcToday.id}:test`],
    );
    for (let round = 0; round < 5; round += 1) await runner.handOverReminders();
    expect((await forTask(hcToday.id)).find((row) => row.employeeId === people.keluar.employeeId))
      .toMatchObject({ status: "SKIPPED", errorCode: "inactive" });
  });

  it("runner: a failing phase does not stop the pass, and a start that keeps failing waits instead of blocking the queue", async () => {
    await record("baru", "HIRE", today);
    const send = vi.fn(async () => ({ id: `kirim-${randomUUID()}`, dryRun: false }));
    const errors: string[] = [];
    let clock = new Date(`${today}T08:00:00+07:00`);
    const runner = new ChecklistRunner(db, { name: "kirim", send } as unknown as WhatsAppSender, {
      device: "hcis", allowlist: null, origin: null, custody: null, now: () => clock,
    }, { error: (_object, message) => errors.push(message) });
    const start = vi.spyOn(runner.service, "start").mockRejectedValueOnce(new Error("boom"));
    const cancel = vi.spyOn(runner.service, "cancelReversed").mockRejectedValueOnce(new Error("boom"));
    const first = await runner.tick();
    expect(first).toMatchObject({ started: 0, cancelled: 0 });
    expect(errors).toEqual(["checklist could not start", "checklist runner phase failed"]);
    // Within its back-off the failed action is left out, so nothing else waits behind it.
    expect((await runner.tick()).started).toBe(0);
    expect(start).toHaveBeenCalledTimes(1);
    clock = new Date(clock.getTime() + 2 * 60_000);
    const third = await runner.tick();
    expect(third.started).toBe(1);
    expect(cancel).toHaveBeenCalledTimes(3);
  });
});
