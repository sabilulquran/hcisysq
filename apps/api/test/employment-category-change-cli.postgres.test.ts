// EMP-005 §8.2 against real PostgreSQL: the OFF-mode CLI path for a category change. The point of
// the path is that it opens the door without loosening the rules, so the test proves both halves:
//   - D-08 still bites. No Perjanjian Kerja, or one whose dates disagree, and nothing is recorded.
//   - With the document registered, the action lands, the term splits, the document is linked, and
//     the `employees` row is left to the EMP-004 import, which owns it while the mode is OFF.
// Only runs on the loopback CI database; every write is rolled back.

import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  DEFAULT_EMPLOYMENT_POLICY as policy,
  EmploymentDomainError,
  planEmploymentAction,
  validateDecisionDocument,
  type ActionInput,
  type PlanningContext,
} from "../src/modules/employment/domain/index.js";
import { loadDecisionDocumentRefs, persistAction } from "../src/modules/employment/infrastructure/postgres-action-store.js";
import { insertDecisionDocument } from "../src/modules/employment/infrastructure/postgres-decision-document-store.js";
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

describe.skipIf(!allowed)("EMP-005 category change from the CLI, against PostgreSQL", () => {
  let pool: Pool;
  let client: PoolClient;

  beforeAll(() => { pool = new Pool({ connectionString: databaseUrl!, max: 1 }); });
  afterAll(async () => { await pool?.end(); });
  beforeEach(async () => {
    client = await pool.connect();
    await client.query("BEGIN");
    // The CLI refuses AUTHORITATIVE. Production has no row at all, which getRolloutMode reads as
    // OFF; setting the mode explicitly puts the CLI in the same state and, unlike deleting the
    // singleton row, cannot make a sibling test file's concurrent UPDATE of it fail to serialize.
    await client.query(
      `INSERT INTO employment_rollout_settings (id, mode, reason) VALUES (1, 'OFF', 'Synthetic CLI test')
       ON CONFLICT (id) DO UPDATE SET mode = EXCLUDED.mode`,
    );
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
    // FOUNDATION_BOARD, not SUPER_ADMIN: `accounts_check2` makes a Super Admin carry a full MFA
    // secret, and the actor here only has to be a real account the audit row can point at.
    await client.query(
      `INSERT INTO accounts(id, email, principal_type, status, password_hash)
       VALUES ($1, $2, 'FOUNDATION_BOARD', 'active', 'x')`,
      [accountId, `s8-${accountId}@example.test`],
    );
    return { employeeId, employmentId, accountId };
  }

  /** Registered the way the CLI registers it: same validation, same insert as the screen. */
  async function registerPk(employeeId: string, accountId: string, from: string, to: string) {
    const validation = validateDecisionDocument({
      documentKind: "PERJANJIAN_KERJA",
      documentNumber: `PK-S8-${randomUUID()}`,
      signedOn: "2026-12-20",
      pkType: "PK_BARU",
      employeeId,
      contractFrom: from,
      contractTo: to,
      category: "LEPAS",
    });
    if (!validation.ok) throw new Error(validation.failure.message);
    return insertDecisionDocument(client, validation.value, accountId);
  }

  function context(): PlanningContext {
    return { today: "2026-12-11", actorEmployeeId: null, canCorrect: false, mode: "record", newId: randomUUID };
  }

  const toLepas = (documents: Awaited<ReturnType<typeof loadDecisionDocumentRefs>>): ActionInput => ({
    actionType: "CATEGORY_CHANGE",
    effectiveOn: "2027-01-01",
    category: "LEPAS",
    termEndOn: "2027-12-31",
    documents,
    reasonNote: "Keputusan owner; Perjanjian Kerja terdaftar.",
  });

  function expectFailure(fn: () => unknown, code: string) {
    try {
      fn();
    } catch (error) {
      expect(error).toBeInstanceOf(EmploymentDomainError);
      expect((error as EmploymentDomainError).code).toBe(code);
      return;
    }
    throw new Error(`expected ${code}`);
  }

  it("refuses the change while no Perjanjian Kerja is registered (D-08)", async () => {
    const { employeeId } = await permanentEmployee();
    const history = (await loadHistories(client, [employeeId])).get(employeeId)!;
    expectFailure(() => planEmploymentAction(history, toLepas([]), policy, context()), "DECISION_DOCUMENT_REQUIRED");
  });

  it("refuses a Perjanjian Kerja whose contract dates are not the term being recorded", async () => {
    const { employeeId, accountId } = await permanentEmployee();
    const wrong = await registerPk(employeeId, accountId, "2027-01-01", "2028-12-31");
    const documents = await loadDecisionDocumentRefs(client, [wrong]);
    const history = (await loadHistories(client, [employeeId])).get(employeeId)!;
    expectFailure(() => planEmploymentAction(history, toLepas(documents), policy, context()), "PK_TERM_MISMATCH");
  });

  it("records the change against the registered document and leaves the master row to the import", async () => {
    const { employeeId, employmentId, accountId } = await permanentEmployee();
    const before = await client.query(`SELECT ${MASTER_COLUMNS} FROM employees WHERE id = $1`, [employeeId]);

    const documentId = await registerPk(employeeId, accountId, "2027-01-01", "2027-12-31");
    const documents = await loadDecisionDocumentRefs(client, [documentId]);
    const history = (await loadHistories(client, [employeeId])).get(employeeId)!;
    const plan = planEmploymentAction(history, toLepas(documents), policy, context());
    const persisted = await persistAction(client, {
      plan,
      actorAccountId: accountId,
      idempotencyKey: `cli:category-change:${plan.actionId}`,
      reasonNote: "Keputusan owner; Perjanjian Kerja terdaftar.",
      acknowledgedWarnings: [],
      today: "2026-12-11",
    });

    // No projection while the mode is OFF: those nine columns still belong to the import.
    expect(persisted.projection).toBeNull();
    const after = await client.query(`SELECT ${MASTER_COLUMNS} FROM employees WHERE id = $1`, [employeeId]);
    expect(after.rows[0]).toEqual(before.rows[0]);
    expect(after.rows[0].status).toBe("resigned");

    const terms = await client.query<{ category: string; from: string; to: string | null }>(
      `SELECT category, effective_from::text AS from, effective_to::text AS to
       FROM employment_terms WHERE employment_id = $1 AND voided_by_action_id IS NULL ORDER BY sequence`,
      [employmentId],
    );
    expect(terms.rows).toEqual([
      { category: "TETAP", from: "2022-07-01", to: "2026-12-31" },
      { category: "LEPAS", from: "2027-01-01", to: "2027-12-31" },
    ]);

    const links = await client.query<{ documentId: string }>(
      `SELECT document_id AS "documentId" FROM employment_action_documents WHERE action_id = $1`,
      [plan.actionId],
    );
    expect(links.rows).toEqual([{ documentId }]);

    const audit = await client.query<{ payload: { rolloutMode: string; documentCount: number } }>(
      `SELECT payload FROM employment_audit_events
       WHERE action = 'employment.action.recorded' AND entity_id = $1`,
      [plan.actionId],
    );
    expect(audit.rows[0]?.payload.rolloutMode).toBe("OFF");
    expect(audit.rows[0]?.payload.documentCount).toBe(1);
  });
});
