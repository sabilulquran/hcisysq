/**
 * DEMO-001 — gives every active employee a working local login, through the
 * application's own activation path.
 *
 * On a demo laptop AUTH_MODE is `local`, so Akun SQ never runs and the only
 * thing that decides whether somebody can sign in is `accounts.password_hash`.
 * This script does not write that column. It prepares each account the way the
 * administration screen does — an `invited` row with no password — and then
 * walks `AccountActivationService.issue` / `.activate`, exactly as a real
 * employee does when they follow their activation link. The demo password has
 * to satisfy `assertActivationPassword` like anybody else's; the rule is never
 * relaxed, and nothing here hashes a password behind its back.
 *
 *   HCIS_DEMO_SEED=1 npm --workspace @hcis/api run demo:logins
 *
 * The Super Admin cannot be activated this way — the activation path refuses a
 * SUPER_ADMIN on purpose — so its credential is rotated with the real
 * break-glass command (AUTH-014 §3.2), which enforces its own longer minimum
 * and sets up the authenticator. That command prints a TOTP secret and recovery
 * codes; this script discards its stdout so neither ever lands in a log, and
 * `npm run demo:totp` reads the current code straight from the database.
 *
 * Passwords come from HCIS_DEMO_PASSWORD and HCIS_DEMO_SUPER_ADMIN_PASSWORD,
 * which live in .env.local and are never committed. The script refuses to run
 * unless DATABASE_URL points at a local server.
 */

import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { Pool, type PoolClient } from "pg";
import { z } from "zod";

import {
  AccountActivationService,
  assertActivationPassword,
} from "../../src/modules/auth/account-activation.js";
import { verifyPassword } from "../../src/modules/auth/crypto.js";
import type { AuthPrincipal, RequestContext } from "../../src/modules/auth/service.js";
import { assertLocalDatabase } from "./lib.js";

/** The break-glass CLI's own rule (apps/api/src/modules/auth/cli/break-glass.ts). */
const SUPER_ADMIN_PASSWORD_MIN_LENGTH = 14;

const DEMO_CONTEXT: RequestContext = { ipAddress: null, userAgent: null };

interface AccountTarget {
  accountId: string;
  email: string;
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set.");
  assertLocalDatabase(databaseUrl, "HCIS_DEMO_SEED");

  const password = process.env.HCIS_DEMO_PASSWORD;
  if (!password) {
    throw new Error(
      "HCIS_DEMO_PASSWORD is not set. Put the agreed demo password in apps/api/.env.local; it is never committed.",
    );
  }
  // The application's own rule, applied before a single row is touched, so a
  // password that a real employee could not choose fails here too.
  assertActivationPassword(password);

  const superAdminPassword = process.env.HCIS_DEMO_SUPER_ADMIN_PASSWORD;
  if (!superAdminPassword || superAdminPassword.length < SUPER_ADMIN_PASSWORD_MIN_LENGTH) {
    throw new Error(
      `HCIS_DEMO_SUPER_ADMIN_PASSWORD must be at least ${SUPER_ADMIN_PASSWORD_MIN_LENGTH} characters: ` +
        "the break-glass command enforces a longer minimum than the activation path.",
    );
  }

  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const superAdmin = await resolveSuperAdmin(pool);
    const rotated = await ensureSuperAdminCredential(pool, superAdmin, superAdminPassword);

    const prepared = await prepareEmployeeAccounts(pool);
    const targets = await listActivationTargets(pool);

    const activation = new AccountActivationService(pool);
    const actor: AuthPrincipal = {
      id: superAdmin.accountId,
      email: superAdmin.email,
      principalType: "SUPER_ADMIN",
    };

