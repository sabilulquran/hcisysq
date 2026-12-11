// EMP-006 §8.2: register a Perjanjian Kerja or Surat Keputusan while the rollout mode is still OFF
// or SHADOW, where `/admin/decision-documents` refuses every write (§8.1).
//
// The register is the gate in front of D-08: a contract action needs its document, and until the
// mode is AUTHORITATIVE there is no screen to put one in. This command is that screen, for one
// document at a time. It validates with the same `validateDecisionDocument` the route uses and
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
//       [--actor-account <uuid>] [--apply]

import { loadConfig } from "../../../config/env.js";
import { createPool } from "../../../db/pool.js";
import {
  PK_CATEGORIES,
  PK_TYPES,
  isIsoDate,
  validateDecisionDocument,
  type DecisionDocumentInput,
} from "../domain/index.js";
import {
  DecisionDocumentNumberTaken,
  getDecisionDocument,
  insertDecisionDocument,
} from "../infrastructure/postgres-decision-document-store.js";
import { audit, getRolloutMode } from "../infrastructure/postgres-employment-store.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseArgs(argv: string[]) {
  const text = new Map<string, string>();
  let pk = false;
  let apply = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--apply") apply = true;
    else if (arg === "--pk") pk = true;
    else if (arg.startsWith("--")) text.set(arg.slice(2), argv[++index] ?? "");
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
  if (actorAccountId !== null && !UUID.test(actorAccountId)) throw new Error("--actor-account harus berupa UUID akun.");
  if (apply && !actorAccountId) throw new Error("--apply membutuhkan --actor-account <uuid akun HCIS>.");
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
    previousPkId: text.get("previous-pk") ?? null,
  };
  return { input, employeeId, actorAccountId, apply };
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const pool = createPool(loadConfig().DATABASE_URL);
  try {
    const { mode } = await getRolloutMode(pool);
    if (mode === "AUTHORITATIVE") {
      throw new Error("Mode rollout AUTHORITATIVE: daftarkan dokumen lewat layar Perjanjian Kerja & SK, bukan CLI ini.");
    }

    const validation = validateDecisionDocument(args.input);
    if (!validation.ok) {
      throw new Error(`${validation.failure.field}: ${validation.failure.message}`);
    }
    const employee = await pool.query("SELECT id FROM employees WHERE id = $1", [args.employeeId]);
    if (!employee.rows[0]) throw new Error("Pegawai tidak ditemukan.");
    if (args.input.previousPkId) {
      const previous = await getDecisionDocument(pool, args.input.previousPkId);
      if (!previous) throw new Error("Perjanjian Kerja sebelumnya tidak ditemukan.");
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
