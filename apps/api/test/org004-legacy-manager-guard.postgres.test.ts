// ORG-004 D-R11 (DRAFT, 2026-12-03): kolom atasan lama berhenti menjadi input kedua â€” tetapi hanya
// ketika tidak satu pun alur masih membacanya. Selama mode campuran, penulisan tetap terbuka;
// mengakhiri baris rollout (D-R4) membuka kembali penulisan dan kolom lama tidak pernah diubah.
//
//   Yayasan Sintetis (root)       â† `hc`, `boss` anggota
//   â””â”€â”€ Unit Sintetis             â† `staff` anggota
//
// Database loopback saja; semua orang sintetis; satu transaksi per uji yang selalu di-ROLLBACK.

import { randomUUID } from "node:crypto";

import Fastify from "fastify";
import { Pool, type PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { ApiConfig } from "../src/config/env.js";
import { buildManagerAssignmentPreview } from "../src/modules/employees/application/manager-assignment-batch.js";
import { registerOrgAccessAdminRoutes } from "../src/modules/employees/admin-org-access-routes.js";
import { AuthService } from "../src/modules/auth/service.js";
import { registerLeaveAdminRoutes } from "../src/modules/leave/admin-routes.js";
import {
  LEGACY_COLUMN_READER_KEYS,
  legacyColumnReaders,
} from "../src/modules/organization/legacy-manager-guard.js";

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
    if (statement.startsWith("BEGIN")) return client.query(`SAVEPOINT r11_sp_${++depth}`);
    if (statement.startsWith("COMMIT")) {
      const name = `r11_sp_${depth}`;
      depth -= 1;
      return client.query(`RELEASE SAVEPOINT ${name}`);
    }
    if (statement.startsWith("ROLLBACK")) {
      const name = `r11_sp_${depth}`;
      depth -= 1;
      await client.query(`ROLLBACK TO SAVEPOINT ${name}`);
      return client.query(`RELEASE SAVEPOINT ${name}`);
    }
    return client.query(text, values);
  };
  const handle = { query: run, release: () => undefined };
  return { query: run, connect: async () => handle } as unknown as Pool;
}

const PEOPLE = ["hc", "boss", "oldBoss", "staff"] as const;
type Person = (typeof PEOPLE)[number];

