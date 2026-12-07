// ORG-004 D-R10 (DRAFT, 2026-12-03): pembaca atasan langsung yang tidak punya kunci rollout sendiri
// mengikuti bagan pada scope STRUCTURE dan tetap memakai kolom lama pada LEGACY/SHADOW.
//
//   Yayasan Sintetis
//   └── Unit Sintetis           ← kursi Kepala, dijabat `newBoss`; `staff` dan `bare` anggota unit
//
// Kolom lama: `staff.direct_manager_employee_id = oldBoss`; `bare` tidak punya kolom atasan.
// Semua baris sintetis, satu transaksi per uji yang selalu di-ROLLBACK.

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
    async getAuthorizationContext() { return { organizationPermissions: [] }; }
  }
  return { ...actual, AuthService: FakeAuthService };
});

const { registerAttendanceWorkforceRoutes } = await import("../src/modules/attendance/workforce-routes.js");
const { lineManagerOf, lineReportsOf } = await import("../src/modules/organization/structure-line.js");
const { loadBoardAggregates } = await import("../src/modules/board/aggregates.js");

const config = {
  NODE_ENV: "test", HOST: "127.0.0.1", PORT: 3001, DATABASE_URL: "postgres://unused",
  AUTH_ENCRYPTION_KEY: "11".repeat(32), AUTH_SESSION_TTL_HOURS: 8,
} as ApiConfig;

const PEOPLE = ["oldBoss", "newBoss", "staff", "bare"] as const;
type Person = (typeof PEOPLE)[number];

