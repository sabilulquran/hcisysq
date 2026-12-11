/**
 * PAY-005 bulk load of the tax identity (NIK, NPWP) that PAY-003 needs for the
 * bukti potong 1721-A1 and the e-Bupot recap. HC records these one by one on the
 * employee screen (`PUT /payroll/employees/:employeeId/tax-identity`); a first
 * load of a whole roster through that screen is not workable, so this module is
 * the same write done in bulk: the same validation, the same sealing, the same
 * conflict-of-interest rule and the same audit event.
 *
 * It is deliberately NOT a second way to write the column. Everything that
 * decides what lands in the table lives in `tax-identity.ts` and is shared with
 * the route; this module only adds the planning, the refusals and the report.
 *
 * **The values are personal data (specification section 8).** Nothing here
 * returns, prints or logs a NIK or an NPWP, not even in an error: a row is
 * identified by its `rowId` and its `employeeId`, and a value by its last four
 * digits. The caller may print the report as it stands.
 */

import type { Pool, PoolClient } from "pg";
import { z } from "zod";

import { resolveAuthorizationContext } from "../auth/permissions.js";
import { writeAudit } from "./store.js";
import { normalizeTaxNumber, sealTaxIdentity, taxNumberProblem, type TaxIdentityField } from "./tax-identity.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The permission the single-employee route asks for. */
export const TAX_IDENTITY_PERMISSION = "payroll.profiles.manage";

const importRow = z
  .object({
    rowId: z.string().trim().min(1).max(64).optional(),
    employeeId: z.string().regex(UUID),
    // Same shapes the route accepts: not sent = keep, null/"" = clear.
    nik: z.string().trim().max(40).nullable().optional(),
    npwp: z.string().trim().max(40).nullable().optional(),
  })
  // Strict, so a misspelt field ("npw" for "npwp") is refused rather than
  // silently loading half the row, as the initial load refuses a misspelt section.
  .strict()
  .refine((row) => row.nik !== undefined || row.npwp !== undefined, "isi NIK atau NPWP");

const importFile = z.object({
  /** Where the numbers came from, recorded in the audit event. Never a value. */
  source: z.string().trim().min(3).max(200),
  rows: z.array(z.record(z.string(), z.unknown())).min(1),
});

export type TaxIdentityImportFile = z.infer<typeof importFile>;

export function parseTaxIdentityImportFile(raw: unknown): TaxIdentityImportFile {
  const parsed = importFile.safeParse(raw);
  if (!parsed.success) {
    // Zod quotes the offending value, which here can be a NIK.
    throw new TaxIdentityImportRefused("Berkas masukan tidak sesuai bentuk: butuh { source, rows: [...] }.");
  }
  return parsed.data;
}

export class TaxIdentityImportRefused extends Error {
  constructor(
    message: string,
    readonly report?: TaxIdentityImportReport,
  ) {
    super(message);
    this.name = "TaxIdentityImportRefused";
  }
}

export type RowErrorCode =
  | "INVALID"
  | "DUPLICATE_ROW"
  | "EMPLOYEE_NOT_FOUND"
  | "EMPLOYEE_REMOVED"
  | "EMPLOYEE_NOT_ACTIVE"
  | "INVALID_NIK"
  | "INVALID_NPWP"
  | "VALUE_SHARED";

export type RowWarningCode = "ALREADY_SET" | "CLEARS_VALUE" | "SELF_EDIT";

export type RowOutcome = "CREATE" | "UPDATE" | "UNCHANGED" | "ERROR";

export type PlannedRow = {
  rowId: string;
  /** Null only when the row did not even carry a usable identifier. */
  employeeId: string | null;
  outcome: RowOutcome;
  errors: RowErrorCode[];
  warnings: RowWarningCode[];
  /** Which fields the row would write, and the last four digits of each. */
  fields: Array<{ field: TaxIdentityField; last4: string | null }>;
};

export type ActorProblem =
  | "ACTOR_REQUIRED"
  | "ACTOR_NOT_FOUND"
  | "ACTOR_INACTIVE"
  | "ACTOR_LACKS_PERMISSION";

