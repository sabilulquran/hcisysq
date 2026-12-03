/**
 * Benih kedua: data sintetis untuk rute berparameter
 * (perangkat kehadiran, periode payroll, kartu pegawai, penghargaan).
 *
 *   node --env-file=apps/api/.env.uji apps/web/uji/benih-param.mjs
 *
 * Menulis ID hasilnya ke apps/web/uji/id-uji.json.
 */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import pg from "pg";

const DIR = dirname(fileURLToPath(import.meta.url));
const url = process.env.DATABASE_URL ?? "";
if (!/\/hcis_uji$/.test(url) || !/127\.0\.0\.1:55432/.test(url)) {
  throw new Error("Menolak menanam benih: DATABASE_URL bukan database uji loopback.");
}

const ALFABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const kode = (n) => Array.from({ length: n }, (_, i) => ALFABET[(i * 7 + 3) % ALFABET.length]).join("");

const pool = new pg.Pool({ connectionString: url });
const c = await pool.connect();
const ids = JSON.parse(readFileSync(join(DIR, "id-uji.json"), "utf8"));

try {
  await c.query("BEGIN");

  const { rows: [akun] } = await c.query("SELECT id FROM accounts ORDER BY created_at LIMIT 1");
  const { rows: [peg] } = await c.query("SELECT id, full_name, employee_number FROM employees ORDER BY employee_number LIMIT 1");
  const { rows: [unit] } = await c.query("SELECT id FROM organizational_units LIMIT 1");

  // Perangkat kehadiran + sembilan sub-rutenya.
  const deviceId = randomUUID();
  await c.query(
    `INSERT INTO attendance_adms_devices (id, serial_number, lifecycle, organizational_unit_id, worksite_label)
     VALUES ($1, 'UJI-ADMS-0001', 'active', $2, 'Lokasi Uji')`,
    [deviceId, unit?.id ?? null],
  );
  ids.deviceId = deviceId;

  // Periode payroll.
  const periodId = randomUUID();
  await c.query(
    `INSERT INTO payroll_periods
       (id, period_month, pay_date, period_start, period_end, cutoff_start, cutoff_end, state, created_by_account_id)
     VALUES ($1, '2026-10-01', '2026-10-25', '2026-10-01', '2026-10-31', '2026-09-21', '2026-10-20', 'COLLECTING', $2)`,
    [periodId, akun.id],
  );
  ids.periodId = periodId;

  // Kartu pegawai + foto terenkripsi tiruan (bukan foto sungguhan).
  const photoId = randomUUID();
  const isi = Buffer.from("foto-uji-sintetis");
  await c.query(
    `INSERT INTO employee_card_photos
       (id, employee_id, content_type, byte_size, sha256, ciphertext, iv, auth_tag, uploaded_by_account_id)
     VALUES ($1, $2, 'image/jpeg', $3, $4, $5, $6, $7, $8)`,
    [photoId, peg.id, isi.length, createHash("sha256").update(isi).digest("hex"),
      isi.toString("base64"), Buffer.alloc(12).toString("base64"), Buffer.alloc(16).toString("base64"), akun.id],
  );
  const cardCode = kode(10);
  await c.query(
    `INSERT INTO employee_cards
       (id, employee_id, card_number, edition, verify_code, status, issue_reason, issued_at, valid_until,
        photo_id, full_name, employee_number, signer_name, signer_title, issued_by_account_id)
     VALUES ($1, $2, 'KP-2026-0001', 1, $3, 'ACTIVE', 'NEW', now(), '2029-12-31',
             $4, $5, $6, 'Penanda Tangan Uji', 'Kepala Uji', $7)`,
    [randomUUID(), peg.id, cardCode, photoId, peg.full_name, peg.employee_number, akun.id],
  );
  ids.code = cardCode;

  // Penghargaan: program -> ronde -> kandidat -> award.
  const programId = randomUUID();
  await c.query(
    `INSERT INTO reward_programs (id, code, name, source) VALUES ($1, 'UJI_QURAN', 'Program Uji', 'uji-sintetis')`,
    [programId],
  );
  const roundId = randomUUID();
  await c.query(
    `INSERT INTO reward_rounds (id, program_id, month, status, source_kind, snapshot_version, fetched_at, published_at, published_by_account_id)
     VALUES ($1, $2, '2026-10', 'PUBLISHED', 'QURAN_API', 'uji-1', now(), now(), $3)`,
    [roundId, programId, akun.id],
  );
  const candidateId = randomUUID();
  await c.query(
    `INSERT INTO reward_candidates
       (id, round_id, category, unit_ref, seat, rank, pages, active_days, khatam, person_ref, status, employee_id, decided_by_account_id, decided_at)
     VALUES ($1, $2, 'FOUNDATION', '', 1, 1, 120, 20, 1, $3, 'AWARDED', $4, $5, now())`,
    [candidateId, roundId, `hcis:employee:${peg.id}`, peg.id, akun.id],
  );
  const rewardCode = kode(26);
  await c.query(
    `INSERT INTO reward_awards
       (id, round_id, candidate_id, employee_id, month, category, category_label, recipient_name, verification_code, status)
     VALUES ($1, $2, $3, $4, '2026-10', 'FOUNDATION', 'Penghargaan Uji Tingkat Yayasan', $5, $6, 'ACTIVE')`,
    [randomUUID(), roundId, candidateId, peg.id, peg.full_name, rewardCode],
  );
  ids.rewardCode = rewardCode;

  await c.query("COMMIT");
} catch (e) {
  await c.query("ROLLBACK");
  throw e;
} finally {
  c.release();
  await pool.end();
}

writeFileSync(join(DIR, "id-uji.json"), JSON.stringify(ids, null, 1));
console.log(JSON.stringify(ids, null, 1));
