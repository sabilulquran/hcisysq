// EMP-005 §8.1 rollout mode CLI: read the employment rollout mode, or set it to OFF or SHADOW.
// Dry-run unless --apply. Prints the mode only: no names, NIP, or other personal data.
//
//   npm --workspace @hcis/api run employment:rollout -- show
//   npm --workspace @hcis/api run employment:rollout -- set --mode SHADOW \
//       --reason "<why>" --actor-account <uuid> [--apply]
//
// AUTHORITATIVE is not settable here; it follows docs/development/employment-pilot-activation-runbook.md.

import { loadConfig } from "../../../config/env.js";
import { createPool } from "../../../db/pool.js";
import {
  readRolloutMode,
  runRolloutChange,
  RolloutChangeError,
  SERVER_SETTABLE_MODES,
  type ServerSettableMode,
} from "../application/rollout-service.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseArgs(argv: string[]) {
  const command = argv[0];
  if (command !== "show" && command !== "set") {
    throw new Error("Perintah harus 'show' atau 'set'.");
  }
  let mode: string | null = null;
  let reason = "";
  let actorAccountId = "";
  let apply = false;
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--apply") apply = true;
    else if (arg === "--mode") mode = argv[++index] ?? "";
    else if (arg === "--reason") reason = argv[++index] ?? "";
    else if (arg === "--actor-account") actorAccountId = argv[++index] ?? "";
    else throw new Error(`Argumen tidak dikenal: ${arg}`);
  }
  if (command === "show") return { command, apply: false } as const;
  if (!mode || !(SERVER_SETTABLE_MODES as readonly string[]).includes(mode)) {
    throw new Error(`--mode harus salah satu dari ${SERVER_SETTABLE_MODES.join(", ")}.`);
  }
  if (!UUID.test(actorAccountId)) throw new Error("--actor-account harus berupa UUID akun HCIS.");
  return { command, mode: mode as ServerSettableMode, reason, actorAccountId, apply } as const;
}

const args = parseArgs(process.argv.slice(2));
const config = loadConfig();
const pool = createPool(config.DATABASE_URL);

try {
  if (args.command === "show") {
    console.log(JSON.stringify(await readRolloutMode(pool), null, 2));
  } else {
    const summary = await runRolloutChange(pool, {
      mode: args.mode,
      reason: args.reason,
      actorAccountId: args.actorAccountId,
      apply: args.apply,
    });
    console.log(JSON.stringify(summary, null, 2));
    if (!args.apply) console.log("Dry-run: mode tidak diubah. Tambahkan --apply untuk menyimpan.");
  }
} catch (error) {
  if (error instanceof RolloutChangeError) {
    console.error(`${error.code}: ${error.message}`);
    process.exitCode = 1;
  } else {
    throw error;
  }
} finally {
  await pool.end();
}
