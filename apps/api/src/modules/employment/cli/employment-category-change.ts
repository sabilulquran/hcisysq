// EMP-005 §8.2: record a CATEGORY_CHANGE for ONE employee while the rollout mode is still OFF or
// SHADOW, where the HTTP route refuses every action (§8.1).
//
// This exists for one reason: a category change decided by the owner has to reach payroll, and
// payroll reads `employment_terms` whatever the rollout mode says. The route stays the only path
// once the mode is AUTHORITATIVE, and this command refuses to run there.
//
// Decision D-08 is enforced here exactly as the API enforces it. The plan is built by
// `planEmploymentAction` in `record` mode, so without a matching Perjanjian Kerja the command
// fails with DECISION_DOCUMENT_REQUIRED, and a PK whose contract dates disagree with the new term
// fails with PK_TERM_MISMATCH. Register the document first:
//
//   npm --workspace @hcis/api run employment:decision-document -- --pk …
//
// Dry-run unless --apply. Prints ids, dates and codes only: no names or other personal data.
//
//   npm --workspace @hcis/api run employment:category-change -- --employee <uuid>
//       --category <KATEGORI> --effective YYYY-MM-DD [--term-end YYYY-MM-DD]
//       --document <uuid dokumen> --reason "<alasan>" [--acknowledge <KODE> ...]
//       [--actor-account <uuid>] [--apply]

import { randomUUID } from "node:crypto";

import type { Pool } from "pg";

import { loadConfig } from "../../../config/env.js";
import { createPool } from "../../../db/pool.js";
import {
  DEFAULT_EMPLOYMENT_POLICY,
  EMPLOYMENT_CATEGORIES,
  EmploymentDomainError,
  isIsoDate,
  planEmploymentAction,
  type EmploymentCategory,
  type EmploymentWarningCode,
} from "../domain/index.js";
import { resolveAuthorizationContext } from "../../auth/permissions.js";
import type { PrincipalType } from "../../auth/service.js";
import {
  findActionByIdempotencyKey,
  loadDecisionDocumentRefs,
  persistAction,
} from "../infrastructure/postgres-action-store.js";
import { getRolloutMode, jakartaToday, loadHistories } from "../infrastructure/postgres-employment-store.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseArgs(argv: string[]) {
  const employeeIds: string[] = [];
  const documentIds: string[] = [];
  const acknowledge: string[] = [];
  let category: string | null = null;
  let effectiveOn: string | null = null;
  let termEndOn: string | null = null;
  let contractReference: string | null = null;
  let idempotencyKey: string | null = null;
  let reason: string | null = null;
  let actorAccountId: string | null = null;
  let apply = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--apply") apply = true;
    else if (arg === "--employee") employeeIds.push(argv[++index] ?? "");
    else if (arg === "--document") documentIds.push(argv[++index] ?? "");
    else if (arg === "--acknowledge") acknowledge.push(argv[++index] ?? "");
    else if (arg === "--category") category = argv[++index] ?? "";
    else if (arg === "--effective") effectiveOn = argv[++index] ?? "";
    else if (arg === "--term-end") termEndOn = argv[++index] ?? "";
    else if (arg === "--contract-reference") contractReference = argv[++index] ?? "";
    else if (arg === "--idempotency-key") idempotencyKey = argv[++index] ?? "";
    else if (arg === "--reason") reason = argv[++index] ?? "";
    else if (arg === "--actor-account") actorAccountId = argv[++index] ?? "";
    else throw new Error(`Argumen tidak dikenal: ${arg}`);
  }
  // One employee at a time, on purpose: this is a per-case path the owner approved while the
  // screens are closed, not a bulk tool. A list would make it one.
  if (employeeIds.length !== 1) throw new Error("--employee harus diberikan tepat satu kali.");
  if (!UUID.test(employeeIds[0]!)) throw new Error("--employee harus berupa UUID pegawai.");
  if (documentIds.length === 0) {
    throw new Error(
      "--document wajib: daftarkan Perjanjian Kerja-nya dulu dengan employment:decision-document.",
    );
  }
  if (documentIds.some((id) => !UUID.test(id))) throw new Error("--document harus berupa UUID dokumen.");
  if (!category || !(EMPLOYMENT_CATEGORIES as readonly string[]).includes(category)) {
    throw new Error(`--category harus salah satu dari ${EMPLOYMENT_CATEGORIES.join(", ")}.`);
  }
  if (!effectiveOn || !isIsoDate(effectiveOn)) throw new Error("--effective harus berformat YYYY-MM-DD.");
  if (termEndOn !== null && !isIsoDate(termEndOn)) throw new Error("--term-end harus berformat YYYY-MM-DD.");
  if (!reason) throw new Error("--reason wajib diisi.");
  // Required even for a dry-run: the plan depends on what the actor is allowed to do, so a
  // dry-run without one would answer a question nobody asked.
  if (!actorAccountId || !UUID.test(actorAccountId)) {
    throw new Error("--actor-account <uuid akun HCIS> wajib diisi, juga untuk dry-run.");
  }
  return {
    employeeId: employeeIds[0]!,
    documentIds,
    category: category as EmploymentCategory,
    effectiveOn,
    termEndOn,
    contractReference,
    idempotencyKey,
    reason,
    acknowledge: acknowledge as EmploymentWarningCode[],
    actorAccountId,
    apply,
  };
}

