# Verifikasi rilis production — `hcis-afb44e05-20261209`

**Spec ID:** OPS-MI8-REL-001 (catatan pelaksanaan), HELP-001 §8.3
**Tanggal:** 2026-12-09
**Operator:** agen, atas otorisasi Kepala HCM (rilis per fitur: panduan presensi) dan keputusan owner 2026-10-27
**Hasil:** **berhasil**; `verify OK` pada percobaan pertama, tanpa rollback, lock dilepas oleh skrip.

| | |
|---|---|
| SHA | `afb44e05ef1496b89925416ccbba0c8850d0c707` (merge PR #449; head `17cc31cb`) |
| Rilis sebelumnya / sasaran rollback | `hcis-1113a17e-20261207` |
| Build | run 48254087560, bundle `hcis-afb44e05-20261209.tar.gz`, sha256 `3ac9b1f01dfea388f485e31515e394e338a65a52acba1600dac61092d5078f21`, 160 migrasi |
| Terpasang di | `/srv/hcis/releases/hcis-afb44e05-20261209` |
| Migrasi diterapkan | **`0188_help_center_attendance_guide.sql`** (data artikel bantuan saja) |
| Backup pra-rilis | `/srv/hcis/backups/pre-release/hcis-afb44e05-20261209-20261209T075109Z.dump` |
| Cutover | 9 Des 2026 **14:53 WIB** (07:53 UTC), di luar jam backup 19 UTC |
| Proses berjalan | `hcis` cwd `…/hcis-afb44e05-20261209/apps/api`, `hcis-web` cwd `…/hcis-afb44e05-20261209/apps/web/dist` |

## Isi rilis

- PR #449 — panduan presensi HP di Pusat Bantuan (HELP-001 §8.3): migration 0188, `?topik=` di `/app/help`, tautan Panduan di Kehadiran dan Clock In/Out, label lokasi mengikuti resolusi server (ORG-005-3).
- Ikut di `main` sejak rilis sebelumnya: #447 (skrip operator) dan #448 (dokumen).

## Gate

- Dry-run `all` bersih: target = `origin/main`, checksum bundle cocok, `release_lock=free`, `biometric_collection=OFF`, 15 GB bebas, satu migration tertunda (0188).
- Apply: backup → `applied 0188_help_center_attendance_guide.sql` → candidate gate PASS (api /health, /ready; web /, no-store, /login, aset immutable, aset hilang 404) → cutover PASS (api/web release, health, ready, symlink, worker hidup, tepat satu worker) → publik PASS (/api/health, /login, aset hilang 404).

## Penerbitan artikel Kehadiran (perubahan data production)

Atas instruksi Kepala HCM, hanya **6 artikel topik Kehadiran** yang disiapkan PR #449 diterbitkan. Artikel lain tidak disentuh. Kontak HC tidak diisi.

- Sebelumnya: md5 isi keenam artikel di production sama dengan teks yang direview, semua `DRAFT`/`SEED` versi 1.
- Dry-run dalam transaksi yang di-ROLLBACK: 6 baris berubah, hasil 6 terbit / 83 draf, 6 audit.
- Apply: perubahan yang sama dengan rute `POST /admin/help/articles/:id/publish` (status `PUBLISHED`, `published_at`, audit `help.article.published` dengan metadata kind/topic/version/title). Tanpa actor karena bukan sesi HC; `reason` menyebut instruksi dan PR #449.
- Diterbitkan: panduan "Kehadiran dan Clock In/Out", FAQ lupa absen, di luar area, Belum dihitung/Ada scan baru, kamera atau lokasi gagal, sinyal putus.
- Tetap draf di topik Kehadiran: FAQ Justifikasi vs Koreksi waktu, tukar shift, jadwal salah. Isinya masih sesuai layar, tetapi tidak termasuk instruksi; HC dapat menerbitkannya di `/admin/help`.
- Rollback: `UPDATE help_articles SET status = 'DRAFT', published_at = NULL WHERE id IN (keenam id)`; audit tetap tersimpan.

## Verifikasi live (baca-saja)

- `/app/help?topik=attendance` 200; `/api/help/overview` tanpa sesi 401 (benar).
- Bundel web yang tersaji memuat `?topik=`, "Panduan presensi", "Lokasi pemeriksaan", "lokasi unit Anda pada struktur organisasi", "Coba baca lokasi lagi".
- Data yang dibaca API pembaca (status `PUBLISHED`): topik Kehadiran 1 panduan + 5 FAQ; topik lain 0. Kontak HC aktif: 0, jadi kartu kontak menampilkan keadaan kosong.
- Belum diverifikasi: tampilan setelah login dengan akun pegawai sungguhan. Agen tidak mengisi kredensial.
- Tidak ada presensi yang dikirim, kalkulasi yang dijalankan, akun yang diaktifkan, atau lokasi kerja yang diubah.
