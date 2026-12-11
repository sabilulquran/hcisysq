// EMP-006 §8.2: register a Perjanjian Kerja while the rollout mode is still OFF, the one mode where
// `/admin/decision-documents` refuses every write (`requireEnabled` turns away OFF and nothing else,
// so the screen is already open in SHADOW).
//
// The register is the gate in front of D-08: a contract action needs its document, and while the
// mode is OFF there is no screen to put one in. This command is that screen, for one document at a
// time, and it steps aside as soon as the real screen works. It validates with the same `validateDecisionDocument` the route uses and
// writes with the same `insertDecisionDocument`, so a document recorded here is indistinguishable
// from one HC records later on the screen — including the duplicate-number check.
//
// It does NOT attach a file. The signed PDF is uploaded on the screen once the mode is
// AUTHORITATIVE (§13.5); until then the paper original is the record and this row points at it.
//
// Dry-run unless --apply. Prints ids, dates and codes only: no names or other personal data.
//
//   npm --workspace @hcis/api run employment:decision-document -- --pk
//       --employee <uuid> --pk-type PK_BARU --number "<nomor>" --signed-on YYYY-MM-DD
//       --contract-from YYYY-MM-DD --contract-to YYYY-MM-DD --category LEPAS
//       [--signatory "<pihak yayasan>"] [--external-reference "<lokasi berkas>"] [--notes "<catatan>"]
//       [--previous-pk <uuid>] --actor-account <uuid> [--apply]

import type { Pool } from "pg";

import { loadConfig } from "../../../config/env.js";
import { createPool } from "../../../db/pool.js";
import {
  PK_CATEGORIES,
  PK_TYPES,
  isIsoDate,
  validateDecisionDocument,
  type DecisionDocumentInput,
} from "../domain/index.js";
import { resolveAuthorizationContext } from "../../auth/permissions.js";
import type { PrincipalType } from "../../auth/service.js";
import {
  DecisionDocumentNumberTaken,
  getDecisionDocument,
  insertDecisionDocument,
} from "../infrastructure/postgres-decision-document-store.js";
import { audit, getRolloutMode } from "../infrastructure/postgres-employment-store.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Named so a mistyped flag is refused instead of being swallowed as an unknown field. */
const TEXT_FLAGS = new Set([
  "employee", "pk-type", "number", "signed-on", "contract-from", "contract-to", "category",
  "signatory", "external-reference", "notes", "previous-pk", "actor-account",
]);

function parseArgs(argv: string[]) {
  const text = new Map<string, string>();
  let pk = false;
  let apply = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--apply") apply = true;
    else if (arg === "--pk") pk = true;
    else if (TEXT_FLAGS.has(arg.slice(2))) text.set(arg.slice(2), argv[++index] ?? "");
    else throw new Error(`Argumen tidak dikenal: ${arg}`);
  }
  // Only Perjanjian Kerja for now: that is what a category change needs. An SK has its own
  // required fields (perihal, pejabat penerbit) and no case has asked for one from the CLI yet.
  if (!pk) throw new Error("--pk wajib: perintah ini hanya mendaftarkan Perjanjian Kerja.");
  const employeeId = text.get("employee") ?? "";
  const actorAccountId = text.get("actor-account") ?? null;
  if (!UUID.test(employeeId)) throw new Error("--employee harus berupa UUID pegawai.");
  const pkType = text.get("pk-type") ?? "";
  if (!(PK_TYPES as readonly string[]).includes(pkType)) {
    throw new Error(`--pk-type harus salah satu dari ${PK_TYPES.join(", ")}.`);
  }
  const category = text.get("category") ?? "";
  if (!(PK_CATEGORIES as readonly string[]).includes(category)) {
    throw new Error(`--category harus salah satu dari ${PK_CATEGORIES.join(", ")}.`);
  }
  for (const key of ["signed-on", "contract-from", "contract-to"]) {
    if (!isIsoDate(text.get(key) ?? "")) throw new Error(`--${key} harus berformat YYYY-MM-DD.`);
  }
  if (!(text.get("number") ?? "").trim()) throw new Error("--number wajib diisi dengan nomor dokumen.");
  if (!actorAccountId || !UUID.test(actorAccountId)) {
    throw new Error("--actor-account <uuid akun HCIS> wajib diisi, juga untuk dry-run.");
  }
  const previousPk = text.get("previous-pk") ?? null;
  if (previousPk !== null && !UUID.test(previousPk)) throw new Error("--previous-pk harus berupa UUID dokumen.");
  const input: DecisionDocumentInput = {
    documentKind: "PERJANJIAN_KERJA",
    documentNumber: text.get("number")!,
    signedOn: text.get("signed-on")!,
    pkType: pkType as DecisionDocumentInput["pkType"],
    employeeId,
    contractFrom: text.get("contract-from")!,
    contractTo: text.get("contract-to")!,
    category: category as DecisionDocumentInput["category"],
    signatoryEmployerLabel: text.get("signatory") ?? null,
    externalReference: text.get("external-reference") ?? null,
    notes: text.get("notes") ?? null,
    previousPkId: previousPk,
  };
  return { input, employeeId, actorAccountId, apply };
}

