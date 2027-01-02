# Verifikasi rilis production 2027-01-03 — `hcis-10f4083d-20270102`

Spesifikasi: **OPS-SRV-REL-001** (`docs/development/server-hcis-release.md`).

Rilis ketiga dengan `scripts/server/release-server.sh`. Dijalankan untuk membawa REWARD-001 R-20
(menu Penghargaan disembunyikan dari pegawai sampai papan skor tilawah siap, keputusan owner
2027-01-02; `docs/domain/rewards.md` §14) ke production. Nama rilis memakai tanggal UTC
(2 Januari); cutover-nya 3 Januari dini hari WIB.

## 1. Apa yang dirilis

| | HCIS |
| --- | --- |
| Rilis | `hcis-10f4083d-20270102` |
| Rilis sebelumnya | `hcis-764af4be-20270102` |
| Commit | `10f4083d53991543ad4a8cc1354e41692e105fb8` |
| Cara dibangun | workflow `Build HCIS Release Bundle`, `platform=linux/amd64`, run `53336374850`, artefak `hcis-server-10f4083d` |
| sha256 bundel | `bb9598097f3a0242a5921d54643a1c1897457d8e85e4189bd8af04c53f6ec082` |
| Migrasi | 178, **tidak ada yang tertunda** |
| Cutover | 2027-01-03 01:07:52 WIB (2027-01-02 18:07:52 UTC) |

Isi sejak rilis sebelumnya:

| PR | Isi |
| --- | --- |
| #542 | Dokumen saja |
| #541 | REWARD-001 R-20: layanan `rewards` dijawab `HIDDEN` oleh `GET /api/me/services`; web mengikuti; teks kartu Al-Qur'an hanya menyebut mushaf, terjemah, murattal |

Di luar jam backup: preflight alat rilis menolak sejak 18:40 UTC; rilis ini selesai 18:08 UTC.
`release_lock=free` sebelum mulai, `release_lock=released` sesudahnya. Seluruh `all --apply`
berjalan 60 detik (18:07:10–18:08:10 UTC).

## 2. Gate dan dry-run, sebelum apa pun berubah

PR #541: CI `Pull Request Validation` hijau pada commit akhirnya (run `53335611124`: typecheck,
lint, test, build, migrate), dan satu putaran review independen tanpa temuan berat.

Dry-run penuh lebih dulu (`exit=0`, 18:06 UTC): `preflight OK`, target sama dengan `origin/main`,
checksum bundel cocok, direktori rilis target belum ada, 44 277 MiB bebas, `biometric_collection=OFF`,
`database=sqcore_hcis`, tidak ada migrasi tertunda, gate TRIP-002 lolos (uang saku dinas OFF).

`candidate_gate=PASS`: 7 pemeriksaan lulus pada API dan web kandidat (`:3391`, `:3291`), lalu
keduanya dihentikan sebelum cutover.

## 3. Backup sebelum rilis

`/srv/hcis/backups/pre-release/hcis-10f4083d-20270102-20270102T180726Z.dump`, 64 505 005 bita,
mode `0600`, sha256 `27a848601b8249225058e7d683d16bdd1a3fcefcba79fb8e7144c9507681f1f5`.

Tidak ada migrasi tertunda, jadi `migrate-dryrun` dan `migrate` tidak melakukan apa-apa.
`final.env` tidak diubah.

## 4. Sesudah cutover

`previous_release=hcis-764af4be-20270102`, `current -> releases/hcis-10f4083d-20270102`,
`running_release=hcis-10f4083d-20270102 after ~2s`. Log cutover di server:
`/var/lib/sq-suite/hcis-release/hcis-10f4083d-20270102.do_cutover.20270102T180752Z.log`.

**12 pemeriksaan verify PASS.** Tidak ada rollback.

## 5. Bukti dari server, sesudah rilis

Diambil 18:08–18:09 UTC, tanpa masuk sebagai pengguna mana pun:

| Pemeriksaan | Jawaban |
| --- | --- |
| `sudo sq-suite-cek` | 17 layanan `active health=200`, tidak ada yang lain |
| `NRestarts` `sq-hcis` / `sq-hcis-web` | 0 / 0 sejak 18:07:52 UTC |
| `cwd` proses utama kedua unit | `/srv/hcis/releases/hcis-10f4083d-20270102/…` |
| Baris log `sq-hcis` tingkat error/fatal sejak cutover | 0 |
| `GET https://hcis.sabilulquran.or.id/api/health` | `200` |
| `GET https://hcis.sabilulquran.or.id/api/me/services` tanpa sesi | `401` |
| Kunci rilis `/var/lib/sq-suite/sq-core-release.lock` | tidak ada (sudah dilepas) |

REWARD-001 R-20. Syaratnya, dibaca dari production:

| Pemeriksaan | Jawaban |
| --- | --- |
| Kunci `QURAN_*` di `final.env` / di environment proses API yang berjalan | 0 / 0 |
| `reward_awards` / `reward_rounds` / `reward_snapshot_imports` | 0 / 0 / 0 |

Jawaban gerbangnya, dengan menjalankan `employeeServiceStatuses` dari kode rilis yang berjalan
(`/srv/hcis/current/apps/api/dist`), sebagai `sqhcis`, dengan konfigurasi dan basis data
production, baca-saja (cara §4.3 OPS-SRV-REL-001):

| Layanan | Keadaan | Kode |
| --- | --- | --- |
| `trip-advances` | `LOCKED` | `TRIP_PER_DIEM_NOT_ACTIVE` |
| `training` | `LIMITED` | `TRAINING_ONLINE_DISABLED` |
| **`rewards`** | **`HIDDEN`** | **`REWARD_NOT_OPEN_YET`** |

Kalimat untuk pegawai: "Penghargaan belum dibuka. Menu ini muncul setelah papan skor tilawah di
aplikasi Al-Qur'an siap."

Web yang terpasang (`/srv/hcis/current/apps/web/dist/assets`):

| Pemeriksaan | Jawaban |
| --- | --- |
| Berkas yang memuat "Penghargaan belum dibuka" | 1 |
| Berkas yang memuat tanda `awaitsServer` | 1 |
| Berkas yang masih memuat "menandai bacaan" | 0 |
| Berkas yang memuat "mendengarkan murattal" | 1 |

Yang tidak berubah: `GET /me/rewards` dan `GET /admin/rewards/rounds` tanpa sesi menjawab `401`
(rutenya tetap ada); halaman publik verifikasi sertifikat menjawab `200`.

## 6. Yang belum diperiksa

- Layar Semua Layanan dan `/app/rewards` di browser dengan sesi pegawai, dan layar HC
  `/admin/rewards` dengan sesi HC: hanya bisa dilakukan owner atau pegawai. Yang terbukti adalah
  jawaban gerbang server (`HIDDEN`), isi bundel web yang terpasang, dan uji otomatis web yang
  menunjukkan kartu tidak digambar saat jawabannya `HIDDEN`.
- Keadaan muncul kembali di production: belum bisa terjadi, karena sumber papan skor belum ada.
  Terbukti hanya oleh uji otomatis.
- Pengamatan sesudah rilis dilakukan sekali (butir 5), bukan terus-menerus.

## 7. Jalur kembali

`scripts/server/release-server.sh rollback --bundle hcis-10f4083d-20270102.tar.gz --sha 10f4083d… --apply --confirm RELEASE_10f4083d`
mengembalikan ke `hcis-764af4be-20270102`, yang tetap ada di server. Tidak ada perubahan skema,
jadi rilis lama berjalan di database yang sama tanpa syarat.
