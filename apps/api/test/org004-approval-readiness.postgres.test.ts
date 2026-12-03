// ORG-004 D-R8 (DRAFT, 2026-12-03): diagnosis kesiapan persetujuan per alur terhadap skema
// sungguhan. Yang diperiksa: endpoint memisahkan calon dari bagan, status akun calon, dan mode
// sumber approval; hitungannya disjoint; dan endpoint tidak menulis apa pun.
//
//   Yayasan Sintetis                ← kursi Direktur (aktif), penyetuju unit semua unit di bawah
//   ├── Unit Diundang Sintetis      ← kursi Kepala, pejabatnya akun `invited`
//   ├── Unit Plt Sintetis           ← kursi Kepala kosong, diisi Plt yang aktif; unit ini STRUCTURE
//   └── Unit Kosong Sintetis        ← kursi Kepala tanpa pejabat, kebijakan BLOCK
//
// Kolom atasan lama (`employees.direct_manager_employee_id`) setiap pegawai kosong. Semua baris
// sintetis, satu transaksi per uji yang selalu di-ROLLBACK.

import { randomUUID } from "node:crypto";

import Fastify from "fastify";
import { Pool, type PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { ApiConfig } from "../src/config/env.js";
import { AuthService } from "../src/modules/auth/service.js";
import { registerOrganizationAdminRoutes } from "../src/modules/organization/admin-routes.js";
import { leaveWorkflowKey } from "../src/modules/organization/workflow-keys.js";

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
    if (statement.startsWith("BEGIN")) return client.query(`SAVEPOINT r8_sp_${++depth}`);
    if (statement.startsWith("COMMIT")) {
      const name = `r8_sp_${depth}`;
      depth -= 1;
      return client.query(`RELEASE SAVEPOINT ${name}`);
    }
    if (statement.startsWith("ROLLBACK")) {
      const name = `r8_sp_${depth}`;
      depth -= 1;
      await client.query(`ROLLBACK TO SAVEPOINT ${name}`);
      return client.query(`RELEASE SAVEPOINT ${name}`);
    }
    return client.query(text, values);
  };
  const handle = { query: run, release: () => {} };
  return { query: run, connect: async () => handle } as unknown as Pool;
}

const PEOPLE = ["director", "head", "acting", "invitedCase", "pltCase", "emptyCase", "noPlacement", "hc"] as const;
type Person = (typeof PEOPLE)[number];

const NOW = new Date("2099-01-05T01:00:00.000Z");
const TODAY = "2099-01-05";
const ANNUAL = leaveWorkflowKey("annual");

interface Row {
  employeeId: string;
  fullName: string;
  mode: string;
  category: string;
  readyUnderCurrentSource: boolean;
  legacy: { blocker: string | null };
  rungs: Array<{
    rung: string;
    category: string;
    candidate: { name: string; positionTitle: string | null; incumbentKind: string | null; accountStatus: string | null } | null;
  }>;
}

