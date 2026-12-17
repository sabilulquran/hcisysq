/**
 * DEMO-001 — turns a local copy of the production database into demo data.
 *
 * Run it right after restoring a dump on a laptop. It replaces every rupiah
 * figure with a dummy that is derived from the person, so the same employee
 * keeps the same salary across months and the slips still add up, and it
 * removes the personal identifiers nobody needs to see on a projector: NIK,
 * NPWP, bank accounts, telephone numbers, addresses, stored photographs and
 * the IP addresses in the audit trail. Names, positions, units and dates stay
 * real, because without them the demo says nothing.
 *
 *   HCIS_DEMO_ANONYMIZE=1 npm --workspace @hcis/api run demo:anonymize
 *
 * It refuses to run unless DATABASE_URL points at a local server.
 */

import { Pool, type PoolClient } from "pg";

import { sealTaxIdentity } from "../../src/modules/payroll/tax-identity.js";
import {
  anonymizePayload,
  anonymizePayslipLines,
  assertLocalDatabase,
  baseSalary,
  demoDigits,
  demoPhone,
  pick,
  roundToHundred,
  type PayslipLine,
} from "./lib.js";

const report: Array<{ table: string; rows: number; note: string }> = [];

function record(table: string, rows: number, note: string): void {
  report.push({ table, rows, note });
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set.");
  assertLocalDatabase(databaseUrl, "HCIS_DEMO_ANONYMIZE");

  const encryptionKey = process.env.AUTH_ENCRYPTION_KEY;
  if (!encryptionKey || !/^[a-fA-F0-9]{64}$/.test(encryptionKey)) {
    throw new Error("AUTH_ENCRYPTION_KEY (64 hex characters) is required to re-seal the demo NIK and NPWP.");
  }

  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    // The tables defend themselves with immutability triggers — a published
    // payslip refuses to change, and so it should. Turning user triggers off
    // for this one transaction is what lets a demo copy be rewritten without
    // weakening a single rule the application or the database enforces.
    await client.query("SET LOCAL session_replication_role = 'replica'");

    await payslips(client);
    await payslipImportRows(client);
    await compensationProfiles(client);
    await taxIdentities(client, encryptionKey);
    await policyVersions(client);
    await payrollAudit(client);
    await payrollEngineTables(client);
    await otherMoney(client);
    await personalDetails(client);
    await storedMedia(client);
    await auditTrail(client);

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }

  const width = Math.max(...report.map((row) => row.table.length));
  console.log("");
  console.log("Tabel yang disamarkan:");
  for (const row of report) {
    console.log(`  ${row.table.padEnd(width)}  ${String(row.rows).padStart(6)}  ${row.note}`);
  }
  console.log("");
  console.log("Tidak ada angka gaji asli dan tidak ada NIK, NPWP, nomor rekening,");
  console.log("nomor telepon, alamat atau foto asli yang tersisa di basis data ini.");
}

/** PAY-001 slips: the figures the demo actually shows. */
async function payslips(client: PoolClient): Promise<void> {
  const rows = await client.query<{ id: string; employee_id: string; period: string; lines: PayslipLine[] }>(
    `SELECT id, employee_id, period::text AS period, lines FROM payslips WHERE jsonb_typeof(lines) = 'array'`,
  );
  let touched = 0;
  for (const row of rows.rows) {
    const { lines } = anonymizePayslipLines(row.lines, row.employee_id, row.period);
    await client.query(`UPDATE payslips SET lines = $2::jsonb WHERE id = $1`, [row.id, JSON.stringify(lines)]);
    touched += 1;
  }
  record("payslips", touched, "semua angka pada slip gaji");
}

