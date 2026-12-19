# Verifikasi rilis produksi — hcis-66498019-20261219 (OPS-MI8-REL-001)

**Tanggal:** 2026-12-19 05:16–05:18 UTC (12:16–12:18 WIB)
**Operator:** Claude Code, di bawah aturan owner 2026-10-27 (rilis tanpa konfirmasi, pengaman teknis tetap
dijalankan: dry-run bersih dulu, backup sebelum migrasi, gerbang kandidat wajib lolos, rollback bila
verifikasi gagal, tidak pernah pada jam 19 UTC).

| Item | Nilai |
|---|---|
| SHA target | `664980193d404c21e26d8007142fc609d25e75db` (`origin/main`: merge #493) |
| Rilis sebelumnya (sasaran rollback) | `hcis-f8c7e5bb-20261217` |
| Build | run [50418118908](https://github.com/sabilulquran/hcisysq/actions/runs/50418118908), bundel `hcis-66498019-20261219.tar.gz` sha256 `4bd8eab74b3b1787c4b2…`, 175 migrasi |
| Terpasang di perangkat | `/srv/hcis/releases/hcis-66498019-20261219` |
| Backup pra-rilis | `/srv/hcis/backups/pre-release/hcis-66498019-20261219-20261219T051637Z.dump`, 57.910.846 byte, sha256 `e426b5c9d965f389…` |
| Migrasi | 175 di bundel; **1 diterapkan**: `0203_sq_gate_session_columns.sql` |
| Gerbang kandidat | `candidate_gate=PASS` (API `:3391`, web `:3291`) |
| Launcher / worker | `sq-core-launch.sh` `fc0e653180534a04` → `b79aa3d8b19c0406`; `sq-core-worker.sh` `3dac6da8ced1edbe` → `3cf12d0c41f04def` |
| Worker | direstart: pid 12593 → 19921 |
| Verifikasi | `PASS` untuk rilis api/web, `/health`, `/ready`, `/` no-store, symlink `current`, worker hidup, `/api/health`, `/login`, aset hilang 404 |
| Lock rilis | diambil saat `--apply`, dilepas sesudah `verify` |

Isi rilis HCIS: **AUTH-003-WA** (#493) — tombol "Buat tautan WhatsApp" di panel Akun & Akses, pemanggilan
Akun SQ untuk membuatnya, dan penanda verifikasi dua kontak di baris akun. Ikut terbawa pekerjaan SQ-GATE
yang sudah lebih dulu di `main` (migrasi `0203`).

## SQ Hub dirilis lebih dulu pada hari yang sama

AUTH-003-WA memanggil Akun SQ, jadi SQ Hub harus ada lebih dulu.

| Item | Nilai |
|---|---|
| Rilis | `hub-7799ecfe-20261219` (SQ-Hub#343, merge `7799ecf`), dari `hub-94b05aa8-20261218` |
| Bundel | `hub-7799ecfe-20261219.tar.gz`, 25.446.041 byte, sha256 `38632f37fd7dc8a3…` (cocok sesudah diunggah) |
| Gerbang kandidat | lolos pada salinan basis data `sqcore_hub_dryrun_20261219050813`, migrasi 44 → 45 (`0044_staff_activation_links.sql`); web 0 kegagalan |
| Rilis | sehat sesudah 18 detik: `api=200 web=200 edge-hub=200`; mesin kirim-wa 200 sesudah 34 detik |
| Backup rollback | `/srv/sq-hub/backups/pre-hub-7799ecfe-20261219.dump` |
| Lock rilis | diambil dan dilepas; dipakai berurutan dengan rilis HCIS, tidak pernah bersamaan |

## Pemeriksaan sesudah rilis (dari luar, tanpa masuk sebagai siapa pun)

| Pemeriksaan | Hasil |
|---|---|
| `GET https://hub.sabilulquran.or.id/aktivasi` | `200`, kerangka SPA SQ Hub — laman kata sandi aktivasi tersedia |
| `POST /api/activation/preview` dengan token karangan | `404 {"error":"ACTIVATION_LINK_INVALID"}` — menolak tanpa membocorkan apa pun |
| `POST /internal/v1/staff-activation/link` dari luar | `404 NOT_FOUND` — rute mesin tidak terbuka di tepi publik |
| `POST /api/admin/access/accounts/<id>/activation-link` di HCIS tanpa sesi | `401 UNAUTHENTICATED` |

## Yang **tidak** berubah

- Tidak ada undangan atau tautan aktivasi yang dikirim ke pegawai mana pun. Pengiriman tetap satu per satu
  oleh HC dari panel, sesuai keputusan owner.
- Tidak ada akun yang diaktifkan, dan tidak ada pilot yang dinyalakan.
- Jalur `password_hash` lama HCIS tetap mati (`POST /auth/login` menjawab `404 LOCAL_AUTH_DISABLED` selama
  `AUTH_MODE` bukan `local`). Tidak dihidupkan dan tidak dihapus: mode `local` masih dipakai pengembangan
  dan uji, dan `break-glass.ts` tetap jalur darurat yang disengaja.
