/**
 * Benih data sintetis untuk audit rute HCIS.
 *
 * Semua nama, email, dan nomor di sini dikarang untuk uji; tidak ada data pegawai nyata.
 * Hanya dijalankan terhadap database uji loopback (hcis_uji di :55432).
 *
 *   node --env-file=apps/api/.env.uji apps/web/uji/benih.mjs
 */
import { randomBytes, randomUUID, scrypt } from "node:crypto";

import pg from "pg";

const KATA_SANDI = "uji-rute-hcis-2026";
const EMAIL_ADMIN = "admin.uji@uji.invalid";

if (!/\/hcis_uji$/.test(process.env.DATABASE_URL ?? "") || !/127\.0\.0\.1:55432/.test(process.env.DATABASE_URL ?? "")) {
  throw new Error("Menolak menanam benih: DATABASE_URL bukan database uji loopback.");
}

function hashKataSandi(kata) {
  const salt = randomBytes(16);
  return new Promise((resolve, reject) => {
    scrypt(kata, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, turunan) => {
      if (e) return reject(e);
      resolve(["scrypt", "16384", "8", "1", salt.toString("base64url"), turunan.toString("base64url")].join("$"));
    });
  });
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const c = await pool.connect();
const hasil = {};

try {
  await c.query("BEGIN");

  const unitId = randomUUID();
  await c.query(
    `INSERT INTO organizational_units (id, name, normalized_name) VALUES ($1, $2, $3)
     ON CONFLICT DO NOTHING`,
    [unitId, "Unit Uji Rute", "unit uji rute"],
  );

  const pegawai = [
    ["Aisyah Uji Pertama", "UJI-0001"],
    ["Bahrul Uji Kedua", "UJI-0002"],
    ["Citra Uji Ketiga", "UJI-0003"],
  ];
  hasil.employeeIds = [];
  for (const [nama, nomor] of pegawai) {
    const id = randomUUID();
    await c.query(
      `INSERT INTO employees (id, employee_number, full_name, status) VALUES ($1, $2, $3, 'active')`,
      [id, nomor, nama],
    );
    hasil.employeeIds.push(id);
  }
  hasil.employeeId = hasil.employeeIds[0];

  const accountId = randomUUID();
  await c.query(
    `INSERT INTO accounts (id, employee_id, email, principal_type, status, password_hash, password_changed_at)
     VALUES ($1, $2, $3, 'EMPLOYEE', 'active', $4, now())`,
    [accountId, hasil.employeeId, EMAIL_ADMIN, await hashKataSandi(KATA_SANDI)],
  );
  hasil.accountId = accountId;

  const roleId = randomUUID();
  await c.query(
    `INSERT INTO roles (id, role_key, name, description, is_system)
     VALUES ($1, 'UJI_SEMUA_AKSES', 'Uji Semua Akses', 'Peran sintetis untuk audit rute', false)`,
    [roleId],
  );
  await c.query(
    `INSERT INTO role_permissions (role_id, permission_key) SELECT $1, permission_key FROM permissions`,
    [roleId],
  );
  await c.query(
    `INSERT INTO account_role_assignments (id, account_id, role_id, scope_type)
     VALUES ($1, $2, $3, 'organization')`,
    [randomUUID(), accountId, roleId],
  );

  await c.query("COMMIT");
} catch (e) {
  await c.query("ROLLBACK");
  throw e;
} finally {
  c.release();
  await pool.end();
}

console.log(JSON.stringify({ email: EMAIL_ADMIN, ...hasil }, null, 1));