describe.skipIf(!allowed)("ORG-004 D-R8 diagnosis kesiapan persetujuan (PostgreSQL)", () => {
  let pool: Pool;
  let client: PoolClient;
  let app: ReturnType<typeof Fastify>;
  let tag = "";

  const people = {} as Record<Person, { employeeId: string; accountId: string; cookie: string }>;
  const nodes = { root: "", invited: "", plt: "", empty: "" };
  const positions = { director: "", invitedHead: "", pltHead: "", emptyHead: "" };

  beforeAll(() => { pool = new Pool({ connectionString: databaseUrl!, max: 1 }); });
  afterAll(async () => { await pool?.end(); });

  function readiness(who: Person, query: string) {
    return app.inject({
      method: "GET",
      url: `/admin/organization/approval-readiness?${query}`,
      headers: { cookie: people[who].cookie },
    });
  }

  async function rowsByPerson(workflowKey = ANNUAL) {
    const response = await readiness("hc", `workflowKey=${workflowKey}&asOf=${TODAY}&q=${tag}&pageSize=100`);
    expect(response.statusCode, response.body).toBe(200);
    const body = response.json() as { items: Row[]; summary: Record<string, unknown> };
    const byPerson = {} as Record<Person, Row | undefined>;
    for (const who of PEOPLE) byPerson[who] = body.items.find((row) => row.employeeId === people[who].employeeId);
    return { byPerson, body };
  }

  beforeEach(async () => {
    vi.setSystemTime(NOW);
    client = await pool.connect();
    await client.query("BEGIN");
    const transactionPool = savepointPool(client);
    tag = `R8${randomUUID().slice(0, 6)}`;

    const unitId = randomUUID();
    await client.query(
      "INSERT INTO organizational_units(id, normalized_name, name) VALUES ($1, $2, 'Unit Sintetis D-R8')",
      [unitId, `org004-r8-${unitId}`],
    );
    await client.query("DELETE FROM organization_rollout_settings");

    const config = {
      NODE_ENV: "test", HOST: "127.0.0.1", PORT: 3001, DATABASE_URL: databaseUrl!,
      AUTH_MODE: "local", AUTH_ENCRYPTION_KEY: "11".repeat(32), AUTH_SESSION_TTL_HOURS: 8,
    } as ApiConfig;
    const auth = new AuthService(transactionPool, config.AUTH_ENCRYPTION_KEY!, 8, false);
    for (const who of PEOPLE) {
      const employeeId = randomUUID();
      await client.query(
        `INSERT INTO employees(id, employee_number, full_name, status, started_on,
                               organizational_unit_id, leave_entitlement_group, management_scope)
         VALUES ($1, $2, $3, 'active', '2020-01-06', $4, 'non_education', 'MANAGED')`,
        [employeeId, `${tag}-${who}`, `Pegawai ${who}`, unitId],
      );
      const accountId = randomUUID();
      await client.query(
        "INSERT INTO accounts(id, employee_id, email, principal_type, status) VALUES ($1, $2, $3, 'EMPLOYEE', 'active')",
        [accountId, employeeId, `org004-r8-${accountId}@example.invalid`],
      );
      const session = await auth.createSessionForAccountId(accountId, {
        ipAddress: "127.0.0.1", userAgent: "rollback-only-org004-r8-test",
      });
      people[who] = { employeeId, accountId, cookie: session.setCookie.split(";")[0]! };
    }
    // Keadaan hari ini: kepala unit sudah ditunjuk bagan, akunnya sengaja masih diundang.
    await client.query("UPDATE accounts SET status = 'invited' WHERE id = $1", [people.head.accountId]);
    await client.query(
      "UPDATE organizational_units SET leave_approver_employee_id = $2 WHERE id = $1",
      [unitId, people.director.employeeId],
    );

    const roleId = randomUUID();
    await client.query(
      "INSERT INTO roles(id, role_key, name, is_system) VALUES ($1, $2, 'Peran sintetis D-R8', false)",
      [roleId, `org004-r8-${roleId}`],
    );
    await client.query("INSERT INTO role_permissions(role_id, permission_key) VALUES ($1, 'organization.manage')", [roleId]);
    await client.query(
      "INSERT INTO account_role_assignments(id, account_id, role_id, scope_type) VALUES ($1, $2, $3, 'organization')",
      [randomUUID(), people.hc.accountId, roleId],
    );

    const changeSet = randomUUID();
    await client.query(
      `INSERT INTO organization_change_sets (id, name, effective_on, status, created_by_account_id, validated_at, published_at)
       VALUES ($1,'Struktur uji D-R8','2020-01-01'::date,'PUBLISHED',$2, now(), now())`,
      [changeSet, people.hc.accountId],
    );
    for (const [key, parent, name] of [
      ["root", null, "Yayasan Sintetis"],
      ["invited", "root", "Unit Diundang Sintetis"],
      ["plt", "root", "Unit Plt Sintetis"],
      ["empty", "root", "Unit Kosong Sintetis"],
    ] as const) {
      nodes[key] = randomUUID();
      await client.query(
        `INSERT INTO organization_nodes (id, change_set_id, stable_key, name, node_type, parent_node_key, effective_from)
         VALUES ($1,$2,$3,$4,'UNIT',$5,'2020-01-01')`,
        [randomUUID(), changeSet, nodes[key], name, parent ? nodes[parent] : null],
      );
    }
    for (const [key, nodeKey, parent, title, policy] of [
      ["director", "root", null, "Direktur Sintetis", "BLOCK"],
      ["invitedHead", "invited", "director", "Kepala Unit Diundang Sintetis", "CLIMB_TO_PARENT"],
      ["pltHead", "plt", "director", "Kepala Unit Plt Sintetis", "REQUIRE_ACTING_OR_BLOCK"],
      ["emptyHead", "empty", "director", "Kepala Unit Kosong Sintetis", "BLOCK"],
    ] as const) {
      positions[key] = randomUUID();
      await client.query(
        `INSERT INTO organization_positions (id, change_set_id, stable_key, node_key, title, parent_position_key, effective_from, vacancy_policy)
         VALUES ($1,$2,$3,$4,$5,$6,'2020-01-01',$7)`,
        [randomUUID(), changeSet, positions[key], nodes[nodeKey], title, parent ? positions[parent] : null, policy],
      );
    }
    for (const [positionKey, who, kind] of [
      ["director", "director", "PRIMARY"],
      ["invitedHead", "head", "PRIMARY"],
      ["pltHead", "acting", "ACTING"],
    ] as const) {
      await client.query(
        `INSERT INTO organization_incumbencies (id, change_set_id, position_key, employee_id, kind, effective_from)
         VALUES ($1,$2,$3,$4,$5,'2020-01-01')`,
        [randomUUID(), changeSet, positions[positionKey], people[who].employeeId, kind],
      );
    }
    for (const [nodeKey, bindingType, target, policy] of [
      ["invited", "LEADER", "invitedHead", "CLIMB_TO_PARENT"],
      ["invited", "UNIT_APPROVER", "director", "BLOCK"],
      ["plt", "LEADER", "pltHead", "REQUIRE_ACTING_OR_BLOCK"],
      ["plt", "UNIT_APPROVER", "director", "BLOCK"],
      ["empty", "LEADER", "emptyHead", "BLOCK"],
      ["empty", "UNIT_APPROVER", "director", "BLOCK"],
    ] as const) {
      await client.query(
        `INSERT INTO organization_authority_bindings (id, change_set_id, subject_kind, subject_key, binding_type, target_position_key, vacancy_policy, effective_from)
         VALUES ($1,$2,'NODE',$3,$4,$5,$6,'2020-01-01')`,
        [randomUUID(), changeSet, nodes[nodeKey], bindingType, positions[target], policy],
      );
    }
    for (const [who, nodeKey] of [
      ["director", "root"],
      ["head", "invited"],
      ["acting", "root"],
      ["hc", "root"],
      ["invitedCase", "invited"],
      ["pltCase", "plt"],
      ["emptyCase", "empty"],
    ] as const) {
      await client.query(
        `INSERT INTO organization_memberships (id, change_set_id, employee_id, node_key, is_primary, effective_from)
         VALUES ($1,$2,$3,$4,true,'2020-01-01')`,
        [randomUUID(), changeSet, people[who].employeeId, nodes[nodeKey]],
      );
    }
    // Hanya Unit Plt yang sudah berjalan di atas bagan untuk Cuti Tahunan.
    await client.query(
      `INSERT INTO organization_rollout_settings (id, workflow_key, node_key, mode, effective_from, reason, changed_by_account_id)
       VALUES ($1,$2,$3,'STRUCTURE','2020-01-01','Uji D-R8 sintetis',$4)`,
      [randomUUID(), ANNUAL, nodes.plt, people.hc.accountId],
    );

    app = Fastify({ logger: false });
    await registerOrganizationAdminRoutes(app, transactionPool, config);
  });

  afterEach(async () => {
    try { await app?.close(); } finally {
      if (client) { await client.query("ROLLBACK"); client.release(); }
      vi.useRealTimers();
    }
  });

  it("memisahkan calon dari bagan yang akunnya diundang dari bagan yang kosong", async () => {
    const { byPerson } = await rowsByPerson();

    const invited = byPerson.invitedCase!;
    expect(invited.category).toBe("CANDIDATE_ACCOUNT_NOT_ACTIVE");
    const manager = invited.rungs.find((rung) => rung.rung === "DIRECT_MANAGER")!;
    expect(manager.category).toBe("CANDIDATE_ACCOUNT_NOT_ACTIVE");
    expect(manager.candidate).toMatchObject({
      name: "Pegawai head", positionTitle: "Kepala Unit Diundang Sintetis", accountStatus: "invited",
    });
    // CLIMB_TO_PARENT tidak memanjat melewati kepala yang belum berakun aktif (D-R5).
    expect(manager.candidate!.name).not.toBe("Pegawai director");
    // Sumbernya masih LEGACY, dan kolom lamanya kosong: itu dua fakta lain, ditulis terpisah.
    expect(invited.mode).toBe("LEGACY");
    expect(invited.legacy.blocker).toBe("DIRECT_MANAGER_MISSING");

    const empty = byPerson.emptyCase!;
    expect(empty.category).toBe("SEAT_EMPTY");
    expect(empty.rungs.find((rung) => rung.rung === "DIRECT_MANAGER")!.candidate).toBeNull();

    expect(byPerson.noPlacement!.category).toBe("NO_PLACEMENT");
  });

  it("menunjukkan Plt sebagai calon dan unit STRUCTURE siap tanpa kolom atasan lama", async () => {
    const { byPerson } = await rowsByPerson();
    const plt = byPerson.pltCase!;
    expect(plt.mode).toBe("STRUCTURE");
    expect(plt.category).toBe("READY");
    expect(plt.readyUnderCurrentSource).toBe(true);
    expect(plt.rungs.find((rung) => rung.rung === "DIRECT_MANAGER")!.candidate).toMatchObject({
      name: "Pegawai acting", incumbentKind: "ACTING", accountStatus: "active",
    });
  });

  it("menghitung setiap pegawai sekali pada kategori utama", async () => {
    const { body } = await rowsByPerson();
    const summary = body.summary as { activeEmployees: number; byPrimaryCategory: Record<string, number> };
    const total = Object.values(summary.byPrimaryCategory).reduce((sum, count) => sum + count, 0);
    expect(total).toBe(summary.activeEmployees);
  });

  it("alur yang hanya memakai penyetuju unit tidak menuntut atasan langsung", async () => {
    const { byPerson } = await rowsByPerson("leave.unpaid");
    // Kepala yang diundang tidak relevan untuk Cuti Tanpa Gaji; Direktur aktif cukup.
    expect(byPerson.invitedCase!.category).toBe("READY");
    expect(byPerson.invitedCase!.rungs.map((rung) => rung.rung)).toEqual(["UNIT_APPROVER"]);
    expect(byPerson.invitedCase!.legacy.blocker).toBeNull();
  });

  it("tidak menulis apa pun dan menolak sesi tanpa organization.manage", async () => {
    const before = await client.query(
      `SELECT (SELECT count(*) FROM organization_rollout_settings) AS rollout,
              (SELECT count(*) FROM employees WHERE direct_manager_employee_id IS NOT NULL) AS managers,
              (SELECT count(*) FROM accounts WHERE status = 'active') AS active`,
    );
    await rowsByPerson();
    await rowsByPerson("LOAN");
    const after = await client.query(
      `SELECT (SELECT count(*) FROM organization_rollout_settings) AS rollout,
              (SELECT count(*) FROM employees WHERE direct_manager_employee_id IS NOT NULL) AS managers,
              (SELECT count(*) FROM accounts WHERE status = 'active') AS active`,
    );
    expect(after.rows[0]).toEqual(before.rows[0]);

    const forbidden = await readiness("invitedCase", "workflowKey=leave.annual");
    expect(forbidden.statusCode).toBe(403);
  });
});
