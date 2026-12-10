# Saldo Cuti Tahunan sebagai ledger (LEAVE-011)

**Status:** IMPLEMENTED — menunggu rilis. Aturan yang belum ada di dokumen YSQ ditandai `DRAFT` (§8).
**Terkait:** LEAVE-003 (`leave-policy-ysq.md`, termasuk R2 semester), LEAVE-004 (`annual-leave-vertical-slice.md`), LEAVE-008 (`leave-postponement.md`), LEAVE-010 (pembatalan), ATT-004 (konversi absensi ke cuti), rencana migrasi `docs/migration/legacy-migration-and-freeze-plan.md` (WP2).

## 1. Masalah

Sebelum LEAVE-011, HCIS tidak menyimpan saldo cuti. "Sisa" dihitung ulang setiap kali dari `leave_requests` (status `in_review` atau `approved`). Akibatnya:

- HC tidak dapat mengoreksi saldo (cuti yang dipakai sebelum HCIS, cuti yang disetujui tetapi tidak jadi diambil);
- tidak ada jejak *mengapa* saldo seseorang sekian;
- tidak ada mekanisme saldo awal untuk cutover (gap terbesar di rencana migrasi);
- pratinjau HC (`GET /admin/leave/employees/:id/preview`) dipanggil tanpa pemakaian dan selalu menampilkan periode penuh.

## 2. Model

Satu tabel append-only, `leave_balance_entries` (migration 0192). **Saldo sebuah periode kuota = jumlah semua entrinya.** Saldo tahun = jumlah saldo periodenya.

| Jenis entri | Tanda | Ditulis oleh | Arti |
|---|---|---|---|
| `ACCRUAL` | + | aplikasi, saat ledger dibaca | hak periode menurut versi aturan termin LEAVE-012 (3 hari per triwulan sampai 2026, 6 per semester sejak 2027) bila pegawai berhak pada periode itu |
| `OPENING` | − | migration 0192 | saldo lama: pemakaian yang tercatat sebelum ledger ada (§5) |
| `USAGE` | − | trigger `leave_requests` | pengajuan Cuti Tahunan masuk status yang dihitung (`in_review`, `approved`) |
| `USAGE_REVERSAL` | + | trigger `leave_requests` | pengajuan keluar dari status itu (ditolak, dibatalkan, ditunda, ditolak penundaannya) |
| `ADJUSTMENT` | ± | HC, lewat layar | koreksi dengan alasan, akun pencatat, kunci idempotensi, dan audit |
| `EXPIRY` | ± | aplikasi, saat ledger dibaca | sisa periode yang sudah lewat hangus (tidak ada carry-forward, LEAVE-003) |

Setiap entri membawa `leave_year`, `period_key` (periode kuota), `quarter_key` (triwulan tempat ia dibukukan), `days` (bilangan bulat, bukan nol), `effective_on`, dan untuk entri pengajuan `leave_request_id`. Entri tidak pernah diubah atau dihapus (trigger guard); satu-satunya penghapusan yang lolos adalah cascade ketika baris pegawainya sendiri dihapus.

### 2.1 Pemakaian lewat trigger

Trigger `leave_requests_balance_ledger` (AFTER INSERT/UPDATE/DELETE) membandingkan apakah baris lama dan baru "dihitung" (`policy_key = 'annual'`, status `in_review`/`approved`, `annual_period_key` terisi — persis filter lama). Keluar dari hitungan → `USAGE_REVERSAL` atas nilai lama; masuk → `USAGE` atas nilai baru; tetap dihitung dengan tanggal, hari kerja, atau periode berubah → keduanya. Karena itu setiap jalur — ajukan, batal (LEAVE-010), tolak, tunda dan tolak penundaan (LEAVE-008), konversi absensi ATT-004, dan jalur apa pun di kemudian hari — membukukan entri yang sama tanpa kode sendiri. Entri dibukukan di triwulan **tanggal mulai** pengajuan, seperti LEAVE-003 R2 membaca pemakaian.