/** The staging rows an import left behind still carry the real figures. */
async function payslipImportRows(client: PoolClient): Promise<void> {
  const rows = await client.query<{
    id: string;
    employee_id: string | null;
    employee_number: string | null;
    period: string | null;
    lines: PayslipLine[];
  }>(
    `SELECT id, employee_id, employee_number, period::text AS period, lines
       FROM payslip_import_rows WHERE jsonb_typeof(lines) = 'array'`,
  );
  let touched = 0;
  for (const row of rows.rows) {
    const personKey = row.employee_id ?? row.employee_number ?? row.id;
    const { lines } = anonymizePayslipLines(row.lines, personKey, row.period ?? "");
    await client.query(`UPDATE payslip_import_rows SET lines = $2::jsonb WHERE id = $1`, [
      row.id,
      JSON.stringify(lines),
    ]);
    touched += 1;
  }
  record("payslip_import_rows", touched, "angka pada baris impor slip");
}

/** PAY-003 compensation: rates, targets and the bank account a transfer would use. */
async function compensationProfiles(client: PoolClient): Promise<void> {
  const rows = await client.query<{ id: string; employee_id: string | null; full_name: string | null }>(
    `SELECT p.id, e.employee_id, emp.full_name
       FROM payroll_compensation_profiles p
       LEFT JOIN employments e ON e.id = p.employment_id
       LEFT JOIN employees emp ON emp.id = e.employee_id`,
  );
  for (const row of rows.rows) {
    const key = row.employee_id ?? row.id;
    const base = baseSalary(key);
    await client.query(
      `UPDATE payroll_compensation_profiles
          SET special_qualification_target = CASE WHEN special_qualification_target IS NULL THEN NULL ELSE $2::bigint END,
              annual_performance_rate = CASE WHEN annual_performance_rate IS NULL THEN NULL ELSE $3::numeric END,
              monthly_performance_rate = CASE WHEN monthly_performance_rate IS NULL THEN NULL ELSE $4::numeric END,
              pj_media_rate_per_content = CASE WHEN pj_media_rate_per_content IS NULL THEN NULL ELSE $5::bigint END,
              bank_account_number = CASE WHEN bank_account_number IS NULL THEN NULL ELSE $6::text END,
              bank_account_name = CASE WHEN bank_account_name IS NULL THEN NULL ELSE $7::text END
        WHERE id = $1`,
      [
        row.id,
        roundToHundred(base * 0.08),
        // numeric(5,4): these two are rates, not rupiah, so they get a plausible rate.
        (pick(5000, 10000, 250, "annual-rate", key) / 10000).toFixed(4),
        (pick(5000, 10000, 250, "monthly-rate", key) / 10000).toFixed(4),
        pick(50_000, 250_000, 10_000, "media", key),
        `8${demoDigits(9, "bank", key)}`,
        row.full_name ?? "REKENING DEMO",
      ],
    );
  }
  record("payroll_compensation_profiles", rows.rowCount ?? 0, "target kualifikasi, tarif kinerja, tarif media dan nomor rekening");
}

/** NIK and NPWP are re-sealed with the local key, so the screens still open them. */
async function taxIdentities(client: PoolClient, encryptionKey: string): Promise<void> {
  const rows = await client.query<{
    employee_id: string;
    nik_sealed: string | null;
    npwp_sealed: string | null;
  }>(`SELECT employee_id, nik_sealed, npwp_sealed FROM payroll_tax_identities`);
  for (const row of rows.rows) {
    const nik = row.nik_sealed === null ? null : demoDigits(16, "nik", row.employee_id);
    const npwp = row.npwp_sealed === null ? null : demoDigits(16, "npwp", row.employee_id);
    await client.query(
      `UPDATE payroll_tax_identities
          SET nik_sealed = $2, nik_last4 = $3, npwp_sealed = $4, npwp_last4 = $5
        WHERE employee_id = $1`,
      [
        row.employee_id,
        nik === null ? null : sealTaxIdentity(encryptionKey, row.employee_id, "nik", nik),
        nik === null ? null : nik.slice(-4),
        npwp === null ? null : sealTaxIdentity(encryptionKey, row.employee_id, "npwp", npwp),
        npwp === null ? null : npwp.slice(-4),
      ],
    );
  }
  record("payroll_tax_identities", rows.rowCount ?? 0, "NIK dan NPWP diganti angka dummy");
}

