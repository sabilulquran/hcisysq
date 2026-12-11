// PAY-005 bulk tax-identity load against real PostgreSQL, with synthetic data
// only. Runs only against the loopback CI database.
//
// The NIK/NPWP below are made-up 16- and 15-digit strings for employees this
// suite creates and deletes; they belong to nobody.

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { openTaxIdentity } from "../src/modules/payroll/tax-identity.js";
import {
  parseTaxIdentityImportFile,
  planHasErrors,
  runTaxIdentityImport,
  TaxIdentityImportRefused,
  type TaxIdentityImportReport,
} from "../src/modules/payroll/tax-identity-import.js";

const databaseUrl = process.env.DATABASE_URL;
const allowed = (() => {
  if (!databaseUrl || process.env.NODE_ENV !== "test") return false;
  const url = new URL(databaseUrl);
  return ["127.0.0.1", "localhost"].includes(url.hostname) && url.pathname === "/hcis_pr";
})();

const SERVER_KEY = "0".repeat(63) + "7";
const suffix = randomUUID().slice(0, 8);
const SOURCE = "Uji sintetis PAY-005 tax identity";

/** Synthetic, not anyone's: 16 digits for NIK, 15 for the old-form NPWP. */
const NIK_A = "9900112233445566";
const NIK_B = "9900112233445577";
const NPWP_A = "998877665544332";