export type TaxIdentityImportReport = {
  source: string;
  apply: boolean;
  actor: { checked: boolean; problems: ActorProblem[] };
  totals: { rows: number; create: number; update: number; unchanged: number; error: number };
  rows: PlannedRow[];
  written?: { employees: number; nik: number; npwp: number };
};

type RowWrite = {
  employeeId: string;
  /** The row names the actor's own employee record. Carried into the audit event, not refused. */
  selfEdit: boolean;
  /** Undefined = leave the column as it is; null = clear it. */
  nik?: { sealed: string | null; last4: string | null };
  npwp?: { sealed: string | null; last4: string | null };
};

type Existing = { employeeId: string; nikLast4: string | null; npwpLast4: string | null };

type Plan = { actorProblems: ActorProblem[]; actorChecked: boolean; rows: Array<PlannedRow & { write: RowWrite | null }> };

function finish(row: PlannedRow & { write: RowWrite | null }): void {
  if (row.errors.length > 0) {
    row.outcome = "ERROR";
    row.write = null;
  }
}

async function buildPlan(
  client: PoolClient,
  file: TaxIdentityImportFile,
  serverKey: string,
  actorAccountId: string | null,
  overwrite: boolean,
): Promise<Plan> {
  const plan: Plan = { actorProblems: [], actorChecked: false, rows: [] };

  // Actor: the permission the route asks for. Its own record is no longer refused here or in
  // the route; it is marked, below and in the audit event.
  let actorEmployeeId: string | null = null;
  if (actorAccountId === null) {
    plan.actorProblems.push("ACTOR_REQUIRED");
  } else {
    plan.actorChecked = true;
    const account = await client.query<{
      id: string;
      email: string;
      principalType: string;
      status: string;
      employeeId: string | null;
    }>(
      `SELECT id, email, principal_type AS "principalType", status, employee_id AS "employeeId"
       FROM accounts WHERE id = $1`,
      [actorAccountId],
    );
    const row = account.rows[0];
    if (!row) {
      plan.actorProblems.push("ACTOR_NOT_FOUND");
    } else {
      if (row.status !== "active") plan.actorProblems.push("ACTOR_INACTIVE");
      actorEmployeeId = row.employeeId;
      const context = await resolveAuthorizationContext(client, {
        id: row.id,
        email: row.email,
        principalType: row.principalType as never,
      });
      if (!context.organizationPermissions.includes(TAX_IDENTITY_PERMISSION)) {
        plan.actorProblems.push("ACTOR_LACKS_PERMISSION");
      }
    }
  }

  const employeeIds = [
    ...new Set(
      file.rows
        .map((raw) => (typeof raw.employeeId === "string" ? raw.employeeId : null))
        .filter((id): id is string => id !== null && UUID.test(id)),
    ),
  ];
  const employees = new Map<string, { status: string; removed: boolean }>();
  if (employeeIds.length > 0) {
    // removed_at is read, not filtered on, so a soft-removed employee is refused
    // by name (EMPLOYEE_REMOVED) instead of silently looking like a typo in the
    // id. A removed row is outside the payroll population, so it must never be
    // sealed: the readiness screen would never clear for it either.
    const { rows } = await client.query<{ id: string; status: string; removed: boolean }>(
      `SELECT id, status, (removed_at IS NOT NULL) AS removed
       FROM employees WHERE id = ANY($1::uuid[])`,
      [employeeIds],
    );
    for (const row of rows) employees.set(row.id, { status: row.status, removed: row.removed });
  }
  const existing = new Map<string, Existing>();
  if (employeeIds.length > 0) {
    const { rows } = await client.query<Existing>(
      `SELECT employee_id AS "employeeId", nik_last4 AS "nikLast4", npwp_last4 AS "npwpLast4"
       FROM payroll_tax_identities WHERE employee_id = ANY($1::uuid[])`,
      [employeeIds],
    );
    for (const row of rows) existing.set(row.employeeId, row);
  }

  const seenEmployees = new Set<string>();
  /** Digits already claimed in this file, so one number never lands on two people. */
  const seenDigits = new Map<string, string>();

  for (const [index, raw] of file.rows.entries()) {
    const parsed = importRow.safeParse(raw);
    const row: PlannedRow & { write: RowWrite | null } = {
      rowId: (typeof raw.rowId === "string" && raw.rowId.trim()) || `rows[${index}]`,
      employeeId: typeof raw.employeeId === "string" && UUID.test(raw.employeeId) ? raw.employeeId : null,
      outcome: "CREATE",
      errors: [],
      warnings: [],
      fields: [],
      write: null,
    };
    plan.rows.push(row);
    if (!parsed.success) {
      row.errors.push("INVALID");
      finish(row);
      continue;
    }
    const data = parsed.data;
    row.employeeId = data.employeeId;

    if (seenEmployees.has(data.employeeId)) row.errors.push("DUPLICATE_ROW");
    seenEmployees.add(data.employeeId);

    const employee = employees.get(data.employeeId);
    if (!employee) row.errors.push("EMPLOYEE_NOT_FOUND");
    else if (employee.removed) row.errors.push("EMPLOYEE_REMOVED");
    else if (employee.status !== "active") row.errors.push("EMPLOYEE_NOT_ACTIVE");
    // Recorded, not refused, exactly as the route now treats it (specification section 2).
    const selfEdit = actorEmployeeId !== null && actorEmployeeId === data.employeeId;
    if (selfEdit) row.warnings.push("SELF_EDIT");

    const write: RowWrite = { employeeId: data.employeeId, selfEdit };
    const onFile = existing.get(data.employeeId);
    for (const field of ["nik", "npwp"] as const) {
      const value = data[field];
      if (value === undefined) continue;
      if (value === null || value.length === 0) {
        write[field] = { sealed: null, last4: null };
        row.fields.push({ field, last4: null });
        row.warnings.push("CLEARS_VALUE");
        continue;
      }
      const digits = normalizeTaxNumber(value);
      if (taxNumberProblem(field, digits) !== null) {
        row.errors.push(field === "nik" ? "INVALID_NIK" : "INVALID_NPWP");
        continue;
      }
      const claim = `${field}:${digits}`;
      const claimedBy = seenDigits.get(claim);
      if (claimedBy !== undefined && claimedBy !== data.employeeId) row.errors.push("VALUE_SHARED");
      seenDigits.set(claim, data.employeeId);

      const last4 = digits.slice(-4);
      const onFileLast4 = field === "nik" ? (onFile?.nikLast4 ?? null) : (onFile?.npwpLast4 ?? null);
      if (onFileLast4 !== null && !overwrite) {
        // Something is already recorded. The last four digits cannot prove it is
        // the same number, so the safe reading is: leave it to HC.
        row.warnings.push("ALREADY_SET");
        continue;
      }
      write[field] = { sealed: sealTaxIdentity(serverKey, data.employeeId, field, digits), last4 };
      row.fields.push({ field, last4 });
    }

    if (row.errors.length === 0) {
      if (write.nik === undefined && write.npwp === undefined) row.outcome = "UNCHANGED";
      else row.outcome = onFile === undefined ? "CREATE" : "UPDATE";
      row.write = row.outcome === "UNCHANGED" ? null : write;
    }
    finish(row);
  }
  return plan;
}

