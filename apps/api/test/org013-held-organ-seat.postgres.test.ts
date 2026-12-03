// ORG-013-1a (keputusan Kepala HCM 2026-12-04): kursi persetujuan pengurus yayasan yang
// BERPEJABAT tetapi akun pejabatnya belum aktif atau izinnya kurang menahan persetujuan; tidak
// naik diam-diam ke kursi atas. Plt yang menduduki kursi itu secara eksplisit dan layak dipakai
// lebih dulu. Kursi yang benar-benar kosong tetap mengikuti vacancy_policy.
//
//   Yayasan Sintetis (node)
//   ├── Direktur (EMPLOYEE)                     ← pemohon cuti
//   ├── Sekretaris (ACCOUNT, CLIMB_TO_PARENT)   ← GOVERNANCE_APPROVER Direktur, induk: Ketua
//   └── Ketua (ACCOUNT, BLOCK)                  ← OVERSIGHT_PARENT Sekretaris
//
// Jalur yang diuji adalah jalur runtime cuti (`resolveLeaveAuthorities`, rollout `STRUCTURE`) dan
// jalur pratinjau HC (resolver dengan validator repository yang sama). Database loopback saja;
// semua baris sintetis; satu transaksi per uji yang selalu di-ROLLBACK.

import { randomUUID } from "node:crypto";

import Fastify from "fastify";
import { Pool, type PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { ApiConfig } from "../src/config/env.js";

import {
  LeaveOrganizationAuthorityError,
  resolveLeaveAuthorities,
} from "../src/modules/leave/organization-authority.js";
import {
  LEAVE_GOVERNANCE_CAPABILITY,
  OrganizationAuthorityResolver,
  OrganizationResolutionError,
} from "../src/modules/organization/index.js";
import { PostgresOrganizationRepository } from "../src/modules/organization/repository.js";

/** Route admin: cookie memuat id akun; izin diberikan per akun di bawah (pola loan002-approval-seat-write). */
const grants = new Map<string, string[]>();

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
      return { organizationPermissions: grants.get(principal.id) ?? [] };
    }
  }
  return { ...actual, AuthService: FakeAuthService };
});

const { registerOrganizationAdminRoutes } = await import("../src/modules/organization/admin-routes.js");

const config = {
  NODE_ENV: "test", HOST: "127.0.0.1", PORT: 3001, DATABASE_URL: "postgres://unused",
  AUTH_ENCRYPTION_KEY: "11".repeat(32), AUTH_SESSION_TTL_HOURS: 8,
} as ApiConfig;

const databaseUrl = process.env.DATABASE_URL;
const allowed = (() => {
  if (!databaseUrl || process.env.NODE_ENV !== "test") return false;
  const url = new URL(databaseUrl);
  return ["127.0.0.1", "localhost"].includes(url.hostname) && url.pathname === "/hcis_pr";
})();