describe.skipIf(!allowed)("ORG-004 D-R11 penjagaan kolom atasan lama (PostgreSQL)", () => {
  let pool: Pool;
  let client: PoolClient;
  let db: Pool;
  let app: ReturnType<typeof Fastify>;
  const ids = {} as Record<Person, string>;
  const numbers = {} as Record<Person, string>;
  let hcAccount = "";
  let cookie = "";
  let legacyUnit = "";
  const nodes = { root: "", unit: "" };

  beforeAll(() => { pool = new Pool({ connectionString: databaseUrl!, max: 1 }); });
  afterAll(async () => { await pool?.end(); });

  /** Satu baris rollout per kunci pada root; mengembalikan id barisnya supaya dapat diakhiri. */
  async function rollout(keys: readonly string[], mode: "SHADOW" | "STRUCTURE") {
    const rows: string[] = [];
    for (const key of keys) {
      const id = randomUUID();
      await client.query(
        `INSERT INTO organization_rollout_settings (id, workflow_key, node_key, mode, effective_from, reason, changed_by_account_id)
         VALUES ($1,$2,$3,$4,'2020-01-01','Uji D-R11 sintetis',$5)`,
        [id, key, nodes.root, mode, hcAccount],
      );
      rows.push(id);
    }
    return rows;
  }

  const patchManager = (managerEmployeeId: string | null) => app.inject({
    method: "PATCH", url: `/admin/employees/${ids.staff}/manager`, headers: { cookie }, payload: { managerEmployeeId },
  });
  const patchUnitApprover = (employeeId: string | null) => app.inject({
    method: "PATCH", url: `/admin/leave/units/${legacyUnit}/approver`, headers: { cookie }, payload: { employeeId },
  });
  const legacyManagerOfStaff = async () =>
    (await client.query("SELECT direct_manager_employee_id AS m FROM employees WHERE id = $1", [ids.staff])).rows[0].m as string | null;
  const auditCount = async (action: string) =>
    Number((await client.query(
      "SELECT count(*) AS n FROM access_audit_events WHERE actor_account_id = $1 AND action = $2",
      [hcAccount, action],
    )).rows[0].n);

  beforeEach(async () => {
    client = await pool.connect();
    await client.query("BEGIN");
    db = savepointPool(client);
    await client.query("DELETE FROM organization_rollout_settings");

    legacyUnit = randomUUID();
    await client.query(
      "INSERT INTO organizational_units(id, normalized_name, name) VALUES ($1, $2, 'Unit lama R11 Sintetis')",
      [legacyUnit, `r11-${legacyUnit}`],
    );
    for (const who of PEOPLE) {
      ids[who] = randomUUID();
      numbers[who] = `R11-${ids[who].slice(0, 8)}`;
      await client.query(
        `INSERT INTO employees (id, employee_number, full_name, status, started_on, organizational_unit_id)
         VALUES ($1, $2, $3, 'active', '2020-01-06', $4)`,
        [ids[who], numbers[who], `Pegawai ${who}`, who === "staff" ? legacyUnit : null],
      );
    }
    await client.query("UPDATE employees SET direct_manager_employee_id = $2 WHERE id = $1", [ids.staff, ids.oldBoss]);
    await client.query("UPDATE organizational_units SET leave_approver_employee_id = $2 WHERE id = $1", [legacyUnit, ids.oldBoss]);

    hcAccount = randomUUID();
    await client.query(
      "INSERT INTO accounts(id, employee_id, email, principal_type, status) VALUES ($1, $2, $3, 'EMPLOYEE', 'active')",
      [hcAccount, ids.hc, `r11-${hcAccount}@example.invalid`],
    );
    const roleId = randomUUID();
    await client.query("INSERT INTO roles(id, role_key, name, is_system) VALUES ($1, $2, 'Peran sintetis R11', false)", [roleId, `r11-${roleId}`]);
    for (const permission of ["employees.manage", "approvals.policy.manage", "leave.configuration.manage"]) {
      await client.query("INSERT INTO role_permissions(role_id, permission_key) VALUES ($1, $2)", [roleId, permission]);
    }
    await client.query(
      "INSERT INTO account_role_assignments(id, account_id, role_id, scope_type) VALUES ($1, $2, $3, 'organization')",
      [randomUUID(), hcAccount, roleId],
    );

    // Bagan: kursi Kepala Unit dijabat `boss`; `staff` anggota unit itu.
    const changeSet = randomUUID();
    await client.query(
      `INSERT INTO organization_change_sets (id, name, effective_on, status, created_by_account_id, validated_at, published_at)
       VALUES ($1,'Struktur uji D-R11','2020-01-01'::date,'PUBLISHED',$2, now(), now())`,
      [changeSet, hcAccount],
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
      [randomUUID(), changeSet, head, ids.boss],
    );
    await client.query(
      `INSERT INTO organization_authority_bindings (id, change_set_id, subject_kind, subject_key, binding_type, target_position_key, vacancy_policy, effective_from)
       VALUES ($1,$2,'NODE',$3,'LEADER',$4,'BLOCK','2020-01-01')`,
      [randomUUID(), changeSet, nodes.unit, head],
    );
    for (const [who, node] of [["staff", nodes.unit], ["boss", nodes.root], ["oldBoss", nodes.root], ["hc", nodes.root]] as const) {
      await client.query(
        `INSERT INTO organization_memberships (id, change_set_id, employee_id, node_key, is_primary, effective_from)
         VALUES ($1,$2,$3,$4,true,'2020-01-01')`,
        [randomUUID(), changeSet, ids[who], node],
      );
    }

    const config = {
      NODE_ENV: "test", HOST: "127.0.0.1", PORT: 3001, DATABASE_URL: databaseUrl!,
      AUTH_MODE: "local", AUTH_ENCRYPTION_KEY: "13".repeat(32), AUTH_SESSION_TTL_HOURS: 8,
    } as ApiConfig;
    const auth = new AuthService(db, config.AUTH_ENCRYPTION_KEY!, 8, false);
    const session = await auth.createSessionForAccountId(hcAccount, { ipAddress: "127.0.0.1", userAgent: "rollback-only-r11-test" });
    cookie = session.setCookie.split(";")[0]!;
    app = Fastify({ logger: false });
    await registerOrgAccessAdminRoutes(app, db, config);
    await registerLeaveAdminRoutes(app, db, config);
  });

  afterEach(async () => {
    await app?.close();
    await client.query("ROLLBACK");
    client.release();
  });

  it("LEGACY (production hari ini): semua alur membaca kolom lama; penulisan dan audit seperti sebelumnya", async () => {
    const readers = await legacyColumnReaders(db, "DIRECT_MANAGER", [ids.staff]);
    expect(readers.get(ids.staff)).toEqual([...LEGACY_COLUMN_READER_KEYS.DIRECT_MANAGER]);
    const response = await patchManager(ids.boss);
    expect(response.statusCode, response.body).toBe(200);
    expect(await legacyManagerOfStaff()).toBe(ids.boss);
    expect(await auditCount("employee.manager.updated")).toBe(1);
    const detail = (await app.inject({ method: "GET", url: `/admin/employees/${ids.staff}`, headers: { cookie } })).json();
    expect(detail.managerSource).toMatchObject({ superseded: false, structural: null });
  });

  it("SHADOW tidak menghentikan pembacaan kolom lama", async () => {
    await rollout(LEGACY_COLUMN_READER_KEYS.DIRECT_MANAGER, "SHADOW");
    expect((await patchManager(ids.boss)).statusCode).toBe(200);
  });

  it("mode campuran: satu alur saja yang masih LEGACY sudah cukup untuk tetap membuka penulisan", async () => {
    const [stillLegacy, ...rest] = LEGACY_COLUMN_READER_KEYS.DIRECT_MANAGER;
    await rollout(rest, "STRUCTURE");
    const response = await patchManager(ids.boss);
    expect(response.statusCode, response.body).toBe(200);
    expect(await auditCount("employee.manager.updated")).toBe(1);
    const detail = (await app.inject({ method: "GET", url: `/admin/employees/${ids.staff}`, headers: { cookie } })).json();
    expect(detail.managerSource.superseded).toBe(false);
    expect(detail.managerSource.legacyReadBy).toEqual([stillLegacy]);
  });

  it("semua alur STRUCTURE: penulisan satuan dan massal ditolak, kolom dan audit tidak berubah, layar menyebut atasan dari bagan", async () => {
    await rollout(LEGACY_COLUMN_READER_KEYS.DIRECT_MANAGER, "STRUCTURE");
    const refused = await patchManager(ids.boss);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ code: "LEGACY_MANAGER_SUPERSEDED" });
    // Mengosongkan juga ditolak: kolom lama adalah jalur rollback dan dibiarkan apa adanya.
    expect((await patchManager(null)).statusCode).toBe(409);
    expect(await legacyManagerOfStaff()).toBe(ids.oldBoss);
    expect(await auditCount("employee.manager.updated")).toBe(0);

    const preview = await buildManagerAssignmentPreview(db, [{ rowNumber: 2, employeeNumber: numbers.staff, managerNumber: numbers.boss }]);
    expect(preview.rows[0]).toMatchObject({ outcome: "refused", code: "LEGACY_MANAGER_SUPERSEDED" });
    // Review PR #438: re-uploading the stored value changes nothing, so the batch reports it as
    // unchanged and the file stays applicable; the single route above still refuses.
    const repeat = await buildManagerAssignmentPreview(db, [{ rowNumber: 2, employeeNumber: numbers.staff, managerNumber: numbers.oldBoss }]);
    expect(repeat.rows[0]).toMatchObject({ outcome: "unchanged" });
    expect(repeat.applicable).toBe(true);
    expect((await patchManager(ids.oldBoss)).statusCode).toBe(409);

    const detailOf = async () =>
      (await app.inject({ method: "GET", url: `/admin/employees/${ids.staff}`, headers: { cookie } })).json().managerSource;
    // Pemegang kursi tanpa akun aktif (keadaan production: akun pegawai belum diaktifkan) dikatakan
    // terus terang; layar tidak jatuh kembali ke kolom lama.
    expect(await detailOf()).toMatchObject({
      superseded: true, legacyReadBy: [], structural: { manager: null, unresolvedCode: "AUTHORITY_INELIGIBLE" },
    });
    await client.query(
      "INSERT INTO accounts(id, employee_id, email, principal_type, status) VALUES ($1, $2, $3, 'EMPLOYEE', 'active')",
      [randomUUID(), ids.boss, `r11-boss-${ids.boss}@example.invalid`],
    );
    expect(await detailOf()).toMatchObject({
      structural: { manager: { employeeId: ids.boss, employeeNumber: numbers.boss }, unresolvedCode: null },
    });
  });

  it("rollback: mengakhiri satu baris rollout membuka kembali penulisan; kolom lama masih utuh", async () => {
    const rows = await rollout(LEGACY_COLUMN_READER_KEYS.DIRECT_MANAGER, "STRUCTURE");
    expect((await patchManager(ids.boss)).statusCode).toBe(409);
    await client.query("UPDATE organization_rollout_settings SET effective_to = '2020-12-31' WHERE id = $1", [rows[0]]);
    expect(await legacyManagerOfStaff()).toBe(ids.oldBoss);
    expect((await patchManager(ids.boss)).statusCode).toBe(200);
    expect(await auditCount("employee.manager.updated")).toBe(1);
  });

  it("penyetuju unit lama: ditolak hanya saat tidak ada pegawai unit itu yang masih membacanya", async () => {
    const keys = LEGACY_COLUMN_READER_KEYS.UNIT_APPROVER;
    const [stillLegacy, ...rest] = keys;
    await rollout(rest, "STRUCTURE");
    expect((await patchUnitApprover(ids.boss)).statusCode).toBe(200);
    expect(await auditCount("leave.unit_approver.changed")).toBe(1);
    let configuration = (await app.inject({ method: "GET", url: "/admin/leave/configuration", headers: { cookie } })).json();
    expect(configuration.units.find((unit: { id: string }) => unit.id === legacyUnit))
      .toMatchObject({ approverSuperseded: false, approverReadBy: [stillLegacy] });

    await rollout([stillLegacy!], "STRUCTURE");
    const refused = await patchUnitApprover(ids.oldBoss);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ code: "LEGACY_UNIT_APPROVER_SUPERSEDED" });
    expect(await auditCount("leave.unit_approver.changed")).toBe(1);
    configuration = (await app.inject({ method: "GET", url: "/admin/leave/configuration", headers: { cookie } })).json();
    expect(configuration.units.find((unit: { id: string }) => unit.id === legacyUnit))
      .toMatchObject({ approverSuperseded: true, approverReadBy: [] });
  });
});