function report(file: TaxIdentityImportFile, plan: Plan, apply: boolean): TaxIdentityImportReport {
  // The plan's `write` holds the sealed values; the report never carries them.
  const rows: PlannedRow[] = plan.rows.map((row) => ({
    rowId: row.rowId,
    employeeId: row.employeeId,
    outcome: row.outcome,
    errors: row.errors,
    warnings: row.warnings,
    fields: row.fields,
  }));
  return {
    source: file.source,
    apply,
    actor: { checked: plan.actorChecked, problems: plan.actorProblems },
    totals: {
      rows: rows.length,
      create: rows.filter((row) => row.outcome === "CREATE").length,
      update: rows.filter((row) => row.outcome === "UPDATE").length,
      unchanged: rows.filter((row) => row.outcome === "UNCHANGED").length,
      error: rows.filter((row) => row.outcome === "ERROR").length,
    },
    rows,
  };
}

export function planHasErrors(summary: Pick<TaxIdentityImportReport, "actor" | "totals">): boolean {
  return summary.actor.problems.length > 0 || summary.totals.error > 0;
}

export type RunTaxIdentityImportOptions = {
  file: TaxIdentityImportFile;
  serverKey: string;
  apply: boolean;
  actorAccountId: string | null;
  /** Replace a number already on file. Off by default: HC owns a correction. */
  overwrite?: boolean;
};

