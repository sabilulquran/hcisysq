# Verifikasi rilis production 2026-12-24 — `hcis-94067f7d-20261224` dan `hub-91787ce7-20261224`

Spesifikasi: **ACT-PAR-001** (SQ Hub `docs/specs/HUB-IMPL-027-tautan-aktivasi-whatsapp.md` §4.0),
keputusan owner 24 Desember 2026: aktivasi dikirim lewat WhatsApp **dan** surel sekaligus; tautan
yang dipakai lebih dulu mengaktifkan akunnya dan mematikan pasangannya; kontak yang belum terbukti
diverifikasi belakangan dari pengaturan akun.

Dua rilis, dua repository, satu perubahan. SQ Hub lebih dulu karena ia yang memegang migrasinya.

## 1. Apa yang dirilis

| | SQ Hub | HCIS |
| --- | --- | --- |
| Rilis | `hub-91787ce7-20261224` | `hcis-94067f7d-20261224` |
| Commit | `91787ce` (PR #376) | `94067f7d` (PR #524) |
| sha256 bundel | `29de2ffc952881ae00d0ace27659deaddbdf5e82d100874f6a3f75b7b9803c94` | `2d35496f6a560bf0f473725e8be639df9a05d0e8b46fb782de019a98adde017f` |
| Migrasi | 48 (dari 47) — `0047_aktivasi_paralel.sql` | 177, tidak ada yang tertunda |
| Cutover | 09:59 WIB | 10:07 WIB |

Keduanya jauh dari jam 19 UTC (jam backup). Kunci rilis perangkat bebas sebelum masing-masing, dan
dilepas sesudahnya.

## 2. Gate dan dry-run, sebelum apa pun berubah

**SQ Hub `--check`** lolos penuh: bundel dibuka ke direktori sementara, dump dipulihkan ke
`sqcore_hub_dryrun_20261224025803`, migrasi berjalan di salinan itu (**47 → 48**), lalu API
kandidat (`127.0.0.1:3392`, dengan Kirim, Sekretariat dan sinkronisasi direktori mati) dan web
kandidat (`127.0.0.1:3292`) lulus seluruh pemeriksaannya — **0 failure**. Direktori, database dan
dump sementara dihapus.

**HCIS dry-run** bersih: `preflight OK`, target `origin/main`, `release_lock=free`,
`pending migrations: none`, `candidate_gate=PASS` (7 pemeriksaan).

## 3. Backup sebelum migrasi

`/srv/hcis/backups/pre-release/hcis-94067f7d-20261224-20261224T030436Z.dump`, 61 468 583 bita,
mode `0600`. Untuk SQ Hub: `/srv/sq-hub/backups/pre-hub-91787ce7-20261224.dump`.

## 4. Sesudah cutover

SQ Hub: `applied 0047_aktivasi_paralel.sql`, `migrated (48 migrations applied, bundle has 48)`,
worker hidup kembali pada pid 7178, `healthy after 20s: api=200 web=200 edge-hub=200`, mesin
kirim-wa 200 setelah 38 detik. Tidak ada rollback.

HCIS: `current -> releases/hcis-94067f7d-20261224`,
`running_release=hcis-94067f7d-20261224 after ~24s`, **11 pemeriksaan verify PASS** (termasuk
`public /api/health`, `public /login`, aset yang tidak ada menjawab 404). Tidak ada rollback.

## 5. Bukti dari server, bukan dari repository

Diukur baca-saja sesudah rilis:

- `readlink /srv/sq-hub/current` → `releases/hub-91787ce7-20261224`;
  `readlink /srv/hcis/current` → `releases/hcis-94067f7d-20261224`.
- Proses web SQ Hub berjalan dari `web-releases/hub-web-91787ce7-20261224/dist` — **dilayani**,
  bukan sekadar terpasang.
- `store.js` rilis SQ Hub yang berjalan memuat `paired_link_used`; `service.js`-nya memuat
  `ACTIVATION_DONE_VIA_WHATSAPP`.
- `activation-link.js` rilis HCIS yang berjalan memuat kalimat baru "pakai salah satu saja".
- Database `sqcore_hub`: indeks lama `staff_activation_links_live_idx` **sudah tidak ada**, indeks
  baru `staff_activation_links_live_channel_idx` **ada**, dan
  `staff_activation_links_channel_check` kini berbunyi
  `CHECK ((channel = ANY (ARRAY['whatsapp'::text, 'email'::text])))`.

## 6. Yang **tidak** berubah

Tidak ada akun yang diaktifkan, tidak ada undangan atau pesan WhatsApp yang dikirim ke pegawai,
dan tidak ada pilot yang dinyalakan. Rilis ini hanya mengubah **bagaimana** aktivasi dikirim bila
nanti dikirim; pengirimannya tetap satu per satu dari panel admin oleh owner sendiri.

## 7. Jalur rollback

SQ Hub: kembalikan `sq-core-launch.sh.pre-hub-91787ce7-20261224` dan
`sq-core-worker.sh.pre-hub-91787ce7-20261224`, arahkan `current` ke rilis sebelumnya
(`hub-59b27590-20261224`), mulai ulang worker dengan KILL; dump
`/srv/sq-hub/backups/pre-hub-91787ce7-20261224.dump` untuk hal yang lebih buruk.

Rollback **migrasi** `0047` menuntut baris `channel='email'` dicabut lebih dulu: constraint lama
hanya menerima `'whatsapp'`, dan production sudah memiliki baris surel sebelum rilis ini. Perintah
pemulihannya ada di kepala berkas migrasinya. Disebut di sini supaya tidak ditemukan saat sedang
terburu-buru.

HCIS: fase `rollback` pada `scripts/mi8/release-mi8.sh`; tidak ada migrasi yang perlu dibalik.
