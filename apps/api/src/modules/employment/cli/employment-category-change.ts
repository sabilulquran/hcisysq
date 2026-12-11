// EMP-005 §8.2, "Tindakan tanpa dokumen wajib": record a CATEGORY_CHANGE for ONE employee while
// the rollout mode is still OFF or SHADOW, where the HTTP route refuses every action (§8.1).
//
// This exists for one reason: a category change decided by the owner has to reach payroll, and
// payroll reads `employment_terms` whatever the rollout mode says. The HTTP route stays the only
// path once the mode is AUTHORITATIVE, and this command refuses to run there.
//
// Decision D-08 (a Perjanjian Kerja or SK behind every contract action) is NOT relaxed here by
// default: without --without-required-document the command fails exactly like the API, with
// DECISION_DOCUMENT_REQUIRED. The flag is the owner's per-case exception, it needs --reason, and it
// marks the row `required_document_waived` so every such action is findable in one query:
//
//   SELECT employee_id, action_type, effective_on, reason_note
//   FROM employment_actions WHERE required_document_waived AND state = 'ACTIVE';
//
// Dry-run unless --apply. Prints counts, dates and codes only: no names or other personal data.
//
//   npm --workspace @hcis/api run employment:category-change -- --employee <uuid>
//       --category <CATEGORY> --effective YYYY-MM-DD [--term-end YYYY-MM-DD]
//       --reason "<why>" [--without-required-document] [--acknowledge <CODE> ...]
//       [--actor-account <uuid>] [--apply]

import { randomUUID } from "node:crypto";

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
import { persistAction } from "../infrastructure/postgres-action-store.js";
import { getRolloutMode, jakartaToday, loadHistories } from "../infrastructure/postgres-employment-store.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseArgs(argv: string[]) {
  const employeeIds: string[] = [];
  const acknowledge: string[] = [];
  let category: string | null = null;
  let effectiveOn: string | null = null;
  let termEndOn: string | null = null;
  let reason: string | null = null;
  let actorAccountId: string | null = null;
  let withoutDocument = false;
  let apply = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--apply") apply = true;
    else if (arg === "--without-required-document") withoutDocument = true;
    else if (arg === "--employee") employeeIds.push(argv[++index] ?? "");
    else if (arg === "--acknowledge") acknowledge.push(argv[++index] ?? "");
    else if (arg === "--category") category = argv[++index] ?? "";
    else if (arg === "--effective") effectiveOn = argv[++index] ?? "";
    else if (arg === "--term-end") termEndOn = argv[++index] ?? "";
    else if (arg === "--reason") reason = argv[++index] ?? "";
    else if (arg === "--actor-account") actorAccountId = argv[++index] ?? "";
    else throw new Error(`Argumen tidak dikenal: ${arg}`);
  }
  // One employee at a time, on purpose: this is a per-case exception the owner approved, not a
  // bulk tool. A list would make it one.
  if (employeeIds.length !== 1) throw new Error("--employee harus diberikan tepat satu kali.");
  if (!UUID.test(employeeIds[0]!)) throw new Error("--employee harus berupa UUID pegawai.");
  if (!category || !(EMPLOYMENT_CATEGORIES as readonly string[]).includes(category)) {
    throw new Error(`--category harus salah satu dari ${EMPLOYMENT_CATEGORIES.join(", ")}.`);
  }
  if (!effectiveOn || !isIsoDate(effectiveOn)) throw new Error("--effective harus berformat YYYY-MM-DD.");
  if (termEndOn !== null && !isIsoDate(termEndOn)) throw new Error("--term-end harus berformat YYYY-MM-DD.");
  if (!reason) throw new Error("--reason wajib diisi.");
  if (withoutDocument && !reason) throw new Error("--without-required-document membutuhkan --reason.");
  if (actorAccountId !== null && !UUID.test(actorAccountId)) throw new Error("--actor-account harus berupa UUID akun.");
  if (apply && !actorAccountId) throw new Error("--apply membutuhkan --actor-account <uuid akun HCIS>.");
  return {
    employeeId: employeeIds[0]!,
    category: category as EmploymentCategory,
    effectiveOn,
    termEndOn,
    reason,
    acknowledge: acknowledge as EmploymentWarningCode[],
    actorAccountId,
    withoutDocument,
    apply,
  };
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const pool = createPool(loadConfig().DATABASE_URL);
  try {
    const { mode } = await getRolloutMode(pool);
    if (mode === "AUTHORITATIVE") {
      throw new Error(
        "Mode rollout AUTHORITATIVE: catat perubahan ini lewat layar kepegawaian, bukan CLI ini.",
      );
    }

    const today = jakartaToday();
    const history = (await loadHistories(pool, [args.employeeId])).get(args.employeeId);
    if (!history) throw new Error("Pegawai ini tidak punya riwayat kepegawaian; tidak ada yang bisa diubah.");

    const actorEmployeeId = args.actorAccountId
      ? ((
          await pool.query<{ employeeId: string | null }>(
            `SELECT employee_id AS "employeeId" FROM accounts WHERE id = $1`,
            [args.actorAccountId],
          )
        ).rows[0]?.employeeId ?? null)
      : null;

    const input = {
      actionType: "CATEGORY_CHANGE" as const,
      effectiveOn: args.effectiveOn,
      category: args.category,
      termEndOn: args.termEndOn,
      contractReference: null,
      reasonNote: args.reason,
      documents: [],
    };
    const base = {
      today,
      actorEmployeeId,
      canCorrect: false,
      newId: randomUUID,
      waiveRequiredDocument: args.withoutDocument,
    };

    // Preview first, only to learn which warnings the operator has to acknowledge; the real plan is
    // always built in record mode, so a dry-run enforces every rule --apply would.
    const preview = planEmploymentAction(history, input, DEFAULT_EMPLOYMENT_POLICY, { ...base, mode: "preview" });
    const acknowledged = args.apply ? args.acknowledge : preview.warnings;
    const plan = planEmploymentAction(history, input, DEFAULT_EMPLOYMENT_POLICY, {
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
      requiredDocumentWaived: plan.requiredDocumentWaived,
      warnings: plan.warnings,
      acknowledged,
    };

    if (!args.apply) {
      console.log(JSON.stringify(summary, null, 2));
      if (plan.warnings.length > 0) {
        console.log(
          `Dry-run: tambahkan --apply, --actor-account, dan ${plan.warnings
            .map((warning) => `--acknowledge ${warning}`)
            .join(" ")} untuk menyimpan.`,
        );
      } else {
        console.log("Dry-run: tidak ada data yang ditulis. Tambahkan --apply untuk menyimpan.");
      }
      return 0;
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const persisted = await persistAction(client, {
        plan,
        actorAccountId: args.actorAccountId!,
        idempotencyKey: `cli:category-change:${plan.actionId}`,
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