/**
 * Plans the load, and writes it when `apply`. A dry-run runs in a READ ONLY
 * transaction, so a mistake in the planner cannot write. An apply is one
 * transaction: either every row lands or none does.
 */
export async function runTaxIdentityImport(
  pool: Pool,
  options: RunTaxIdentityImportOptions,
): Promise<TaxIdentityImportReport> {
  const { file, serverKey, apply, actorAccountId, overwrite = false } = options;
  const client = await pool.connect();
  try {
    await client.query(apply ? "BEGIN" : "BEGIN READ ONLY");
    const plan = await buildPlan(client, file, serverKey, actorAccountId, overwrite);
    const summary = report(file, plan, apply);
    if (!apply) {
      await client.query("ROLLBACK");
      return summary;
    }
    if (planHasErrors(summary)) {
      // No ROLLBACK here: the catch below issues exactly one. Rolling back twice
      // logs "there is no transaction in progress" on every refused import.
      throw new TaxIdentityImportRefused(
        "Impor ditolak: rencana memuat galat. Tidak ada data yang ditulis.",
        summary,
      );
    }
    const written = { employees: 0, nik: 0, npwp: 0 };
    for (const row of plan.rows) {
      const write = row.write;
      if (write === null) continue;
      await client.query(
        `INSERT INTO payroll_tax_identities
           (employee_id, nik_sealed, nik_last4, npwp_sealed, npwp_last4, updated_by_account_id, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, now())
         ON CONFLICT (employee_id) DO UPDATE SET
           nik_sealed = CASE WHEN $7 THEN EXCLUDED.nik_sealed ELSE payroll_tax_identities.nik_sealed END,
           nik_last4 = CASE WHEN $7 THEN EXCLUDED.nik_last4 ELSE payroll_tax_identities.nik_last4 END,
           npwp_sealed = CASE WHEN $8 THEN EXCLUDED.npwp_sealed ELSE payroll_tax_identities.npwp_sealed END,
           npwp_last4 = CASE WHEN $8 THEN EXCLUDED.npwp_last4 ELSE payroll_tax_identities.npwp_last4 END,
           updated_by_account_id = EXCLUDED.updated_by_account_id,
           updated_at = now()`,
        [
          write.employeeId,
          write.nik?.sealed ?? null,
          write.nik?.last4 ?? null,
          write.npwp?.sealed ?? null,
          write.npwp?.last4 ?? null,
          actorAccountId,
          write.nik !== undefined,
          write.npwp !== undefined,
        ],
      );
      // The same event the route writes, plus where the numbers came from.
      // Which fields changed and whether they were cleared; never a value.
      await writeAudit(client, {
        actorAccountId: actorAccountId!,
        action: "payroll.tax_identity.updated",
        periodId: null,
        payload: {
          employee_id: write.employeeId,
          fields: (["nik", "npwp"] as const).filter((field) => write[field] !== undefined),
          cleared: (["nik", "npwp"] as const).filter((field) => write[field]?.sealed === null),
          source: file.source,
          bulk: true,
          // Present on every event, true or false: an absent key would be ambiguous once older
          // events, written before this field existed, sit in the same table.
          self_edit: write.selfEdit,
        },
      });
      written.employees += 1;
      if (write.nik !== undefined) written.nik += 1;
      if (write.npwp !== undefined) written.npwp += 1;
    }
    await client.query("COMMIT");
    return { ...summary, written };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
