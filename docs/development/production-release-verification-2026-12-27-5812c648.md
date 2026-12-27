# Verifikasi rilis production 2026-12-27 — `hcis-5812c648-20261227`

Spesifikasi: **ORG-017 Paket 3** (`docs/domain/organization-information.md`), keputusan owner
26 Desember 2026: "bagian input data informasinya belum dirancang dari mana. Harus ada antar
mukanya, jangan via code lgsg."

Rilis pertama dalam rangkaian ORG-017 yang membawa **migrasi**, sehingga gate backup dan
migrate-dryrun benar-benar dijalankan untuk pertama kalinya di rangkaian ini.

## 1. Apa yang dirilis

| | HCIS |
| --- | --- |
| Rilis | `hcis-5812c648-20261227` |
| Rilis sebelumnya | `hcis-8975d1a0-20261226` |
| Commit | `5812c6481cbb65882c2c3a0ca4bcb0dd60576239` (PR #530) |
| sha256 bundel | `6d2503b92c12862b8fe7b1a9a86629200ba2a2d8f1fe1453fb5d369c178023f3` |
| Migrasi | **178 (dari 177)** — `0206_organization_information.sql` |
| Cutover | 2026-12-27 08:20 WIB (2026-12-27 01:20 UTC) |

Jauh dari jam 19 UTC (jam backup). `release_lock=free` sebelum mulai, `release_lock=released`
sesudahnya.

Catatan jalur: unduhan artefak dari GitHub gagal berulang kali dari laptop (TLS handshake timeout
ke penyimpanan artefak). Bundelnya diunduh perangkat lebih dulu, lalu disalin ke laptop lewat
Tailscale, dan checksum bundel diperiksa sebelum dipakai. Jalur rilisnya sendiri tidak berubah.

## 2. Gate dan dry-run, sebelum apa pun berubah

Dry-run penuh lebih dulu (`exit=0`): `preflight OK`, target sama dengan `origin/main`, checksum
bundel cocok, direktori rilis target belum ada, 15 626 MiB bebas di `/data`, port kandidat bebas,
`database=sqcore_hcis`, dan **1 migrasi tertunda** dikenali.

`candidate_gate=PASS` — API kandidat (`127.0.0.1:3391`) dan web kandidat (`127.0.0.1:3291`)
dijalankan dari rilis baru dengan 7 pemeriksaan lulus, lalu dihentikan sebelum cutover.

## 3. Backup sebelum migrasi, lalu migrasi di salinan dulu

`/srv/hcis/backups/pre-release/hcis-5812c648-20261227-20261227T011433Z.dump`, 62 376 567 bita,
mode `0600`, sha256 `e67368f96f6a900f58886bc6ff8eeb7756491c7690f5e6542d1dfe51e4c7bd71`.

`migrate-dryrun` memulihkan dump itu ke database salinan dan menjalankan migrasinya di sana
(`applied 0206_organization_information.sql`) — database hidup belum disentuh. Baru sesudah itu
migrasi dijalankan sungguhan, dengan hasil yang sama. Tidak ada rollback.

## 4. Sesudah cutover

`current -> releases/hcis-5812c648-20261227`,
`running_release=hcis-5812c648-20261227 after ~18s`, **18 pemeriksaan verify PASS** termasuk
`public /api/health`, `public /login`, dan aset yang tidak ada menjawab 404.

## 5. Bukti dari server, bukan dari repository

Dijalankan di perangkat sesudah rilis, tanpa masuk sebagai pengguna mana pun:

| Pemeriksaan | Jawaban | Artinya |
| --- | --- | --- |
| `GET :3301/admin/organization-information` | `401` | Rute baru ada dan menolak tanpa sesi (sebelum rilis: 404) |
| `GET :3301/admin/organization-information/subjects` | `401` | Daftar unit dan jabatan ada, tertutup |
| `GET :3301/admin/organization-information/template` | `401` | Unduhan templat ada, tertutup |
| `GET :3301/employees/me/position` | `401` | Jalur pegawai tetap ada |
| Tabel `organization_information%` | 3 tabel | Isi, riwayat, dan audit terpasang |
| `permissions` | `organization_information.manage` ada | Izin baru terpasang |
| `role_permissions` | hanya `human_capital_admin` | Tidak bocor ke peran lain |
| `SELECT count(*) FROM organization_information` | **0** | Tidak ada satu baris isi pun yang di-seed |

Baris terakhir itu yang penting bagi keputusan owner: tempatnya ada, isinya nol, dan seluruh
kalimat yang kelak dibaca pegawai harus diketik orang lewat layar.

## 6. Yang belum dibuktikan

- Belum ada yang mengisi satu pun kalimat di production; layarnya kosong sampai Human Capital
  memakainya.
- Impor Excel/CSV belum pernah dijalankan dengan berkas sungguhan di production (sudah diuji di
  lingkungan lokal, termasuk pratinjau dan penolakan baris).
- Login lewat peramban belum dicoba pada rilis ini; HCIS masih pra-peluncuran (OPS-CLOSE-001).