### 2.2 Hak dan kedaluwarsa saat dibaca

`planAnnualLedgerPosting` (`domain/annual-leave-ledger.ts`) menghitung selisih antara isi ledger dan yang seharusnya:

- **ACCRUAL**: periode yang berhak (`eligibleFrom ≤ akhir periode`) berisi hak penuhnya, berlaku sejak yang lebih akhir dari awal periode dan tanggal berhak (sama dengan tampilan LEAVE-004). Diposting untuk seluruh tahun begitu tahun itu dimulai; tahun yang belum dimulai tidak diposting. Bila tanggal mulai kerja dikoreksi sehingga periode tidak lagi berhak, hak ditarik dengan ACCRUAL negatif.
- **EXPIRY**: periode yang sudah berakhir sebelum hari ini berisi nol sisa. Selisihnya diposting, sehingga keputusan yang datang **sesudah** periode tutup (penolakan terlambat mengembalikan hari; konversi ATT-004 terlambat memakai hari) menggeser kedaluwarsa, bukan meninggalkan saldo. Periode yang minus tidak pernah "dihanguskan" ke atas.

Posting dikunci per pegawai (`pg_advisory_xact_lock`) dan idempoten: membaca dua kali tidak memposting apa pun yang kedua kalinya. Dibaca di: ringkasan cuti pegawai, riwayat saldo pegawai, layar ledger HC, dan sesudah penyesuaian.

### 2.3 Periode kuota per tahun

Setiap triwulan masuk tepat satu periode. Setengah tahun menjadi satu **semester** (6 hari) bila aturan semester LEAVE-003 R2 berlaku pada hari mana pun di dalamnya, dan dua **triwulan** (3+3) bila tidak. Tahun yang seluruhnya di satu aturan terbaca persis seperti LEAVE-003. Untuk tanggal efektif yang bukan 1 Januari atau 1 Juli lihat §8 L4.

## 3. Batas periode membaca ledger

`loadAnnualUsage` (pengajuan dan pratinjau pegawai), konversi ATT-004 (`annualUsageInPeriod`), dan pratinjau HC kini membaca pemakaian dari ledger: per triwulan, `−(OPENING + USAGE + USAGE_REVERSAL + ADJUSTMENT)`. ACCRUAL dan EXPIRY tidak ikut, karena kebijakan sudah tahu hak dan penutupan periode dari kalender. Hasilnya **sama persis** dengan jumlah lama dari `leave_requests` selama tidak ada penyesuaian (tes regresi membandingkan kueri lama dan ledger), dan penyesuaian HC kini benar-benar mengubah batas. Pemakaian bersih boleh negatif (HC mengkredit lebih dari yang dipakai); kebijakan tidak lagi menolak nilai negatif.

Pada periode berjalan yang sudah dapat dipakai, `annualLeave.availableNowDays` (kebijakan) sama dengan `annualLedger.periods[current].balanceDays` (ledger). Dua keadaan membuat keduanya berbeda, dan keduanya disengaja: periode yang **berhak mulai di tengah periode** (ledger sudah memuat hak periodenya, kebijakan baru mengizinkan sejak tanggal berhak, jadi status `upcoming` menampilkan saldo tetapi tersedia 0), dan **semester yang batasnya dipotong sub-batas triwulan** untuk tanggal sebelum aturan semester berlaku (§8 L4). Batas pengajuan selalu dibaca kebijakan; ledger menjawab "berapa saldo dan mengapa".

## 4. Penyesuaian oleh HC

`POST /admin/leave/employees/:employeeId/annual-ledger/adjustments` `{ year, periodKey, days, reason, idempotencyKey }`:

- permission **`leave.balance.adjust`** (baru, migration 0192, hanya ke `human_capital_admin`; tidak masuk kompatibilitas Super Admin lama);
- `days` bilangan bulat −12..12, bukan nol; `reason` 10–500 karakter; periode harus periode kuota tahun itu (§2.3);
- **tidak untuk saldo sendiri** (403 `LEAVE_BALANCE_SELF_ADJUSTMENT`), tidak untuk catatan di luar pengelolaan HCIS (409), tidak untuk orang yang tidak berhak Cuti Tahunan individual (409 `ANNUAL_LEAVE_NOT_APPLICABLE`);
- mengunci baris pegawai seperti pengajuan Cuti Tahunan, sehingga penyesuaian dan pengajuan tidak saling menyalip;
- `idempotencyKey` yang sama mengembalikan entri pertama (200); kunci sama dengan isi lain, atau kunci yang sudah dipakai untuk pegawai lain, ditolak 409 `LEAVE_BALANCE_IDEMPOTENCY_CONFLICT`;
- tahun hanya tahun lalu, tahun berjalan, atau tahun depan (409 `LEAVE_BALANCE_YEAR_OUT_OF_RANGE`, §8 L8) — berlaku juga untuk kedua `GET` ledger, karena membaca memposting hak dan kedaluwarsa;
- kunci ledger pegawai diambil **sebelum** kunci baris pegawai, urutan yang sama dengan setiap pembacaan yang memposting, sehingga penyesuaian dan pembacaan tidak saling mengunci;
- audit `leave.balance.adjusted` di `access_audit_events`: `entryId`, `year`, `periodKey`, `days`. Alasan tersimpan di entri, tidak di audit.

`GET /admin/leave/employees/:employeeId/annual-ledger?year=` membaca ledger (permission `leave.configuration.manage` atau `leave.balance.adjust`) dan mengembalikan `canAdjust`; catatan di luar pengelolaan HCIS ditolak 409 seperti pada penyesuaian. Layar: dialog pratinjau di Konfigurasi Cuti menampilkan tabel per periode, semua entri, dan formulir penyesuaian bila `canAdjust`.

Pegawai: `GET /leave/me/annual/ledger?year=` dan `annualLedger` di `GET /leave/me/summary`; halaman Cuti menampilkan riwayat saldo.

## 5. Saldo lama sebagai entri pembuka

HCIS tidak pernah menyimpan saldo, hanya pengajuan yang memakainya. Migration 0192 karena itu menulis **satu entri `OPENING` per pengajuan Cuti Tahunan yang dihitung hari ini**, dengan hari kerja, triwulan, dan periode yang sama persis dengan yang akan ditulis trigger (tes membuktikan bentuknya identik). Pembacaan pertama sesudahnya memposting ACCRUAL dan EXPIRY, sehingga saldo awal di ledger = hak periode − pemakaian lama = saldo lama, angka demi angka.

- Tabel `leave_requests` dikunci (`SHARE ROW EXCLUSIVE`, `lock_timeout` 5 detik) selama migration, sehingga tidak ada pengajuan yang bergerak di antara backfill dan trigger.
- Entri pembuka merujuk pengajuannya, sehingga pengajuan lama yang dibatalkan atau ditolak sesudah rilis mendapat `USAGE_REVERSAL` yang menetralkannya.
- **Pemakaian sebelum HCIS** (di sistem lama atau di luar sistem) masuk lewat penyesuaian HC dengan alasan, per pegawai dan periode. Ini mekanisme saldo awal WP2 di rencana migrasi; impor massal belum ada (§9).

## 6. Rilis dan rollback

- Rilis: migration 0192 lalu aplikasi. Tidak ada langkah data manual. Dry-run migration di salinan database (`migrate-dryrun`) seperti biasa.
- Rollback aplikasi saja aman: kode lama membaca `leave_requests` dan mengabaikan tabel baru; trigger tetap menulis entri yang tidak dibaca siapa pun.
- Rollback penuh: komentar `-- Down` migration 0192 (hapus trigger, fungsi, tabel, dan permission). Penyesuaian HC hilang bersama tabel; ambil backup sebelum migration bila sudah ada penyesuaian.

## 7. Privasi dan audit

