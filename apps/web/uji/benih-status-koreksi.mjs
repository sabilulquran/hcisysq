/**
 * Fixture klarifikasi dengan status beragam.
 *
 * Benih sebelumnya menaruh semua klarifikasi pada status `submitted`, sehingga
 * memilih status lain selalu memberi daftar kosong: penyaringnya tidak terbukti
 * benar-benar menyaring. Di sini sebagian baris dipindahkan ke approved, rejected,
 * dan cancelled, memakai akun uji sebagai pemutus.
 *
 *   node --env-file=apps/api/.env.uji apps/web/uji/benih-status-koreksi.mjs
 */
import pg from "pg";

const URL_DB = process.env.DATABASE_URL ?? "";
if (!/\/hcis_uji$/.test(URL_DB) || !/127\.0\.0\.1:55432/.test(URL_DB)) {
  throw new Error("Menolak menulis: DATABASE_URL bukan database uji loopback.");
}

const db = new pg.Client({ connectionString: URL_DB });
await db.connect();
try {
  const akun = await db.query("SELECT id FROM accounts ORDER BY created_at LIMIT 1");
  const pemutus = akun.rows[0]?.id;
  if (!pemutus) throw new Error("Tidak ada akun uji untuk dijadikan pemutus.");

  // Buat barisnya bila database uji ini belum punya klarifikasi sama sekali.
  const ada = await db.query("SELECT count(*)::int n FROM attendance_clarifications");
  if (ada.rows[0].n === 0) {
    await db.query(
      `INSERT INTO attendance_clarifications
         (id, employee_id, work_date, kind, mode, reason, proposed_check_in_at, status)
       SELECT gen_random_uuid(), e.id, (current_date - (g.n % 12))::date,
              (ARRAY['missing_check_in','missing_check_out','machine_issue','lateness'])[1 + (g.n % 4)],
              CASE WHEN g.n % 3 = 0 THEN 'correction' ELSE 'justification' END,
              'Data uji lokal untuk memeriksa penyaring status ' || g.n,
              CASE WHEN g.n % 3 = 0
                   THEN (current_date - (g.n % 12))::timestamptz + interval '7 hours 30 minutes'
                   ELSE NULL END,
              'submitted'
         FROM (SELECT id FROM employees ORDER BY employee_number LIMIT 20) e
         CROSS JOIN generate_series(1, 3) AS g(n)`,
    );
    console.log("klarifikasi uji dibuat:", (await db.query("SELECT count(*)::int n FROM attendance_clarifications")).rows[0].n);
  }

  // Urutan tetap (ORDER BY id) supaya pembagiannya dapat diulang.
  const semua = await db.query("SELECT id FROM attendance_clarifications ORDER BY id");
  const id = semua.rows.map((r) => r.id);
  if (!id.length) throw new Error("Belum ada klarifikasi; jalankan benih utama dulu.");

  const potong = (mulai, selesai) => id.slice(Math.floor(id.length * mulai), Math.floor(id.length * selesai));
  const bagian = {
    approved: potong(0.30, 0.55),
    rejected: potong(0.55, 0.75),
    cancelled: potong(0.75, 0.85),
  };

  await db.query("BEGIN");
  // Kembalikan dulu semuanya ke submitted supaya skrip ini dapat dijalankan berulang.
  await db.query(
    `UPDATE attendance_clarifications
        SET status = 'submitted', decided_by_account_id = NULL, decided_at = NULL, decision_note = NULL`,
  );
  for (const [status, daftar] of Object.entries(bagian)) {
    if (!daftar.length) continue;
    const perluPemutus = status === "approved" || status === "rejected";
    await db.query(
      `UPDATE attendance_clarifications
          SET status = $2,
              decided_by_account_id = $3,
              decided_at = CASE WHEN $4::boolean THEN now() ELSE NULL END,
              decision_note = $5
        WHERE id = ANY($1::uuid[])`,
      [daftar, status, perluPemutus ? pemutus : null, perluPemutus, `Keputusan uji lokal (${status})`],
    );
  }
  await db.query("COMMIT");

  const hitung = await db.query(
    "SELECT status, count(*)::int n FROM attendance_clarifications GROUP BY status ORDER BY status",
  );
  console.log("status klarifikasi:", hitung.rows.map((r) => `${r.status}=${r.n}`).join(" "));
} catch (e) {
  await db.query("ROLLBACK").catch(() => undefined);
  throw e;
} finally {
  await db.end();
}
