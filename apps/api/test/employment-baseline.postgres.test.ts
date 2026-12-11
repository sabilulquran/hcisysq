// EMP-005 S2 against real PostgreSQL: import source snapshot writer, baseline
// dry-run/apply/idempotency/exclusions, and the 0058 permission bundle.
// Loopback CI database only; everything runs inside one rolled-back transaction.

import { createHash, randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { normalizeEmployeeImportRow } from "../src/modules/employees/domain/employee-import.js";
import { PostgresEmployeeImportStore } from "../src/modules/employees/infrastructure/postgres-employee-import-store.js";
import { reclassifyBaseline, reopenBaseline, runEmploymentBaseline } from "../src/modules/employment/application/baseline-service.js";

const databaseUrl = process.env.DATABASE_URL;
const allowed = (() => {
  if (!databaseUrl || process.env.NODE_ENV !== "test") return false;
  const url = new URL(databaseUrl);
  return ["127.0.0.1", "localhost"].includes(url.hostname) && url.pathname === "/hcis_pr";
})();

const ROWS = [
  { NIP: "EMPS2-0001", NAMA: "Guru Tetap Sintetis", "STATUS AKTIF": "Aktif", "STATUS KEPEGAWAIAN": "Pegawai Tetap", "JENIS KEPEGAWAIAN": "Tenaga Pendidik", UNIT: "SDIT Sintetis S2", JABATAN: "Guru Kelas", TMT: "2019-07-15" },
  { NIP: "EMPS2-0002", NAMA: "Kontrak Sintetis", "STATUS AKTIF": "Aktif PKWT", "STATUS KEPEGAWAIAN": "", "JENIS KEPEGAWAIAN": "Tenaga Kependidikan", UNIT: "SDIT Sintetis S2", JABATAN: "Staf TU", TMT: "2025-01-02" },
  { NIP: "EMPS2-0003", NAMA: "BUMY Sintetis", "STATUS AKTIF": "Aktif BUMY", "STATUS KEPEGAWAIAN": "Pegawai Kontrak", "JENIS KEPEGAWAIAN": "Tenaga Kependidikan", UNIT: "BUMY Sintetis", JABATAN: "Staf", TMT: "2024-01-01" },
  { NIP: "EMPS2-0004", NAMA: "Pengurus Sintetis", "STATUS AKTIF": "Aktif", "STATUS KEPEGAWAIAN": "Pengurus Yayasan", "JENIS KEPEGAWAIAN": "-", UNIT: "Yayasan Sintetis", JABATAN: "Pengurus", TMT: "2020-01-01" },
  { NIP: "EMPS2-0005", NAMA: "Keluar Sintetis", "STATUS AKTIF": "Tidak Aktif", "STATUS KEPEGAWAIAN": "Pegawai Kontrak", "JENIS KEPEGAWAIAN": "Tenaga Pendidik", UNIT: "SDIT Sintetis S2", JABATAN: "Guru", TMT: "2021-07-01", "TAHUN KELUAR (TTTT-BB)": "2024-06" },
  // The production shape the reopen correction is for: the workbook says the employee
  // left, names no month, and is wrong about it (EMP-005 section 8.2).
  { NIP: "EMPS2-0006", NAMA: "Resign Sintetis", "STATUS AKTIF": "Keluar", "STATUS KEPEGAWAIAN": "Pegawai Tetap", "JENIS KEPEGAWAIAN": "Tenaga Kependidikan", UNIT: "SDIT Sintetis S2", JABATAN: "Staf TU", TMT: "2018-03-01" },
  { NIP: "EMPS2-0007", NAMA: "Pengurus Keluar Sintetis", "STATUS AKTIF": "Keluar", "STATUS KEPEGAWAIAN": "Pengurus Yayasan", "JENIS KEPEGAWAIAN": "-", UNIT: "Yayasan Sintetis", JABATAN: "Pengurus", TMT: "2020-01-01" },
];

describe.skipIf(!allowed)("EMP-005 S2 baseline on PostgreSQL", () => {
  let pool: Pool;
  let client: PoolClient;
  let transactionPool: Pool;
  let employeeIds: string[];

  beforeAll(() => { pool = new Pool({ connectionString: databaseUrl!, max: 1 }); });
  afterAll(async () => { await pool?.end(); });

  beforeEach(async () => {
    client = await pool.connect();
    // REPEATABLE READ: "never changes accounts" compares the whole accounts table before and
    // after. Other test files commit and delete accounts in parallel; one snapshot for the
    // transaction keeps their rows out while this test's own writes stay visible.
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    const stack: string[] = [];
    let sequence = 0;
    const query = async (text: string, values?: unknown[]) => {
      const command = text.trim().toUpperCase();
      if (command === "BEGIN") {
        const savepoint = `emp_s2_${++sequence}`;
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
    transactionPool = { query, connect: async () => ({ query, release: () => undefined }) } as unknown as Pool;

    const store = new PostgresEmployeeImportStore(transactionPool);
    const rows = ROWS.map((source, index) => ({ ...normalizeEmployeeImportRow(index + 3, source), action: "insert" as const }));
    const preview = await store.savePreview({
      sourceFilename: "synthetic-emp-s2.xlsx",
      sourceSheet: "Master Data SDM YSQ",
      checksumSha256: createHash("sha256").update("synthetic-emp-s2").digest("hex"),
      rows,
    });
    await store.commit(preview.importId);
    const ids = await client.query<{ id: string }>(
      "SELECT id FROM employees WHERE employee_number LIKE 'EMPS2-%' ORDER BY employee_number",
    );
    employeeIds = ids.rows.map((row) => row.id);
  });

  afterEach(async () => {
    await client.query("ROLLBACK");
    client.release();
  });

  it("import commit keeps the raw classification values in source snapshots", async () => {
    const snapshots = await client.query<{ employeeNumber: string; statusActive: string }>(
      `SELECT e.employee_number AS "employeeNumber", s.source_data->>'STATUS AKTIF' AS "statusActive"
       FROM employee_import_source_snapshots s JOIN employees e ON e.id = s.employee_id
       WHERE e.employee_number LIKE 'EMPS2-%' ORDER BY e.employee_number`,
    );
    expect(snapshots.rows.map((row) => row.statusActive)).toEqual(["Aktif", "Aktif PKWT", "Aktif BUMY", "Aktif", "Tidak Aktif", "Keluar", "Keluar"]);
    const statuses = await client.query<{ status: string }>("SELECT status FROM employees WHERE employee_number = 'EMPS2-0003'");
    expect(statuses.rows[0]?.status).toBe("active");
  });

  it("dry-run writes nothing and reports counts only", async () => {
    const summary = await runEmploymentBaseline(transactionPool, { apply: false, cutoff: "2026-11-01", employeeIds });
    expect(summary).toMatchObject({ dryRun: true, considered: 7, created: 4, excluded: { BUMY: 1, PENGURUS_YAYASAN: 2 } });
    expect(JSON.stringify(summary)).not.toMatch(/Sintetis|EMPS2/);
    const rows = await client.query("SELECT 1 FROM employments WHERE employee_id = ANY($1::uuid[])", [employeeIds]);
    expect(rows.rowCount).toBe(0);
  });

  it("applies the baseline once, excludes BUMY and Pengurus Yayasan, and never changes accounts", async () => {
    const accountsBefore = await client.query("SELECT id, status FROM accounts ORDER BY id");
    const summary = await runEmploymentBaseline(transactionPool, { apply: true, cutoff: "2026-11-01", employeeIds });
    expect(summary).toMatchObject({ dryRun: false, created: 4, skippedExisting: 0, excluded: { BUMY: 1, PENGURUS_YAYASAN: 2 } });
    expect(summary.issueCounts).toMatchObject({ BASELINE_CONTRACT_END_UNKNOWN: 1, BASELINE_EXCLUDED_BUMY: 1, BASELINE_EXCLUDED_FOUNDATION_BOARD: 2, BASELINE_END_UNKNOWN: 1 });

    const employments = await client.query<{ employeeNumber: string; startedOn: string; endedOn: string | null; endBasis: string | null; endPrecision: string | null; category: string }>(
      `SELECT e2.employee_number AS "employeeNumber", e.started_on::text AS "startedOn", e.ended_on::text AS "endedOn",
              e.end_basis AS "endBasis", e.end_precision AS "endPrecision", t.category
       FROM employments e JOIN employees e2 ON e2.id = e.employee_id JOIN employment_terms t ON t.employment_id = e.id
       WHERE e.employee_id = ANY($1::uuid[]) ORDER BY e2.employee_number`,
      [employeeIds],
    );
    expect(employments.rows).toEqual([
      { employeeNumber: "EMPS2-0001", startedOn: "2019-07-15", endedOn: null, endBasis: null, endPrecision: null, category: "TETAP" },
      { employeeNumber: "EMPS2-0002", startedOn: "2025-01-02", endedOn: null, endBasis: null, endPrecision: null, category: "KONTRAK_HONORER" },
      { employeeNumber: "EMPS2-0005", startedOn: "2021-07-01", endedOn: "2024-06-30", endBasis: "RECORDED", endPrecision: "MONTH", category: "KONTRAK" },
      // Ended by the workbook without a month: not "active", and the end stays unresolved.
      { employeeNumber: "EMPS2-0006", startedOn: "2018-03-01", endedOn: null, endBasis: "UNKNOWN", endPrecision: null, category: "TETAP" },
    ]);
    const placements = await client.query<{ effectiveFrom: string; basis: string }>(
      `SELECT p.effective_from::text AS "effectiveFrom", p.effective_from_basis AS basis
       FROM employment_placements p JOIN employments e ON e.id = p.employment_id WHERE e.employee_id = ANY($1::uuid[])`,
      [employeeIds],
    );
    expect(placements.rows).toEqual([
      { effectiveFrom: "2026-11-01", basis: "BASELINE_ASSUMED" },
      { effectiveFrom: "2026-11-01", basis: "BASELINE_ASSUMED" },
    ]);

    const audit = await client.query<{ action: string; payload: Record<string, unknown> }>(
      `SELECT action, payload FROM employment_audit_events
       WHERE employee_id = ANY($1::uuid[]) OR (action = 'employment.baseline.run' AND employee_id IS NULL)`,
      [employeeIds],
    );
    expect(audit.rows.filter((row) => row.action === "employment.baseline.created")).toHaveLength(4);
    for (const row of audit.rows.filter((entry) => entry.action === "employment.baseline.created")) {
      expect(Object.keys(row.payload).sort()).toEqual(["employmentId", "issueCodes", "sourceImportJobId"]);
    }
    expect(JSON.stringify(audit.rows)).not.toMatch(/Sintetis|EMPS2/);
    expect((await client.query("SELECT id, status FROM accounts ORDER BY id")).rows).toEqual(accountsBefore.rows);

    const again = await runEmploymentBaseline(transactionPool, { apply: true, cutoff: "2026-11-02", employeeIds });
    expect(again).toMatchObject({ created: 0, skippedExisting: 4 });
  });

  it("re-runs the baseline for one employee by purging only baseline-only rows", async () => {
    await runEmploymentBaseline(transactionPool, { apply: true, cutoff: "2026-11-01", employeeIds });
    const first = employeeIds[0]!;
    const before = await client.query<{ id: string }>("SELECT id FROM employments WHERE employee_id = $1", [first]);
    const summary = await runEmploymentBaseline(transactionPool, { apply: true, cutoff: "2026-11-05", employeeIds: [first], rerun: true });
    expect(summary).toMatchObject({ purged: 1, created: 1 });
    const after = await client.query<{ id: string }>("SELECT id FROM employments WHERE employee_id = $1", [first]);
    expect(after.rows).toHaveLength(1);
    expect(after.rows[0]?.id).not.toBe(before.rows[0]?.id);
  });

  it("reclassifies a baseline term in place, keeping the employment id, with an audit event", async () => {
    await runEmploymentBaseline(transactionPool, { apply: true, cutoff: "2026-11-01", employeeIds });
    const salaried = employeeIds[4]!; // EMPS2-0005, Pegawai Kontrak → KONTRAK
    const before = await client.query<{ id: string }>("SELECT id FROM employments WHERE employee_id = $1", [salaried]);

    const dry = await reclassifyBaseline(transactionPool, {
      apply: false, employeeIds: [salaried], category: "KONTRAK_HONORER", reason: "Owner 2026-11-04: honorer per kehadiran",
    });
    expect(dry).toMatchObject({ dryRun: true, reclassified: 1, fromCategories: { KONTRAK: 1 } });
    const unchanged = await client.query<{ category: string }>(
      "SELECT t.category FROM employment_terms t JOIN employments e ON e.id = t.employment_id WHERE e.employee_id = $1", [salaried],
    );
    expect(unchanged.rows[0]?.category).toBe("KONTRAK");

    const applied = await reclassifyBaseline(transactionPool, {
      apply: true, employeeIds: [salaried, employeeIds[1]!], category: "KONTRAK_HONORER", reason: "Owner 2026-11-04: honorer per kehadiran",
    });
    expect(applied).toMatchObject({ dryRun: false, reclassified: 1, skipped: { ALREADY_IN_CATEGORY: 1 } });
    const after = await client.query<{ id: string; category: string; snapshotCategory: string }>(
      `SELECT e.id, t.category, a.new_snapshot->>'category' AS "snapshotCategory"
       FROM employments e JOIN employment_terms t ON t.employment_id = e.id
       JOIN employment_actions a ON a.id = t.opened_by_action_id
       WHERE e.employee_id = $1`,
      [salaried],
    );
    expect(after.rows).toEqual([{ id: before.rows[0]!.id, category: "KONTRAK_HONORER", snapshotCategory: "KONTRAK_HONORER" }]);
    const audit = await client.query<{ payload: Record<string, unknown> }>(
      "SELECT payload FROM employment_audit_events WHERE action = 'employment.baseline.reclassified' AND employee_id = $1", [salaried],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]!.payload).toMatchObject({ from: "KONTRAK", to: "KONTRAK_HONORER", employmentId: before.rows[0]!.id });
    expect(JSON.stringify(audit.rows)).not.toMatch(/Sintetis|EMPS2/);
  });

  it("does not reclassify an employment that has real actions, or without a reason", async () => {
    await runEmploymentBaseline(transactionPool, { apply: true, cutoff: "2026-11-01", employeeIds });
    const target = employeeIds[0]!;
    const employment = await client.query<{ id: string }>("SELECT id FROM employments WHERE employee_id = $1", [target]);
    await client.query(
      `INSERT INTO employment_actions (id, employee_id, employment_id, action_type, effective_on, new_snapshot)
       VALUES ($1, $2, $3, 'PLACEMENT', DATE '2026-11-02', '{}'::jsonb)`,
      [randomUUID(), target, employment.rows[0]!.id],
    );
    const summary = await reclassifyBaseline(transactionPool, {
      apply: true, employeeIds: [target], category: "KONTRAK", reason: "Synthetic refusal of a real history",
    });
    expect(summary).toMatchObject({ reclassified: 0, skipped: { HAS_REAL_ACTIONS: 1 } });
    // TETAP (open-ended) to KONTRAK (fixed-term) would need an end date: a real action.
    const crossing = await reclassifyBaseline(transactionPool, {
      apply: true, employeeIds: [employeeIds[4]!], category: "TETAP", reason: "Synthetic refusal of a crossing",
    });
    expect(crossing).toMatchObject({ reclassified: 0, skipped: { CROSSES_FIXED_TERM: 1 } });
    await expect(
      reclassifyBaseline(transactionPool, { apply: true, employeeIds: [target], category: "KONTRAK", reason: " " }),
    ).rejects.toMatchObject({ code: "EMPLOYMENT_BASELINE_RECLASSIFY_REASON_REQUIRED" });
  });

  it("clears an unresolved baseline end in place and leaves the master row to the import", async () => {
    await runEmploymentBaseline(transactionPool, { apply: true, cutoff: "2026-11-01", employeeIds });
    const resigned = employeeIds[5]!; // EMPS2-0006: "Keluar" with no month → end_basis UNKNOWN
    const before = await client.query<{ id: string }>("SELECT id FROM employments WHERE employee_id = $1", [resigned]);
    const masterBefore = await client.query<Record<string, unknown>>(
      `SELECT status, employment_status, employment_type, organizational_unit_id, position_id,
              functional_position, structural_position, started_on, ended_on
       FROM employees WHERE id = $1`, [resigned],
    );

    const dry = await reopenBaseline(transactionPool, {
      apply: false, employeeIds: [resigned], reason: "Owner mengonfirmasi pegawai ini tidak pernah keluar",
    });
    expect(dry).toMatchObject({ dryRun: true, considered: 1, reopened: 1, placementsOpened: 0, masterStillEnded: 1 });
    const untouched = await client.query<{ endBasis: string | null }>(
      `SELECT end_basis AS "endBasis" FROM employments WHERE employee_id = $1`, [resigned],
    );
    expect(untouched.rows[0]?.endBasis).toBe("UNKNOWN");

    const applied = await reopenBaseline(transactionPool, {
      apply: true, employeeIds: [resigned], reason: "Owner mengonfirmasi pegawai ini tidak pernah keluar", today: "2026-12-11",
    });
    expect(applied).toMatchObject({ dryRun: false, reopened: 1, placementsOpened: 1, masterStillEnded: 1, skipped: {} });

    const after = await client.query<{ id: string; endedOn: string | null; endBasis: string | null; endReason: string | null; endPrecision: string | null }>(
      `SELECT id, ended_on::text AS "endedOn", end_basis AS "endBasis", end_reason AS "endReason",
              end_precision AS "endPrecision"
       FROM employments WHERE employee_id = $1`,
      [resigned],
    );
    // The id is kept: a purge-and-recreate would break the rows that point at it.
    expect(after.rows).toEqual([{
      id: before.rows[0]!.id, endedOn: null, endBasis: null, endReason: null, endPrecision: null,
    }]);

    // §8.1: in OFF the nine columns are still the EMP-004 import's, so none moved —
    // the correction the workbook needs is reported through masterStillEnded instead.
    const masterAfter = await client.query<Record<string, unknown>>(
      `SELECT status, employment_status, employment_type, organizational_unit_id, position_id,
              functional_position, structural_position, started_on, ended_on
       FROM employees WHERE id = $1`, [resigned],
    );
    expect(masterAfter.rows[0]).toEqual(masterBefore.rows[0]);
    expect(masterAfter.rows[0]!.status).toBe("resigned");

    // The baseline gives an ended employment no placement (section 8.2 step 3), so an
    // open one without it would show no unit anywhere the history is read.
    const placement = await client.query<{ id: string; unitId: string | null; label: string; basis: string; effectiveFrom: string }>(
      `SELECT p.id, p.legacy_unit_id AS "unitId", p.job_title_label AS label, p.effective_from_basis AS basis,
              p.effective_from::text AS "effectiveFrom"
       FROM employment_placements p WHERE p.employment_id = $1 AND p.kind = 'PRIMARY'`,
      [before.rows[0]!.id],
    );
    expect(placement.rows).toHaveLength(1);
    expect(placement.rows[0]).toMatchObject({ label: "Staf TU", basis: "BASELINE_ASSUMED", effectiveFrom: "2026-12-11" });
    expect(placement.rows[0]!.unitId).toBe(masterBefore.rows[0]!.organizational_unit_id);

    const audit = await client.query<{ payload: Record<string, unknown> }>(
      "SELECT payload FROM employment_audit_events WHERE action = 'employment.baseline.reopened' AND employee_id = $1", [resigned],
    );
    expect(audit.rows).toHaveLength(1);
    // Everything the correction touched, as it stood: the whole rollback.
    expect(audit.rows[0]!.payload).toMatchObject({
      employmentId: before.rows[0]!.id,
      placementOpenedId: placement.rows[0]!.id,
      masterStatus: "resigned",
      previous: { endBasis: "UNKNOWN", endReason: "RESIGN", endedOn: null, endPrecision: null },
    });
    expect(JSON.stringify(audit.rows)).not.toMatch(/Sintetis|EMPS2/);

    const again = await reopenBaseline(transactionPool, {
      apply: true, employeeIds: [resigned], reason: "Owner mengonfirmasi pegawai ini tidak pernah keluar",
    });
    expect(again).toMatchObject({ reopened: 0, skipped: { ALREADY_OPEN: 1 } });
  });

  it("refuses an employee the baseline excluded: only a re-import may correct that row", async () => {
    await runEmploymentBaseline(transactionPool, { apply: true, cutoff: "2026-11-01", employeeIds });
    const board = employeeIds[6]!; // EMPS2-0007: Pengurus Yayasan, so no employment exists
    const summary = await reopenBaseline(transactionPool, {
      apply: true, employeeIds: [board], reason: "Owner mengonfirmasi pengurus ini masih bekerja",
    });
    expect(summary).toMatchObject({ reopened: 0, skipped: { NO_BASELINE_EMPLOYMENT: 1 } });
    const after = await client.query<{ status: string }>("SELECT status FROM employees WHERE id = $1", [board]);
    expect(after.rows[0]?.status).toBe("resigned");
    expect((await client.query("SELECT 1 FROM employments WHERE employee_id = $1", [board])).rowCount).toBe(0);
  });

  it("does not reopen a recorded end, a real history, a second employment, or without a reason", async () => {
    await runEmploymentBaseline(transactionPool, { apply: true, cutoff: "2026-11-01", employeeIds });
    // EMPS2-0005 left in a month the workbook names: a fact, undone with a real action.
    const recorded = await reopenBaseline(transactionPool, {
      apply: true, employeeIds: [employeeIds[4]!], reason: "Synthetic refusal of a recorded end",
    });
    expect(recorded).toMatchObject({ reopened: 0, skipped: { END_RECORDED: 1 } });

    const resigned = employeeIds[5]!;
    const employment = await client.query<{ id: string }>("SELECT id FROM employments WHERE employee_id = $1", [resigned]);
    await client.query(
      `INSERT INTO employment_actions (id, employee_id, employment_id, action_type, effective_on, new_snapshot)
       VALUES ($1, $2, $3, 'PLACEMENT', DATE '2026-11-02', '{}'::jsonb)`,
      [randomUUID(), resigned, employment.rows[0]!.id],
    );
    const real = await reopenBaseline(transactionPool, {
      apply: true, employeeIds: [resigned], reason: "Synthetic refusal of a real history",
    });
    expect(real).toMatchObject({ reopened: 0, skipped: { HAS_REAL_ACTIONS: 1 } });

    // A second employment: which one the wrong end belongs to is not ours to pick.
    const second = employeeIds[0]!;
    const secondEmployment = randomUUID();
    const secondAction = randomUUID();
    await client.query(
      `INSERT INTO employments (id, employee_id, staff_type, started_on, start_basis, service_start_on,
         ended_on, end_basis, end_precision, end_reason, source, opened_by_action_id)
       VALUES ($1, $2, 'KEPENDIDIKAN', DATE '2015-01-01', 'RECORDED', DATE '2015-01-01',
         NULL, 'UNKNOWN', NULL, 'RESIGN', 'BASELINE_FROM_MASTER', $3)`,
      [secondEmployment, second, secondAction],
    );
    await client.query(
      `INSERT INTO employment_actions (id, employee_id, employment_id, action_type, effective_on, new_snapshot)
       VALUES ($1, $2, $3, 'BASELINE', NULL, '{}'::jsonb)`,
      [secondAction, second, secondEmployment],
    );
    const twice = await reopenBaseline(transactionPool, {
      apply: true, employeeIds: [second], reason: "Synthetic refusal of two employments",
    });
    expect(twice).toMatchObject({ reopened: 0, skipped: { MULTIPLE_EMPLOYMENTS: 1 } });

    await expect(
      reopenBaseline(transactionPool, { apply: true, employeeIds: [resigned], reason: " " }),
    ).rejects.toMatchObject({ code: "EMPLOYMENT_BASELINE_REOPEN_REASON_REQUIRED" });
  });

  it("refuses to run while the rollout mode is AUTHORITATIVE", async () => {
    await client.query(
      "INSERT INTO employment_rollout_settings (id, mode, reason) VALUES (1, 'AUTHORITATIVE', 'Synthetic refusal test') ON CONFLICT (id) DO UPDATE SET mode = EXCLUDED.mode",
    );
    await expect(runEmploymentBaseline(transactionPool, { apply: true, cutoff: "2026-11-01", employeeIds })).rejects.toMatchObject({
      code: "EMPLOYMENT_BASELINE_MODE_AUTHORITATIVE",
    });
    await expect(
      reopenBaseline(transactionPool, { apply: true, employeeIds, reason: "Synthetic refusal in AUTHORITATIVE" }),
    ).rejects.toMatchObject({ code: "EMPLOYMENT_BASELINE_MODE_AUTHORITATIVE" });
  });

  // Migration 0196 added employment.correct to the bundle by owner decision of 2026-12-11,
  // superseding the separate-assignment half of D-16 (spec §9.1). The separate senior role D-16
  // imagined was never created, so the permission sat unheld and nothing needing it could be done.
  it("bundles all three employment permissions for human_capital_admin, and gives them to no other role", async () => {
    const result = await client.query<{ permissionKey: string }>(
      `SELECT rp.permission_key AS "permissionKey" FROM role_permissions rp JOIN roles r ON r.id = rp.role_id
       WHERE r.role_key = 'human_capital_admin' AND rp.permission_key LIKE 'employment.%' ORDER BY 1`,
    );
    expect(result.rows.map((row) => row.permissionKey)).toEqual([
      "employment.correct",
      "employment.manage",
      "employment.read",
    ]);
    // The widening stops at this one role: that is what keeps the merge a narrow decision.
    const others = await client.query<{ roleKey: string }>(
      `SELECT DISTINCT r.role_key AS "roleKey" FROM role_permissions rp JOIN roles r ON r.id = rp.role_id
       WHERE rp.permission_key LIKE 'employment.%' AND r.role_key <> 'human_capital_admin' ORDER BY 1`,
    );
    expect(others.rows.map((row) => row.roleKey)).toEqual([]);
  });
});
