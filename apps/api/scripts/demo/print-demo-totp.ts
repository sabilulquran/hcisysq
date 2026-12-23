/**
 * DEMO-001 — prints the current authenticator code for the demo Super Admin,
 * so the laptop itself can supply it during a presentation.
 *
 *   HCIS_DEMO_SEED=1 npm --workspace @hcis/api run demo:totp
 *
 * It refuses to run unless DATABASE_URL points at a local server.
 */

import { Pool } from "pg";

import { decryptSecret, generateTotp } from "../../src/modules/auth/crypto.js";
import { assertLocalDatabase } from "./lib.js";

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set.");
  assertLocalDatabase(databaseUrl, "HCIS_DEMO_SEED");

  const encryptionKey = process.env.AUTH_ENCRYPTION_KEY;
  if (!encryptionKey) throw new Error("AUTH_ENCRYPTION_KEY is not set.");

  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const result = await pool.query<{
      email: string;
      mfa_secret_ciphertext: string;
      mfa_secret_iv: string;
      mfa_secret_tag: string;
    }>(
      `SELECT email, mfa_secret_ciphertext, mfa_secret_iv, mfa_secret_tag
         FROM accounts
        WHERE principal_type = 'SUPER_ADMIN' AND mfa_enabled_at IS NOT NULL
        ORDER BY created_at LIMIT 1`,
    );
    const row = result.rows[0];
    if (!row) throw new Error("No Super Admin with an authenticator was found. Run demo:logins first.");

    const secret = decryptSecret(
      {
        ciphertext: row.mfa_secret_ciphertext,
        iv: row.mfa_secret_iv,
        tag: row.mfa_secret_tag,
      },
      encryptionKey,
    );
    console.log(`${row.email}: ${generateTotp(secret)}`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
