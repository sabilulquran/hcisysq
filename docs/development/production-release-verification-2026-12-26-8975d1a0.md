# Verifikasi rilis production 2026-12-26 — `hcis-8975d1a0-20261226`

Spesifikasi: **ORG-017** (`docs/domain/my-position.md`), keputusan owner 26 Desember 2026: bagan
organisasi menjadi sumber utama, dan pegawai dapat membuka jabatannya sendiri.

Satu rilis membawa dua paket sekaligus — Paket 1 ("Jabatan Saya", PR #527) dan Paket 2 (bagan
organisasi yang sama untuk admin dan pegawai, PR #528). Keduanya sudah masuk `main` sebelum bundel
dibangun, dan tidak ada migrasi pada keduanya.

## 1. Apa yang dirilis

| | HCIS |
| --- | --- |
| Rilis | `hcis-8975d1a0-20261226` |
| Rilis sebelumnya | `hcis-25fb48ed-20261224` |
| Commit | `8975d1a0523241728d4466cd1cf1fa2df00a3c1c` (PR #527 dan #528) |
| sha256 bundel | `b920322b2964c4300b7f45393b9b92c6352c8309917e97f1e58f610745a42cd5` |
| Migrasi | 177, **tidak ada yang tertunda** |
| Cutover | 2026-12-27 06:00 WIB (2026-12-26 23:00 UTC) |

Jauh dari jam 19 UTC (jam backup). Kunci rilis perangkat bebas sebelum mulai (`release_lock=free`)
dan dilepas sesudahnya (`release_lock=released`).

## 2. Gate dan dry-run, sebelum apa pun berubah

`preflight OK`: target sama dengan `origin/main`, checksum bundel cocok, `RELEASE.json` menyebut
SHA yang sama, direktori rilis target belum ada, 15 838 MiB bebas di `/data`, port kandidat bebas,
`biometric_collection=OFF`, `database=sqcore_hcis`, `pending migrations: none`.

`candidate_gate=PASS` — API kandidat di `127.0.0.1:3391` dan web kandidat di `127.0.0.1:3291`
dijalankan dari rilis baru, lulus, lalu dihentikan sebelum cutover.

## 3. Backup sebelum migrasi

`/srv/hcis/backups/pre-release/hcis-8975d1a0-20261226-20261226T225731Z.dump`, 62 346 765 bita,
mode `0600`, sha256 `a33d0a064e17c4a0ce24b7b09065de370b8076aee87909f30c7c756e3ad925f9`.

Karena tidak ada migrasi tertunda, `migrate-dryrun` dan `migrate` keduanya no-op. Backupnya tetap
diambil lebih dulu, sesuai gate.

## 4. Sesudah cutover

`current -> releases/hcis-8975d1a0-20261226`; launcher dan worker diperbarui (masing-masing satu
checksum berubah); worker lama dihentikan pada pid 6136 dan hidup kembali pada pid 30515;
`running_release=hcis-8975d1a0-20261226 after ~16s`. **18 pemeriksaan verify PASS**, termasuk
`api /health`, `api /ready`, `web / no-store`, `current symlink`, `worker alive`, `exactly one
worker`, `public /api/health`, `public /login`, dan aset yang tidak ada menjawab 404. Tidak ada
rollback.

## 5. Bukti dari server, bukan dari repository

Dijalankan di perangkat sesudah rilis, tanpa masuk sebagai pengguna mana pun:

| Pemeriksaan | Jawaban | Artinya |
| --- | --- | --- |
| `GET 127.0.0.1:3301/employees/me/position` | `401` | Rute Paket 1 ada pada build yang berjalan dan menolak tanpa sesi |
| `GET 127.0.0.1:3301/employees/me/organization-chart` | `401` | Rute Paket 2 ada dan menolak tanpa sesi |
| `GET 127.0.0.1:3201/app/organization` | `200` | Halaman bagan pegawai dilayani SPA |
| `GET 127.0.0.1:3301/admin/organization-information` | `404` | Paket 3 memang **belum** dirilis |

Proses yang berjalan dibuktikan dari `cwd`-nya, bukan dari repository:
`/srv/hcis/releases/hcis-8975d1a0-20261226/apps/api` untuk `hcis` dan `.../apps/web/dist` untuk
`hcis-web`.

## 6. Yang belum dibuktikan

- Belum ada pegawai sungguhan yang membuka "Jabatan Saya" atau halaman bagan; HCIS masih pra-
  peluncuran (OPS-CLOSE-001).
- Login lewat peramban dan muat ulang tautan dalam belum dicoba pada rilis ini.