/** The same permission the register route demands (`decision-document-routes.ts`). */
async function authorize(pool: Pool, actorAccountId: string): Promise<void> {
  const account = (
    await pool.query<{ id: string; email: string; principalType: PrincipalType; status: string }>(
      `SELECT id, email, principal_type AS "principalType", status FROM accounts WHERE id = $1`,
      [actorAccountId],
    )
  ).rows[0];
  if (!account) throw new Error("Akun aktor tidak ditemukan.");
  if (account.status !== "active") throw new Error("Akun aktor tidak aktif.");
  const { organizationPermissions } = await resolveAuthorizationContext(pool, account);
  if (!organizationPermissions.includes("employment.manage")) {
    throw new Error("EMPLOYMENT_FORBIDDEN: akun aktor tidak memiliki izin employment.manage.");
  }
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const pool = createPool(loadConfig().DATABASE_URL);
  try {
    const { mode } = await getRolloutMode(pool);
    // Only OFF: the register screen is already open in SHADOW and AUTHORITATIVE, and it is the
    // better path there (it takes the signed file with it).
    if (mode !== "OFF") {
      throw new Error(`Mode rollout ${mode}: daftarkan dokumen lewat layar Perjanjian Kerja & SK, bukan CLI ini.`);
    }

    await authorize(pool, args.actorAccountId);

    const validation = validateDecisionDocument(args.input);
    if (!validation.ok) {
      throw new Error(`${validation.failure.field}: ${validation.failure.message}`);
    }
    const employee = await pool.query("SELECT id FROM employees WHERE id = $1", [args.employeeId]);
    if (!employee.rows[0]) throw new Error("Pegawai tidak ditemukan.");
    if (args.input.previousPkId) {
      // Same three checks the route's validateReferences makes.
      const previous = await getDecisionDocument(pool, args.input.previousPkId);
      if (!previous) throw new Error("Perjanjian Kerja sebelumnya tidak ditemukan.");
      if (previous.documentKind !== "PERJANJIAN_KERJA") {
        throw new Error("--previous-pk harus menunjuk Perjanjian Kerja, bukan dokumen lain.");
      }
      if (previous.employeeId !== args.employeeId) {
        throw new Error("Perjanjian Kerja sebelumnya milik pegawai lain.");
      }
    }

    const summary = {
      dryRun: !args.apply,
      rolloutMode: mode,
      documentKind: validation.value.documentKind,
      pkType: validation.value.pkType,
      contractFrom: validation.value.contractFrom,
      contractTo: validation.value.contractTo,
      category: validation.value.category,
      signedOn: validation.value.signedOn,
    };
    if (!args.apply) {
      console.log(JSON.stringify(summary, null, 2));
      console.log("Dry-run: tidak ada data yang ditulis. Tambahkan --apply untuk menyimpan.");
      return 0;
    }

    const client = await pool.connect();
    let documentId: string;
    try {
      await client.query("BEGIN");
      documentId = await insertDecisionDocument(client, validation.value, args.actorAccountId!);
      await audit(client, {
        actorAccountId: args.actorAccountId!,
        action: "employment.document.recorded",
        entityType: "employment_decision_document",
        entityId: documentId,
        employeeId: validation.value.employeeId,
        payload: {
          documentKind: validation.value.documentKind,
          pkType: validation.value.pkType,
          skType: validation.value.skType,
          signedOn: validation.value.signedOn,
          rolloutMode: mode,
          source: "CLI",
        },
      });
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      if (error instanceof DecisionDocumentNumberTaken) {
        throw new Error("DECISION_DOCUMENT_NUMBER_TAKEN: nomor dokumen ini sudah tercatat untuk tahun yang sama.");
      }
      throw error;
    } finally {
      client.release();
    }
    console.log(JSON.stringify({ ...summary, documentId }, null, 2));
    console.log(`Pakai id ini pada employment:category-change -- --document ${documentId}`);
    return 0;
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
