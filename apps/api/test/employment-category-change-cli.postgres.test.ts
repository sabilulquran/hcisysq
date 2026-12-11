// EMP-005 §8.2 "Tindakan tanpa dokumen wajib" against real PostgreSQL: the one-employee CLI path
// records a CATEGORY_CHANGE while the rollout mode is OFF and the required Perjanjian Kerja does
// not exist. Two things have to hold, and neither is visible in the domain tests:
//   - the row is marked `required_document_waived`, so the exception is findable in one query;
//   - the `employees` row is left alone, because in OFF the EMP-004 import owns those columns.
// Only runs on the loopback CI database; every write is rolled back.

import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  DEFAULT_EMPLOYMENT_POLICY as policy,
  planEmploymentAction,
  type ActionInput,
  type PlanningContext,
} from "../src/modules/employment/domain/index.js";
import { persistAction } from "../src/modules/employment/infrastructure/postgres-action-store.js";
import { loadHistories } from "../src/modules/employment/infrastructure/postgres-employment-store.js";

const databaseUrl = process.env.DATABASE_URL;
const allowed = (() => {
  if (!databaseUrl || process.env.NODE_ENV !== "test") return false;
  const url = new URL(databaseUrl);
  return ["127.0.0.1", "localhost"].includes(url.hostname) && url.pathname === "/hcis_pr";
})();

/** The nine columns the EMP-004 import owns while the rollout mode is OFF or SHADOW (§8.1). */
const MASTER_COLUMNS = `status, employment_status AS "employmentStatus", employment_type AS "employmentType",
  organizational_unit_id AS "unitId", position_id AS "positionId", functional_position AS "functionalPosition",
  structural_position AS "structuralPosition", started_on::text AS "startedOn", ended_on::text AS "endedOn"`;