describe.skipIf(!allowed)("PAY-005 bulk tax-identity load against PostgreSQL", () => {
  let pool: Pool;
  const ids: Record<string, string> = {};
  let actorAccountId: string;
  let weakAccountId: string;
  let selfActorAccountId: string;
  const ownedRoleIds: string[] = [];
  const ownedEmployeeIds: string[] = [];
  const ownedAccountIds: string[] = [];

  async function newEmployee(label: string, status = "active") {
    const employeeId = randomUUID();
    await pool.query("INSERT INTO employees(id, employee_number, full_name, status) VALUES ($1, $2, $3, $4)", [
      employeeId,
      `TAXID-${label}-${suffix}`,
      `Pegawai Sintetis ${label} ${suffix}`,
      status,
    ]);
    ownedEmployeeIds.push(employeeId);
    return employeeId;
  }

  async function newAccount(employeeId: string, permissions: string[]) {
    const accountId = randomUUID();
    const roleId = randomUUID();
    ownedRoleIds.push(roleId);
    ownedAccountIds.push(accountId);
    await pool.query(
      `INSERT INTO accounts(id, employee_id, email, principal_type, status) VALUES ($1, $2, $3, 'EMPLOYEE', 'active')`,
      [accountId, employeeId, `taxid-${accountId}@example.invalid`],
    );
    await pool.query("INSERT INTO roles(id, role_key, name, is_system) VALUES ($1, $2, 'Peran sintetis PAY-005', false)", [
      roleId,
      `pay005taxid-${roleId}`,
    ]);
    for (const permission of permissions) {
      await pool.query("INSERT INTO role_permissions(role_id, permission_key) VALUES ($1, $2)", [roleId, permission]);
    }
    await pool.query(
      `INSERT INTO account_role_assignments(id, account_id, role_id, scope_type) VALUES ($1, $2, $3, 'organization')`,
      [randomUUID(), accountId, roleId],
    );
    return accountId;
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl!, max: 4 });
    ids.a = await newEmployee("A");
    ids.b = await newEmployee("B");
    ids.resigned = await newEmployee("R", "resigned");
    // Still status 'active', but soft-removed: production holds such a row, and
    // it is outside the payroll population, so the load must refuse it.
    ids.removed = await newEmployee("RM");
    await pool.query(
      "UPDATE employees SET removed_at = now(), removal_reason = $2 WHERE id = $1",
      [ids.removed, "Uji sintetis PAY-005: di luar populasi payroll"],
    );
    ids.actor = await newEmployee("ACT");
    ids.weak = await newEmployee("WEAK");
    actorAccountId = await newAccount(ids.actor, ["payroll.profiles.manage"]);
    weakAccountId = await newAccount(ids.weak, ["payroll.loans.manage"]);
    // An operator who is also the subject of a row: the route records that and marks the audit
    // event, so this load must do the same.
    selfActorAccountId = await newAccount(ids.a, ["payroll.profiles.manage"]);
  });

  async function clearOwnRows() {
    await pool.query("DELETE FROM payroll_tax_identities WHERE employee_id = ANY($1::uuid[])", [ownedEmployeeIds]);
    await pool.query("DELETE FROM payroll_audit_events WHERE actor_account_id = ANY($1::uuid[])", [ownedAccountIds]);
  }

  beforeEach(clearOwnRows);

  afterAll(async () => {
    if (!pool) return;
    await clearOwnRows();
    await pool.query("DELETE FROM account_role_assignments WHERE role_id = ANY($1::uuid[])", [ownedRoleIds]);
    await pool.query("DELETE FROM role_permissions WHERE role_id = ANY($1::uuid[])", [ownedRoleIds]);
    await pool.query("DELETE FROM accounts WHERE id = ANY($1::uuid[])", [ownedAccountIds]);
    await pool.query("DELETE FROM roles WHERE id = ANY($1::uuid[])", [ownedRoleIds]);
    await pool.query("DELETE FROM employees WHERE id = ANY($1::uuid[])", [ownedEmployeeIds]);
    await pool.end();
  });

  function file(rows: Array<Record<string, unknown>>) {
    return parseTaxIdentityImportFile({ source: SOURCE, rows });
  }

  function run(rows: Array<Record<string, unknown>>, options: Partial<{ apply: boolean; actor: string | null; overwrite: boolean }> = {}) {
    return runTaxIdentityImport(pool, {
      file: file(rows),
      serverKey: SERVER_KEY,
      apply: options.apply ?? false,
      actorAccountId: options.actor === undefined ? actorAccountId : options.actor,
      overwrite: options.overwrite ?? false,
    });
  }

  function row(report: TaxIdentityImportReport, rowId: string) {
    const found = report.rows.find((item) => item.rowId === rowId);
    expect(found, `baris ${rowId} tidak ada dalam laporan`).toBeDefined();
    return found!;
  }

  it("dry-run plans the write and leaves the table empty", async () => {
    const report = await run([{ rowId: "r1", employeeId: ids.a, nik: NIK_A }]);
    expect(planHasErrors(report)).toBe(false);
    expect(row(report, "r1").outcome).toBe("CREATE");
    expect(row(report, "r1").fields).toEqual([{ field: "nik", last4: NIK_A.slice(-4) }]);
    const { rowCount } = await pool.query("SELECT 1 FROM payroll_tax_identities WHERE employee_id = $1", [ids.a]);
    expect(rowCount).toBe(0);
  });

  it("applies, seals the value so it opens for that employee only, and audits without the number", async () => {
    const report = await run([{ rowId: "r1", employeeId: ids.a, nik: NIK_A, npwp: NPWP_A }], { apply: true });
    expect(report.written).toEqual({ employees: 1, nik: 1, npwp: 1 });

    const stored = await pool.query<{ nikSealed: string; nikLast4: string; npwpLast4: string; updatedBy: string }>(
      `SELECT nik_sealed AS "nikSealed", nik_last4 AS "nikLast4", npwp_last4 AS "npwpLast4",
              updated_by_account_id AS "updatedBy"
       FROM payroll_tax_identities WHERE employee_id = $1`,
      [ids.a],
    );
    const saved = stored.rows[0]!;
    expect(saved.nikLast4).toBe(NIK_A.slice(-4));
    expect(saved.npwpLast4).toBe(NPWP_A.slice(-4));
    expect(saved.updatedBy).toBe(actorAccountId);
    expect(saved.nikSealed).not.toContain(NIK_A);
    expect(openTaxIdentity(SERVER_KEY, ids.a, "nik", saved.nikSealed)).toBe(NIK_A);
    // Sealed to this employee and this field: it opens for nobody else.
    expect(() => openTaxIdentity(SERVER_KEY, ids.b, "nik", saved.nikSealed)).toThrow();
    expect(() => openTaxIdentity(SERVER_KEY, ids.a, "npwp", saved.nikSealed)).toThrow();

    const audit = await pool.query<{ action: string; payload: Record<string, unknown> }>(
      `SELECT action, payload FROM payroll_audit_events WHERE actor_account_id = $1`,
      [actorAccountId],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]!.action).toBe("payroll.tax_identity.updated");
    expect(audit.rows[0]!.payload).toMatchObject({ employee_id: ids.a, fields: ["nik", "npwp"], cleared: [], bulk: true });
    expect(JSON.stringify(audit.rows[0]!.payload)).not.toContain(NIK_A);
  });

  it("refuses the whole load when any row is in error, writing nothing", async () => {
    await expect(
      run(
        [
          { rowId: "ok", employeeId: ids.a, nik: NIK_A },
          { rowId: "bad", employeeId: ids.b, nik: "123" },
        ],
        { apply: true },
      ),
    ).rejects.toBeInstanceOf(TaxIdentityImportRefused);
    const { rowCount } = await pool.query("SELECT 1 FROM payroll_tax_identities WHERE employee_id = ANY($1::uuid[])", [
      [ids.a, ids.b],
    ]);
    expect(rowCount).toBe(0);
  });

  it("names every refusal: short NIK, unknown and inactive employee, duplicate row, shared number", async () => {
    const missing = randomUUID();
    const report = await run([
      { rowId: "short", employeeId: ids.a, nik: "32091234" },
      { rowId: "npwp-bad", employeeId: ids.b, npwp: "12345" },
      { rowId: "gone", employeeId: missing, nik: NIK_A },
      { rowId: "resigned", employeeId: ids.resigned, nik: NIK_A },
      { rowId: "dup-1", employeeId: ids.b, nik: NIK_B },
      { rowId: "dup-2", employeeId: ids.b, nik: NIK_B },
    ]);
    expect(row(report, "short").errors).toContain("INVALID_NIK");
    expect(row(report, "npwp-bad").errors).toContain("INVALID_NPWP");
    expect(row(report, "gone").errors).toContain("EMPLOYEE_NOT_FOUND");
    expect(row(report, "resigned").errors).toContain("EMPLOYEE_NOT_ACTIVE");
    expect(row(report, "dup-2").errors).toContain("DUPLICATE_ROW");
    expect(planHasErrors(report)).toBe(true);

    const shared = await run([
      { rowId: "p1", employeeId: ids.a, nik: NIK_A },
      { rowId: "p2", employeeId: ids.b, nik: NIK_A },
    ]);
    expect(row(shared, "p2").errors).toContain("VALUE_SHARED");
  });

  it("refuses a soft-removed employee even though the row still reads active", async () => {
    const { rows } = await pool.query<{ status: string }>("SELECT status FROM employees WHERE id = $1", [
      ids.removed,
    ]);
    expect(rows[0]?.status).toBe("active");
    const report = await run([{ rowId: "removed", employeeId: ids.removed, nik: NIK_A }]);
    expect(row(report, "removed").errors).toEqual(["EMPLOYEE_REMOVED"]);
    await expect(
      run([{ rowId: "removed", employeeId: ids.removed, nik: NIK_A }], { apply: true }),
    ).rejects.toBeInstanceOf(TaxIdentityImportRefused);
    const { rowCount } = await pool.query("SELECT 1 FROM payroll_tax_identities WHERE employee_id = $1", [
      ids.removed,
    ]);
    expect(rowCount).toBe(0);
  });

  it("refuses a row with a misspelt field name rather than loading half of it", async () => {
    const report = await run([{ rowId: "typo", employeeId: ids.a, npw: NPWP_A } as never]);
    expect(row(report, "typo").errors).toEqual(["INVALID"]);
    expect(JSON.stringify(report)).not.toContain(NPWP_A);
  });

  it("accepts a NIK written with dots and dashes", async () => {
    const report = await run([{ rowId: "r1", employeeId: ids.a, nik: "9900.1122.3344.5566" }], { apply: true });
    expect(report.written?.nik).toBe(1);
    const stored = await pool.query<{ nikSealed: string }>(
      `SELECT nik_sealed AS "nikSealed" FROM payroll_tax_identities WHERE employee_id = $1`,
      [ids.a],
    );
    expect(openTaxIdentity(SERVER_KEY, ids.a, "nik", stored.rows[0]!.nikSealed)).toBe(NIK_A);
  });

  it("leaves a number already on file alone unless --overwrite is given", async () => {
    await run([{ rowId: "first", employeeId: ids.a, nik: NIK_A }], { apply: true });

    const again = await run([{ rowId: "again", employeeId: ids.a, nik: NIK_B }], { apply: true });
    expect(row(again, "again").warnings).toContain("ALREADY_SET");
    expect(row(again, "again").outcome).toBe("UNCHANGED");
    expect(again.written).toEqual({ employees: 0, nik: 0, npwp: 0 });
    let stored = await pool.query<{ nikLast4: string }>(
      `SELECT nik_last4 AS "nikLast4" FROM payroll_tax_identities WHERE employee_id = $1`,
      [ids.a],
    );
    expect(stored.rows[0]!.nikLast4).toBe(NIK_A.slice(-4));

    const forced = await run([{ rowId: "forced", employeeId: ids.a, nik: NIK_B }], { apply: true, overwrite: true });
    expect(row(forced, "forced").outcome).toBe("UPDATE");
    stored = await pool.query<{ nikLast4: string }>(
      `SELECT nik_last4 AS "nikLast4" FROM payroll_tax_identities WHERE employee_id = $1`,
      [ids.a],
    );
    expect(stored.rows[0]!.nikLast4).toBe(NIK_B.slice(-4));
  });

  it("writes one field without touching the other", async () => {
    await run([{ rowId: "nik", employeeId: ids.a, nik: NIK_A }], { apply: true });
    await run([{ rowId: "npwp", employeeId: ids.a, npwp: NPWP_A }], { apply: true });
    const stored = await pool.query<{ nikLast4: string | null; npwpLast4: string | null }>(
      `SELECT nik_last4 AS "nikLast4", npwp_last4 AS "npwpLast4" FROM payroll_tax_identities WHERE employee_id = $1`,
      [ids.a],
    );
    expect(stored.rows[0]).toEqual({ nikLast4: NIK_A.slice(-4), npwpLast4: NPWP_A.slice(-4) });
  });

  it("refuses an actor who is missing or lacks the permission", async () => {
    const none = await run([{ rowId: "r1", employeeId: ids.a, nik: NIK_A }], { actor: null });
    expect(none.actor.problems).toContain("ACTOR_REQUIRED");

    const weak = await run([{ rowId: "r1", employeeId: ids.a, nik: NIK_A }], { actor: weakAccountId });
    expect(weak.actor.problems).toContain("ACTOR_LACKS_PERMISSION");

    const unknown = await run([{ rowId: "r1", employeeId: ids.a, nik: NIK_A }], { actor: randomUUID() });
    expect(unknown.actor.problems).toContain("ACTOR_NOT_FOUND");

    const { rowCount } = await pool.query("SELECT 1 FROM payroll_tax_identities WHERE employee_id = $1", [ids.a]);
    expect(rowCount).toBe(0);
  });

  // Owner decision, 11 December 2026 (DRAFT). The row is planned and written like any other; the
  // warning and the audit event are what keep it visible.
  it("warns on the actor's own row instead of refusing it, and marks the audit event", async () => {
    const planned = await run([{ rowId: "r1", employeeId: ids.a, nik: NIK_A }], { actor: selfActorAccountId });
    expect(row(planned, "r1").errors).toEqual([]);
    expect(row(planned, "r1").warnings).toContain("SELF_EDIT");
    expect(row(planned, "r1").outcome).toBe("CREATE");

    const applied = await run([{ rowId: "r1", employeeId: ids.a, nik: NIK_A }], {
      actor: selfActorAccountId,
      apply: true,
    });
    expect(applied.written?.nik).toBe(1);

    const audit = await pool.query<{ payload: Record<string, unknown> }>(
      `SELECT payload FROM payroll_audit_events WHERE actor_account_id = $1`,
      [selfActorAccountId],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]!.payload).toMatchObject({ employee_id: ids.a, self_edit: true });
  });

  it("clears a value when the row sends null", async () => {
    await run([{ rowId: "set", employeeId: ids.a, nik: NIK_A }], { apply: true });
    const report = await run([{ rowId: "clear", employeeId: ids.a, nik: null }], { apply: true, overwrite: true });
    expect(row(report, "clear").warnings).toContain("CLEARS_VALUE");
    const stored = await pool.query<{ nikSealed: string | null; nikLast4: string | null }>(
      `SELECT nik_sealed AS "nikSealed", nik_last4 AS "nikLast4" FROM payroll_tax_identities WHERE employee_id = $1`,
      [ids.a],
    );
    expect(stored.rows[0]).toEqual({ nikSealed: null, nikLast4: null });
  });

  it("refuses a file that is not the agreed shape, without quoting its content", () => {
    expect(() => parseTaxIdentityImportFile({ rows: [] })).toThrow(TaxIdentityImportRefused);
    expect(() => parseTaxIdentityImportFile({ source: SOURCE, rows: [] })).toThrow(TaxIdentityImportRefused);
    try {
      parseTaxIdentityImportFile({ source: "ab", rows: [{ employeeId: "nope", nik: NIK_A }] });
      expect.unreachable("berkas tanpa source yang sah harus ditolak");
    } catch (error) {
      expect((error as Error).message).not.toContain(NIK_A);
    }
  });

  it("names a malformed row at plan time rather than quoting it", async () => {
    const report = await run([{ rowId: "junk", employeeId: "bukan-uuid", nik: NIK_A }]);
    expect(row(report, "junk").errors).toEqual(["INVALID"]);
    expect(row(report, "junk").employeeId).toBeNull();
    expect(JSON.stringify(report)).not.toContain(NIK_A);
  });
});
