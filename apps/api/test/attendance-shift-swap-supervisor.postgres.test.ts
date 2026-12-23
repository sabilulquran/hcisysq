// ATT-008 (owner decision 2026-12-24): the requester's direct supervisor on the organisation chart
// decides a shift swap; HC decides only when no supervisor can, and is told otherwise.
// Real schema, synthetic people, every write rolled back.

import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { Pool, type PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { ApiConfig } from "../src/config/env.js";

const databaseUrl = process.env.DATABASE_URL;
const allowed = (() => {
  if (!databaseUrl || process.env.NODE_ENV !== "test") return false;
  const url = new URL(databaseUrl);
  return ["127.0.0.1", "localhost"].includes(url.hostname) && url.pathname === "/hcis_pr";
})();

const people = { hc: "" };

vi.mock("../src/modules/auth/service.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/modules/auth/service.js")>();
  class FakeAuthService {
    async getSession(token: string | null) {
      if (!token) return null;
      return {
        principal: { id: token, email: `${token}@example.invalid`, principalType: "EMPLOYEE" },
        expiresAt: new Date("2099-01-01T00:00:00.000Z"),
      };
    }
    async getAuthorizationContext(principal: { id: string }) {
      return { organizationPermissions: principal.id === people.hc ? ["attendance.shift_swap.manage"] : [] };
    }
  }
  return { ...actual, AuthService: FakeAuthService };
});

const { registerAttendanceShiftSwapRoutes } = await import("../src/modules/attendance/shift-swap-routes.js");

const config = {
  NODE_ENV: "test", HOST: "127.0.0.1", PORT: 3001, DATABASE_URL: "postgres://unused",
  AUTH_ENCRYPTION_KEY: "11".repeat(32), AUTH_SESSION_TTL_HOURS: 8,
} as ApiConfig;

const NAMES = ["staff", "mate", "boss", "other", "officer"] as const;
type Name = (typeof NAMES)[number];

function jakartaPlus(days: number) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + days * 86_400_000));
}

