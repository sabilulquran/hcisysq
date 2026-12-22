import { z } from "zod";

import { loadConfig } from "../../../config/env.js";
import { createPool } from "../../../db/pool.js";
import {
  OidcIdentityMappingError,
  OidcIdentityMappingService,
} from "../oidc-identity-mapping.js";

const accountIdSchema = z.string().uuid();
const issuerSchema = z.string().url().max(2048);
const subjectSchema = z.string().min(1).max(512);

function hasFlag(name: string): boolean {
  return process.argv.includes(name);
}

function readArgument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  return process.argv[index + 1];
}

function printUsage(): void {
  console.log(`Usage:
  map-oidc-identity --account-id <uuid> --issuer <issuer> --subject <sub> [--apply] [--replace]
  map-oidc-identity --account-id <uuid> --clear [--apply]
  map-oidc-identity --hand-over --from-account-id <uuid> --to-account-id <uuid> [--apply]
  map-oidc-identity --create-board-account --email <email> --issuer <issuer> --subject <sub> [--apply]

Safety:
  - preview is the default; no database write occurs without --apply
  - replacing an existing different mapping requires --replace --apply
  - set HCIS_ALLOW_OIDC_IDENTITY_MAPPING=1 for this operator command
  - use the exact OIDC issuer and subject returned by the staging identity provider
  - --create-board-account (ORGAN-ACC-001) creates the HCIS account of an Organ Yayasan member
    who is not an employee. The row is born already mapped and active, so it can never become
    the unusable "invited, no identity" row the withdrawn admin form produced. Create the Akun
    SQ first in SQ Hub -> Admin -> Organ Yayasan -> Tambah anggota, path "Belum punya Akun SQ",
    which sends the activation mail; this command only gives that person a foothold in HCIS.
    It assigns no account_role_assignments row, but do not read that as "grants nothing": for
    FOUNDATION_BOARD
    the active account *is* the grant (ORG-010 §1.3 path B), so this one command, run by one
    operator, is what opens Ringkasan Yayasan to that identity. Check --subject against SQ Hub
    before --apply; it is never verified for you, and the e-mail is informational only.
  - --hand-over (ORG-010 §5) moves the identity held by --from-account-id to the active
    --to-account-id of the other kind (FOUNDATION_BOARD <-> EMPLOYEE), deactivates the old
    account and ends its sessions in one transaction; it never grants a role
`);
}

