// ORG-004 rollout CLI: read the approval-source switch, or set workflows to LEGACY or SHADOW.
// Dry-run unless --apply. Prints workflow keys and modes only: no names or other personal data.
//
//   npm --workspace @hcis/api run organization:rollout -- show
//   npm --workspace @hcis/api run organization:rollout -- set --mode SHADOW --all-workflows \
//       --reason "<why>" --actor-account <uuid> [--apply]
//   ... set --mode SHADOW --workflow leave.annual --workflow LOAN ...
//
// STRUCTURE is not settable here; it goes through the panel on the Organisasi screen.
//
// `show` asks for no account, unlike `GET /admin/organization/rollout`, which wants
// `organization.manage`: whoever can run this already holds the database credentials, and it
// prints nothing but workflow keys, modes and dates. `set` does check the actor.

import { loadConfig } from "../../../config/env.js";
import { createPool } from "../../../db/pool.js";
import {
  OrganizationRolloutError,
  readOrganizationRollout,
  runOrganizationRolloutChange,
  SERVER_SETTABLE_ORGANIZATION_MODES,
  type ServerSettableOrganizationMode,
} from "../application/organization-rollout-service.js";
import { ORGANIZATION_WORKFLOW_KEYS, type OrganizationWorkflowKey } from "../workflow-keys.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseArgs(argv: string[]) {
  const command = argv[0];
  if (command !== "show" && command !== "set") throw new Error("Perintah harus 'show' atau 'set'.");
  const workflowKeys: string[] = [];
  let mode: string | null = null;
  let reason = "";
  let actorAccountId = "";
  let apply = false;
  let allWorkflows = false;
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--apply") apply = true;
    else if (arg === "--all-workflows") allWorkflows = true;
    else if (arg === "--mode") mode = argv[++index] ?? "";
    else if (arg === "--workflow") workflowKeys.push(argv[++index] ?? "");
    else if (arg === "--reason") reason = argv[++index] ?? "";
    else if (arg === "--actor-account") actorAccountId = argv[++index] ?? "";
    else throw new Error(`Argumen tidak dikenal: ${arg}`);
  }
  if (command === "show") return { command, apply: false } as const;
  if (!mode || !(SERVER_SETTABLE_ORGANIZATION_MODES as readonly string[]).includes(mode)) {
    throw new Error(`--mode harus salah satu dari ${SERVER_SETTABLE_ORGANIZATION_MODES.join(", ")}.`);
  }
  if (allWorkflows && workflowKeys.length) throw new Error("--all-workflows tidak digabung dengan --workflow.");
  const keys = allWorkflows ? [...ORGANIZATION_WORKFLOW_KEYS] : workflowKeys;
  if (!keys.length) throw new Error("Sebutkan --workflow <key> atau --all-workflows.");
  if (!UUID.test(actorAccountId)) throw new Error("--actor-account harus berupa UUID akun HCIS.");
  return {
    command,
    mode: mode as ServerSettableOrganizationMode,
    workflowKeys: keys as OrganizationWorkflowKey[],
    reason,
    actorAccountId,
    apply,
  } as const;
}

const args = parseArgs(process.argv.slice(2));
const config = loadConfig();
const pool = createPool(config.DATABASE_URL);

try {
  if (args.command === "show") {
    console.log(JSON.stringify(await readOrganizationRollout(pool), null, 2));
  } else {
    const summary = await runOrganizationRolloutChange(pool, {
      workflowKeys: args.workflowKeys,
      mode: args.mode,
      reason: args.reason,
      actorAccountId: args.actorAccountId,
      apply: args.apply,
    });
    console.log(JSON.stringify(summary, null, 2));
    if (!args.apply) {
      console.log("Dry-run: tidak ada baris yang ditulis. Tambahkan --apply untuk menyimpan.");
    }
    // A workflow whose row is still open was not moved. Saying "applied" and exiting 0 would let a
    // half-done rollout step read as a finished one.
    if (summary.alreadySet.length) {
      console.error(
        `Belum dipindahkan, barisnya masih terbuka: ${summary.alreadySet.map((row) => row.workflowKey).join(", ")}.`
        + " Akhiri dulu baris itu lewat panel Organisasi.",
      );
      process.exitCode = 1;
    }
  }
} catch (error) {
  if (error instanceof OrganizationRolloutError) {
    console.error(`${error.code}: ${error.message}`);
    process.exitCode = 1;
  } else {
    throw error;
  }
} finally {
  await pool.end();
}
