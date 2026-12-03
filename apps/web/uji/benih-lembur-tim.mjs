/**
 * Fixture agar Lembur Tim dapat diuji sebagai atasan: satu bawahan langsung sintetis
 * dengan satu pengajuan lembur menunggu persetujuan.
 *
 *   node --env-file=apps/api/.env.uji apps/web/uji/benih-lembur-tim.mjs
 *   node --env-file=apps/api/.env.uji apps/web/uji/benih-lembur-tim.mjs --bersihkan
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import pg from "pg";

const DIR = dirname(fileURLToPath(import.meta.url));
const url = process.env.DATABASE_URL ?? "";
if (!/\/hcis_uji$/.test(url) || !/127\.0\.0\.1:55432/.test(url)) {
  throw new Error("Menolak menanam benih: DATABASE_URL bukan database uji loopback.");
}
const ids = JSON.parse(readFileSync(join(DIR, "id-uji.json"), "utf8"));
const bersihkan = process.argv.includes("--bersihkan");

const pool = new pg.Pool({ connectionString: url });
const c = await pool.connect();
try {
  await c.query("BEGIN");
  await c.query("DELETE FROM attendance_overtime_requests WHERE employee_id IN (SELECT id FROM employees WHERE employee_number = 'UJI-BAWAHAN-1')");
  await c.query("UPDATE employees SET direct_manager_employee_id = NULL WHERE employee_number = 'UJI-BAWAHAN-1'");
  await c.query("DELETE FROM employees WHERE employee_number = 'UJI-BAWAHAN-1'");

  if (!bersihkan) {
    const { rows: [akun] } = await c.query("SELECT id FROM accounts ORDER BY created_at LIMIT 1");
    const bawahanId = randomUUID();
    await c.query(
      `INSERT INTO employees (id, employee_number, full_name, status, direct_manager_employee_id)
       VALUES ($1, 'UJI-BAWAHAN-1', 'Dimas Uji Bawahan', 'active', $2)`,
      [bawahanId, ids.employeeId],
    );
    const hariIni = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
    await c.query(
      // Pengajuan bukan `hc_legacy` wajib menyebut atasannya, dan atasan itu bukan dirinya.
      `INSERT INTO attendance_overtime_requests
         (id, employee_id, work_date, requested_minutes, status, requested_by_account_id,
          initiated_by, supervisor_employee_id)
       VALUES ($1, $2, $3, 120, 'submitted', $4, 'employee', $5)`,
      [randomUUID(), bawahanId, hariIni, akun.id, ids.employeeId],
    );
  }
  await c.query("COMMIT");
} catch (e) {
  await c.query("ROLLBACK");
  throw e;
} finally {
  c.release();
  await pool.end();
}
console.log(bersihkan ? "fixture lembur tim dibersihkan" : "fixture lembur tim: 1 bawahan, 1 pengajuan menunggu");