async function run() {
  if (hasFlag("--help") || hasFlag("-h")) {
    printUsage();
    return;
  }

  if (process.env.HCIS_ALLOW_OIDC_IDENTITY_MAPPING !== "1") {
    throw new Error(
      "Set HCIS_ALLOW_OIDC_IDENTITY_MAPPING=1 only for the explicit staging identity-mapping command.",
    );
  }

  if (hasFlag("--hand-over")) {
    await runHandOver();
    return;
  }

  if (hasFlag("--create-board-account")) {
    await runCreateBoardAccount();
    return;
  }

  const accountId = accountIdSchema.parse(readArgument("--account-id"));
  const clear = hasFlag("--clear");
  const apply = hasFlag("--apply");
  const replace = hasFlag("--replace");
  const issuerArg = readArgument("--issuer");
  const subjectArg = readArgument("--subject");

  if (clear && (issuerArg || subjectArg || replace)) {
    throw new Error("--clear cannot be combined with --issuer, --subject, or --replace.");
  }
  if (!clear && (!issuerArg || !subjectArg)) {
    throw new Error("Mapping requires both --issuer and --subject.");
  }
  if (replace && !apply) {
    throw new Error("--replace is only meaningful with --apply. Preview the replacement first without --replace.");
  }

  const config = loadConfig();
  const issuer = clear ? undefined : issuerSchema.parse(issuerArg);
  const subject = clear ? undefined : subjectSchema.parse(subjectArg);
  if (issuer && config.OIDC_ISSUER && issuer !== config.OIDC_ISSUER.replace(/\/$/, "")) {
    throw new Error(
      `Issuer does not match configured OIDC_ISSUER (${config.OIDC_ISSUER.replace(/\/$/, "")}).`,
    );
  }

  const pool = createPool(config.DATABASE_URL);
  const client = await pool.connect();
  let transactionOpen = false;

  try {
    if (apply) {
      await client.query("BEGIN");
      transactionOpen = true;
    }

    const mapping = new OidcIdentityMappingService(client);
    const result = clear
      ? await mapping.clear({ accountId, apply })
      : await mapping.map({
          accountId,
          issuer: issuer as string,
          subject: subject as string,
          apply,
          replace,
        });

    if (transactionOpen) {
      await client.query("COMMIT");
      transactionOpen = false;
    }

    console.log(JSON.stringify(result, null, 2));
    if (!apply && result.status.startsWith("would_")) {
      console.log("Preview only. Re-run with --apply after verifying account ID, issuer, and subject.");
    }
  } catch (error) {
    if (transactionOpen) {
      await client.query("ROLLBACK");
    }
    if (error instanceof OidcIdentityMappingError) {
      throw new Error(`${error.code}: ${error.message}`);
    }
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

async function runCreateBoardAccount() {
  for (const flag of ["--account-id", "--clear", "--replace", "--hand-over"]) {
    if (hasFlag(flag)) throw new Error(`--create-board-account cannot be combined with ${flag}.`);
  }

  const apply = hasFlag("--apply");
  const config = loadConfig();
  const email = z.string().email().max(320).parse(readArgument("--email"));
  const issuer = issuerSchema.parse(readArgument("--issuer"));
  const subject = subjectSchema.parse(readArgument("--subject"));
  // Gagal tertutup, tidak seperti jalur map: di sini sebuah account *lahir*, dan ia memberi akses
  // Organ Yayasan begitu aktif. `OIDC_ISSUER` yang kosong berarti kita tidak tahu penerbit mana
  // yang sah, jadi jawabannya penolakan -- sikap yang sama dengan `account-activation-readiness`.
  if (!config.OIDC_ISSUER) {
    throw new Error("OIDC_ISSUER is not configured; refusing to create an account for an unverifiable issuer.");
  }
  if (issuer !== config.OIDC_ISSUER.replace(/\/$/, "")) {
    throw new Error(`Issuer does not match configured OIDC_ISSUER (${config.OIDC_ISSUER.replace(/\/$/, "")}).`);
  }

  const pool = createPool(config.DATABASE_URL);
  const client = await pool.connect();
  let transactionOpen = false;
  try {
    if (apply) {
      await client.query("BEGIN");
      transactionOpen = true;
    }
    const result = await new OidcIdentityMappingService(client).createBoardAccount({
      email,
      issuer,
      subject,
      apply,
    });
    if (transactionOpen) {
      await client.query("COMMIT");
      transactionOpen = false;
    }
    console.log(JSON.stringify(result, null, 2));
    if (!apply) {
      console.log("Preview only. Re-run with --apply after verifying the email, issuer, and subject.");
    }
  } catch (error) {
    if (transactionOpen) await client.query("ROLLBACK");
    if (error instanceof OidcIdentityMappingError) throw new Error(`${error.code}: ${error.message}`);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

async function runHandOver() {
  for (const flag of ["--account-id", "--issuer", "--subject", "--clear", "--replace"]) {
    if (hasFlag(flag)) throw new Error(`--hand-over cannot be combined with ${flag}.`);
  }
  const fromAccountId = accountIdSchema.parse(readArgument("--from-account-id"));
  const toAccountId = accountIdSchema.parse(readArgument("--to-account-id"));
  const apply = hasFlag("--apply");

  const config = loadConfig();
  const pool = createPool(config.DATABASE_URL);
  const client = await pool.connect();
  let transactionOpen = false;

  try {
    if (apply) {
      await client.query("BEGIN");
      transactionOpen = true;
    }

    const result = await new OidcIdentityMappingService(client).handOver({ fromAccountId, toAccountId, apply });

    if (transactionOpen) {
      await client.query("COMMIT");
      transactionOpen = false;
    }

    console.log(JSON.stringify(result, null, 2));
    if (!apply) {
      console.log("Preview only. Re-run with --apply after verifying both account IDs. A Super Admin grants any role separately.");
    }
  } catch (error) {
    if (transactionOpen) {
      await client.query("ROLLBACK");
    }
    if (error instanceof OidcIdentityMappingError) {
      throw new Error(`${error.code}: ${error.message}`);
    }
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
