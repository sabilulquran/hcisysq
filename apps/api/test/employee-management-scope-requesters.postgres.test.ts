// EMP-005 S2B §8.7, sisi pengaju: sebuah data pegawai yang ditandai "di luar pengelolaan HCIS"
// tidak dapat membuat pengajuan baru untuk dirinya sendiri di modul mana pun, dan pegawai
// MANAGED tidak terpengaruh.
//
// Pelengkap `employee-management-scope-consumers.postgres.test.ts`, yang menjaga sisi approver.
// Sebelum perbaikan ini, perjalanan dinas, uang muka, pinjaman, reimbursement, lembur, klarifikasi
// kehadiran, tukar shift, pengaturan kerja, penilaian diri, dan catatan pelatihan hanya memeriksa
// akun aktif + pegawai aktif, sehingga data yang ditandai tetap bisa mengajukan.
//
// Loopback CI database only; synthetic people; every write is rolled back.

import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { ApiConfig } from "../src/config/env.js";
import { registerAttendanceShiftSwapRoutes } from "../src/modules/attendance/shift-swap-routes.js";
import { registerWorkArrangementRoutes } from "../src/modules/attendance/work-arrangement-routes.js";
import { registerAttendanceWorkforceRoutes } from "../src/modules/attendance/workforce-routes.js";
import { AuthService, type AuthPrincipal } from "../src/modules/auth/service.js";
import { registerDocumentRoutes } from "../src/modules/documents/routes.js";
import {
  OUTSIDE_HCIS_CODE,
  OUTSIDE_HCIS_SELF_SERVICE_MESSAGE,
} from "../src/modules/employees/management-scope.js";
import { registerLoanRoutes } from "../src/modules/loans/routes.js";
import { registerPerformanceRoutes } from "../src/modules/performance/routes.js";
import { registerReimbursementRoutes } from "../src/modules/reimbursements/routes.js";
import { registerTrainingRoutes } from "../src/modules/training/routes.js";
import { registerTripAdvanceRoutes } from "../src/modules/trip-advances/routes.js";
import { registerTripRoutes } from "../src/modules/trips/routes.js";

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
    if (statement.startsWith("BEGIN")) return client.query(`SAVEPOINT scope_req_${++depth}`);
    if (statement.startsWith("COMMIT")) {
      const name = `scope_req_${depth}`;
      depth -= 1;
      return client.query(`RELEASE SAVEPOINT ${name}`);
    }
    if (statement.startsWith("ROLLBACK")) {
      const name = `scope_req_${depth}`;
      depth -= 1;
      await client.query(`ROLLBACK TO SAVEPOINT ${name}`);
      return client.query(`RELEASE SAVEPOINT ${name}`);
    }
    return client.query(text, values);
  };
  const handle = { query: run, release: () => {} };
  return { query: run, connect: async () => handle } as unknown as Pool;
}

function jakartaToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
}