describe.skipIf(!allowed)("ORG-004 D-R10 pembaca atasan tanpa kunci rollout (PostgreSQL)", () => {
  let pool: Pool;
  let client: PoolClient;
  let app: ReturnType<typeof Fastify>;
  const ids = {} as Record<Person, string>;
  const accounts = {} as Record<Person, string>;
  const nodes = { root: "", unit: "" };
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());

  beforeAll(() => { pool = new Pool({ connectionString: databaseUrl!, max: 1 }); });
  afterAll(async () => { await pool?.end(); });

  async function rollout(workflowKey: string, mode: "SHADOW" | "STRUCTURE") {
    await client.query(
      `INSERT INTO organization_rollout_settings (id, workflow_key, node_key, mode, effective_from, reason, changed_by_account_id)
       VALUES ($1,$2,$3,$4,'2020-01-01','Uji D-R10 sintetis',$5)`,
      [randomUUID(), workflowKey, nodes.unit, mode, accounts.newBoss],
    );
  }

  const as = (who: Person) => (method: "GET" | "POST", url: string, payload?: Record<string, unknown>) =>
    app.inject({ method, url, headers: { cookie: `hcis_session=${accounts[who]}` }, ...(payload ? { payload } : {}) });
  const subordinates = async (who: Person) =>
    ((await as(who)("GET", `/attendance/team-overtime/subordinates?workDate=${today}`)).json().items as Array<{ id: string }>).map((item) => item.id);

  beforeEach(async () => {
    client = await pool.connect();
    await client.query("BEGIN");
    const stack: string[] = [];
    let sequence = 0;
    const query = async (text: string, values?: unknown[]) => {
      const command = text.trim().toUpperCase();
      if (command === "BEGIN") {
        const savepoint = `r10_${++sequence}`;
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
    await client.query("DELETE FROM organization_rollout_settings");

    for (const who of PEOPLE) { ids[who] = randomUUID(); accounts[who] = randomUUID(); }
    for (const who of PEOPLE) {
      await client.query(
        `INSERT INTO employees (id, employee_number, full_name, status, started_on, direct_manager_employee_id)
         VALUES ($1, $2, $3, 'active', '2020-01-06', $4)`,
        [ids[who], `R10-${ids[who].slice(0, 8)}`, `Pegawai ${who}`, who === "staff" ? ids.oldBoss : null],
      );
      await client.query(
        "INSERT INTO accounts (id, employee_id, email, principal_type, status) VALUES ($1, $2, $3, 'EMPLOYEE', 'active')",
        [accounts[who], ids[who], `r10-${accounts[who]}@example.invalid`],
      );
    }

    const changeSet = randomUUID();
    await client.query(
      `INSERT INTO organization_change_sets (id, name, effective_on, status, created_by_account_id, validated_at, published_at)
       VALUES ($1,'Struktur uji D-R10','2020-01-01'::date,'PUBLISHED',$2, now(), now())`,
      [changeSet, accounts.newBoss],
    );
    nodes.root = randomUUID();
    nodes.unit = randomUUID();
    for (const [key, parent, name] of [["root", null, "Yayasan Sintetis"], ["unit", "root", "Unit Sintetis"]] as const) {
      await client.query(
        `INSERT INTO organization_nodes (id, change_set_id, stable_key, name, node_type, parent_node_key, effective_from)
         VALUES ($1,$2,$3,$4,'UNIT',$5,'2020-01-01')`,
        [randomUUID(), changeSet, nodes[key], name, parent ? nodes[parent] : null],
      );
    }
    const head = randomUUID();
    await client.query(
      `INSERT INTO organization_positions (id, change_set_id, stable_key, node_key, title, parent_position_key, effective_from, vacancy_policy)
       VALUES ($1,$2,$3,$4,'Kepala Unit Sintetis',NULL,'2020-01-01','BLOCK')`,
      [randomUUID(), changeSet, head, nodes.unit],
    );
    await client.query(
      `INSERT INTO organization_incumbencies (id, change_set_id, position_key, employee_id, kind, effective_from)
       VALUES ($1,$2,$3,$4,'PRIMARY','2020-01-01')`,
      [randomUUID(), changeSet, head, ids.newBoss],
    );
    await client.query(
      `INSERT INTO organization_authority_bindings (id, change_set_id, subject_kind, subject_key, binding_type, target_position_key, vacancy_policy, effective_from)
       VALUES ($1,$2,'NODE',$3,'LEADER',$4,'BLOCK','2020-01-01')`,
      [randomUUID(), changeSet, nodes.unit, head],
    );
    for (const [who, node] of [["staff", nodes.unit], ["bare", nodes.unit], ["newBoss", nodes.root], ["oldBoss", nodes.root]] as const) {
      await client.query(
        `INSERT INTO organization_memberships (id, change_set_id, employee_id, node_key, is_primary, effective_from)
         VALUES ($1,$2,$3,$4,true,'2020-01-01')`,
        [randomUUID(), changeSet, ids[who], node],
      );
    }

    app = Fastify({ logger: false });
    await registerAttendanceWorkforceRoutes(app, transactionPool, config, {
      calculationRunner: { kick: vi.fn(), recoverInterrupted: vi.fn(async () => 0), idle: vi.fn(async () => undefined) },
    });
  });

  afterEach(async () => {
    await app?.close();
    await client.query("ROLLBACK");
    client.release();
  });

  it("LEGACY dan SHADOW: daftar bawahan lembur tetap dari kolom lama", async () => {
    expect(await subordinates("oldBoss")).toEqual([ids.staff]);
    expect(await subordinates("newBoss")).toEqual([]);
    await rollout("OVERTIME", "SHADOW");
    expect(await subordinates("oldBoss")).toEqual([ids.staff]);
    expect(await subordinates("newBoss")).toEqual([]);
  });

  it("STRUCTURE: daftar bawahan dan perintah lembur dari bagan; kolom lama tidak dibaca lagi untuk scope itu", async () => {
    await rollout("OVERTIME", "STRUCTURE");
    expect((await subordinates("newBoss")).sort()).toEqual([ids.staff, ids.bare].sort());
    expect(await subordinates("oldBoss")).toEqual([]);
    expect((await as("newBoss")("GET", "/attendance/team-overtime")).json()).toMatchObject({ isSupervisor: true });

    const ordered = await as("newBoss")("POST", "/attendance/team-overtime/orders", {
      employeeIds: [ids.bare], workDate: today, requestedMinutes: 60, note: "Persiapan acara sintetis",
    });
    expect(ordered.statusCode, ordered.body).toBe(201);
    const refused = await as("oldBoss")("POST", "/attendance/team-overtime/orders", {
      employeeIds: [ids.staff], workDate: today, requestedMinutes: 60, note: "Persiapan acara sintetis",
    });
    expect(refused.statusCode).toBe(403);
  });

  it("pengajuan yang sudah tersimpan tidak ikut pindah saat scope berubah (snapshot-on-submit)", async () => {
    const submitted = await as("staff")("POST", "/attendance/overtime", { workDate: today, requestedMinutes: 90, note: "Rapat sintetis" });
    expect(submitted.statusCode, submitted.body).toBe(201);
    const id = submitted.json().id as string;
    await rollout("OVERTIME", "STRUCTURE");
    const stored = await client.query("SELECT supervisor_employee_id AS s FROM attendance_overtime_requests WHERE id = $1", [id]);
    expect(stored.rows[0].s).toBe(ids.oldBoss);
    // Atasan lama tetap melihat dan memutus pengajuan yang dirutekan kepadanya.
    expect((await as("oldBoss")("GET", "/attendance/team-overtime")).json()).toMatchObject({ isSupervisor: true });
    const decided = await as("oldBoss")("POST", `/attendance/team-overtime/${id}/decision`, { decision: "approve" });
    expect(decided.statusCode, decided.body).toBe(200);
  });

  it("STRUCTURE dengan atasan bagan yang akunnya belum aktif: tidak jatuh diam-diam ke kolom lama", async () => {
    await rollout("OVERTIME", "STRUCTURE");
    await client.query("UPDATE accounts SET status = 'invited' WHERE id = $1", [accounts.newBoss]);
    expect(await lineReportsOf(client, { workflowKey: "OVERTIME", managerEmployeeId: ids.oldBoss, effectiveDate: today })).toEqual([]);
    const answer = await lineManagerOf(client, {
      workflowKey: "OVERTIME", employeeId: ids.staff, effectiveDate: today, legacyManagerEmployeeId: ids.oldBoss,
    });
    expect(answer).toMatchObject({ employeeId: null, source: "STRUCTURE", unresolvedCode: "AUTHORITY_INELIGIBLE" });
  });

  it("mode campuran: kunci lain tetap pada sumbernya sendiri", async () => {
    await rollout("OVERTIME", "STRUCTURE");
    const forLeave = await lineManagerOf(client, {
      workflowKey: "leave.annual", employeeId: ids.staff, effectiveDate: today, legacyManagerEmployeeId: ids.oldBoss,
    });
    expect(forLeave).toEqual({ employeeId: ids.oldBoss, source: "LEGACY", unresolvedCode: null });
    const forOvertime = await lineManagerOf(client, {
      workflowKey: "OVERTIME", employeeId: ids.staff, effectiveDate: today, legacyManagerEmployeeId: ids.oldBoss,
    });
    expect(forOvertime).toEqual({ employeeId: ids.newBoss, source: "STRUCTURE", unresolvedCode: null });
  });

  it("metrik Portal Organ: pegawai scope STRUCTURE tanpa kolom lama dihitung punya atasan dari bagan", async () => {
    const before = (await loadBoardAggregates(client)).approvalReadiness;
    await rollout("leave.annual", "STRUCTURE");
    const after = (await loadBoardAggregates(client)).approvalReadiness;
    // `bare` kini punya atasan dari bagan; `staff` sudah punya dari kolom lama dan tetap punya.
    expect(after.withDirectManager - before.withDirectManager).toBe(1);
    expect(after.withoutDirectManager - before.withoutDirectManager).toBe(-1);
    expect(after.activeEmployees).toBe(before.activeEmployees);
  });
});
