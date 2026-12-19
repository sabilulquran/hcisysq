# Catatan verifikasi rilis production — 19 Desember 2026

HCIS `hcis-20bdfbb6-20261219` dan SQ Hub `hub-37b8f395-20261219`. Rilis kedua hari itu, sesudah
`hcis-66498019-20261219` / `hub-7799ecfe-20261219` pagi harinya.

## Isinya

**HUB-IMPL-028 — catatan kiriman surel Akun SQ, dan pasangannya di panel HC (AUTH-003-WA lanjutan).**

Pertanyaan yang tersisa dari kasus 17–18 Desember 2026 — empat undangan aktivasi tercatat terkirim,
tidak satu pun sampai — adalah "kenapa tidak sampai". Jawabannya selama ini hanya ada di cPanel →
Email → Track Delivery: tidak bisa dibuka dari aplikasi, dan hanya owner yang punya aksesnya.
Sekarang Akun SQ menyimpan catatan kirimannya sendiri, dan HC membacanya di panelnya.

| Repo | PR | Commit merge |
|---|---|---|
| SQ Hub | [#346](https://github.com/sabilulquran/SQ-Hub/pull/346) | `53332441b7bbf4eff6d020db4bc3eecf3d365544` |
| SQ Hub | [#347](https://github.com/sabilulquran/SQ-Hub/pull/347) | `55b6803a15da6c647f283f2bc7c8a6643fd0eb4b` |
| HCIS | [#496](https://github.com/sabilulquran/hcisysq/pull/496) | `20bdfbb66a53e0b2d0d9abe1cea1121b522dd893` |

Rilis SQ Hub juga membawa #345 (HUB-IMPL-025, saksi navigasi same-origin) yang sudah di `main`.

## Saklar: tidak ada perilaku yang berubah hari ini

`AKUN_MAIL_MODE` bawaannya `keycloak`, dan `/data/local/ubuntu26/srv/sq-hub/shared/final.env`
**tidak memuat satu pun kunci `AKUN_MAIL_*`** (diukur baca-saja sebelum rilis). Jadi surel aktivasi
masih dikirim Keycloak persis seperti kemarin; yang bertambah hanya catatan bahwa permintaannya
diserahkan. Pindah ke `smtp` — di situlah balasan server surat mulai tersimpan, dan satu token
menggantikan dua — adalah satu perubahan env yang disengaja, sesudah satu surel uji ke alamat
yayasan berhasil. Belum dilakukan.

## Migrasi

| | |
|---|---|
| SQ Hub | `0045_staff_mail_deliveries.sql` **diterapkan** (46 dari 46 migrasi bundel terpasang) |
| HCIS | **nol migrasi** (preflight: `pending migrations: none`) |

Migrasi SQ Hub aditif: satu tabel baru `staff_mail_deliveries`, dan satu CHECK
`staff_activation_links.channel` yang diperlebar dari `('whatsapp')` menjadi
`('whatsapp', 'email')`. Rilis lama tetap berjalan di atas skema baru.

## Gerbang dan verifikasi

**SQ Hub** (`hub-release.sh`, gerbang di basis data salinan sebelum apa pun yang hidup berubah):

- gerbang API dan web lulus, 0 kegagalan; direktori gerbang, basis data salinan dan dump dibuang;
- `--check` dijalankan lebih dulu dan berhenti sebelum apa pun berubah — bersih;
- sesudah peralihan: `healthy after 18s: api=200 web=200 edge-hub=200`, worker pid 26958,
  mesin kirim-wa 200 setelah 34 detik;
- dump pra-rilis: `/srv/sq-hub/backups/pre-hub-37b8f395-20261219.dump`;
- log: `/data/local/mi8vps/logs/hub-release-hub-37b8f395-20261219-20261219T071736Z-25839.log`.

**HCIS** (`release-mi8.sh all --apply`), seluruh pemeriksaan verify PASS:

`api release`, `web release`, `api /health`, `api /ready`, `web / no-store`, `current symlink`,
`worker alive`, `exactly one worker`, `public /api/health`, `public /login`,
`public /assets/does-not-exist.js`. Rilis berjalan sebagai `hcis-20bdfbb6-20261219` setelah ~22
detik; kunci rilis dilepas.

Dry-run preflight lebih dulu: `release_lock=free`, `free_data_mb=9026`,
`biometric_collection=OFF`, `pending migrations: none`, `preflight OK`.

Waktu cutover 19 Desember 2026 sekitar 14:28 WIB (07:28 UTC) — jauh dari jam 19 UTC.

## Yang tidak berubah

Tidak satu pun undangan atau tautan dikirim. Tidak ada akun yang diaktifkan. Tidak ada pilot yang
dinyalakan. Tidak ada satu baris pun di `staff_mail_deliveries` sesudah rilis, karena belum ada
pengiriman sesudahnya. HCIS tidak menyimpan apa pun dari catatan ini — ia hanya meneruskan catatan
milik Akun SQ, yang alamatnya sudah tersamar di sana, termasuk alamat di dalam balasan server surat
(#347).

## Yang masih terbuka

"Lupa kata sandi" di Keycloak masih tidak meninggalkan jejak pada kita. Kebutaan terpisah, dicatat
sebagai V1 di `docs/specs/HUB-IMPL-028-catatan-kiriman-surel.md` di repository SQ-Hub.