function inDays(days: number): string {
  const base = new Date(`${jakartaToday()}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

/** The person filing is told the record is read-only and where to go next, never that the account is broken. */
const OUTSIDE_SELF_SERVICE_MESSAGE_EXPECTED =
  "Data Anda di luar pengelolaan HCIS, jadi pengajuan baru tidak dapat dibuat. Riwayat Anda tetap terbaca. Hubungi Human Capital bila ini keliru.";

interface Submission {
  /** Module label for the test name. */
  module: string;
  url: string;
  payload: () => object;
  /**
   * True when a MANAGED requester must get a successful answer. False when the endpoint needs
   * fixtures this suite deliberately does not build (a trip, an open review): the guard runs
   * before them, so the MANAGED case is asserted only to be refused for some *other* reason.
   */
  managedSucceeds: boolean;
}

describe.skipIf(!allowed)("EMP-005 S2B §8.7: a requester outside HCIS management files nothing new", () => {
  let pool: Pool;
  let client: PoolClient;
  let app: ReturnType<typeof Fastify>;
  let principal: AuthPrincipal;
  let requesterEmployeeId = "";

  beforeAll(() => { pool = new Pool({ connectionString: databaseUrl!, max: 1 }); });
  afterAll(async () => { await pool?.end(); });

  beforeEach(async () => {
    client = await pool.connect();
    await client.query("BEGIN");
    // LEGACY authority resolution is what production runs today.
    await client.query("DELETE FROM organization_rollout_settings");
    const unitId = randomUUID();
    await client.query(
      "INSERT INTO organizational_units(id, normalized_name, name) VALUES ($1, $2, 'Unit EMP-005 pengaju')",
      [unitId, `emp005-req-${unitId}`],
    );
    const people = {} as Record<"requester" | "manager" | "unitApprover", { employeeId: string; accountId: string }>;
    for (const who of ["manager", "unitApprover", "requester"] as const) {
      const employeeId = randomUUID();
      await client.query(
        `INSERT INTO employees(id, employee_number, full_name, status, started_on, organizational_unit_id)
         VALUES ($1, $2, $3, 'active', '2020-01-06', $4)`,
        [employeeId, `EMP005R-${employeeId.slice(0, 8)}`, `Pegawai ${who}`, unitId],
      );
      const accountId = randomUUID();
      await client.query(
        "INSERT INTO accounts(id, employee_id, email, principal_type, status) VALUES ($1, $2, $3, 'EMPLOYEE', 'active')",
        [accountId, employeeId, `emp005-req-${accountId}@example.invalid`],
      );
      people[who] = { employeeId, accountId };
    }
    await client.query(
      "UPDATE organizational_units SET leave_approver_employee_id = $2 WHERE id = $1",
      [unitId, people.unitApprover.employeeId],
    );
    await client.query(
      "UPDATE employees SET direct_manager_employee_id = $2 WHERE id = $1",
      [people.requester.employeeId, people.manager.employeeId],
    );
    requesterEmployeeId = people.requester.employeeId;
    principal = { id: people.requester.accountId, email: "requester@example.invalid", principalType: "EMPLOYEE" };

    const config = {
      NODE_ENV: "test", HOST: "127.0.0.1", PORT: 3001, DATABASE_URL: databaseUrl!,
      AUTH_MODE: "local", AUTH_ENCRYPTION_KEY: "14".repeat(32), AUTH_SESSION_TTL_HOURS: 8,
    } as ApiConfig;
    const auth = {
      getSession: async () => ({ principal, expiresAt: "2099-01-01T00:00:00Z" }),
      getAuthorizationContext: async () => ({ organizationPermissions: [] }),
    } as never;
    const transactionPool = savepointPool(client);
    app = Fastify({ logger: false });
    await registerTripRoutes(app, transactionPool, config, auth);
    await registerTripAdvanceRoutes(app, transactionPool, config, auth);
    await registerLoanRoutes(app, transactionPool, config, auth);
    await registerReimbursementRoutes(app, transactionPool, config, auth);
    await registerWorkArrangementRoutes(app, transactionPool, config, auth);
    await registerPerformanceRoutes(app, transactionPool, config, auth);
    await registerTrainingRoutes(app, transactionPool, config, auth);
    await registerDocumentRoutes(app, transactionPool, config, auth);
  });

  afterEach(async () => {
    try { await app?.close(); } finally {
      if (client) { await client.query("ROLLBACK"); client.release(); }
    }
  });

  async function mark() {
    await client.query(
      `UPDATE employees
          SET management_scope = 'OUTSIDE_HCIS', management_scope_reason = 'PENGURUS_YAYASAN',
              management_scope_note = 'Dikonfirmasi HC (sintetis)', management_scope_marked_at = now()
        WHERE id = $1`,
      [requesterEmployeeId],
    );
  }

  const submissions: Submission[] = [
    {
      module: "perjalanan dinas (pratinjau)",
      url: "/trips/me/preview",
      payload: () => ({ startOn: inDays(7), endOn: inDays(8) }),
      managedSucceeds: true,
    },
    {
      module: "perjalanan dinas (kirim)",
      url: "/trips/me",
      payload: () => ({
        startOn: inDays(7), endOn: inDays(8), destination: "Surabaya",
        purpose: "Pelatihan guru di sekolah mitra", idempotencyKey: randomUUID(),
      }),
      managedSucceeds: true,
    },
    {
      module: "uang muka perjalanan",
      url: "/trip-advances/me",
      // The trip does not exist: a MANAGED requester must fall through to the trip check.
      payload: () => ({
        businessTripId: randomUUID(), wilayah: "LUAR_DAERAH", amount: 500_000,
        purpose: "Uang muka perjalanan dinas sintetis", idempotencyKey: randomUUID(),
      }),
      managedSucceeds: false,
    },
    {
      module: "pinjaman (pratinjau)",
      url: "/loans/me/preview",
      payload: () => ({ principal: 1_000_000, tenorMonths: 3 }),
      managedSucceeds: true,
    },
    {
      module: "pinjaman (kirim)",
      url: "/loans/me",
      payload: () => ({
        principal: 1_000_000, tenorMonths: 3, purpose: "Biaya perbaikan rumah",
        idempotencyKey: randomUUID(),
      }),
      managedSucceeds: true,
    },
    {
      module: "reimbursement (draf baru)",
      url: "/reimbursements/me",
      payload: () => ({
        title: "Transport kunjungan unit",
        items: [{ category: "TRANSPORT", expenseDate: inDays(-2), description: "Ongkos perjalanan", amount: 150_000 }],
        idempotencyKey: randomUUID(),
      }),
      managedSucceeds: true,
    },
    {
      module: "pengaturan kerja (pratinjau)",
      url: "/attendance/arrangements/me/preview",
      payload: () => ({ type: "REMOTE_WORK", startOn: inDays(3), endOn: inDays(3) }),
      managedSucceeds: true,
    },
    {
      module: "pengaturan kerja (kirim)",
      url: "/attendance/arrangements/me",
      payload: () => ({
        type: "REMOTE_WORK", startOn: inDays(3), endOn: inDays(3), location: "Rumah",
        purpose: "Menyelesaikan laporan bulanan", idempotencyKey: randomUUID(),
      }),
      managedSucceeds: true,
    },
    {
      module: "penilaian diri",
      // The review does not exist: a MANAGED requester must fall through to the review check.
      url: `/performance/me/${randomUUID()}/self-assessment`,
      payload: () => ({ scores: { "kriteria-1": 3 }, note: "Capaian bulan ini" }),
      managedSucceeds: false,
    },
    {
      // The one that ends in a numbered letter issued in the foundation's name.
      module: "permintaan surat (DOC-001)",
      url: "/documents/me/requests",
      payload: () => ({ documentCode: "KETERANGAN_KERJA", purpose: "Untuk keperluan pengajuan kredit." }),
      managedSucceeds: true,
    },
    {
      module: "catatan pelatihan eksternal",
      url: "/training/me/records",
      payload: () => ({
        title: "Pelatihan tahsin lanjutan", category: "QURANIC", organizer: "Lembaga mitra",
        description: "Pelatihan dua hari", startOn: inDays(-5), endOn: inDays(-4), hours: 8,
        idempotencyKey: randomUUID(),
      }),
      managedSucceeds: true,
    },
  ];

  for (const submission of submissions) {
    it(`${submission.module}: ditolak setelah ditandai, berjalan untuk pegawai MANAGED`, async () => {
      const managed = await app.inject({ method: "POST", url: submission.url, payload: submission.payload() });
      if (submission.managedSucceeds) {
        expect(managed.statusCode, managed.body).toBeLessThan(300);
      } else {
        // Whatever stops a MANAGED requester here, it is never the EMP-005 refusal.
        expect(managed.json().code, managed.body).not.toBe(OUTSIDE_HCIS_CODE);
      }

      await mark();
      const refused = await app.inject({ method: "POST", url: submission.url, payload: submission.payload() });
      expect(refused.statusCode, refused.body).toBe(409);
      expect(refused.json()).toMatchObject({
        code: OUTSIDE_HCIS_CODE,
        message: OUTSIDE_SELF_SERVICE_MESSAGE_EXPECTED,
      });
    });
  }

  it("reimbursement: draf yang dibuat sebelum penandaan tetap terbaca, tetapi tidak dapat dikirim", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/reimbursements/me",
      payload: {
        title: "Transport kunjungan unit",
        items: [{ category: "TRANSPORT", expenseDate: inDays(-2), description: "Ongkos perjalanan", amount: 150_000 }],
        idempotencyKey: randomUUID(),
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const claimId = created.json().id as string;

    await mark();
    const readable = await app.inject({ method: "GET", url: `/reimbursements/me/${claimId}` });
    expect(readable.statusCode, readable.body).toBe(200);

    const refused = await app.inject({ method: "POST", url: `/reimbursements/me/${claimId}/submit` });
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json().code).toBe(OUTSIDE_HCIS_CODE);
  });

  it("perjalanan dinas: ulangan kunci idempotensi dari sebelum penandaan tetap menjawab", async () => {
    const payload = {
      startOn: inDays(7), endOn: inDays(8), destination: "Surabaya",
      purpose: "Pelatihan guru di sekolah mitra", idempotencyKey: randomUUID(),
    };
    const first = await app.inject({ method: "POST", url: "/trips/me", payload });
    expect(first.statusCode, first.body).toBe(201);

    await mark();
    const replay = await app.inject({ method: "POST", url: "/trips/me", payload });
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toMatchObject({ id: first.json().id, idempotentReplay: true });

    // A fresh key is a new request and is refused.
    const fresh = await app.inject({
      method: "POST",
      url: "/trips/me",
      payload: { ...payload, startOn: inDays(14), endOn: inDays(15), idempotencyKey: randomUUID() },
    });
    expect(fresh.statusCode, fresh.body).toBe(409);
    expect(fresh.json().code).toBe(OUTSIDE_HCIS_CODE);
  });

  it("permintaan surat: pesannya menyebut langkah berikutnya, bukan akun yang rusak", async () => {
    // Pinned here rather than compared to itself: the wording is the point of this test, so a
    // change to the shared constant has to be a deliberate change to this line too.
    expect(OUTSIDE_HCIS_SELF_SERVICE_MESSAGE).toBe(OUTSIDE_SELF_SERVICE_MESSAGE_EXPECTED);

    await mark();
    const refused = await app.inject({
      method: "POST",
      url: "/documents/me/requests",
      payload: { documentCode: "KETERANGAN_KERJA", purpose: "Untuk keperluan pengajuan kredit." },
    });
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json().message).toBe(OUTSIDE_SELF_SERVICE_MESSAGE_EXPECTED);
    expect(refused.json().message).toContain("Hubungi Human Capital");
    // The refusal never claims the account is inactive.
    expect(refused.json().message).not.toContain("tidak aktif");

    // Reading the letters and requests already there is untouched.
    const list = await app.inject({ method: "GET", url: "/documents/me/requests" });
    expect(list.statusCode, list.body).toBe(200);
  });

  it("perjalanan dinas: riwayat sebelum penandaan tetap terbaca", async () => {
    const submitted = await app.inject({
      method: "POST",
      url: "/trips/me",
      payload: {
        startOn: inDays(7), endOn: inDays(8), destination: "Surabaya",
        purpose: "Pelatihan guru di sekolah mitra", idempotencyKey: randomUUID(),
      },
    });
    expect(submitted.statusCode, submitted.body).toBe(201);

    await mark();
    const list = await app.inject({ method: "GET", url: "/trips/me" });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json().items).toHaveLength(1);
  });
});

// Overtime, attendance clarification and shift swap build their own AuthService, so they need a
// real session cookie rather than an injected principal.
describe.skipIf(!allowed)("EMP-005 S2B §8.7: attendance self-service refuses a marked requester", () => {
  let pool: Pool;
  let client: PoolClient;
  let app: ReturnType<typeof Fastify>;
  let employeeId = "";
  let counterpartEmployeeId = "";
  let cookie = "";

  beforeAll(() => { pool = new Pool({ connectionString: databaseUrl!, max: 1 }); });
  afterAll(async () => { await pool?.end(); });

  beforeEach(async () => {
    client = await pool.connect();
    await client.query("BEGIN");
    await client.query("DELETE FROM organization_rollout_settings");
    const unitId = randomUUID();
    await client.query(
      "INSERT INTO organizational_units(id, normalized_name, name) VALUES ($1, $2, 'Unit EMP-005 kehadiran')",
      [unitId, `emp005-att-${unitId}`],
    );
    const config = {
      NODE_ENV: "test", HOST: "127.0.0.1", PORT: 3001, DATABASE_URL: databaseUrl!,
      AUTH_MODE: "local", AUTH_ENCRYPTION_KEY: "15".repeat(32), AUTH_SESSION_TTL_HOURS: 8,
    } as ApiConfig;
    const transactionPool = savepointPool(client);
    const auth = new AuthService(transactionPool, config.AUTH_ENCRYPTION_KEY!, 8, false);
    const ids: string[] = [];
    for (const who of ["requester", "counterpart"] as const) {
      const id = randomUUID();
      await client.query(
        `INSERT INTO employees(id, employee_number, full_name, status, started_on, organizational_unit_id)
         VALUES ($1, $2, $3, 'active', '2020-01-06', $4)`,
        [id, `EMP005A-${id.slice(0, 8)}`, `Pegawai ${who}`, unitId],
      );
      const accountId = randomUUID();
      await client.query(
        "INSERT INTO accounts(id, employee_id, email, principal_type, status) VALUES ($1, $2, $3, 'EMPLOYEE', 'active')",
        [accountId, id, `emp005-att-${accountId}@example.invalid`],
      );
      if (who === "requester") {
        const session = await auth.createSessionForAccountId(accountId, {
          ipAddress: "127.0.0.1", userAgent: "rollback-only-emp005-requester-test",
        });
        cookie = session.setCookie.split(";")[0]!;
      }
      ids.push(id);
    }
    [employeeId, counterpartEmployeeId] = ids as [string, string];
    // The counterpart reports to the session's employee, so a supervisor overtime order for them
    // passes the subordinate check and reaches the EMP-005 check behind it.
    await client.query(
      "UPDATE employees SET direct_manager_employee_id = $2 WHERE id = $1",
      [counterpartEmployeeId, employeeId],
    );

    app = Fastify({ logger: false });
    await registerAttendanceWorkforceRoutes(app, transactionPool, config);
    await registerAttendanceShiftSwapRoutes(app, transactionPool, config);
  });

  afterEach(async () => {
    try { await app?.close(); } finally {
      if (client) { await client.query("ROLLBACK"); client.release(); }
    }
  });

  async function markEmployee(id: string) {
    await client.query(
      `UPDATE employees
          SET management_scope = 'OUTSIDE_HCIS', management_scope_reason = 'BUMY',
              management_scope_note = 'Dikonfirmasi HC (sintetis)', management_scope_marked_at = now()
        WHERE id = $1`,
      [id],
    );
  }

  const mark = () => markEmployee(employeeId);

  function post(url: string, payload: object) {
    return app.inject({ method: "POST", url, headers: { cookie }, payload });
  }

  /** A seven-day schedule pattern for the session's employee, and today as a working day. */
  async function scheduleToday() {
    const account = await client.query<{ id: string }>("SELECT id FROM accounts WHERE employee_id = $1", [employeeId]);
    const accountId = account.rows[0]!.id;
    const templateId = randomUUID();
    await client.query(
      `INSERT INTO attendance_schedule_templates (id, name, start_time, end_time, created_by_account_id)
       VALUES ($1, 'Synthetic Clarification Shift', '07:00', '16:00', $2)`,
      [templateId, accountId],
    );
    await client.query(
      `INSERT INTO attendance_schedule_versions (id, schedule_template_id, version, name, start_time, end_time, end_day_offset, effective_from, created_by_account_id)
       VALUES ($1, $2, 1, 'Synthetic Clarification Shift', '07:00', '16:00', 0, '2000-01-01T00:00:00Z', $3)`,
      [randomUUID(), templateId, accountId],
    );
    await client.query(
      `INSERT INTO attendance_schedule_assignments (id, employee_id, schedule_template_id, weekday_mask, effective_from, created_by_account_id)
       VALUES ($1, $2, $3, 127, '2020-01-06', $4)`,
      [randomUUID(), employeeId, templateId, accountId],
    );
    await setCalendar(true);
  }

  async function setCalendar(isWorkingDay: boolean) {
    await client.query(
      `INSERT INTO leave_calendar_exceptions (calendar_date, is_working_day, label) VALUES ($1::date, $2, 'Synthetic')
       ON CONFLICT (calendar_date) DO UPDATE SET is_working_day = EXCLUDED.is_working_day`,
      [jakartaToday(), isWorkingDay],
    );
  }

  it("klarifikasi kehadiran: dicatat untuk pegawai MANAGED, ditolak setelah ditandai", async () => {
    const body = {
      workDate: jakartaToday(), kind: "machine_issue", mode: "justification",
      reason: "Mesin absen tidak membaca sidik jari.",
    };
    await scheduleToday();
    const managed = await post("/attendance/clarifications", body);
    expect(managed.statusCode, managed.body).toBe(201);

    await mark();
    const refused = await post("/attendance/clarifications", body);
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json().code).toBe(OUTSIDE_HCIS_CODE);
  });

  // ATT-011 §10.2a (owner decision 2027-01-02): any scheduled working day in the window may be
  // clarified; a date without a schedule and a calendar holiday may not, and nothing is written.
  it("klarifikasi kehadiran: tanggal tanpa jadwal dan hari libur ditolak, hari kerja berjadwal diterima", async () => {
    const body = {
      workDate: jakartaToday(), kind: "machine_issue", mode: "justification",
      reason: "Mesin absen tidak membaca sidik jari.",
    };
    const unscheduled = await post("/attendance/clarifications", body);
    expect(unscheduled.statusCode, unscheduled.body).toBe(422);
    expect(unscheduled.json().code).toBe("CLARIFICATION_DAY_OFF");

    await scheduleToday();
    await setCalendar(false);
    const holiday = await post("/attendance/clarifications", body);
    expect(holiday.statusCode, holiday.body).toBe(422);
    expect(holiday.json().code).toBe("CLARIFICATION_DAY_OFF");
    const written = await client.query("SELECT count(*)::int AS n FROM attendance_clarifications WHERE employee_id = $1", [employeeId]);
    expect(written.rows[0].n).toBe(0);

    await setCalendar(true);
    const workday = await post("/attendance/clarifications", body);
    expect(workday.statusCode, workday.body).toBe(201);
  });

  it("lembur: pengajuan sendiri ditolak setelah ditandai", async () => {
    const body = { workDate: jakartaToday(), requestedMinutes: 60, note: "Menyelesaikan laporan." };
    const managed = await post("/attendance/overtime", body);
    // No schedule is seeded here, so a MANAGED requester is stopped by an overtime rule —
    // never by the EMP-005 refusal.
    expect(managed.json().code, managed.body).not.toBe(OUTSIDE_HCIS_CODE);

    await mark();
    const refused = await post("/attendance/overtime", body);
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json().code).toBe(OUTSIDE_HCIS_CODE);
  });

  // The reviewer's second finding: both HC routes acting for someone else already refuse a marked
  // subject, and since owner D-20 the person cannot file it themselves — so without this the
  // supervisor was the only way left to create the row.
  it("perintah lembur atasan: ditolak untuk bawahan yang ditandai", async () => {
    const body = {
      employeeIds: [counterpartEmployeeId],
      workDate: jakartaToday(),
      requestedMinutes: 60,
      note: "Menyelesaikan laporan bulanan unit.",
    };
    const managed = await post("/attendance/team-overtime/orders", body);
    // No schedule is seeded, so a MANAGED subordinate is stopped by an overtime rule, never by EMP-005.
    expect(managed.json().code, managed.body).not.toBe(OUTSIDE_HCIS_CODE);

    await markEmployee(counterpartEmployeeId);
    const refused = await post("/attendance/team-overtime/orders", body);
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json().code).toBe(OUTSIDE_HCIS_CODE);
    expect(refused.json().employees).toEqual([{ employeeId: counterpartEmployeeId }]);
    // The supervisor is reading, about someone else: the administrator wording, never "Data Anda".
    expect(refused.json().message).toBe("Data ini di luar pengelolaan HCIS dan hanya dapat dibaca.");
    expect(refused.json().message).not.toBe(OUTSIDE_SELF_SERVICE_MESSAGE_EXPECTED);
  });

  it("perintah lembur atasan: bukan bawahan ditolak 403 sebelum EMP-005 sempat menjawab", async () => {
    // Authorization first: someone who is not your subordinate must not become a way to learn that
    // a given employee is marked.
    const stranger = randomUUID();
    await client.query(
      `INSERT INTO employees(id, employee_number, full_name, status, started_on)
       VALUES ($1, $2, 'Pegawai luar tim', 'active', '2020-01-06')`,
      [stranger, `EMP005X-${stranger.slice(0, 8)}`],
    );
    await markEmployee(stranger);
    const refused = await post("/attendance/team-overtime/orders", {
      employeeIds: [stranger],
      workDate: jakartaToday(),
      requestedMinutes: 60,
      note: "Menyelesaikan laporan bulanan unit.",
    });
    expect(refused.statusCode, refused.body).toBe(403);
    expect(refused.json().code).toBe("OVERTIME_NOT_SUBORDINATE");
  });

  it("tukar shift: pengajuan ditolak setelah ditandai", async () => {
    const body = { workDate: inDays(1), counterpartEmployeeId };
    const managed = await post("/attendance/shift-swaps", body);
    expect(managed.json().code, managed.body).not.toBe(OUTSIDE_HCIS_CODE);

    await mark();
    const refused = await post("/attendance/shift-swaps", body);
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json().code).toBe(OUTSIDE_HCIS_CODE);
  });
});