/** The salary scale and the allowance tables behind it. */
async function policyVersions(client: PoolClient): Promise<void> {
  const rows = await client.query<{ id: string; policy_key: string; payload: unknown }>(
    `SELECT id, policy_key, payload FROM payroll_policy_versions`,
  );
  for (const row of rows.rows) {
    const payload = anonymizePayload(row.payload, row.policy_key);
    await client.query(`UPDATE payroll_policy_versions SET payload = $2::jsonb WHERE id = $1`, [
      row.id,
      JSON.stringify(payload),
    ]);
  }
  record("payroll_policy_versions", rows.rowCount ?? 0, "angka rupiah di dalam kebijakan gaji");
}

/** The audit trail keeps a copy of what changed, including the old policy figures. */
async function payrollAudit(client: PoolClient): Promise<void> {
  const rows = await client.query<{ id: string; payload: Record<string, unknown> | null }>(
    `SELECT id, payload FROM payroll_audit_events WHERE payload IS NOT NULL`,
  );
  for (const row of rows.rows) {
    const payload = { ...(row.payload ?? {}) };
    if ("previous_payload" in payload) payload.previous_payload = { redacted_for_demo: true };
    await client.query(`UPDATE payroll_audit_events SET payload = $2::jsonb WHERE id = $1`, [
      row.id,
      JSON.stringify(anonymizePayload(payload, "payroll_audit")),
    ]);
  }
  record("payroll_audit_events", rows.rowCount ?? 0, "angka dan salinan kebijakan lama di jejak audit");
}

/**
 * PAY-003 result tables. They are empty in the copy taken on 17 December 2026,
 * but a later refresh may find them filled, so the script handles them.
 */
async function payrollEngineTables(client: PoolClient): Promise<void> {
  const results = await client.query<{ id: string; employment_id: string | null }>(
    `SELECT id, employment_id FROM payroll_results`,
  );
  for (const row of results.rows) {
    const key = row.employment_id ?? row.id;
    const base = baseSalary(key);
    const gross = roundToHundred(base * 1.45);
    const deductions = roundToHundred(base * 0.09);
    await client.query(
      `UPDATE payroll_results
          SET gross = $2, deductions = $3, net = $2 - $3, payable = $2 - $3,
              employer_cost = $4, bpjs_base = $5,
              payment_difference = CASE WHEN payment_difference IS NULL THEN NULL ELSE 0 END,
              input_snapshot = CASE WHEN input_snapshot IS NULL THEN NULL ELSE $6::jsonb END,
              master_snapshot = CASE WHEN master_snapshot IS NULL THEN NULL ELSE $7::jsonb END
        WHERE id = $1`,
      [
        row.id,
        gross,
        deductions,
        roundToHundred(base * 1.6),
        base,
        JSON.stringify({ redacted_for_demo: true }),
        JSON.stringify({ redacted_for_demo: true }),
      ],
    );
  }
  record("payroll_results", results.rowCount ?? 0, "ringkasan hasil perhitungan gaji");

  const lines = await client.query(
    `UPDATE payroll_result_lines l
        SET amount = GREATEST(50000, ((hashtext(l.id::text || l.component_code) & 2147483647) % 4000) * 1000 + 100000)
      WHERE l.amount IS NOT NULL`,
  );
  record("payroll_result_lines", lines.rowCount ?? 0, "komponen per baris hasil gaji");

  const inputs = await client.query(
    `UPDATE payroll_period_inputs
        SET value = CASE WHEN value >= 1000
                         THEN ((hashtext(id::text) & 2147483647) % 4000) * 1000 + 100000
                         ELSE value END
      WHERE value IS NOT NULL`,
  );
  record("payroll_period_inputs", inputs.rowCount ?? 0, "masukan periode yang berupa rupiah");

  const loans = await client.query(
    `UPDATE payroll_loans
        SET principal = ((hashtext(id::text) & 2147483647) % 20) * 500000 + 1000000,
            instalment = ((hashtext(id::text) & 2147483647) % 10) * 50000 + 100000`,
  );
  record("payroll_loans", loans.rowCount ?? 0, "pokok dan angsuran kasbon");

  const loanDeductions = await client.query(
    `UPDATE payroll_loan_deductions SET amount = ((hashtext(id::text) & 2147483647) % 10) * 50000 + 100000`,
  );
  record("payroll_loan_deductions", loanDeductions.rowCount ?? 0, "potongan kasbon pada periode");
}

