// LEAVE-011 against a real schema: the Cuti Tahunan balance is the sum of an append-only ledger.
// A submission and its cancellation book themselves through the trigger of migration 0192, old
// requests come in as OPENING entries, HC corrects with a reason, and the period limit reads it all.
//
// Synthetic employees only; every test runs inside one rolled-back transaction.

import Fastify from "fastify";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { ApiConfig } from "../src/config/env.js";
import { AuthService } from "../src/modules/auth/service.js";
import { encodeWorkingWeekdays } from "../src/modules/leave/domain/working-calendar.js";
import { registerEmployeeLeaveRoutes } from "../src/modules/leave/employee-routes.js";
import { registerLeaveBalanceLedgerAdminRoutes } from "../src/modules/leave/balance-ledger-admin-routes.js";
import { readAnnualLedgerBalance } from "../src/modules/leave/balance-ledger-store.js";
import { QUARTER_RULE_ONLY, useAnnualLeaveQuotaRules } from "./support/leave-quota-rules.js";

const databaseUrl = process.env.DATABASE_URL;
const allowed = (() => {
  if (!databaseUrl || process.env.NODE_ENV !== "test") return false;
  const url = new URL(databaseUrl);
  return ["127.0.0.1", "localhost"].includes(url.hostname) && url.pathname === "/hcis_pr";
})();

/** The routes own their transactions; BEGIN/COMMIT/ROLLBACK become savepoints of the test's. */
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

type Person = "requester" | "manager" | "unitApprover" | "hcAdmin" | "hcReader";

// Monday 5 January 2099, 08:00 Jakarta; three-month rule (no semester date). Every leave date
// below is a Monday-to-Friday working day at least H-7 away.
const NOW = new Date("2099-01-05T01:00:00Z");

/** The usage query LEAVE-003 ran on leave_requests before the ledger, kept to prove equivalence. */
const LEGACY_USAGE_SQL = `
  SELECT
    CASE
      WHEN extract(month FROM start_on) <= 3 THEN 'JAN_MAR'
      WHEN extract(month FROM start_on) <= 6 THEN 'APR_JUN'
      WHEN extract(month FROM start_on) <= 9 THEN 'JUL_SEP'
      ELSE 'OCT_DEC'
    END AS key,
    coalesce(sum(working_days), 0)::int AS days
  FROM leave_requests
  WHERE employee_id = $1
    AND policy_key = 'annual'
    AND status IN ('in_review', 'approved')
    AND start_on >= make_date($2, 1, 1)
    AND start_on < make_date($2 + 1, 1, 1)
    AND annual_period_key IS NOT NULL
  GROUP BY 1`;

