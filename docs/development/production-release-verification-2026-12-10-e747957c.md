# Verifikasi rilis production — `hcis-e747957c-20261210`

**Spec ID:** OPS-MI8-REL-001 (catatan pelaksanaan), EMP-014 / CHECKLIST-001 (SQ Hub ADR-0016)
**Tanggal:** 2026-12-10
**Operator:** agen, atas keputusan owner 2026-10-27 (rilis tanpa konfirmasi per langkah, gate teknis wajib)
**Hasil:** **berhasil**; `verify OK` pada percobaan pertama, tanpa rollback, lock dilepas oleh skrip. Fitur checklist **terpasang tetapi diam**: rollout kepegawaian production bukan `AUTHORITATIVE` dan sengaja tidak diubah.

| | |
|---|---|
| SHA | `e747957ccba1629cd3ef55d2e3124933bccf381a` (merge PR #451) |
| Rilis sebelumnya / sasaran rollback | `hcis-afb44e05-20261209` |
| Build | run 48508277045, bundle `hcis-e747957c-20261210.tar.gz`, sha256 `804059cf79b054df8ad50fd8ac76c8db34de44710f50266bf6299a3d8e0d64aa`, 161 migrasi |
| Terpasang di | `/srv/hcis/releases/hcis-e747957c-20261210` |
| Migrasi diterapkan | **`0189_employment_checklists.sql`** (8 tabel `checklist_*` baru, 4 template, 25 tugas pustaka; aditif) |
| Dry-run migrasi | Salinan `sqcore_hcis_dryrun_20261210090101` dari dump segar: 160 → 161, lalu di-drop |
| Backup pra-rilis | `/srv/hcis/backups/pre-release/hcis-e747957c-20261210-20261210T090544Z.dump` (51.845.126 bita, sha256 `65029734…ee86`) |
| Cutover | 10 Des 2026 **16:08 WIB** (09:08 UTC), di luar jam backup 19 UTC; HCIS kembali dalam ±26 detik |
| Launcher / worker | `sq-core-launch.sh` `4bf69d959e81ef33` → `917c6e3422c48499`; `sq-core-worker.sh` `ce321da0e53defc9` → `8783611b8baff762` |

Dirilis bersama SQ Hub `hub-3d1d8e4c-20261210` (paket tugas Kerja SQ, migration Hub 0033–0036) pada jendela yang sama; runbook gabungan di sq-core-ops `runbooks/release-2026-12-10-checklist-001.md`.

## Gate

- **Dry-run migrasi di salinan database** (sebelum `release-mi8.sh`, skrip sekali pakai di Mi8): bundel dibuka di direktori sementara, dump segar `sqcore_hcis` (51,8 MB) dipulihkan ke basis data sementara milik `sqcore_hcis_owner`, `migrate.js` rilis baru dijalankan sebagai `sqhcis` dengan `DATABASE_URL` diarahkan ke salinan: `applied 0189_employment_checklists.sql`, 160 → 161; 8 tabel `checklist_*`, 4 template, 25 tugas pustaka, 0 run, `employment_rollout_settings` 0 baris. Salinan dan direktori dihapus.
- Dry-run `all` bersih: target = `origin/main`, checksum bundle cocok, `release_lock=free`, `biometric_collection=OFF`, 14,3 GB bebas, satu migration tertunda (0189).
- Apply: backup → `applied 0189_employment_checklists.sql` → gate TRIP-002 (uang saku OFF, tidak ada uang muka terdampar) → candidate gate PASS 7/7 (api /health, /ready; web /, no-store, /login, aset immutable, aset hilang 404) → cutover PASS (api/web release, health, ready, symlink, worker hidup, tepat satu worker) → publik PASS (/api/health, /login, aset hilang 404).

## Verifikasi live (baca-saja)

- `schema_migrations` 161, terakhir `0189_employment_checklists.sql`. `checklist_runs` 0, `checklist_run_tasks` 0, `checklist_reminders` 0; `checklist_runner_state.actions_since` = waktu migration (16:06 WIB), jadi tindakan EMP-005 sebelum rilis tidak pernah memicu checklist.
- `employment_rollout_settings` 0 baris (bukan `AUTHORITATIVE`): pemicu checklist diam. **Tidak diubah** — menyalakannya keputusan bisnis.
- `/api/admin/checklists` dan `/api/admin/checklists/templates` tanpa sesi 401; bundel web (`index-DPaoFM0a.js`) memuat "Checklist Kepegawaian".
- Tidak ada log galat API sesudah cutover. Layanan lain (Hub 3302, Aset, Karir, SPMB, Keluarga, `kirim-wa`, Keycloak) 200; semua host publik 200.
- Pengamatan 10 menit: 09:08–09:18 UTC, satu `launch` untuk `hcis` (16:08:41 WIB) dan `hcis-web` (16:08:57 WIB), tanpa peluncuran ulang; `/health`, `/ready`, web, dan host publik tetap 200; MemAvailable 1.305.804 kB di akhir.
- Belum diverifikasi: tampilan setelah login dengan akun HC sungguhan. Agen tidak mengisi kredensial.

## Rollback

`release-mi8.sh rollback --sha e747957ccba1629cd3ef55d2e3124933bccf381a --bundle rel/hcis-e747957c-20261210.tar.gz` kembali ke `hcis-afb44e05-20261209`. Migration 0189 aditif dan boleh tetap; rilis lama tidak membaca tabel `checklist_*`. Database tidak dimundurkan.
