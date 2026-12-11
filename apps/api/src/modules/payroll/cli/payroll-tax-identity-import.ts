// PAY-005 bulk load of the tax identity (NIK, NPWP) that PAY-003 prints on the
// bukti potong 1721-A1 (docs/domain/payroll-tax-identity-import.md). The write
// is the one the employee screen makes: same validation, same sealing, same
// conflict-of-interest rule, same audit event.
//
// Dry-run unless --apply is given; the plan always runs in a READ ONLY transaction.
// Prints row identifiers, employee identifiers, outcome codes and the last four
// digits of a number — never a NIK, an NPWP or a name, not even in an error.
//
//   npm --workspace @hcis/api run payroll:tax-identity-import -- --file <input.json>
//       --actor-account <uuid> [--overwrite] [--apply]
//
// Input file:
//   { "source": "Spreadsheet Payroll 2025/2026 tab PPh21",
//     "rows": [ { "rowId": "r1", "employeeId": "<uuid>", "nik": "3209..." } ] }

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { loadConfig } from "../../../config/env.js";
import { createPool } from "../../../db/pool.js";
import {
  parseTaxIdentityImportFile,
  planHasErrors,
  runTaxIdentityImport,
  TaxIdentityImportRefused,
} from "../tax-identity-import.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseArgs(argv: string[]) {
  let file: string | null = null;
  let actorAccountId: string | null = null;
  let apply = false;
  let overwrite = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--apply") apply = true;
    else if (arg === "--overwrite") overwrite = true;
    else if (arg === "--file") file = argv[++index] ?? null;
    else if (arg === "--actor-account") actorAccountId = argv[++index] ?? null;
    else throw new Error(`Argumen tidak dikenal: ${arg}`);
  }
  if (!file) throw new Error("--file <berkas.json> wajib diisi.");
  if (!file.toLowerCase().endsWith(".json")) throw new Error("Berkas masukan harus .json.");
  if (actorAccountId !== null && !UUID.test(actorAccountId)) throw new Error("--actor-account harus berupa UUID akun.");
  return { file: resolve(file), actorAccountId, apply, overwrite };
}

async function readInput(path: string): Promise<unknown> {
  const text = await readFile(path, "utf8");
  try {
    return JSON.parse(text);
  } catch {
    // Node's own message quotes the text around the fault, which here is a NIK.
    throw new Error("Berkas masukan bukan JSON yang valid.");
  }
}

const args = parseArgs(process.argv.slice(2));
const file = parseTaxIdentityImportFile(await readInput(args.file));
const config = loadConfig();
if (!config.AUTH_ENCRYPTION_KEY) throw new Error("AUTH_ENCRYPTION_KEY wajib diisi untuk menyegel NIK/NPWP.");
const pool = createPool(config.DATABASE_URL);

try {
  const summary = await runTaxIdentityImport(pool, {
    file,
    serverKey: config.AUTH_ENCRYPTION_KEY,
    apply: args.apply,
    actorAccountId: args.actorAccountId,
    overwrite: args.overwrite,
  });
  console.log(JSON.stringify(summary, null, 2));
  if (!args.apply) {
    console.log(
      planHasErrors(summary)
        ? "Dry-run: tidak ada data yang ditulis. Rencana memuat galat; --apply akan ditolak sampai galat diselesaikan."
        : "Dry-run: tidak ada data yang ditulis. Tambahkan --apply untuk menyimpan.",
    );
  }
} catch (error) {
  process.exitCode = 1;
  if (error instanceof TaxIdentityImportRefused) {
    if (error.report) console.log(JSON.stringify(error.report, null, 2));
    console.error(error.message);
  } else {
    // A database error's detail can quote a whole row; print only what identifies it.
    const { code, constraint } = error as { code?: string; constraint?: string };
    console.error(
      code
        ? `Galat basis data ${code}${constraint ? ` pada ${constraint}` : ""}.`
        : error instanceof Error
          ? error.message
          : "Galat tidak dikenal.",
    );
  }
} finally {
  await pool.end();
}
