/**
 * DEMO-001 — gives every active employee a working local login.
 *
 * On a demo laptop AUTH_MODE is `local`, so Akun SQ never runs and the only
 * thing that decides whether somebody can sign in is `accounts.password_hash`.
 * This script creates the missing accounts, sets them active, and writes the
 * agreed demo password through the application's own `hashPassword`. It never
 * changes the rules the application enforces on a password a person types:
 * nothing here touches the activation or bootstrap validators.
 *
 *   HCIS_DEMO_SEED=1 npm --workspace @hcis/api run demo:logins
 *
 * The password comes from HCIS_DEMO_PASSWORD, which is kept in .env.local and
 * never committed. It refuses to run unless DATABASE_URL points at a local server.
 */

import { randomUUID } from "node:crypto";

import { Pool, type PoolClient } from "pg";

import {
  buildTotpUri,
  decryptSecret,
  encryptSecret,
  generateTotp,
  generateTotpSecret,
  hashPassword,
} from "../../src/modules/auth/crypto.js";
import { assertLocalDatabase } from "./lib.js";

const SUPER_ADMIN_EMAIL = process.env.HCIS_DEMO_SUPER_ADMIN_EMAIL ?? "admin@hcis.sabilulquran.or.id";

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

  const encryptionKey = process.env.AUTH_ENCRYPTION_KEY;
  if (!encryptionKey || !/^[a-fA-F0-9]{64}$/.test(encryptionKey)) {
    throw new Error("AUTH_ENCRYPTION_KEY (64 hex characters) is required for the Super Admin authenticator.");
  }

  const passwordHash = await hashPassword(password);
  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const employees = await seedEmployeeAccounts(client, passwordHash);
    const board = await refreshNonEmployeeAccounts(client, passwordHash);
    const superAdmin = await seedSuperAdmin(client, passwordHash, encryptionKey);
    const director = await seedDirectorRole(client);
    await client.query("COMMIT");

    console.log("");
    console.log(`Akun pegawai aktif siap  : ${employees.total} (baru dibuat: ${employees.created})`);
    console.log(`Akun non-pegawai disegarkan: ${board}`);
    console.log(`Super Admin              : ${superAdmin.email}`);
    console.log(`Peran demo Direktur      : ${director ?? "tidak ada pegawai aktif berjabatan Direktur"}`);
    console.log("");
    console.log("Pindai URI berikut ke aplikasi autentikator untuk Super Admin:");
    console.log(superAdmin.totpUri);
    console.log("");
    console.log(`Kode saat ini (berlaku 30 detik): ${generateTotp(superAdmin.totpSecret)}`);
    console.log("Jalankan `npm --workspace @hcis/api run demo:totp` untuk kode berikutnya.");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

/**
 * Every employee whose record is active gets an account that can sign in.
 * Most of them have none in production, because production signs in through
 * Akun SQ and only ever invited a handful.
 */
async function seedEmployeeAccounts(
  client: PoolClient,
  passwordHash: string,
): Promise<{ total: number; created: number }> {
  const employees = await client.query<{
    id: string;
    employee_number: string | null;
    email: string | null;
    account_id: string | null;
  }>(
    `SELECT e.id, e.employee_number, e.email, a.id AS account_id
       FROM employees e
       LEFT JOIN accounts a ON a.employee_id = e.id
      WHERE e.status = 'active' AND e.removed_at IS NULL
      ORDER BY e.employee_number NULLS LAST`,
  );

  let created = 0;
  for (const employee of employees.rows) {
    if (employee.account_id) {
      await client.query(
        `UPDATE accounts
            SET status = 'active',
                password_hash = $2,
                password_changed_at = now(),
                mfa_secret_ciphertext = NULL,
                mfa_secret_iv = NULL,
                mfa_secret_tag = NULL,
                mfa_enabled_at = NULL,
                updated_at = now()
          WHERE id = $1`,
        [employee.account_id, passwordHash],
      );
      continue;
    }

    const email = await freeEmail(client, employee.email, employee.employee_number, employee.id);
    await client.query(
      `INSERT INTO accounts (id, employee_id, email, principal_type, status, password_hash, password_changed_at)
       VALUES ($1, $2, $3, 'EMPLOYEE', 'active', $4, now())`,
      [randomUUID(), employee.id, email, passwordHash],
    );
    created += 1;
  }

  return { total: employees.rowCount ?? 0, created };
}

/** Foundation board accounts already exist; they only need the demo password. */
async function refreshNonEmployeeAccounts(client: PoolClient, passwordHash: string): Promise<number> {
  const result = await client.query(
    `UPDATE accounts
        SET status = 'active',
            password_hash = $1,
            password_changed_at = now(),
            mfa_secret_ciphertext = NULL,
            mfa_secret_iv = NULL,
            mfa_secret_tag = NULL,
            mfa_enabled_at = NULL,
            updated_at = now()
      WHERE principal_type = 'FOUNDATION_BOARD'`,
    [passwordHash],
  );
  return result.rowCount ?? 0;
}

/**
 * The Super Admin keeps its authenticator: the database itself refuses a
 * SUPER_ADMIN row without one, and loosening that is exactly the kind of
 * change that must not travel to production for the sake of a demo.
 */