describe.skipIf(!allowed)("ORG-013-1a kursi pengurus berpejabat yang belum siap (PostgreSQL)", () => {
  let pool: Pool;
  let client: PoolClient;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
  let changeSet = "";
  let governanceRoleId = "";
  const node = randomUUID();
  const seats = { director: "", secretary: "", chair: "" };
  let director = "";
  let directorAccount = "";
  let secretaryAccount = "";
  let chairAccount = "";

  beforeAll(() => { pool = new Pool({ connectionString: databaseUrl!, max: 1 }); });
  afterAll(async () => { await pool?.end(); });

  async function organAccount(label: string, status = "active") {
    const id = randomUUID();
    await client.query(
      `INSERT INTO accounts(id, employee_id, email, principal_type, status, identity_issuer, identity_subject)
       VALUES ($1, NULL, $2, 'FOUNDATION_BOARD', $3, 'https://akun.example.invalid', $4)`,
      [id, `organ-${label}-${id}@example.invalid`, status, `subject-${id}`],
    );
    return id;
  }

  async function grantGovernance(accountId: string) {
    await client.query(
      `INSERT INTO account_role_assignments(id, account_id, role_id, scope_type, ends_on, reason)
       VALUES ($1, $2, $3, 'organization', '2099-12-31', 'SK sintetis ORG-013-1a')`,
      [randomUUID(), accountId, governanceRoleId],
    );
  }

  async function seatHolder(positionKey: string, accountId: string, kind: "PRIMARY" | "ACTING" = "PRIMARY") {
    await client.query(
      `INSERT INTO organization_incumbencies (id, change_set_id, position_key, employee_id, account_id, kind, effective_from)
       VALUES ($1, $2, $3, NULL, $4, $5, '2020-01-01')`,
      [randomUUID(), changeSet, positionKey, accountId, kind],
    );
  }

  beforeEach(async () => {
    client = await pool.connect();
    await client.query("BEGIN");
    await client.query("DELETE FROM organization_rollout_settings");
    governanceRoleId = (await client.query("SELECT id FROM roles WHERE role_key = 'governance_leave_approver'")).rows[0].id;

    director = randomUUID();
    await client.query(
      `INSERT INTO employees (id, employee_number, full_name, status, started_on, management_scope)
       VALUES ($1, $2, 'Direktur Sintetis', 'active', '2020-01-06', 'MANAGED')`,
      [director, `G4-${director.slice(0, 8)}`],
    );
    directorAccount = randomUUID();
    await client.query(
      "INSERT INTO accounts(id, employee_id, email, principal_type, status) VALUES ($1, $2, $3, 'EMPLOYEE', 'active')",
      [directorAccount, director, `g4-${directorAccount}@example.invalid`],
    );
    secretaryAccount = await organAccount("sekretaris");
    chairAccount = await organAccount("ketua");
    await grantGovernance(secretaryAccount);
    await grantGovernance(chairAccount);

    changeSet = randomUUID();
    await client.query(
      `INSERT INTO organization_change_sets (id, name, effective_on, status, created_by_account_id, validated_at, published_at)
       VALUES ($1, 'Struktur uji ORG-013-1a', '2020-01-01'::date, 'PUBLISHED', $2, now(), now())`,
      [changeSet, directorAccount],
    );
    await client.query(
      `INSERT INTO organization_nodes (id, change_set_id, stable_key, name, node_type, parent_node_key, effective_from)
       VALUES ($1, $2, $3, 'Yayasan Sintetis', 'UNIT', NULL, '2020-01-01')`,
      [randomUUID(), changeSet, node],
    );
    for (const [key, title, holder, policy, parent] of [
      ["chair", "Ketua Sintetis", "ACCOUNT", "BLOCK", null],
      ["secretary", "Sekretaris Sintetis", "ACCOUNT", "CLIMB_TO_PARENT", "chair"],
      ["director", "Direktur Sintetis", "EMPLOYEE", "BLOCK", null],
    ] as const) {
      seats[key] = randomUUID();
      await client.query(
        `INSERT INTO organization_positions (id, change_set_id, stable_key, node_key, title, parent_position_key, effective_from, holder_source, vacancy_policy)
         VALUES ($1, $2, $3, $4, $5, $6, '2020-01-01', $7, $8)`,
        [randomUUID(), changeSet, seats[key], node, title, parent ? seats[parent] : null, holder, policy],
      );
    }
    await client.query(
      `INSERT INTO organization_incumbencies (id, change_set_id, position_key, employee_id, kind, effective_from)
       VALUES ($1, $2, $3, $4, 'PRIMARY', '2020-01-01')`,
      [randomUUID(), changeSet, seats.director, director],
    );
    await seatHolder(seats.secretary, secretaryAccount);
    await seatHolder(seats.chair, chairAccount);
    await client.query(
      `INSERT INTO organization_memberships (id, change_set_id, employee_id, node_key, is_primary, effective_from)
       VALUES ($1, $2, $3, $4, true, '2020-01-01')`,
      [randomUUID(), changeSet, director, node],
    );
    for (const [type, subject, target, policy] of [
      ["GOVERNANCE_APPROVER", seats.director, seats.secretary, "CLIMB_TO_PARENT"],
      ["OVERSIGHT_PARENT", seats.secretary, seats.chair, "BLOCK"],
    ] as const) {
      await client.query(
        `INSERT INTO organization_authority_bindings (id, change_set_id, subject_kind, subject_key, binding_type, target_position_key, vacancy_policy, effective_from)
         VALUES ($1, $2, 'POSITION', $3, $4, $5, $6, '2020-01-01')`,
        [randomUUID(), changeSet, subject, type, target, policy],
      );
    }
    await client.query(
      `INSERT INTO organization_rollout_settings (id, workflow_key, node_key, mode, effective_from, reason, changed_by_account_id)
       VALUES ($1, 'leave.annual', NULL, 'STRUCTURE', '2020-01-01', 'Uji ORG-013-1a sintetis', $2)`,
      [randomUUID(), directorAccount],
    );
  });

  afterEach(async () => {
    await client.query("ROLLBACK");
    client.release();
  });

  /** Jalur runtime cuti tahunan: yang dipanggil `POST /leave/requests` saat submit. */
  const submitChain = () => resolveLeaveAuthorities(client, {
    workflowKey: "leave.annual",
    requesterEmployeeId: director,
    effectiveDate: today,
    legacy: { directManagerEmployeeId: null, unitApproverEmployeeId: null },
    policyChain: "LINE_AND_UNIT",
    allowAccountPrincipal: true,
  });

  /** Jalur pratinjau HC: resolver yang sama dengan validator repository yang sama. */
  const preview = () => {
    const repository = new PostgresOrganizationRepository(client);
    return new OrganizationAuthorityResolver(repository, { eligibilityValidator: repository }).resolveLineAuthorities({
      requesterEmployeeId: director, effectiveDate: today, workflowKey: "leave.annual",
      accountCapability: LEAVE_GOVERNANCE_CAPABILITY,
    });
  };

  async function expectHeld(reason: "ACCOUNT_NOT_ACTIVE" | "CAPABILITY_MISSING") {
    const runtime = await submitChain().catch((error: unknown) => error);
    expect(runtime).toBeInstanceOf(LeaveOrganizationAuthorityError);
    const held = runtime as LeaveOrganizationAuthorityError;
    expect(held.code).toBe("APPROVER_ACCOUNT_NOT_READY");
    // Permukaan pegawai: tertahan, tidak dialihkan, bukan kursi kosong, tanpa keadaan akun organ.
    expect(held.message).toContain("Sekretaris Sintetis");
    expect(held.message).toContain("tertahan");
    expect(held.message).toContain("tidak dialihkan");
    expect(held.message).not.toMatch(/kosong|belum aktif|izin/i);
    expect(held.message).not.toContain(secretaryAccount);
    // `details` (log dan permukaan admin) tetap lengkap dan menunjuk kursi ini, bukan Ketua.
    expect(held.details).toMatchObject({
      seatState: "HELD_NOT_READY", ineligibleReason: reason,
      ineligiblePositionKey: seats.secretary, ineligibleAccountId: secretaryAccount,
    });

    // Pratinjau HC menyampaikan penyebab yang sama, dengan kursi dan syarat yang kurang.
    const hc = await preview().catch((error: unknown) => error);
    expect(hc).toBeInstanceOf(OrganizationResolutionError);
    expect(hc).toMatchObject({
      code: "AUTHORITY_INELIGIBLE",
      details: {
        seatState: "HELD_NOT_READY", ineligibleReason: reason,
        ineligiblePositionTitle: "Sekretaris Sintetis", ineligibleAccountId: secretaryAccount,
      },
    });
  }

  it("dasar: akun Sekretaris aktif dan berizin menjadi satu-satunya langkah", async () => {
    const resolution = await submitChain();
    expect(resolution.approvalChain).toEqual([expect.objectContaining({ accountId: secretaryAccount })]);
  });

  it("akun Sekretaris masih invited: tertahan, tidak naik ke Ketua", async () => {
    await client.query("UPDATE accounts SET status = 'invited' WHERE id = $1", [secretaryAccount]);
    await expectHeld("ACCOUNT_NOT_ACTIVE");
  });

  it("akun Sekretaris aktif tanpa izin menyetujui: tertahan dengan cara yang sama", async () => {
    await client.query("DELETE FROM account_role_assignments WHERE account_id = $1", [secretaryAccount]);
    await expectHeld("CAPABILITY_MISSING");
  });

  it("Plt Sekretaris yang aktif dan berizin menyetujui menggantikan pejabat tetap yang belum siap", async () => {
    await client.query("UPDATE accounts SET status = 'invited' WHERE id = $1", [secretaryAccount]);
    const acting = await organAccount("plt-sekretaris");
    await grantGovernance(acting);
    await seatHolder(seats.secretary, acting, "ACTING");
    const resolution = await submitChain();
    expect(resolution.approvalChain).toHaveLength(1);
    expect(resolution.approvalChain[0]).toMatchObject({ accountId: acting });
    expect(resolution.context.authorities[0]).toMatchObject({ incumbentKind: "ACTING", positionKey: seats.secretary });
  });

  it("Plt yang juga belum siap tidak membuka jalan ke Ketua", async () => {
    await client.query("UPDATE accounts SET status = 'invited' WHERE id = $1", [secretaryAccount]);
    const acting = await organAccount("plt-sekretaris", "invited");
    await grantGovernance(acting);
    await seatHolder(seats.secretary, acting, "ACTING");
    await expect(submitChain()).rejects.toMatchObject({ code: "APPROVER_ACCOUNT_NOT_READY" });
  });

  it("kursi Sekretaris yang benar-benar kosong tetap mengikuti CLIMB_TO_PARENT ke Ketua", async () => {
    await client.query(
      "DELETE FROM organization_incumbencies WHERE change_set_id = $1 AND position_key = $2",
      [changeSet, seats.secretary],
    );
    const resolution = await submitChain();
    expect(resolution.approvalChain).toEqual([expect.objectContaining({ accountId: chairAccount })]);
  });

  it("kursi kosong dengan BLOCK menyebut kursi kosong, bukan akun belum siap", async () => {
    await client.query(
      "DELETE FROM organization_incumbencies WHERE change_set_id = $1 AND position_key = $2",
      [changeSet, seats.secretary],
    );
    await client.query(
      "UPDATE organization_authority_bindings SET vacancy_policy = 'BLOCK' WHERE change_set_id = $1 AND binding_type = 'GOVERNANCE_APPROVER'",
      [changeSet],
    );
    const refusal = await submitChain().catch((error: unknown) => error);
    expect(refusal).toMatchObject({ code: "AUTHORITY_VACANT", details: { seatState: "VACANT" } });
  });

  // Snapshot-on-submit yang tersimpan dibuktikan lewat jalur keputusan di
  // loan002-seat-chain.postgres.test.ts (Plt tetap memutus setelah pejabat tetap aktif).
  it("resolusi berikutnya mengikuti keadaan akun saat itu: yang tadinya siap kini tertahan", async () => {
    const before = await submitChain();
    expect(before.approvalChain[0]).toMatchObject({ accountId: secretaryAccount });
    await client.query("UPDATE accounts SET status = 'invited' WHERE id = $1", [secretaryAccount]);
    await expect(submitChain()).rejects.toMatchObject({ code: "APPROVER_ACCOUNT_NOT_READY" });
  });

  describe("pratinjau admin end-to-end (route berizin)", () => {
    let app: ReturnType<typeof Fastify>;
    let hcAccount = "";

    beforeEach(async () => {
      // Transaksi route berjalan di dalam transaksi uji sebagai SAVEPOINT, lalu ikut di-ROLLBACK.
      const stack: string[] = [];
      let sequence = 0;
      const query = async (text: string, values?: unknown[]) => {
        const command = text.trim().toUpperCase();
        if (command === "BEGIN") {
          const savepoint = `g4_${++sequence}`;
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

      grants.clear();
      hcAccount = randomUUID();
      const hcEmployee = randomUUID();
      await client.query(
        `INSERT INTO employees (id, employee_number, full_name, status, started_on)
         VALUES ($1, $2, 'HCM Sintetis', 'active', '2020-01-06')`,
        [hcEmployee, `G4HC-${hcEmployee.slice(0, 8)}`],
      );
      await client.query(
        "INSERT INTO accounts(id, employee_id, email, principal_type, status) VALUES ($1, $2, $3, 'EMPLOYEE', 'active')",
        [hcAccount, hcEmployee, `g4hc-${hcAccount}@example.invalid`],
      );
      grants.set(hcAccount, ["organization.manage"]);
      // Pemohon (Direktur) adalah pegawai biasa tanpa izin admin.
      grants.set(directorAccount, []);
      app = Fastify({ logger: false });
      await registerOrganizationAdminRoutes(app, transactionPool, config);
    });

    afterEach(async () => { await app?.close(); });

    const post = (account: string, url: string, payload: Record<string, unknown>) =>
      app.inject({ method: "POST", url, headers: { cookie: `hcis_session=${account}` }, payload });
    const chartPreview = (account: string) => post(account, "/admin/organization/resolution-preview", {
      employeeId: director, workflow: "LEAVE_ANNUAL", date: today,
    });
    const draftPreview = (account: string) => post(account,
      `/admin/organization/designer/drafts/${changeSet}/resolution-preview`,
      { employeeId: director, workflowKey: "leave.annual", effectiveDate: today });

    for (const [status, reason] of [["invited", "ACCOUNT_NOT_ACTIVE"], ["active", "CAPABILITY_MISSING"]] as const) {
      it(`HCM berizin melihat kursi, akun pejabat, dan syarat yang kurang (${reason}) di kedua pratinjau`, async () => {
        if (status === "invited") {
          await client.query("UPDATE accounts SET status = 'invited' WHERE id = $1", [secretaryAccount]);
        } else {
          await client.query("DELETE FROM account_role_assignments WHERE account_id = $1", [secretaryAccount]);
        }
        for (const response of [await chartPreview(hcAccount), await draftPreview(hcAccount)]) {
          expect(response.statusCode, response.body).toBe(409);
          expect(response.json()).toMatchObject({
            code: "AUTHORITY_INELIGIBLE",
            details: {
              seatState: "HELD_NOT_READY",
              ineligibleReason: reason,
              ineligiblePositionKey: seats.secretary,
              ineligiblePositionTitle: "Sekretaris Sintetis",
              ineligibleAccountId: secretaryAccount,
            },
          });
          // Tidak pernah disebut kursi kosong, dan tidak menunjuk Ketua.
          expect(response.json().code).not.toBe("AUTHORITY_VACANT");
          expect(response.body).not.toContain(chairAccount);
        }
        // Runtime cuti memberi sebab yang sama.
        await expect(submitChain()).rejects.toMatchObject({
          code: "APPROVER_ACCOUNT_NOT_READY", details: { seatState: "HELD_NOT_READY", ineligibleReason: reason },
        });
      });
    }

    it("pegawai tanpa organization.manage ditolak 403 tanpa rincian akun organ di kedua pratinjau", async () => {
      await client.query("UPDATE accounts SET status = 'invited' WHERE id = $1", [secretaryAccount]);
      for (const response of [await chartPreview(directorAccount), await draftPreview(directorAccount)]) {
        expect(response.statusCode, response.body).toBe(403);
        expect(response.body).not.toContain(secretaryAccount);
        expect(response.body).not.toMatch(/ineligible|seatState|ACCOUNT_NOT_ACTIVE|CAPABILITY_MISSING|Sekretaris/i);
      }
      // Tanpa sesi sama sekali: 401, juga tanpa rincian.
      const anonymous = await app.inject({
        method: "POST", url: "/admin/organization/resolution-preview",
        payload: { employeeId: director, workflow: "LEAVE_ANNUAL", date: today },
      });
      expect(anonymous.statusCode).toBe(401);
      expect(anonymous.body).not.toContain(secretaryAccount);
    });

    it("Plt yang layak: kedua pratinjau menunjukkan Plt sebagai langkahnya, sama dengan runtime", async () => {
      await client.query("UPDATE accounts SET status = 'invited' WHERE id = $1", [secretaryAccount]);
      const acting = await organAccount("plt-sekretaris");
      await grantGovernance(acting);
      await seatHolder(seats.secretary, acting, "ACTING");
      for (const response of [await chartPreview(hcAccount), await draftPreview(hcAccount)]) {
        expect(response.statusCode, response.body).toBe(200);
        expect(response.json().steps).toEqual([expect.objectContaining({ accountId: acting, source: "ACTING" })]);
      }
      const runtime = await submitChain();
      expect(runtime.approvalChain).toEqual([expect.objectContaining({ accountId: acting })]);
    });
  });
});
