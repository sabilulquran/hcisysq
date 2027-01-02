# Verifikasi rilis production 2027-01-02 — `hcis-0376ddcd-20270102`

Spesifikasi: **OPS-SRV-REL-001** (`docs/development/server-hcis-release.md`).

Rilis HCIS pertama sejak production pindah ke VPS `sqsuite` di PC server (2 Januari 2027), dan
rilis pertama yang dijalankan dengan `scripts/server/release-server.sh`. Isinya tidak mengubah
perilaku aplikasi: commit sejak rilis sebelumnya hanya dokumen, skrip build, dan alat rilis itu
sendiri. Tujuannya membuktikan jalur rilis baru di production.

## 1. Apa yang dirilis

| | HCIS |
| --- | --- |
| Rilis | `hcis-0376ddcd-20270102` |
| Rilis sebelumnya | `hcis-5812c648-20270102` (commit `5812c648`, dipasang saat pemindahan dari Mi8VPS) |
| Commit | `0376ddcdd74329ed2a533f0d578f784c024a5a8e` (PR #533; juga membawa #531 dan #532) |
| Cara dibangun | workflow `Build HCIS Release Bundle`, `platform=linux/amd64`, run `53286112476`, artefak `hcis-server-0376ddcd` |
| sha256 bundel | `0e335b28b6db0064efdc94437f0bc47ed511fbd52a347a55dbb077ee904a8eef` |
| Migrasi | 178, **tidak ada yang tertunda** |
| Cutover | 2027-01-02 17:44 WIB (10:44:51 UTC) |

Jauh dari jam 19 UTC (jam backup). `release_lock=free` sebelum mulai, `release_lock=released`
sesudahnya. Seluruh `all --apply` berjalan 53 detik (10:44:17–10:45:10 UTC).

## 2. Gate dan dry-run, sebelum apa pun berubah

Dry-run penuh lebih dulu (`exit=0`): `preflight OK`, target sama dengan `origin/main`, checksum
bundel cocok, direktori rilis target belum ada, 44 675 MiB bebas di `/srv/hcis`,
`/var/lib/sq-suite` dan direktori data PostgreSQL, port kandidat bebas, `biometric_collection=OFF`,
`database=sqcore_hcis`, tidak ada migrasi tertunda, gate TRIP-002 lolos (uang saku dinas OFF).

`candidate_gate=PASS`: API kandidat (`127.0.0.1:3391`) dan web kandidat (`127.0.0.1:3291`)
dijalankan dari rilis baru sebagai unit systemd sementara, 7 pemeriksaan lulus, lalu dihentikan
sebelum cutover.

## 3. Backup sebelum rilis

`/srv/hcis/backups/pre-release/hcis-0376ddcd-20270102-20270102T104429Z.dump`, 64 409 126 bita,
mode `0600`, sha256 `4c7af8bfe7ddca62f55ac96cf7819d4a3f5ccfbf74976ddf0a417db1c1a2a3ff`.

Karena tidak ada migrasi tertunda, `migrate-dryrun` dan `migrate` tidak melakukan apa-apa. Jalur
migrasi alat ini (backup → latihan di salinan → migrasi) dibuktikan di VPS `staging`, bukan di
rilis ini: lihat `server-hcis-release.md` §9.

## 4. Sesudah cutover

`previous_release=hcis-5812c648-20270102`, `current -> releases/hcis-0376ddcd-20270102`,
`running_release=hcis-0376ddcd-20270102 after ~2s`. Log cutover di server:
`/var/lib/sq-suite/hcis-release/hcis-0376ddcd-20270102.do_cutover.20270102T104451Z.log`.

**12 pemeriksaan verify PASS**: rilis API dan web (dari `cwd` proses utamanya), `/health`,
`/ready`, header `no-store`, symlink, kedua unit aktif dan tidak restart, lalu dari luar
`public /api/health`, `public /login`, dan aset yang tidak ada menjawab 404. Tidak ada rollback.

## 5. Bukti dari server, sesudah rilis

Diambil 10:46 UTC, tanpa masuk sebagai pengguna mana pun:

| Pemeriksaan | Jawaban |
| --- | --- |
| `sudo sq-suite-cek` | 17 layanan `active health=200`, tidak ada yang lain |
| `NRestarts` `sq-hcis` / `sq-hcis-web` | 0 / 0 sejak 10:44:51 UTC |
| Baris log `sq-hcis` tingkat error/fatal sejak cutover | 0 |
| `GET https://hcis.sabilulquran.or.id/api/health` | `200` `{"status":"ok"}` |
| `GET https://hcis.sabilulquran.or.id/login` | `200` |
| `GET https://hcis.sabilulquran.or.id/api/auth/me` tanpa sesi | `401` |

## 6. Yang belum diperiksa

- Login dengan kata sandi dan refresh deep-link di browser: hanya bisa dilakukan owner.
- Pengamatan 10 menit sesudah rilis dilakukan sekali (butir 5), bukan terus-menerus.

## 7. Jalur kembali

`scripts/server/release-server.sh rollback --bundle hcis-0376ddcd-20270102.tar.gz --sha 0376ddcd… --apply --confirm RELEASE_0376ddcd`
mengembalikan ke `hcis-5812c648-20270102`, yang tetap ada di server. Tidak ada perubahan skema,
jadi rilis lama berjalan di database yang sama tanpa syarat.
