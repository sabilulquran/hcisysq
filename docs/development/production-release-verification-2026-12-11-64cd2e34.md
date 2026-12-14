# Verifikasi rilis production — `hcis-64cd2e34-20261211`

**Spec ID:** OPS-MI8-REL-001 (catatan pelaksanaan); isi rilis PAY-003/PAY-005/PAY-006/PAY-007, LEAVE-011/LEAVE-012, EMP-005/EMP-015, ORG-016
**Tanggal rilis:** 2026-12-11 — **catatan ini ditulis 2026-12-14**, dari pembacaan baca-saja perangkat, bukan dari log operator (lihat §Temuan 1)
**Operator:** agen, atas keputusan owner 2026-10-27 (rilis tanpa konfirmasi per langkah, gate teknis wajib)
**Hasil:** **berhasil**; rilis berjalan di production sejak 11 Des 2026 15:31 WIB tanpa rollback dan tanpa peluncuran ulang sampai pembacaan 14 Des 2026 09:30 WIB.

| | |
|---|---|
| SHA | `64cd2e3464d11d027a276dbf858ae23a039bd3cd` (merge PR #474), sama dengan `origin/main` pada 14 Des 2026 |
| Rilis sebelumnya / sasaran rollback | `hcis-746fc231-20261211` (direktorinya utuh); `*.pre-hcis-64cd2e34-20261211` tersimpan |
| Build | run 48743586730, bundle `hcis-64cd2e34-20261211.tar.gz`, sha256 `d170c5c2c89268171ea0b3df3c9cedd01bad4d749b455a157bead449a419ecda`, 169 migrasi, `built_at` 2026-12-11T08:19:51Z, node v22.22.1, linux/arm64 |
| Terpasang di | `/srv/hcis/releases/hcis-64cd2e34-20261211` (134 MB, `dr-xr-x--- 989:989`) |
| Migrasi diterapkan pada rilis ini | **nol** — `schema_migrations` sudah 169 sebelum cutover; `0190`–`0197` masuk pada rilis-rilis 10–11 Des sebelumnya (tabel di bawah) |
| Dry-run migrasi | Tidak dijalankan pada rilis ini karena tidak ada migrasi tertunda (`migrate-dryrun` no-op; tidak ada berkas `hcis-64cd2e34-20261211.dryrun`, sesuai) |
| Backup pra-rilis | `/srv/hcis/backups/pre-release/hcis-64cd2e34-20261211-20261211T082911Z.dump` (52.639.076 bita, sha256 `a94ef267d1ea4757e0cf554c791d5616fcb8f77172ad5c3508516259256920ce`) |
| Backup terbukti terbaca | `pg_restore --list` 14 Des 2026: **1.979 entri TOC**, header `Archive created at 2026-12-11 15:29:11 WIB, dbname: sqcore_hcis`; salinan sementara dihapus |
| Gerbang kandidat | 11 Des 15:29:54–15:29:56 WIB, lulus: api `/health` 200 (2×), `/ready` 200; web `/` 200, `/login` 200, `index-B7CA3D9w.js` 200, `/assets/does-not-exist.js` 404 (`candidate-hcis-64cd2e34-20261211.log`) |
| Cutover | 11 Des 2026 **15:31:50 WIB** (08:31:50 UTC) untuk `hcis`, **15:32:06 WIB** untuk `hcis-web`; di luar jam backup 19 UTC |
| Launcher / worker | `sq-core-launch.sh` `7f5a641fabf5d116` → `e63f4300bede032b`; `sq-core-worker.sh` `92c0604df96f8aba` → `a41a5dd094cc7eb2` |
| Rujukan rilis | 4 baris di launcher, 2 baris di worker, seluruhnya `hcis-64cd2e34-20261211`, tanpa rilis HCIS lain |
| PID saat verifikasi (14 Des) | `hcis` 18298 (mulai 11 Des 15:31:50), `hcis-web` 18611 (mulai 11 Des 15:32:06); `cwd` keduanya di dalam rilis baru |
| Sehat kembali | Satu peluncuran per layanan, tanpa percobaan kedua (`attempt=1` untuk `hcis`, `attempt=2` adalah nomor urut worker untuk `hcis-web`). Durasi tepat “kembali 200” tidak dapat direkonstruksi: log operator rilis tidak ada lagi (Temuan 1) |
| Lock rilis | Bebas (`/data/local/mi8vps/sq-core-release.lock` tidak ada) |
| CI | PR #474 `Typecheck, lint, test, build, migrate` **pass** (run 48742367387); commit merge `64cd2e34` hijau pada `Build arm64 bundle for exact SHA` (run 48743586730). `pr-validation.yml` hanya terpicu `pull_request`, jadi commit merge tidak punya jalankan ulang gate itu |

## Isi rilis

29 commit sejak `hcis-e747957c-20261210`, dengan 8 migrasi `0190`–`0197`:

- **Payroll** — PAY-006 iuran BPJS Ketenagakerjaan (`0190`, aditif, mati sampai versi kebijakan `BPJS_KETENAGAKERJAAN` dibuka); PAY-005 kesiapan data sebelum periode dibuka, periksa ulang saat hitung dan ajukan, snapshot master data per hasil (`0191`), serta CLI impor massal identitas pajak NIK/NPWP; PAY-007 simulasi kenaikan gaji per unit dan per pegawai; PAY-003 honor Pj. Media per konten (`0197`) dan empat perbaikan agar data milik sendiri **dicatat**, bukan ditolak (kompensasi, identitas pajak, profil, input periode).
- **Cuti** — LEAVE-011 saldo Cuti Tahunan sebagai ledger (`0192`, tabel `leave_balance_entries`); LEAVE-012 aturan termin 6-6 sebagai data kebijakan (`0194`, 2 baris aturan) dan artikel pusat bantuannya (`0195`).
- **Kepegawaian dan organisasi** — EMP-015 tindakan gagal bila datanya berubah sebelum disimpan + Aktifkan ulang; EMP-005 `--reopen` dan dua perintah CLI perpindahan kategori di mode OFF; `employment.correct` masuk paket `human_capital_admin` (`0196`); ORG-016 garis atasan akademik (`0193`, hanya memperluas daftar jenis ikatan, nol baris dibuat); nomor WhatsApp pegawai aktif di snapshot Direktori, di balik `HCIS_DIRECTORY_PUBLISH_WHATSAPP` yang **mati**.
- **Operasi** — `migrate-dryrun` menjadi fase skrip rilis (OPS-MI8-REL-001 §4.5a); lock rilis dipakai bersama alat rilis Hub dan aplikasi.

### Rantai rilis 10–11 Desember

Isi di atas tidak mendarat dalam satu rilis. Enam rilis membawanya, dan hanya yang terakhir ada di `main` hari ini:

| Rilis | Backup pra-rilis (UTC) | Migrasi diterapkan | `schema_migrations` |
|---|---|---|---|
| `hcis-a8c2b7ac-20261210` | 2026-12-10T09:52:09Z | — | 161 |
| `hcis-12139ac4-20261210` | 2026-12-10T15:11:36Z | — | 161 |
| `hcis-03de4833-20261210` | 2026-12-10T22:06:04Z | `0190`–`0195` (dengan `migrate-dryrun`) | 161 → 167 |
| *(di luar rilis, 11 Des 04:25 UTC)* | — | `0196` | 167 → 168 |
| `hcis-d7206e0d-20261211` | 2026-12-11T06:48:40Z | — | 168 |
| `hcis-746fc231-20261211` | 2026-12-11T07:55:32Z | `0197` (dengan `migrate-dryrun`) | 168 → 169 |
| **`hcis-64cd2e34-20261211`** | 2026-12-11T08:29:11Z | — | 169 |

Waktu penerapan diambil dari `schema_migrations.applied_at`; `0190`–`0195` 11 Des 05:07:51 WIB, `0196` 11 Des 11:25:42 WIB, `0197` 11 Des 14:57:24 WIB.

## Prasyarat (diperiksa ulang 14 Des 2026, baca-saja)

- Sasaran `64cd2e34` = `origin/main` saat ini; `preflight` menolak melanjutkan dengan `hcis-64cd2e34-20261211 is already running` — bukti bahwa rilis sasaran sudah terpasang.
- Bundle yang diunduh ulang dari run 48743586730 cocok sha256-nya dengan berkas `.sha256` CI dan dengan `RELEASE.json` di perangkat (sha, nama rilis, 169 migrasi, `linux/arm64`).
- Launcher dan worker menyebut tepat satu rilis HCIS pada tepat 4 dan 2 baris; tidak ada drift.
- Satu proses worker, lock rilis bebas, 14 GB bebas di `/data`.

## Verifikasi live (baca-saja, 14 Des 2026 09:15–09:35 WIB)

- `cwd` `hcis` = `/srv/hcis/releases/hcis-64cd2e34-20261211/apps/api`, `hcis-web` = `.../apps/web/dist`. Ini bukti rilis yang berjalan, bukan hasil workflow.
- Lokal: `:3301/health` 200 `{"status":"ok"}`, `:3301/ready` 200, `:3201/` 200.
- Publik: `https://hcis.sabilulquran.or.id/api/health` → `{"status":"ok"}`, `/login` 200, `/assets/does-not-exist.js` 404. `hub.sabilulquran.or.id` dan `aset.sabilulquran.or.id` 200.
- `sq-core-worker.log`: tepat satu `launch service=hcis` (15:31:50) dan satu `launch service=hcis-web` (15:32:06) untuk rilis ini — cutover sebelumnya tercatat 13:51:44 dan 14:59:37 — tanpa peluncuran ulang HCIS dalam tiga hari sesudahnya.
- `api.log` berjalan (sejak rotasi 11 Des 21:18): **0 baris `"level":50`**.
- `schema_migrations` 169, tertinggi `0197_payroll_pj_media_content_count.sql`; tidak ada basis data `sqcore_hcis_dryrun_%` tertinggal.
- `leave_annual_quota_rules` 2 baris (aturan 3-per-triwulan dan 6-per-semester sejak 1 Jan 2027). `MemAvailable` 1.476.988 kB. Pemeriksaan restore mingguan OPS-MI8-BAK-001 lulus 14 Des 03:01.
- **Belum diverifikasi:** tampilan sesudah login dengan akun HC sungguhan. Agen tidak mengisi kredensial. Tidak ada akun yang diaktifkan dan tidak ada undangan yang dikirim.

## Temuan

1. **Enam rilis 10–11 Desember berjalan tanpa catatan verifikasi.** `a8c2b7ac`, `12139ac4`, `03de4833`, `d7206e0d`, `746fc231`, dan `64cd2e34` tidak punya berkas `production-release-verification-*.md`; catatan terakhir di `main` adalah `e747957c` (10 Des). Log operator (`mi8-release-*.log`) tidak ikut di repository dan worktree-nya sudah dibersihkan, jadi catatan ini direkonstruksi dari perangkat: `RELEASE.json`, marker backup, `schema_migrations.applied_at`, log kandidat, log worker, dan hash launcher/worker. Catatan ini menutup `64cd2e34` dan merangkum rantainya; lima rilis sebelumnya tetap tanpa catatan sendiri.
2. **Migrasi `0196` diterapkan di luar jalur rilis.** `0196_employment_correct_in_hc_bundle.sql` — migrasi izin, yang menambahkan `employment.correct` ke paket `human_capital_admin` — tercatat `applied_at` 11 Des 11:25:42 WIB (04:25 UTC), sementara backup pra-rilis `d7206e0d` baru diambil 13:49 WIB dan cutover-nya 13:51 WIB. Tidak ada marker `.dryrun` maupun backup pra-rilis atas namanya, dan tidak ada peluncuran layanan di jam itu. Artinya migrasi itu dijalankan tanpa rehearsal `migrate-dryrun` dan tanpa backup pra-migrasi sendiri; yang menutupinya hanya backup harian 19 UTC 10 Des dan dump `03de4833`. Hasilnya konsisten hari ini (169 migrasi, aplikasi sehat), jadi ini bukan kerusakan — tetapi gate §4.4/§4.5a tidak dilewati sebagaimana mestinya, dan sebabnya tidak dapat direkonstruksi dari perangkat. Perlu dipastikan tidak terulang.
3. **Di luar HCIS:** `sq-core-worker.log` mencatat `scheduled spmb documents copy FAILED exit=42` setiap hari (terakhir 14 Des 02:03:54), sementara salinan Karir dan Kerja berhasil. Bukan bagian rilis ini; dicatat agar tidak hilang.

## Rollback

`release-mi8.sh rollback --sha 64cd2e3464d11d027a276dbf858ae23a039bd3cd --bundle hcis-64cd2e34-20261211.tar.gz` kembali ke `hcis-746fc231-20261211`, yang direktorinya utuh dan salinan `*.pre-hcis-64cd2e34-20261211` launcher/worker-nya tersimpan. Rilis ini tidak menerapkan migrasi, jadi rollback aplikasi saja sudah lengkap; basis data tidak dimundurkan. Migrasi `0190`–`0197` seluruhnya aditif dan boleh tetap ada pada rilis sebelumnya.
