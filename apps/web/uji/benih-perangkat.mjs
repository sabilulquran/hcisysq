/**
 * Benih sintetis untuk layar pengguna mesin: daftar PIN, sebagian terhubung,
 * sisanya mengisi antrean review mapping. Semua nama dikarang.
 *
 *   node --env-file=apps/api/.env.uji apps/web/uji/benih-perangkat.mjs [jumlahPin]
 *   node --env-file=apps/api/.env.uji apps/web/uji/benih-perangkat.mjs --bersihkan
 */
import { createHash, randomUUID } from "node:crypto";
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
const jumlah = Number(process.argv[2]) || 30;

const DEPAN = ["Abidah", "Burhan", "Cholis", "Dahlia", "Edi", "Fikri", "Ghina", "Hamid",
  "Ismail", "Jundi", "Karim", "Lathif", "Maryam", "Nabil", "Oman", "Putri",
  "Qois", "Rahma", "Salim", "Taufik", "Umar", "Vina", "Wafa", "Yusuf",
  "Zahra", "Anisa", "Bagus", "Cahya", "Dewi", "Erlan"];

const pool = new pg.Pool({ connectionString: url });
const c = await pool.connect();

try {
  await c.query("BEGIN");

  // Tabel fakta ADMS (events, request journal) append-only dan dijaga trigger database.
  // Penjaga itu tidak dilanggar: fakta yang sudah ditanam dibiarkan, dan keadaan kosong
  // transaksi diuji pada mesin kedua yang memang belum pernah mengirim apa pun.
  await c.query("DELETE FROM attendance_adms_work_code_targets WHERE work_code_id IN (SELECT id FROM attendance_adms_work_codes WHERE code LIKE 'UJI%')");
  await c.query("DELETE FROM attendance_adms_work_codes WHERE code LIKE 'UJI%'");
  await c.query("DELETE FROM attendance_adms_device_message_targets WHERE message_id IN (SELECT id FROM attendance_adms_device_messages WHERE title LIKE 'Uji %')");
  await c.query("DELETE FROM attendance_adms_device_messages WHERE title LIKE 'Uji %'");
  await c.query("DELETE FROM attendance_adms_employee_mappings WHERE device_id = $1", [ids.deviceId]);
  await c.query("DELETE FROM attendance_adms_device_roster_entries WHERE device_id = $1", [ids.deviceId]);
  await c.query("DELETE FROM employees WHERE employee_number LIKE 'UJI-MSN-%'");

  if (!bersihkan) {
    for (let i = 0; i < jumlah; i += 1) {
      const nama = `${DEPAN[i % DEPAN.length]} Uji Mesin ${String(i + 1).padStart(2, "0")}`;
      const pin = String(1001 + i);
      const employeeId = randomUUID();

      await c.query(
        "INSERT INTO employees (id, employee_number, full_name, status) VALUES ($1, $2, $3, 'active')",
        [employeeId, `UJI-MSN-${String(i + 1).padStart(3, "0")}`, nama],
      );

      await c.query(
        `INSERT INTO attendance_adms_device_roster_entries
           (id, device_id, pin, display_name, first_seen_at, last_seen_at)
         VALUES ($1, $2, $3, $4, now() - interval '30 days', now() - interval '1 day')`,
        [randomUUID(), ids.deviceId, pin, nama],
      );

      // Empat PIN pertama sudah terhubung; sisanya mengisi antrean review.
      if (i < 4) {
        await c.query(
          `INSERT INTO attendance_adms_employee_mappings (id, device_id, pin, employee_id)
           VALUES ($1, $2, $3, $4)`,
          [randomUUID(), ids.deviceId, pin, employeeId],
        );
      }
    }
  }

  // Mesin kedua yang sengaja dibiarkan kosong: dipakai memeriksa keadaan kosong
  // transaksi tanpa menghapus fakta mesin pertama.
  const { rows: [kosongAda] } = await c.query(
    "SELECT id FROM attendance_adms_devices WHERE serial_number = 'UJI-ADMS-0002'",
  );
  if (!kosongAda) {
    const kosongId = randomUUID();
    await c.query(
      `INSERT INTO attendance_adms_devices (id, serial_number, lifecycle, worksite_label)
       VALUES ($1, 'UJI-ADMS-0002', 'active', 'Lokasi Uji Kosong')`,
      [kosongId],
    );
    console.log("mesin kosong dibuat:", kosongId);
  } else {
    console.log("mesin kosong:", kosongAda.id);
  }

  if (!bersihkan) {
    const { rows: [akun] } = await c.query("SELECT id FROM accounts ORDER BY created_at LIMIT 1");
    const { rows: [sudahAdaFakta] } = await c.query(
      "SELECT count(*)::int AS n FROM attendance_adms_events WHERE device_id = $1", [ids.deviceId],
    );

    // Transaksi: satu catatan permintaan sebagai sumber, lalu punch per PIN.
    const requestId = randomUUID();
    if (sudahAdaFakta.n === 0) {
    await c.query(
      `INSERT INTO attendance_adms_request_journal
         (id, device_id, method, path, raw_query, body_byte_length, body_captured,
          classification, response_status, received_at)
       VALUES ($1, $2, 'POST', '/iclock/cdata', 'SN=UJI-ADMS-0001&table=ATTLOG', 0, false,
               'attendance', 200, now() - interval '1 day')`,
      [requestId, ids.deviceId],
    );

    for (let i = 0; i < jumlah; i += 1) {
      const pin = String(1001 + i);
      const saat = new Date(Date.now() - (i + 1) * 3600_000);
      const mentah = `${pin}\t${saat.toISOString()}\t1\t0`;
      await c.query(
        `INSERT INTO attendance_adms_events
           (id, device_id, source_request_id, event_identity_hash, pin, occurred_at_raw,
            occurred_at, raw_line, raw_fields, raw_line_sha256, received_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, now())`,
        [randomUUID(), ids.deviceId, requestId,
          createHash("sha256").update(`uji:${pin}:${saat.toISOString()}`).digest("hex"),
          pin, saat.toISOString(), saat.toISOString(), mentah,
          JSON.stringify({ pin, status: "1" }),
          createHash("sha256").update(mentah).digest("hex")],
      );
    }
    }

    // Data Mesin: kode kegiatan dan pesan untuk mesin.
    for (const [kode, nama] of [["UJI01", "Dinas luar"], ["UJI02", "Lembur"], ["UJI03", "Izin keluar"]]) {
      await c.query(
        "INSERT INTO attendance_adms_work_codes (id, code, name, created_by_account_id) VALUES ($1, $2, $3, $4)",
        [randomUUID(), kode, nama, akun.id],
      );
    }
    // `device_uid` unik per pesan, jadi nomornya dinaikkan dari yang sudah ada.
    const { rows: [maks] } = await c.query(
      "SELECT coalesce(max(device_uid), 0)::int AS n FROM attendance_adms_device_messages",
    );
    let uid = maks.n;
    for (const [judul, teks] of [
      ["Uji pengumuman absensi", "Jangan lupa presensi pulang sebelum meninggalkan lokasi."],
      ["Uji jadwal perawatan", "Mesin akan dibersihkan Jumat sore."],
    ]) {
      uid += 1;
      await c.query(
        `INSERT INTO attendance_adms_device_messages
           (id, audience, title, message_text, created_by_account_id, device_uid)
         VALUES ($1, 'public', $2, $3, $4, $5)`,
        [randomUUID(), judul, teks, akun.id, uid],
      );
    }
  }

  await c.query("COMMIT");
} catch (e) {
  await c.query("ROLLBACK");
  throw e;
} finally {
  c.release();
  await pool.end();
}

console.log(bersihkan ? "dibersihkan: 0 PIN" : `ditanam: ${jumlah} PIN, 4 terhubung, ${jumlah - 4} di antrean`);