describe.skipIf(!allowed)("LEAVE-011 Cuti Tahunan balance ledger on a real schema", () => {
  let pool: Pool;
  let client: PoolClient;
  let transactionPool: Pool;
  let app: ReturnType<typeof Fastify>;
  let unitId: string;
  const people = {} as Record<Person, { employeeId: string; accountId: string; cookie: string }>;

  async function grant(who: Person, permissions: string[]) {
    const roleId = randomUUID();
    await client.query(
      "INSERT INTO roles(id, role_key, name, is_system) VALUES ($1, $2, 'Peran sintetis LEAVE-011', false)",
      [roleId, `leave011-${roleId}`],
    );
    for (const permission of permissions) {
      await client.query("INSERT INTO role_permissions(role_id, permission_key) VALUES ($1, $2)", [roleId, permission]);
    }
    await client.query(
      `INSERT INTO account_role_assignments(id, account_id, role_id, scope_type)
       VALUES ($1, $2, $3, 'organization')`,
      [randomUUID(), people[who].accountId, roleId],
    );
  }

  function call(who: Person | null, method: "GET" | "POST", url: string, payload?: object) {
    return app.inject({
      method,
      url,
      headers: who ? { cookie: people[who].cookie } : {},
      ...(payload ? { payload } : {}),
    });
  }

  function submit(startOn: string, endOn: string) {
    return call("requester", "POST", "/leave/me/annual/submit", {
      startOn, endOn, reason: "Keperluan keluarga", idempotencyKey: randomUUID(),
    });
  }

  function adjust(who: Person, employee: Person, payload: Record<string, unknown>) {
    return call(who, "POST", `/admin/leave/employees/${people[employee].employeeId}/annual-ledger/adjustments`, {
      year: 2099, periodKey: "JAN_MAR", days: -2, reason: "Cuti Februari di sistem lama", idempotencyKey: randomUUID(),
      ...payload,
    });
  }

  async function entries(employee: Person) {
    const { rows } = await client.query<{ type: string; days: number; quarter: string; requestId: string | null }>(
      `SELECT entry_type AS type, days, quarter_key AS quarter, leave_request_id AS "requestId"
       FROM leave_balance_entries WHERE employee_id = $1 ORDER BY created_at, entry_type, quarter_key`,
      [people[employee].employeeId],
    );
    return rows;
  }

  beforeAll(() => {
    pool = new Pool({ connectionString: databaseUrl!, max: 1 });
  });
  afterAll(async () => {
    await pool?.end();
  });

  beforeEach(async () => {
    vi.setSystemTime(NOW);
    client = await pool.connect();
    await client.query("BEGIN");
    // Written for the three-month rule; LEAVE-012 seeds six-day semesters from 2027 (see helper).
    await useAnnualLeaveQuotaRules(client, QUARTER_RULE_ONLY);
    transactionPool = savepointPool(client);
    unitId = randomUUID();
    await client.query(
      "INSERT INTO organizational_units(id, normalized_name, name) VALUES ($1, $2, 'Unit Ledger Sintetis')",
      [unitId, `leave011-${unitId}`],
    );
    await client.query(
      `INSERT INTO leave_calendar_settings(singleton, timezone, working_weekday_mask)
       VALUES (true, 'Asia/Jakarta', $1)
       ON CONFLICT (singleton) DO UPDATE SET working_weekday_mask = EXCLUDED.working_weekday_mask`,
      [encodeWorkingWeekdays([1, 2, 3, 4, 5])],
    );
    await client.query("DELETE FROM leave_calendar_exceptions WHERE calendar_date BETWEEN '2099-01-01' AND '2099-12-31'");
    await client.query("DELETE FROM organization_rollout_settings");
    await client.query(
      "UPDATE leave_critical_periods SET is_active = false WHERE starts_on <= '2099-12-31' AND ends_on >= '2099-01-01'",
    );

    const config = {
      NODE_ENV: "test",
      HOST: "127.0.0.1",
      PORT: 3001,
      DATABASE_URL: databaseUrl!,
      AUTH_MODE: "local",
      AUTH_ENCRYPTION_KEY: "11".repeat(32),
      AUTH_SESSION_TTL_HOURS: 8,
    } as ApiConfig;
    const auth = new AuthService(transactionPool, config.AUTH_ENCRYPTION_KEY!, 8, false);
    for (const who of ["manager", "unitApprover", "requester", "hcAdmin", "hcReader"] as const) {
      const employeeId = randomUUID();
      await client.query(
        `INSERT INTO employees(id, employee_number, full_name, status, started_on, organizational_unit_id,
                               leave_entitlement_group)
         VALUES ($1, $2, $3, 'active', '2020-01-06', $4, 'non_education')`,
        [employeeId, `L011-${employeeId.slice(0, 8)}`, `Pegawai ${who}`, unitId],
      );
      const accountId = randomUUID();
      await client.query(
        "INSERT INTO accounts(id, employee_id, email, principal_type, status) VALUES ($1, $2, $3, 'EMPLOYEE', 'active')",
        [accountId, employeeId, `leave011-${accountId}@example.invalid`],
      );
      const session = await auth.createSessionForAccountId(accountId, {
        ipAddress: "127.0.0.1",
        userAgent: "rollback-only-leave011-test",
      });
      people[who] = { employeeId, accountId, cookie: session.setCookie.split(";")[0]! };
    }
    await client.query("UPDATE organizational_units SET leave_approver_employee_id = $2 WHERE id = $1", [
      unitId, people.unitApprover.employeeId,
    ]);
    await client.query("UPDATE employees SET direct_manager_employee_id = $2 WHERE id = $1", [
      people.requester.employeeId, people.manager.employeeId,
    ]);
    await grant("hcAdmin", ["leave.balance.adjust"]);
    await grant("hcReader", ["leave.configuration.manage"]);

    app = Fastify({ logger: false });
    await registerEmployeeLeaveRoutes(app, transactionPool, config);
    await registerLeaveBalanceLedgerAdminRoutes(app, transactionPool, config);
  });

  afterEach(async () => {
    try {
      await app?.close();
    } finally {
      if (client) {
        await client.query("ROLLBACK");
        client.release();
      }
      vi.useRealTimers();
    }
  });

  it("books a submission and its cancellation, and the balance is the sum of the entries", async () => {
    const before = await call("requester", "GET", "/leave/me/annual/ledger");
    expect(before.statusCode, before.body).toBe(200);
    expect(before.json()).toMatchObject({ year: 2099, balanceDays: 12 });
    expect(before.json().periods[0]).toMatchObject({ key: "JAN_MAR", status: "current", accruedDays: 3, balanceDays: 3 });
    expect((await entries("requester")).map((row) => `${row.type} ${row.quarter} ${row.days}`)).toEqual([
      "ACCRUAL APR_JUN 3", "ACCRUAL JAN_MAR 3", "ACCRUAL JUL_SEP 3", "ACCRUAL OCT_DEC 3",
    ]);

    // Monday 2 to Wednesday 4 February: three working days.
    const submitted = await submit("2099-02-02", "2099-02-04");
    expect(submitted.statusCode, submitted.body).toBe(201);
    const requestId = (submitted.json() as { id: string }).id;
    expect((await entries("requester")).filter((row) => row.requestId === requestId)).toEqual([
      { type: "USAGE", days: -3, quarter: "JAN_MAR", requestId },
    ]);

    const summary = await call("requester", "GET", "/leave/me/summary");
    expect(summary.statusCode, summary.body).toBe(200);
    expect(summary.json().annualLeave.availableNowDays).toBe(0);
    expect(summary.json().annualLedger.periods[0]).toMatchObject({ key: "JAN_MAR", usedDays: 3, balanceDays: 0 });
    expect(summary.json().annualLedger.balanceDays).toBe(9);

    const cancelled = await call("requester", "POST", `/leave/me/requests/${requestId}/cancel`, { reason: "Rencana berubah" });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    expect((await entries("requester")).filter((row) => row.requestId === requestId).map((row) => row.type))
      .toEqual(["USAGE", "USAGE_REVERSAL"]);

    // Reading again posts nothing new.
    const count = (await entries("requester")).length;
    const after = await call("requester", "GET", "/leave/me/annual/ledger");
    expect(after.json()).toMatchObject({ balanceDays: 12 });
    expect(after.json().entries).toHaveLength(count);
    expect((await entries("requester")).length).toBe(count);
  });

  it("gives the period limit exactly the figures the old leave_requests sum gave", async () => {
    // Across quarters and statuses: in review, approved, cancelled, rejected.
    const january = await submit("2099-01-19", "2099-01-20");
    const april = await submit("2099-04-06", "2099-04-08");
    const july = await submit("2099-07-06", "2099-07-06");
    const october = await submit("2099-10-05", "2099-10-07");
    for (const response of [january, april, july, october]) expect(response.statusCode, response.body).toBe(201);
    await client.query("UPDATE leave_requests SET status = 'approved' WHERE id = $1", [(april.json() as { id: string }).id]);
    await client.query("UPDATE leave_requests SET status = 'rejected' WHERE id = $1", [(july.json() as { id: string }).id]);
    await client.query("UPDATE leave_requests SET status = 'cancelled' WHERE id = $1", [(october.json() as { id: string }).id]);

    const legacy = await client.query<{ key: string; days: number }>(LEGACY_USAGE_SQL, [people.requester.employeeId, 2099]);
    const { rows: ledger } = await client.query<{ key: string; days: number }>(
      `SELECT quarter_key AS key, -sum(days)::int AS days FROM leave_balance_entries
       WHERE employee_id = $1 AND leave_year = 2099 AND entry_type IN ('OPENING', 'USAGE', 'USAGE_REVERSAL', 'ADJUSTMENT')
       GROUP BY quarter_key HAVING sum(days) <> 0`,
      [people.requester.employeeId],
    );
    const byKey = (rows: Array<{ key: string; days: number }>) =>
      Object.fromEntries(rows.map((row) => [row.key, row.days]));
    expect(byKey(ledger)).toEqual(byKey(legacy.rows));
    expect(byKey(ledger)).toEqual({ JAN_MAR: 2, APR_JUN: 3 });
  });

  it("moves an old request in as an OPENING entry shaped exactly like the usage the trigger books", async () => {
    const submitted = await submit("2099-02-02", "2099-02-04");
    expect(submitted.statusCode, submitted.body).toBe(201);
    const requestId = (submitted.json() as { id: string }).id;

    // The backfill statement of migration 0192, read as a query: what it would insert for this request.
    const migration = await readFile(new URL("../migrations/0192_leave_balance_ledger.sql", import.meta.url), "utf8");
    const backfill = /INSERT INTO leave_balance_entries \(\s*employee_id, leave_year, period_key, quarter_key, entry_type, days, effective_on,\s*leave_request_id, reason\s*\)\s*(SELECT[\s\S]*?)ON CONFLICT DO NOTHING;/.exec(migration);
    expect(backfill, "migration 0192 backfill statement").not.toBeNull();
    const { rows: opening } = await client.query(
      `SELECT * FROM (${backfill![1]!.replace(/;\s*$/, "")}) AS backfill(employee_id, leave_year, period_key, quarter_key,
         entry_type, days, effective_on, leave_request_id, reason)
       WHERE leave_request_id = $1`,
      [requestId],
    );
    const { rows: usage } = await client.query(
      `SELECT employee_id, leave_year, period_key, quarter_key, days, effective_on
       FROM leave_balance_entries WHERE leave_request_id = $1 AND entry_type = 'USAGE'`,
      [requestId],
    );
    expect(opening).toHaveLength(1);
    expect(opening[0]).toMatchObject({ ...usage[0], entry_type: "OPENING" });
  });

  it("lets HC correct a balance with a reason, never their own, and the period limit follows", async () => {
    const forbidden = await adjust("hcReader", "requester", {});
    expect(forbidden.statusCode).toBe(403);
    expect((await call(null, "POST", `/admin/leave/employees/${people.requester.employeeId}/annual-ledger/adjustments`, {})).statusCode)
      .toBe(401);

    const own = await adjust("hcAdmin", "hcAdmin", {});
    expect(own.statusCode).toBe(403);
    expect(own.json().code).toBe("LEAVE_BALANCE_SELF_ADJUSTMENT");

    expect((await adjust("hcAdmin", "requester", { days: 0 })).statusCode).toBe(400);
    expect((await adjust("hcAdmin", "requester", { reason: "pendek" })).statusCode).toBe(400);
    expect((await adjust("hcAdmin", "requester", { days: 13 })).statusCode).toBe(400);
    const wrongPeriod = await adjust("hcAdmin", "requester", { periodKey: "JAN_JUN" });
    expect(wrongPeriod.statusCode).toBe(409);
    expect(wrongPeriod.json().code).toBe("LEAVE_BALANCE_PERIOD_UNKNOWN");

    const idempotencyKey = randomUUID();
    const posted = await adjust("hcAdmin", "requester", { idempotencyKey });
    expect(posted.statusCode, posted.body).toBe(201);
    expect(posted.json().periods[0]).toMatchObject({ key: "JAN_MAR", adjustedDays: -2, balanceDays: 1 });
    const replay = await adjust("hcAdmin", "requester", { idempotencyKey });
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toMatchObject({ idempotentReplay: true, entryId: posted.json().entryId });
    expect((await adjust("hcAdmin", "requester", { idempotencyKey, days: -1 })).json().code)
      .toBe("LEAVE_BALANCE_IDEMPOTENCY_CONFLICT");

    const { rows: audit } = await client.query<{ payload: Record<string, unknown>; actor: string }>(
      `SELECT payload, actor_account_id AS actor FROM access_audit_events
       WHERE action = 'leave.balance.adjusted' AND entity_id = $1`,
      [people.requester.employeeId],
    );
    expect(audit).toEqual([
      { actor: people.hcAdmin.accountId, payload: { entryId: posted.json().entryId, year: 2099, periodKey: "JAN_MAR", days: -2 } },
    ]);
    const { rows: stored } = await client.query(
      `SELECT reason, created_by_account_id AS "createdBy" FROM leave_balance_entries WHERE id = $1`,
      [posted.json().entryId],
    );
    expect(stored[0]).toEqual({ reason: "Cuti Februari di sistem lama", createdBy: people.hcAdmin.accountId });

    // One day of the quarter is left: two are refused, one fits.
    const tooMany = await submit("2099-02-02", "2099-02-03");
    expect(tooMany.statusCode).toBe(409);
    expect(tooMany.json().code).toBe("PERIOD_LIMIT_EXCEEDED");
    expect((await submit("2099-02-02", "2099-02-02")).statusCode).toBe(201);

    // A reader sees the ledger and is told it cannot correct it.
    const read = await call("hcReader", "GET", `/admin/leave/employees/${people.requester.employeeId}/annual-ledger`);
    expect(read.statusCode, read.body).toBe(200);
    expect(read.json()).toMatchObject({ canAdjust: false, balanceDays: 9 });
    expect(read.json().entries.find((entry: { entryType: string }) => entry.entryType === "ADJUSTMENT"))
      .toMatchObject({ days: -2, postedByPerson: true, reason: "Cuti Februari di sistem lama" });
    expect((await call("requester", "GET", `/admin/leave/employees/${people.requester.employeeId}/annual-ledger`)).statusCode)
      .toBe(403);

    // Review #460 (DRAFT L8): reading posts rows, so only last year, this year and next year open.
    for (const response of [
      await adjust("hcAdmin", "requester", { year: 2097 }),
      await adjust("hcAdmin", "requester", { year: 2101 }),
      await call("hcReader", "GET", `/admin/leave/employees/${people.requester.employeeId}/annual-ledger?year=2097`),
      await call("requester", "GET", "/leave/me/annual/ledger?year=2097"),
    ]) {
      expect(response.statusCode, response.body).toBe(409);
      expect(response.json().code).toBe("LEAVE_BALANCE_YEAR_OUT_OF_RANGE");
    }
    expect((await call("hcReader", "GET", `/admin/leave/employees/${people.requester.employeeId}/annual-ledger?year=2098`)).statusCode)
      .toBe(200);
  });

  it("lets what is left of a closed quarter lapse when the ledger is read after it", async () => {
    expect((await submit("2099-02-02", "2099-02-02")).statusCode).toBe(201);
    const balance = await readAnnualLedgerBalance(transactionPool, {
      employeeId: people.requester.employeeId,
      employmentStartedOn: "2020-01-06",
      year: 2099,
      today: "2099-04-02",
      semesterEffectiveFrom: null,
    });
    expect(balance.periods[0]).toMatchObject({ key: "JAN_MAR", status: "closed", usedDays: 1, expiredDays: 2, balanceDays: 0 });
    expect(balance.periods[1]).toMatchObject({ key: "APR_JUN", status: "current", balanceDays: 3 });
    expect(balance.balanceDays).toBe(9);
  });

  it("never changes or removes an entry, except together with its employee", async () => {
    await call("requester", "GET", "/leave/me/annual/ledger");
    for (const statement of [
      "UPDATE leave_balance_entries SET days = 9 WHERE employee_id = $1",
      "DELETE FROM leave_balance_entries WHERE employee_id = $1",
    ]) {
      await client.query("SAVEPOINT guard");
      await expect(client.query(statement, [people.requester.employeeId])).rejects.toThrow(/append-only/);
      await client.query("ROLLBACK TO SAVEPOINT guard");
    }

    const bare = randomUUID();
    await client.query(
      `INSERT INTO employees(id, employee_number, full_name, status, started_on, leave_entitlement_group)
       VALUES ($1, $2, 'Pegawai sementara', 'active', '2020-01-06', 'non_education')`,
      [bare, `L011-${bare.slice(0, 8)}`],
    );
    await readAnnualLedgerBalance(transactionPool, {
      employeeId: bare, employmentStartedOn: "2020-01-06", year: 2099, today: "2099-01-05", semesterEffectiveFrom: null,
    });
    await client.query("DELETE FROM employees WHERE id = $1", [bare]);
    const { rows } = await client.query("SELECT 1 FROM leave_balance_entries WHERE employee_id = $1", [bare]);
    expect(rows).toEqual([]);
  });

  it("grants the correction permission to the HC administrator role only", async () => {
    const { rows } = await client.query<{ roleKey: string }>(
      `SELECT r.role_key AS "roleKey" FROM role_permissions rp JOIN roles r ON r.id = rp.role_id
       WHERE rp.permission_key = 'leave.balance.adjust' AND r.role_key NOT LIKE 'leave011-%'`,
    );
    expect(rows.map((row) => row.roleKey)).toEqual(["human_capital_admin"]);
  });
});