async function seedSuperAdmin(
  client: PoolClient,
  passwordHash: string,
  encryptionKey: string,
): Promise<{ email: string; totpSecret: string; totpUri: string }> {
  const existing = await client.query<{
    id: string;
    email: string;
    mfa_secret_ciphertext: string | null;
    mfa_secret_iv: string | null;
    mfa_secret_tag: string | null;
  }>(
    `SELECT id, email, mfa_secret_ciphertext, mfa_secret_iv, mfa_secret_tag
       FROM accounts WHERE principal_type = 'SUPER_ADMIN' ORDER BY created_at LIMIT 1`,
  );

  // Refreshing the demo data must not silently break an authenticator that is already set up
  // on a telephone. The secret is kept unless it cannot be opened with the local key, or
  // HCIS_DEMO_ROTATE_TOTP=1 asks for a new one.
  const totpSecret = reusableSecret(existing.rows[0], encryptionKey) ?? generateTotpSecret();
  const sealed = encryptSecret(totpSecret, encryptionKey);

  const email = existing.rows[0]?.email ?? SUPER_ADMIN_EMAIL;
  if (existing.rows[0]) {
    await client.query(
      `UPDATE accounts
          SET status = 'active',
              password_hash = $2,
              password_changed_at = now(),
              mfa_secret_ciphertext = $3,
              mfa_secret_iv = $4,
              mfa_secret_tag = $5,
              mfa_enabled_at = now(),
              updated_at = now()
        WHERE id = $1`,
      [existing.rows[0].id, passwordHash, sealed.ciphertext, sealed.iv, sealed.tag],
    );
  } else {
    await client.query(
      `INSERT INTO accounts (
         id, email, principal_type, status, password_hash, password_changed_at,
         mfa_secret_ciphertext, mfa_secret_iv, mfa_secret_tag, mfa_enabled_at
       ) VALUES ($1, $2, 'SUPER_ADMIN', 'active', $3, now(), $4, $5, $6, now())`,
      [randomUUID(), email, passwordHash, sealed.ciphertext, sealed.iv, sealed.tag],
    );
  }

  return { email, totpSecret, totpUri: buildTotpUri(email, totpSecret) };
}

/**
 * DRAFT (17 Desember 2026): production carries no assignment of the `director`
 * role, so a Direktur signing in would see exactly the screens a clerk sees and
 * the demo would show nothing. For the demo the role is given to the one active
 * employee whose structural position is Direktur. Nothing of the sort is written
 * to production: the script only ever runs against a local copy.
 */
async function seedDirectorRole(client: PoolClient): Promise<string | null> {
  const director = await client.query<{ account_id: string; email: string }>(
    `SELECT a.id AS account_id, a.email
       FROM employees e
       JOIN accounts a ON a.employee_id = e.id
      WHERE e.status = 'active' AND e.structural_position = 'Direktur'
      ORDER BY e.employee_number
      LIMIT 1`,
  );
  const row = director.rows[0];
  if (!row) return null;

  for (const roleKey of ["director", "management"]) {
    await client.query(
      `INSERT INTO account_role_assignments (id, account_id, role_id, scope_type, starts_on, reason)
       SELECT $1, $2, r.id, 'organization', current_date, 'DEMO-001: peran demo lokal'
         FROM roles r
        WHERE r.role_key = $3
          AND NOT EXISTS (
            SELECT 1 FROM account_role_assignments x
             WHERE x.account_id = $2 AND x.role_id = r.id AND x.ends_on IS NULL
          )`,
      [randomUUID(), row.account_id, roleKey],
    );
  }
  return row.email;
}

/** The secret already on the account, when it still opens and no rotation was asked for. */
function reusableSecret(
  row: { mfa_secret_ciphertext: string | null; mfa_secret_iv: string | null; mfa_secret_tag: string | null } | undefined,
  encryptionKey: string,
): string | null {
  if (process.env.HCIS_DEMO_ROTATE_TOTP === "1") return null;
  if (!row?.mfa_secret_ciphertext || !row.mfa_secret_iv || !row.mfa_secret_tag) return null;
  try {
    return decryptSecret(
      { ciphertext: row.mfa_secret_ciphertext, iv: row.mfa_secret_iv, tag: row.mfa_secret_tag },
      encryptionKey,
    );
  } catch {
    // Sealed with the production key, or with an older local key: it is of no use here.
    return null;
  }
}

/** Keeps the unique index on lower(email) happy without inventing a second address for anyone. */
async function freeEmail(
  client: PoolClient,
  preferred: string | null,
  employeeNumber: string | null,
  employeeId: string,
): Promise<string> {
  const candidates = [
    preferred?.trim() || null,
    employeeNumber ? `pegawai-${employeeNumber.toLowerCase()}@demo.hcis.local` : null,
    `pegawai-${employeeId}@demo.hcis.local`,
  ].filter((value): value is string => Boolean(value));

  for (const candidate of candidates) {
    const taken = await client.query(`SELECT 1 FROM accounts WHERE lower(email) = lower($1)`, [candidate]);
    if (taken.rowCount === 0) return candidate;
  }
  throw new Error(`No free email address for employee ${employeeId}.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