/** Money that lives outside the payroll module but is still somebody's money. */
async function otherMoney(client: PoolClient): Promise<void> {
  const statements: Array<[string, string, string]> = [
    ["employee_loans", `UPDATE employee_loans SET principal_amount = ((hashtext(id::text) & 2147483647) % 20) * 500000 + 1000000`, "pokok pinjaman pegawai"],
    ["employee_loan_instalments", `UPDATE employee_loan_instalments SET amount = ((hashtext(id::text) & 2147483647) % 10) * 50000 + 100000`, "angsuran pinjaman"],
    ["employee_loan_payments", `UPDATE employee_loan_payments SET amount = ((hashtext(id::text) & 2147483647) % 10) * 50000 + 100000`, "pembayaran pinjaman"],
    ["employee_loan_approval_policy_versions", `UPDATE employee_loan_approval_policy_versions SET pembina_threshold_amount = 5000000 WHERE pembina_threshold_amount IS NOT NULL`, "ambang persetujuan pinjaman"],
    ["reimbursement_items", `UPDATE reimbursement_items SET amount = ((hashtext(id::text) & 2147483647) % 40) * 25000 + 50000, approved_amount = CASE WHEN approved_amount IS NULL THEN NULL ELSE ((hashtext(id::text) & 2147483647) % 40) * 25000 + 50000 END`, "nominal penggantian biaya"],
    ["reimbursement_payments", `UPDATE reimbursement_payments SET amount = ((hashtext(id::text) & 2147483647) % 40) * 25000 + 50000`, "pembayaran penggantian biaya"],
    ["reimbursement_payroll_handoffs", `UPDATE reimbursement_payroll_handoffs SET amount = ((hashtext(id::text) & 2147483647) % 40) * 25000 + 50000`, "penyerahan penggantian ke penggajian"],
    ["trip_advances", `UPDATE trip_advances SET amount = ((hashtext(id::text) & 2147483647) % 20) * 100000 + 200000, per_diem_amount = CASE WHEN per_diem_amount IS NULL THEN NULL ELSE ((hashtext(id::text) & 2147483647) % 10) * 50000 + 150000 END`, "uang muka perjalanan"],
    ["trip_advance_transactions", `UPDATE trip_advance_transactions SET amount = ((hashtext(id::text) & 2147483647) % 20) * 100000 + 200000`, "transaksi uang muka perjalanan"],
    ["trip_per_diem_rates", `UPDATE trip_per_diem_rates SET daily_amount = ((hashtext(id::text) & 2147483647) % 8) * 50000 + 150000`, "tarif uang harian perjalanan"],
  ];
  for (const [table, sql, note] of statements) {
    const result = await client.query(sql);
    record(table, result.rowCount ?? 0, note);
  }
}