/**
 * The same authorisation the route applies (`action-routes.ts authenticate`): the CLI opens the
 * door the rollout mode closed, never the permission check behind it. A late entry beyond
 * `backdatingWindowDays` still needs `employment.correct`, exactly as it would on the screen.
 */
async function authorize(pool: Pool, actorAccountId: string) {
  const account = (
    await pool.query<{ id: string; email: string; principalType: PrincipalType; status: string; employeeId: string | null }>(
      `SELECT id, email, principal_type AS "principalType", status, employee_id AS "employeeId"
       FROM accounts WHERE id = $1`,
      [actorAccountId],
    )
  ).rows[0];
  if (!account) throw new Error("Akun aktor tidak ditemukan.");
  if (account.status !== "active") throw new Error("Akun aktor tidak aktif.");
  const { organizationPermissions } = await resolveAuthorizationContext(pool, account);
  if (!organizationPermissions.includes("employment.manage")) {
    throw new Error("EMPLOYMENT_FORBIDDEN: akun aktor tidak memiliki izin employment.manage.");
  }
  return {
    actorEmployeeId: account.employeeId,
    canCorrect: organizationPermissions.includes("employment.correct"),
  };
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const pool = createPool(loadConfig().DATABASE_URL);
  try {
    const { mode } = await getRolloutMode(pool);
    if (mode === "AUTHORITATIVE") {
      throw new Error("Mode rollout AUTHORITATIVE: catat perubahan ini lewat layar kepegawaian, bukan CLI ini.");
    }

    // Before any employee data is read, as on the route: an actor who may not record this action
    // should not get a history or a document list out of this command either.
    const { actorEmployeeId, canCorrect } = await authorize(pool, args.actorAccountId);

    const today = jakartaToday();
    const history = (await loadHistories(pool, [args.employeeId])).get(args.employeeId);
    if (!history) throw new Error("Pegawai ini tidak punya riwayat kepegawaian; tidak ada yang bisa diubah.");

    // The planner decides whether these satisfy D-08; a document id that does not exist simply is
    // not in the list, and the plan then fails with DECISION_DOCUMENT_REQUIRED like any other.
    const documents = await loadDecisionDocumentRefs(pool, args.documentIds);
    const missing = args.documentIds.filter((id) => !documents.some((document) => document.id === id));
    if (missing.length > 0) throw new Error(`Dokumen tidak ditemukan: ${missing.join(", ")}`);

    // Derived from what the action IS, so running the same command twice is recognised as a replay
    // instead of inserting a second, different action. Recording the same move again on purpose —
    // after a REVERSAL, say — is legitimate, so `--idempotency-key` overrides it.
    const idempotencyKey =
      args.idempotencyKey ?? `cli:category-change:${args.employeeId}:${args.effectiveOn}:${args.category}`;
    const replay = await findActionByIdempotencyKey(pool, idempotencyKey);
    if (replay) {
      throw new Error(
        `Tindakan dengan kunci idempotensi ini sudah tercatat (id ${replay.id}). ` +
          "Kalau perpindahan ini memang perlu dicatat ulang, misalnya sesudah REVERSAL, " +
          "jalankan lagi dengan --idempotency-key yang berbeda.",
      );
    }

    const input = {
      actionType: "CATEGORY_CHANGE" as const,
      effectiveOn: args.effectiveOn,
      category: args.category,
      termEndOn: args.termEndOn,
      contractReference: args.contractReference,
      reasonNote: args.reason,
      documents,
    };
    const base = { today, actorEmployeeId, canCorrect, newId: randomUUID };

    // Preview first, only to learn which warnings have to be acknowledged; the real plan is always
    // built in record mode, so a clean dry-run means --apply will pass the same checks.
    const preview = planEmploymentAction(history, input, DEFAULT_EMPLOYMENT_POLICY, { ...base, mode: "preview" });
    const acknowledged = args.apply ? args.acknowledge : preview.warnings;
    const plan = planEmploymentAction(history, { ...input, acknowledgedWarnings: acknowledged }, DEFAULT_EMPLOYMENT_POLICY, {
      ...base,
      mode: "record",
      newId: () => preview.actionId,
    });

    const summary = {
      dryRun: !args.apply,
      rolloutMode: mode,
      actionType: plan.actionType,
      effectiveOn: plan.effectiveOn,
      termEndOn: args.termEndOn,
      categoryFrom: plan.previousSnapshot.category ?? null,
      categoryTo: args.category,
      documentIds: plan.documentIds,
      canCorrect,
      warnings: plan.warnings,
      acknowledged,
    };

    if (!args.apply) {
      console.log(JSON.stringify(summary, null, 2));
      console.log(
        plan.warnings.length > 0
          ? `Dry-run: tambahkan --apply, --actor-account, dan ${plan.warnings
              .map((warning) => `--acknowledge ${warning}`)
              .join(" ")} untuk menyimpan.`
          : "Dry-run: tidak ada data yang ditulis. Tambahkan --apply untuk menyimpan.",
      );
      return 0;
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const persisted = await persistAction(client, {
        plan,
        actorAccountId: args.actorAccountId!,
        idempotencyKey,
        reasonNote: args.reason,
        acknowledgedWarnings: acknowledged,
        today,
      });
      await client.query("COMMIT");
      console.log(JSON.stringify({ ...summary, actionId: persisted.actionId }, null, 2));
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    return 0;
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  if (error instanceof EmploymentDomainError) {
    console.error(`${error.code}: ${error.message}`);
  } else {
    console.error(error instanceof Error ? error.message : String(error));
  }
  process.exitCode = 1;
});