describe.skipIf(!allowed)("ATT-008 supervisor decides a shift swap (PostgreSQL)", () => {
  let pool: Pool;
  let client: PoolClient;
  let app: ReturnType<typeof Fastify>;
  const ids = {} as Record<Name, string>;
  const accounts = {} as Record<Name, string>;
  const versions = { morning: "", evening: "" };
  const templates = { morning: "", evening: "" };
  let bossSeat = "";
  let changeSet = "";
  const workDate = jakartaPlus(3);

  beforeAll(() => { pool = new Pool({ connectionString: databaseUrl!, max: 1 }); });
  afterAll(async () => { await pool?.end(); });

  beforeEach(async () => {
    client = await pool.connect();
    await client.query("BEGIN");
    const stack: string[] = [];
    let sequence = 0;
    const query = async (text: string, values?: unknown[]) => {
      const command = text.trim().toUpperCase();
      if (command === "BEGIN") {
        const savepoint = `swap_${++sequence}`;
        stack.push(savepoint);
        return client.query(`SAVEPOINT ${savepoint}`);
      }
      if (command === "COMMIT" || command === "ROLLBACK") {
        const savepoint = stack.pop();
        if (!savepoint) throw new Error("Unbalanced test transaction");
        if (command === "ROLLBACK") await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        return client.query(`RELEASE SAVEPOINT ${savepoint}`);
      }
      return client.query(text, values);
    };
    const transactionPool = { query, connect: async () => ({ query, release: () => undefined }) } as unknown as Pool;

    const unitId = randomUUID();
    await client.query("INSERT INTO organizational_units(id, normalized_name, name) VALUES ($1, $2, 'Unit tukar shift')", [unitId, `swap-${unitId}`]);
    for (const name of NAMES) {
      ids[name] = randomUUID();
      accounts[name] = randomUUID();
      await client.query(
        `INSERT INTO employees (id, employee_number, full_name, status, started_on, organizational_unit_id)
         VALUES ($1, $2, $3, 'active', '2020-01-06', $4)`,
        [ids[name], `SW-${ids[name].slice(0, 8)}`, `Synthetic ${name}`, unitId],
      );
      await client.query(
        "INSERT INTO accounts (id, employee_id, email, principal_type, status) VALUES ($1, $2, $3, 'EMPLOYEE', 'active')",
        [accounts[name], ids[name], `swap-${accounts[name]}@example.invalid`],
      );
    }
    people.hc = accounts.officer;
    await client.query(
      `INSERT INTO account_role_assignments(id, account_id, role_id, scope_type, reason)
       SELECT $1, $2, id, 'organization', 'Synthetic HC' FROM roles WHERE role_key = 'human_capital_admin'`,
      [randomUUID(), accounts.officer],
    );

    // Published chart: the boss leads the node staff and mate belong to.
    changeSet = randomUUID();
    bossSeat = randomUUID();
    const node = randomUUID();
    await client.query(
      `INSERT INTO organization_change_sets (id, name, effective_on, status, created_by_account_id, validated_at, published_at)
       VALUES ($1, 'Struktur uji tukar shift', '2020-01-01', 'PUBLISHED', $2, now(), now())`,
      [changeSet, accounts.officer],
    );
    await client.query(
      `INSERT INTO organization_nodes (id, change_set_id, stable_key, name, node_type, parent_node_key, effective_from)
       VALUES ($1, $2, $3, 'Unit Uji', 'UNIT', NULL, '2020-01-01')`,
      [randomUUID(), changeSet, node],
    );
    await client.query(
      `INSERT INTO organization_positions (id, change_set_id, stable_key, node_key, title, effective_from, holder_source, vacancy_policy)
       VALUES ($1, $2, $3, $4, 'Kepala Unit Uji', '2020-01-01', 'EMPLOYEE', 'BLOCK')`,
      [randomUUID(), changeSet, bossSeat, node],
    );
    await client.query(
      `INSERT INTO organization_authority_bindings (id, change_set_id, subject_kind, subject_key, binding_type, target_position_key, vacancy_policy, effective_from)
       VALUES ($1, $2, 'NODE', $3, 'LEADER', $4, 'BLOCK', '2020-01-01')`,
      [randomUUID(), changeSet, node, bossSeat],
    );
    await client.query(
      `INSERT INTO organization_incumbencies (id, change_set_id, position_key, employee_id, kind, effective_from)
       VALUES ($1, $2, $3, $4, 'PRIMARY', '2020-01-01')`,
      [randomUUID(), changeSet, bossSeat, ids.boss],
    );
    for (const name of ["staff", "mate", "boss"] as const) {
      await client.query(
        `INSERT INTO organization_memberships (id, change_set_id, employee_id, node_key, is_primary, effective_from)
         VALUES ($1, $2, $3, $4, true, '2020-01-01')`,
        [randomUUID(), changeSet, ids[name], node],
      );
    }

    for (const [key, start, end] of [["morning", "07:00", "12:00"], ["evening", "13:00", "20:00"]] as const) {
      templates[key] = randomUUID();
      versions[key] = randomUUID();
      await client.query(
        "INSERT INTO attendance_schedule_templates (id, name, start_time, end_time, created_by_account_id) VALUES ($1, $2, $3, $4, $5)",
        [templates[key], `Shift ${key}`, start, end, accounts.officer],
      );
      await client.query(
        `INSERT INTO attendance_schedule_versions (id, schedule_template_id, version, name, start_time, end_time, end_day_offset, effective_from, created_by_account_id)
         VALUES ($1, $2, 1, $3, $4, $5, 0, '2000-01-01T00:00:00Z', $6)`,
        [versions[key], templates[key], `Shift ${key}`, start, end, accounts.officer],
      );
    }
    for (const [name, key] of [["staff", "morning"], ["mate", "evening"], ["boss", "evening"]] as const) await assign(name, key);

    app = Fastify({ logger: false });
    await registerAttendanceShiftSwapRoutes(app, transactionPool, config);
  });

  afterEach(async () => {
    try { await app?.close(); } finally {
      if (client) { await client.query("ROLLBACK"); client.release(); }
    }
  });

  async function assign(name: Name, key: "morning" | "evening") {
    await client.query(
      `INSERT INTO attendance_schedule_assignments (id, employee_id, schedule_template_id, weekday_mask, effective_from, created_by_account_id, created_at)
       VALUES ($1, $2, $3, 127, '2026-01-01', $4, now() - interval '1 day')`,
      [randomUUID(), ids[name], templates[key], accounts.officer],
    );
  }

  const as = (name: Name) => (method: "GET" | "POST", url: string, payload?: Record<string, unknown>) =>
    app.inject({ method, url, headers: { cookie: `hcis_session=${accounts[name]}` }, ...(payload ? { payload } : {}) });
  const stored = async (id: string) => (await client.query(
    `SELECT status, supervisor_employee_id AS "supervisorEmployeeId", supervisor_decision AS "supervisorDecision",
       hc_decision AS "hcDecision", published_roster_id AS "publishedRosterId", approver_snapshot AS snapshot
     FROM attendance_shift_swap_requests WHERE id = $1`, [id],
  )).rows[0];
  const notices = async (name: Name) => (await client.query(
    "SELECT title FROM in_app_notifications WHERE recipient_account_id = $1", [accounts[name]],
  )).rows.map((row) => row.title as string);

  async function file(counterpart: Name = "mate") {
    const response = await as("staff")("POST", "/attendance/shift-swaps", { workDate, counterpartEmployeeId: ids[counterpart] });
    expect(response.statusCode, response.body).toBe(201);
    return response.json().id as string;
  }
  async function agree(id: string, by: Name = "mate") {
    const response = await as(by)("POST", `/attendance/shift-swaps/${id}/counterpart-decision`, { decision: "accept" });
    expect(response.statusCode, response.body).toBe(200);
    return response.json().status as string;
  }
  const decide = (name: Name, id: string, payload: Record<string, unknown> = { decision: "approve" }) =>
    as(name)("POST", `/attendance/shift-swaps/${id}/supervisor-decision`, payload);
  const decideHc = (id: string) => as("officer")("POST", `/admin/attendance/shift-swaps/${id}/decision`, { decision: "approve" });

  it("goes from the colleague to the supervisor, who alone decides it once, and HC is told", async () => {
    const id = await file();
    expect(await stored(id)).toMatchObject({ status: "awaiting_counterpart", supervisorEmployeeId: ids.boss });
    // Not the supervisor's turn yet.
    expect((await decide("boss", id)).statusCode).toBe(409);
    expect((await as("boss")("GET", "/attendance/shift-swaps/approvals")).json().items).toEqual([]);

    expect(await agree(id)).toBe("awaiting_supervisor");
    expect(await notices("boss")).toEqual(["Tukar shift menunggu keputusan Anda"]);
    expect(await notices("officer")).toEqual([]);
    const queue = (await as("boss")("GET", "/attendance/shift-swaps/approvals")).json();
    expect(queue).toMatchObject({ pagination: { total: 1 }, items: [{ id, requesterName: "Synthetic staff" }] });
    expect((await as("other")("GET", "/attendance/shift-swaps/approvals")).json().items).toEqual([]);

    // Neither party, another employee, nor HC can take the decision.
    for (const name of ["staff", "mate", "other", "officer"] as const) {
      expect((await decide(name, id)).statusCode, name).toBe(404);
    }
    const hc = await decideHc(id);
    expect(hc.statusCode).toBe(409);
    expect(hc.json().code).toBe("SHIFT_SWAP_AWAITING_SUPERVISOR");

    const approved = await decide("boss", id);
    expect(approved.statusCode, approved.body).toBe(200);
    expect(await stored(id)).toMatchObject({ status: "approved", supervisorDecision: "approved", hcDecision: null });
    const { publishedRosterId } = await stored(id);
    const entries = await client.query(
      `SELECT employee_id AS "employeeId", schedule_version_id AS "versionId" FROM attendance_roster_entries
       WHERE roster_id = $1 AND work_date = $2 AND employee_id = ANY($3::uuid[])`,
      [publishedRosterId, workDate, [ids.staff, ids.mate]],
    );
    expect(new Map(entries.rows.map((row) => [row.employeeId, row.versionId]))).toEqual(
      new Map([[ids.staff, versions.evening], [ids.mate, versions.morning]]),
    );
    expect(await notices("officer")).toEqual(["Tukar shift disetujui atasan"]);
    expect(await notices("staff")).toContain("Tukar shift disetujui");
    expect((await decide("boss", id)).json().code).toBe("SHIFT_SWAP_NOT_AWAITING_SUPERVISOR");

    const audit = await client.query("SELECT action, actor_account_id AS actor FROM access_audit_events WHERE entity_id = $1", [id]);
    expect(audit.rows).toContainEqual({ action: "attendance.shift_swap.supervisor_approved", actor: accounts.boss });
    const events = await client.query("SELECT event_type FROM attendance_shift_swap_events WHERE shift_swap_request_id = $1", [id]);
    expect(events.rows.map((row) => row.event_type).sort()).toEqual(["counterpart_accepted", "submitted", "supervisor_approved"]);
  });

  it("refuses with a reason, and leaves the roster alone", async () => {
    const id = await file();
    await agree(id);
    expect((await decide("boss", id, { decision: "reject" })).statusCode).toBe(400);
    expect((await decide("boss", id, { decision: "reject", note: "  no " })).statusCode).toBe(400);
    expect((await decide("boss", id, { decision: "reject", note: "Kekurangan orang pagi" })).json().status).toBe("rejected_by_supervisor");
    expect(await stored(id)).toMatchObject({ status: "rejected_by_supervisor", supervisorDecision: "rejected", publishedRosterId: null });
    expect(await notices("officer")).toEqual([]);
    expect(await notices("mate")).toContain("Tukar shift ditolak atasan langsung");
  });

  it("goes to HC, with the reason, when the supervisor's account is not active", async () => {
    await client.query("UPDATE accounts SET status = 'invited' WHERE id = $1", [accounts.boss]);
    const id = await file();
    expect(await stored(id)).toMatchObject({ supervisorEmployeeId: null, snapshot: { fallbackReason: "ACCOUNT_NOT_ACTIVE" } });
    expect(await agree(id)).toBe("awaiting_hc");
    expect(await notices("officer")).toEqual(["Tukar shift menunggu Human Capital"]);
    const listed = (await as("officer")("GET", "/admin/attendance/shift-swaps")).json().items.find((item: { id: string }) => item.id === id);
    expect(listed).toMatchObject({ status: "awaiting_hc", hcFallbackReason: "ACCOUNT_NOT_ACTIVE" });
    // The account becoming active later does not move the request (APR-001).
    await client.query("UPDATE accounts SET status = 'active' WHERE id = $1", [accounts.boss]);
    expect((await decide("boss", id)).statusCode).toBe(404);
    const approved = await decideHc(id);
    expect(approved.statusCode, approved.body).toBe(200);
    expect(await stored(id)).toMatchObject({ status: "approved", supervisorDecision: null, hcDecision: "approved" });
  });

  it("goes to HC when the stored supervisor stops being able to decide before the colleague agrees", async () => {
    const id = await file();
    await client.query("UPDATE accounts SET status = 'suspended' WHERE id = $1", [accounts.boss]);
    expect(await agree(id)).toBe("awaiting_hc");
    expect(await stored(id)).toMatchObject({ snapshot: { fallbackReason: "SUPERVISOR_UNAVAILABLE" } });
    expect((await decideHc(id)).statusCode).toBe(200);
  });

  it("asks the HC staff who can decide, not a unit-scoped holder who cannot", async () => {
    await client.query("UPDATE accounts SET status = 'invited' WHERE id = $1", [accounts.boss]);
    await client.query(
      `INSERT INTO account_role_assignments(id, account_id, role_id, scope_type, organizational_unit_id, reason)
       SELECT $1, $2, role.id, 'unit', employee.organizational_unit_id, 'Synthetic unit HC'
       FROM roles role, employees employee WHERE role.role_key = 'human_capital' AND employee.id = $3`,
      [randomUUID(), accounts.other, ids.staff],
    );
    await agree(await file());
    expect(await notices("officer")).toEqual(["Tukar shift menunggu Human Capital"]);
    expect(await notices("other")).toEqual([]);
  });

  it("lets no HC officer decide a swap they are part of", async () => {
    // The boss agrees as the colleague, and also holds the HC permission.
    const id = await file("boss");
    await agree(id, "boss");
    people.hc = accounts.boss;
    const own = await as("boss")("POST", `/admin/attendance/shift-swaps/${id}/decision`, { decision: "approve" });
    expect(own.statusCode).toBe(403);
    expect(own.json().code).toBe("SHIFT_SWAP_OWN_DECISION");
    people.hc = accounts.staff;
    expect((await as("staff")("POST", `/admin/attendance/shift-swaps/${id}/decision`, { decision: "reject" })).statusCode).toBe(403);
    people.hc = accounts.officer;
    expect((await decideHc(id)).statusCode).toBe(200);
  });

  it("refuses a supervisor marked outside HCIS after the colleague agreed, and tells the parties nothing about it", async () => {
    const id = await file();
    await agree(id);
    await client.query("UPDATE employees SET management_scope = 'OUTSIDE_HCIS', management_scope_reason = 'BUMY', management_scope_note = 'Synthetic', management_scope_marked_at = now() WHERE id = $1", [ids.boss]);
    expect((await decide("boss", id)).json().code).toBe("SHIFT_SWAP_SUPERVISOR_NOT_ELIGIBLE");
    const mine = (await as("staff")("GET", "/attendance/shift-swaps/me")).json().items[0];
    expect(mine).toMatchObject({ id, status: "awaiting_supervisor", supervisorName: "Synthetic boss" });
    expect(mine).not.toHaveProperty("hcFallbackReason");
    expect((await as("staff")("POST", `/attendance/shift-swaps/${id}/cancel`)).statusCode).toBe(204);
  });

  it("goes to HC when the supervisor is the colleague, or the chart names nobody", async () => {
    const withBoss = await file("boss");
    expect(await stored(withBoss)).toMatchObject({ supervisorEmployeeId: null, snapshot: { fallbackReason: "COUNTERPART" } });
    expect(await agree(withBoss, "boss")).toBe("awaiting_hc");
    expect((await decide("boss", withBoss)).statusCode).toBe(404);
    expect((await as("staff")("POST", `/attendance/shift-swaps/${withBoss}/cancel`)).statusCode).toBe(204);

    await client.query("UPDATE employees SET management_scope = 'OUTSIDE_HCIS', management_scope_reason = 'BUMY', management_scope_note = 'Synthetic', management_scope_marked_at = now() WHERE id = $1", [ids.boss]);
    const vacant = await file();
    const row = await stored(vacant);
    expect(row.supervisorEmployeeId).toBeNull();
    expect(row.snapshot.fallbackReason).toBeTruthy();
    expect(await agree(vacant)).toBe("awaiting_hc");
  });

  it("keeps one active swap per person and day while the supervisor decides, and lets the requester cancel", async () => {
    const id = await file();
    await agree(id);
    const second = await as("staff")("POST", "/attendance/shift-swaps", { workDate, counterpartEmployeeId: ids.boss });
    expect(second.json().code).toBe("SHIFT_SWAP_ACTIVE_CONFLICT");
    expect((await as("mate")("POST", `/attendance/shift-swaps/${id}/cancel`)).statusCode).toBe(409);
    expect((await as("staff")("POST", `/attendance/shift-swaps/${id}/cancel`)).statusCode).toBe(204);
    expect((await decide("boss", id)).statusCode).toBe(409);
  });

  it("refuses approval on a changed schedule or an open roster draft, and decides nothing", async () => {
    const id = await file();
    await agree(id);
    const draft = randomUUID();
    await client.query(
      `INSERT INTO attendance_rosters (id, week_start, version, status, created_by_account_id)
       VALUES ($1, date_trunc('week', $2::date)::date, 900, 'DRAFT', $3)`,
      [draft, workDate, accounts.officer],
    );
    const blocked = await decide("boss", id);
    expect(blocked.json().code).toBe("SHIFT_SWAP_ROSTER_DRAFT_EXISTS");
    expect(blocked.json().message).toContain("Hubungi Human Capital");
    await client.query("DELETE FROM attendance_rosters WHERE id = $1", [draft]);

    await client.query("DELETE FROM attendance_schedule_assignments WHERE employee_id = $1", [ids.mate]);
    await assign("mate", "morning");
    expect((await decide("boss", id)).json().code).toBe("SHIFT_SWAP_STALE_SCHEDULE");
    expect(await stored(id)).toMatchObject({ status: "awaiting_supervisor", supervisorDecision: null, publishedRosterId: null });
  });

  it("the database refuses a swap approved by nobody, by both, or by one of its own parties", async () => {
    const id = await file();
    await agree(id);
    const refused = async (sql: string, values: unknown[] = [id]) => {
      await client.query("SAVEPOINT guard");
      await expect(client.query(sql, values)).rejects.toThrow(/check constraint/);
      await client.query("ROLLBACK TO SAVEPOINT guard");
    };
    await refused("UPDATE attendance_shift_swap_requests SET status = 'approved' WHERE id = $1");
    await refused("UPDATE attendance_shift_swap_requests SET supervisor_employee_id = requester_employee_id WHERE id = $1");
    await refused("UPDATE attendance_shift_swap_requests SET supervisor_employee_id = NULL WHERE id = $1");
    await decide("boss", id);
    await refused(
      "UPDATE attendance_shift_swap_requests SET hc_decision = 'approved', hc_decided_by_account_id = $2, hc_decided_at = now() WHERE id = $1",
      [id, accounts.officer],
    );
  });
});