describe.skipIf(!allowed)("EMP-005 category change without its required document, against PostgreSQL", () => {
  let pool: Pool;
  let client: PoolClient;

  beforeAll(() => { pool = new Pool({ connectionString: databaseUrl!, max: 1 }); });
  afterAll(async () => { await pool?.end(); });
  beforeEach(async () => {
    client = await pool.connect();
    await client.query("BEGIN");
    // The CLI refuses AUTHORITATIVE; production has no row at all, which reads as OFF.
    await client.query("DELETE FROM employment_rollout_settings WHERE id = 1");
  });
  afterEach(async () => {
    await client.query("ROLLBACK");
    client.release();
  });

  async function permanentEmployee() {
    const employeeId = randomUUID();
    const employmentId = randomUUID();
    const baselineId = randomUUID();
    const accountId = randomUUID();
    await client.query(
      `INSERT INTO employees(id, employee_number, full_name, status, employment_status, started_on)
       VALUES ($1, $2, 'Pegawai Sintetis S8', 'resigned', 'Pegawai Tetap', '2022-07-01')`,
      [employeeId, `EMP-S8-${employeeId}`],
    );
    await client.query(
      `INSERT INTO employments(id, employee_id, staff_type, started_on, start_basis, service_start_on, source, opened_by_action_id)
       VALUES ($1, $2, 'KEPENDIDIKAN', '2022-07-01', 'RECORDED', '2022-07-01', 'BASELINE_FROM_MASTER', $3)`,
      [employmentId, employeeId, baselineId],
    );
    await client.query(
      `INSERT INTO employment_actions(id, employee_id, employment_id, action_type, recorded_at)
       VALUES ($1, $2, $3, 'BASELINE', now() - interval '1 day')`,
      [baselineId, employeeId, employmentId],
    );
    await client.query(
      `INSERT INTO employment_terms(id, employment_id, sequence, category, effective_from, opened_by_action_id)
       VALUES ($1, $2, 1, 'TETAP', '2022-07-01', $3)`,
      [randomUUID(), employmentId, baselineId],
    );
    await client.query(
      `INSERT INTO accounts(id, email, principal_type, status, password_hash)
       VALUES ($1, $2, 'SUPER_ADMIN', 'active', 'x')`,
      [accountId, `s8-${accountId}@example.test`],
    );
    return { employeeId, employmentId, accountId };
  }

  function context(overrides: Partial<PlanningContext> = {}): PlanningContext {
    return {
      today: "2026-12-11",
      actorEmployeeId: null,
      canCorrect: false,
      mode: "record",
      newId: randomUUID,
      waiveRequiredDocument: true,
      ...overrides,
    };
  }

  const toLepas: ActionInput = {
    actionType: "CATEGORY_CHANGE",
    effectiveOn: "2027-01-01",
    category: "LEPAS",
    termEndOn: "2027-12-31",
    documents: [],
    reasonNote: "Keputusan owner; Perjanjian Kerja menyusul.",
    acknowledgedWarnings: ["REQUIRED_DOCUMENT_WAIVED"],
  };

  it("marks the action, writes the new term, and leaves the master row to the import", async () => {
    const { employeeId, employmentId, accountId } = await permanentEmployee();
    const before = await client.query(`SELECT ${MASTER_COLUMNS} FROM employees WHERE id = $1`, [employeeId]);

    const history = (await loadHistories(client, [employeeId])).get(employeeId)!;
    const plan = planEmploymentAction(history, toLepas, policy, context());
    const persisted = await persistAction(client, {
      plan,
      actorAccountId: accountId,
      idempotencyKey: `cli:category-change:${plan.actionId}`,
      reasonNote: toLepas.reasonNote!,
      acknowledgedWarnings: ["REQUIRED_DOCUMENT_WAIVED"],
      today: "2026-12-11",
    });

    // No projection in OFF: the EMP-004 import still owns those nine columns.
    expect(persisted.projection).toBeNull();
    const after = await client.query(`SELECT ${MASTER_COLUMNS} FROM employees WHERE id = $1`, [employeeId]);
    expect(after.rows[0]).toEqual(before.rows[0]);
    expect(after.rows[0].status).toBe("resigned");

    const action = await client.query<{ waived: boolean; warnings: string[] }>(
      `SELECT required_document_waived AS waived, acknowledged_warning_codes AS warnings
       FROM employment_actions WHERE id = $1`,
      [plan.actionId],
    );
    expect(action.rows[0]?.waived).toBe(true);
    expect(action.rows[0]?.warnings).toContain("REQUIRED_DOCUMENT_WAIVED");

    const terms = await client.query<{ category: string; from: string; to: string | null }>(
      `SELECT category, effective_from::text AS from, effective_to::text AS to
       FROM employment_terms WHERE employment_id = $1 AND voided_by_action_id IS NULL ORDER BY sequence`,
      [employmentId],
    );
    expect(terms.rows).toEqual([
      { category: "TETAP", from: "2022-07-01", to: "2026-12-31" },
      { category: "LEPAS", from: "2027-01-01", to: "2027-12-31" },
    ]);

    const audit = await client.query<{ payload: { requiredDocumentWaived: boolean; rolloutMode: string } }>(
      `SELECT payload FROM employment_audit_events
       WHERE action = 'employment.action.recorded' AND entity_id = $1`,
      [plan.actionId],
    );
    expect(audit.rows[0]?.payload.requiredDocumentWaived).toBe(true);
    expect(audit.rows[0]?.payload.rolloutMode).toBe("OFF");
  });

  it("finds every waived action in one query, and no ordinary action with it", async () => {
    const { employeeId, accountId } = await permanentEmployee();
    const history = (await loadHistories(client, [employeeId])).get(employeeId)!;
    const plan = planEmploymentAction(history, toLepas, policy, context());
    await persistAction(client, {
      plan,
      actorAccountId: accountId,
      idempotencyKey: `cli:category-change:${plan.actionId}`,
      reasonNote: toLepas.reasonNote!,
      acknowledgedWarnings: ["REQUIRED_DOCUMENT_WAIVED"],
      today: "2026-12-11",
    });

    const outstanding = await client.query<{ id: string; actionType: string }>(
      `SELECT id, action_type AS "actionType" FROM employment_actions
       WHERE required_document_waived AND state = 'ACTIVE' AND employee_id = $1`,
      [employeeId],
    );
    expect(outstanding.rows).toEqual([{ id: plan.actionId, actionType: "CATEGORY_CHANGE" }]);

    const baselineRows = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM employment_actions
       WHERE employee_id = $1 AND action_type = 'BASELINE' AND required_document_waived`,
      [employeeId],
    );
    expect(baselineRows.rows[0]?.count).toBe("0");
  });
});