    let activated = 0;
    const failures: Array<{ email: string; reason: string }> = [];
    for (const target of targets) {
      try {
        await resetToInvited(pool, target.accountId);
        const { token } = await activation.issue(target.accountId, actor);
        await activation.activate(token, password, DEMO_CONTEXT);
        activated += 1;
      } catch (error) {
        failures.push({
          email: target.email,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const director = await seedDirectorRole(pool);

    console.log("");
    console.log(`Akun pegawai baru disiapkan : ${prepared}`);
    console.log(`Akun diaktifkan lewat alur aktivasi : ${activated} dari ${targets.length}`);
    console.log(`Super Admin                 : ${superAdmin.email} (${rotated ? "kredensial dirotasi" : "kata sandi sudah sesuai, authenticator dipertahankan"})`);
    console.log(`Peran demo Direktur         : ${director ?? "tidak ada pegawai aktif berjabatan Direktur"}`);
    if (failures.length) {
      console.log("");
      console.log(
        `Gagal diaktifkan: ${failures.length}. Akun berikut sekarang tanpa kata sandi ` +
          "dan tidak bisa masuk sampai perintah ini dijalankan ulang:",
      );
      for (const failure of failures.slice(0, 10)) {
        console.log(`  - ${failure.email}: ${failure.reason}`);
      }
      if (failures.length > 10) console.log(`  … dan ${failures.length - 10} lagi`);
    }
    console.log("");
    console.log("Kode authenticator Super Admin: npm --workspace @hcis/api run demo:totp");
  } finally {
    await pool.end();
  }
}

/** The single break-glass account. Everything else hangs off it: it is the actor that issues every activation link. */
async function resolveSuperAdmin(pool: Pool): Promise<{ accountId: string; email: string; passwordHash: string | null }> {
  const result = await pool.query<{ accountId: string; email: string; passwordHash: string | null }>(
    `SELECT id AS "accountId", email, password_hash AS "passwordHash"
       FROM accounts WHERE principal_type = 'SUPER_ADMIN' ORDER BY created_at LIMIT 2`,
  );
  if (!result.rowCount) {
    throw new Error(
      "No SUPER_ADMIN account in this copy. Create one with the real bootstrap command first:\n" +
        "  HCIS_ALLOW_SUPER_ADMIN_BOOTSTRAP=1 HCIS_BOOTSTRAP_PASSWORD=... npm --workspace @hcis/api run auth:bootstrap-super-admin",
    );
  }
  if (result.rowCount > 1) {
    throw new Error("More than one SUPER_ADMIN account exists; the demo script will not guess which one to use.");
  }
  return result.rows[0]!;
}

/**
 * Rotate the break-glass credential through its own command, and only when it
 * is needed: a rotation also replaces the TOTP secret, and refreshing the demo
 * data must not silently break an authenticator already set up on a telephone.
 * The command's stdout carries the new secret and the recovery codes, so it is
 * discarded here rather than captured — `demo:totp` is how the code is read.
 */
async function ensureSuperAdminCredential(
  pool: Pool,
  superAdmin: { accountId: string; passwordHash: string | null },
  password: string,
): Promise<boolean> {
  if (superAdmin.passwordHash && (await verifyPassword(password, superAdmin.passwordHash))) {
    const mfa = await pool.query(
      `SELECT 1 FROM accounts WHERE id = $1 AND mfa_enabled_at IS NOT NULL`,
      [superAdmin.accountId],
    );
    if (mfa.rowCount) return false;
  }

  const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const result = spawnSync(
    process.execPath,
    [
      "--env-file=.env.local",
      "--import",
      "tsx",
      "src/modules/auth/cli/break-glass.ts",
      "--rotate-credential",
      "--account-id",
      superAdmin.accountId,
      "--reason",
      "DEMO-001: kredensial demo lokal untuk presentasi pengurus",
      "--apply",
    ],
    {
      cwd: apiRoot,
      // stdout carries the TOTP secret and the recovery codes: it is thrown away
      // on purpose so neither can reach a log, a transcript or a report.
      stdio: ["ignore", "ignore", "inherit"],
      env: {
        ...process.env,
        HCIS_ALLOW_BREAK_GLASS: "1",
        HCIS_BREAK_GLASS_PASSWORD: password,
      },
    },
  );
  if (result.error) {
    throw new Error(`Break-glass credential rotation could not start: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error("Break-glass credential rotation failed; see the error above.");
  }
  return true;
}

/**
 * Every active employee needs an account before it can be activated. Most have
 * none in production, which signs in through Akun SQ and only ever invited a
 * handful. The row is created exactly as the administration screen creates it:
 * `invited`, with no password.
 */
async function prepareEmployeeAccounts(pool: Pool): Promise<number> {
  const employees = await pool.query<{ id: string; employeeNumber: string | null; email: string | null }>(
    `SELECT e.id, e.employee_number AS "employeeNumber", e.email
       FROM employees e
       LEFT JOIN accounts a ON a.employee_id = e.id
      WHERE e.status = 'active' AND e.removed_at IS NULL AND a.id IS NULL
      ORDER BY e.employee_number NULLS LAST`,
  );

  let created = 0;
  for (const employee of employees.rows) {
    const email = await freeEmail(pool, employee.email, employee.employeeNumber, employee.id);
    await pool.query(
      `INSERT INTO accounts (id, employee_id, email, principal_type, status)
       VALUES ($1, $2, $3, 'EMPLOYEE', 'invited')`,
      [randomUUID(), employee.id, email],
    );
    created += 1;
  }
  return created;
}

/** Active employees and the foundation board: the two principal types the activation path accepts. */
async function listActivationTargets(pool: Pool): Promise<AccountTarget[]> {
  const result = await pool.query<AccountTarget>(
    `SELECT a.id AS "accountId", a.email
       FROM accounts a
       JOIN employees e ON e.id = a.employee_id
      WHERE a.principal_type = 'EMPLOYEE' AND e.status = 'active' AND e.removed_at IS NULL
      UNION ALL
     SELECT a.id AS "accountId", a.email
       FROM accounts a
      WHERE a.principal_type = 'FOUNDATION_BOARD'`,
  );
  return result.rows;
}

/**
 * Put an account back where an activation link expects to find it.
 *
 * This is data preparation on a throwaway copy, not a way round the password
 * rule: it says "this account has not been activated yet", and the activation
 * that follows still has to satisfy every check the application makes. Nothing
 * of the sort ever runs against production — the guard above sees to that.
 */
async function resetToInvited(pool: Pool, accountId: string): Promise<void> {
  await pool.query(
    `UPDATE accounts
        SET status = 'invited',
            password_hash = NULL,
            password_changed_at = NULL,
            updated_at = now()
      WHERE id = $1`,
    [accountId],
  );
}

/**
 * DRAFT (17 Desember 2026): production carries no assignment of the `director`
 * role, so a Direktur signing in would see exactly the screens a clerk sees and
 * the demo would show nothing. For the demo the role is given to the one active
 * employee whose structural position is Direktur. Nothing of the sort is written
 * to production: the script only ever runs against a local copy.
 */
async function seedDirectorRole(pool: Pool): Promise<string | null> {
  const director = await pool.query<{ accountId: string; email: string }>(
    `SELECT a.id AS "accountId", a.email
       FROM employees e
       JOIN accounts a ON a.employee_id = e.id
      WHERE e.status = 'active' AND e.structural_position = 'Direktur'
      ORDER BY e.employee_number
      LIMIT 1`,
  );
  const row = director.rows[0];
  if (!row) return null;

  for (const roleKey of ["director", "management"]) {
    await pool.query(
      `INSERT INTO account_role_assignments (id, account_id, role_id, scope_type, starts_on, reason)
       SELECT $1, $2, r.id, 'organization', current_date, 'DEMO-001: peran demo lokal'
         FROM roles r
        WHERE r.role_key = $3
          AND NOT EXISTS (
            SELECT 1 FROM account_role_assignments x
             WHERE x.account_id = $2 AND x.role_id = r.id AND x.ends_on IS NULL
          )`,
      [randomUUID(), row.accountId, roleKey],
    );
  }
  return row.email;
}

/**
 * Keeps the unique index on lower(email) happy without inventing a second address for anyone.
 *
 * The employee's own address is used only when it really is an address: the
 * administration route refuses anything else, and an HR import that left a dash
 * or a telephone number behind would otherwise become an account nobody can
 * type at the sign-in form, with the usable fallback never reached.
 */
async function freeEmail(
  pool: Pool | PoolClient,
  preferred: string | null,
  employeeNumber: string | null,
  employeeId: string,
): Promise<string> {
  const candidates = [
    emailOrNull(preferred),
    employeeNumber ? `pegawai-${employeeNumber.toLowerCase()}@demo.hcis.local` : null,
    `pegawai-${employeeId}@demo.hcis.local`,
  ].filter((value): value is string => Boolean(value));

  for (const candidate of candidates) {
    const taken = await pool.query(`SELECT 1 FROM accounts WHERE lower(email) = lower($1)`, [candidate]);
    if (taken.rowCount === 0) return candidate;
  }
  throw new Error(`No free email address for employee ${employeeId}.`);
}

/** The same shape check the administration route makes before it creates an account. */
function emailOrNull(value: string | null): string | null {
  const candidate = value?.trim().toLowerCase();
  if (!candidate) return null;
  return z.string().email().max(254).safeParse(candidate).success ? candidate : null;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