Ledger memuat jumlah hari, tanggal, dan rujukan pengajuan; tidak ada NIK, rekening, atau angka gaji. Alasan penyesuaian ditulis HC dan terlihat oleh pegawai bersangkutan di riwayat saldonya (halaman HC dan pegawai). Audit penyesuaian tidak memuat alasan.

## 8. Asumsi `DRAFT`

| # | Default yang diambil | Alasan |
|---|---|---|
| L1 | Hak seluruh periode yang berhak diposting begitu tahun dimulai (bukan dicicil harian/bulanan) | sama dengan LEAVE-004: hak periode penuh, dapat dipakai sejak periode dibuka |
| L2 | Sisa periode yang tutup hangus seluruhnya (EXPIRY) | LEAVE-003: tidak ada carry-forward tanpa keputusan YSQ |
| L3 | Penyesuaian HC boleh menaikkan periode di atas batasnya (kredit) dan boleh membuat periode minus (debit) | koreksi nyata ke dua arah; batas 12 hari per entri; alasan wajib |
| L4 | Tanggal efektif semester di tengah semester: setengah tahun itu dibaca satu semester 6 hari; sub-batas triwulan untuk tanggal sebelum tanggal efektif tetap ditegakkan kebijakan, tetapi tidak terlihat sebagai saldo terpisah | production direncanakan 1 Januari 2027 (batas semester), jadi kasus ini tidak terjadi bila tanggal itu dipakai |
| L5 | Hanya `human_capital_admin` memegang `leave.balance.adjust`; tidak ada persetujuan kedua | koreksi tercatat, beralasan, diaudit, dan tidak bisa untuk diri sendiri |
| L6 | Alasan penyesuaian terlihat oleh pegawai bersangkutan | transparansi saldo; HC menulis alasan dengan itu dalam pikiran |
| L7 | Penyesuaian periode yang sudah tutup langsung diimbangi EXPIRY (kredit hangus, debit mengurangi kedaluwarsa) | periode tutup tidak menyimpan saldo; koreksi tetap tercatat untuk jejak |
| L8 | Ledger dibuka (dibaca dan dikoreksi) hanya untuk tahun lalu, tahun berjalan, dan tahun depan | membaca memposting hak dan kedaluwarsa; tahun lalu tetap terbuka untuk kedaluwarsa penutup dan koreksi terlambat (review #460) |

## 9. Di luar lingkup

- Impor massal saldo awal dari sistem lama (WP2 impor CSV) — penyesuaian per pegawai sudah tersedia.
- Carry-forward dan saldo jenis cuti lain (cuti terencana, khusus, tidak berbayar tidak punya saldo, hanya batas per pengajuan).
- Laporan saldo seluruh pegawai (RPT).

## 10. Tes

- `apps/api/test/leave-balance-ledger.test.ts`: periode per tahun (triwulan, semester, setengah tahun belum terkena aturan, tanggal efektif di tengah semester), posting hak (berhak, belum berhak, tahun belum dimulai, koreksi tanggal mulai), kedaluwarsa (sisa hangus, keputusan sesudah tutup menggeser, periode minus tidak dihanguskan), saldo = jumlah entri dan sama dengan ketersediaan kebijakan, kredit.
- `apps/api/test/leave-balance-ledger.postgres.test.ts`: ajukan dan batal membukukan diri lewat trigger; ringkasan memuat ledger; membaca dua kali tidak memposting; regresi kueri lama = ledger lintas triwulan dan status; entri pembuka migration sama bentuk dengan pemakaian trigger; penyesuaian (tanpa izin 403, tanpa sesi 401, diri sendiri 403, validasi 400, periode salah 409, idempotensi, audit, batas mengikuti); kedaluwarsa saat dibaca; append-only dan cascade pegawai; permission hanya untuk `human_capital_admin`.
- Tes cuti yang sudah ada (semester, pembatalan, penundaan, konversi ATT-004) kini berjalan di atas ledger tanpa perubahan.
- `apps/web/src/lib/leaveLedger.test.ts`: endpoint, isi penyesuaian, galat API, label.