/** The identifiers that would be read off the screen by anyone in the room. */
async function personalDetails(client: PoolClient): Promise<void> {
  const employees = await client.query<{ id: string }>(
    `SELECT id FROM employees WHERE phone IS NOT NULL AND phone <> ''`,
  );
  for (const row of employees.rows) {
    await client.query(`UPDATE employees SET phone = $2 WHERE id = $1`, [row.id, demoPhone(row.id)]);
  }
  record("employees.phone", employees.rowCount ?? 0, "nomor telepon pegawai (nama dan jabatan tetap asli)");

  const family = await client.query<{ id: string }>(`SELECT id FROM employee_family_members`);
  for (const row of family.rows) {
    await client.query(
      `UPDATE employee_family_members
          SET identity_number = CASE WHEN identity_number IS NULL THEN NULL ELSE $2::text END,
              emergency_phone = CASE WHEN emergency_phone IS NULL THEN NULL ELSE $3::text END
        WHERE id = $1`,
      [row.id, demoDigits(16, "family-nik", row.id), demoPhone(`family-${row.id}`)],
    );
  }
  record("employee_family_members", family.rowCount ?? 0, "NIK dan telepon darurat keluarga");

  const addresses = await client.query(
    `UPDATE employee_addresses
        SET address_line = 'Jalan Demo No. ' || ((hashtext(id::text) & 2147483647) % 90 + 1),
            postal_code = CASE WHEN postal_code IS NULL THEN NULL ELSE '45100' END`,
  );
  record("employee_addresses", addresses.rowCount ?? 0, "alamat rumah (kota dan provinsi tetap)");

  const documents = await client.query(
    `UPDATE employee_documents
        SET number_ciphertext = NULL, number_iv = NULL, number_auth_tag = NULL,
            number_last4 = CASE WHEN number_last4 IS NULL THEN NULL ELSE '0000' END
      WHERE number_ciphertext IS NOT NULL OR number_last4 IS NOT NULL`,
  );
  record("employee_documents", documents.rowCount ?? 0, "nomor dokumen pribadi");

  const imports = await client.query(
    `UPDATE employee_import_rows SET payload = '{"redacted_for_demo": true}'::jsonb WHERE payload IS NOT NULL`,
  );
  record("employee_import_rows", imports.rowCount ?? 0, "salinan mentah data impor pegawai");
}

/**
 * Photographs and signatures are encrypted with the production key, so they
 * would not open on a laptop anyway. Removing them is both the safe and the
 * working answer.
 */
async function storedMedia(client: PoolClient): Promise<void> {
  // employee_cards.photo_id cannot be null, so the card goes with the photograph.
  const cards = await client.query(`DELETE FROM employee_cards WHERE photo_id IS NOT NULL`);
  record("employee_cards", cards.rowCount ?? 0, "kartu pegawai yang memuat pasfoto");
  const photos = await client.query(`DELETE FROM employee_card_photos`);
  record("employee_card_photos", photos.rowCount ?? 0, "pasfoto kartu pegawai (terenkripsi kunci production)");

  const signature = await client.query(
    `UPDATE employee_card_settings
        SET signature_ciphertext = NULL, signature_iv = NULL, signature_auth_tag = NULL,
            signature_content_type = NULL, signature_byte_size = NULL
      WHERE signature_ciphertext IS NOT NULL`,
  );
  record("employee_card_settings", signature.rowCount ?? 0, "tanda tangan pada kartu pegawai");

  const evidence = await client.query(`DELETE FROM attendance_mobile_evidence`);
  record("attendance_mobile_evidence", evidence.rowCount ?? 0, "foto dan titik lokasi presensi mobile");
}

/** Sessions and the addresses people signed in from. */
async function auditTrail(client: PoolClient): Promise<void> {
  const sessions = await client.query(`DELETE FROM auth_sessions`);
  record("auth_sessions", sessions.rowCount ?? 0, "sesi lama beserta token Akun SQ");

  const audit = await client.query(
    `UPDATE auth_audit_events
        SET ip_address = CASE WHEN ip_address IS NULL THEN NULL ELSE '127.0.0.1' END,
            user_agent = CASE WHEN user_agent IS NULL THEN NULL ELSE 'demo' END`,
  );
  record("auth_audit_events", audit.rowCount ?? 0, "alamat IP dan perangkat pada jejak masuk");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
