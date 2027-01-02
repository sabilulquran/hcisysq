# Verifikasi rilis production 2027-01-02 — `hcis-764af4be-20270102`

Spesifikasi: **OPS-SRV-REL-001** (`docs/development/server-hcis-release.md`).

Rilis kedua dengan `scripts/server/release-server.sh`. Dijalankan untuk membawa ASSET-001 §7.1
(tautan "Buka Aset SQ" disembunyikan, keputusan owner 2027-01-02) ke production. Karena rilis
selalu mengambil `origin/main`, perubahan lain yang sudah di-merge ikut terbawa.

## 1. Apa yang dirilis

| | HCIS |
| --- | --- |
| Rilis | `hcis-764af4be-20270102` |
| Rilis sebelumnya | `hcis-0376ddcd-20270102` |
| Commit | `764af4be861a8c279660b8bf0aaf8ff239bbc481` |
| Cara dibangun | workflow `Build HCIS Release Bundle`, `platform=linux/amd64`, run `53314533917`, artefak `hcis-server-764af4be` |
| sha256 bundel | `a75c91bfb32d65f6f255fe14c82e709916472dfe84ddf45d6a59ef0d7464084f` |
| Migrasi | 178, **tidak ada yang tertunda** |
| Cutover | 2027-01-02 22:06:58 WIB (15:06:58 UTC) |

Isi sejak rilis sebelumnya:

| PR | Isi |
| --- | --- |
| #534, #535 | Dokumen saja |
| #536 | ATT-011: klarifikasi hanya untuk hari kerja berjadwal |
| #537 | CAL-001: Kalender & Rapat dikeluarkan dari HCIS |
| #538 | DOC-003: Nomor Surat dikeluarkan dari HCIS |
| #539 | EMP-014: Tugas Checklist dikeluarkan dari HCIS |
| #540 | ASSET-001 §7.1: saklar `ASET_SQ_SELF_SERVICE_LINK_ENABLED` (bawaan `0`) |

Catatan ini hanya memverifikasi #540 secara khusus (butir 5). #536–#539 ikut terpasang dan lolos
gate rilis yang sama; pemeriksaan perilaku masing-masing adalah urusan catatan PR-nya sendiri.

Jauh dari jam 19 UTC. `release_lock=free` sebelum mulai, `release_lock=released` sesudahnya.
Seluruh `all --apply` berjalan 61 detik (15:06:18–15:07:19 UTC).

## 2. Gate dan dry-run, sebelum apa pun berubah

Dry-run penuh lebih dulu (`exit=0`, 15:05 UTC): `preflight OK`, target sama dengan `origin/main`,
checksum bundel cocok, direktori rilis target belum ada, 44 444 MiB bebas, `biometric_collection=OFF`,
`database=sqcore_hcis`, tidak ada migrasi tertunda, gate TRIP-002 lolos (uang saku dinas OFF).

`candidate_gate=PASS`: 7 pemeriksaan lulus pada API dan web kandidat (`:3391`, `:3291`), lalu
keduanya dihentikan sebelum cutover.

## 3. Backup sebelum rilis

`/srv/hcis/backups/pre-release/hcis-764af4be-20270102-20270102T150633Z.dump`, 64 466 052 bita,
mode `0600`, sha256 `f51f289a9418554f594f1887d6af1840be0f83dd91768b8964d432e6b8b805f0`.

Tidak ada migrasi tertunda, jadi `migrate-dryrun` dan `migrate` tidak melakukan apa-apa.
`final.env` tidak diubah.

## 4. Sesudah cutover

`previous_release=hcis-0376ddcd-20270102`, `current -> releases/hcis-764af4be-20270102`,
`running_release=hcis-764af4be-20270102 after ~2s`. Log cutover di server:
`/var/lib/sq-suite/hcis-release/hcis-764af4be-20270102.do_cutover.20270102T150658Z.log`.

**12 pemeriksaan verify PASS.** Tidak ada rollback.

## 5. Bukti dari server, sesudah rilis

Diambil 15:07–15:08 UTC, tanpa masuk sebagai pengguna mana pun:

| Pemeriksaan | Jawaban |
| --- | --- |
| `sudo sq-suite-cek` | 17 layanan `active health=200`, tidak ada yang lain |
| `NRestarts` `sq-hcis` / `sq-hcis-web` | 0 / 0 sejak 15:06:58 UTC |
| Baris log `sq-hcis` tingkat error/fatal sejak cutover | 0 |
| `GET https://hcis.sabilulquran.or.id/api/health` | `200` |
| `GET https://hcis.sabilulquran.or.id/login` | `200` |
| `GET https://hcis.sabilulquran.or.id/api/auth/me` tanpa sesi | `401` |

ASSET-001 §7.1, dijalankan dengan kode rilis yang berjalan dan konfigurasi production (cara yang
sama dengan `docs/domain/employee-assets.md` §8.1):

| Pemeriksaan | Jawaban |
| --- | --- |
| `ASET_SQ_SELF_SERVICE_LINK_ENABLED` menurut konfigurasi yang dimuat | `0` (kunci tidak ada di `final.env`, jadi bawaan) |
| Gerbang layanan `assets` | tidak dilaporkan terkunci |
| Jawaban rute aset (pembacaan mesin + saklar tautan) | `AVAILABLE`, `CLEAR`, hitungan 0, **`selfServiceUrl: null`** |
| `GET /assets/me`, `GET /me/services` tanpa sesi | `401` |
| `GET https://aset.sabilulquran.or.id/my-assets` | `403` (tetap terkunci di tepi; tidak disentuh) |

## 6. Yang belum diperiksa

- Layar Asset Saya dan dialog Pemberhentian di browser dengan sesi pengguna: hanya bisa dilakukan
  owner atau pegawai. Yang terbukti adalah jawaban API (`selfServiceUrl: null`) dan test komponen
  web yang menunjukkan tidak ada tautan saat nilainya `null`.
- Perilaku #536–#539 di production.
- Pengamatan sesudah rilis dilakukan sekali (butir 5), bukan terus-menerus.

## 7. Jalur kembali

`scripts/server/release-server.sh rollback --bundle hcis-764af4be-20270102.tar.gz --sha 764af4be… --apply --confirm RELEASE_764af4be`
mengembalikan ke `hcis-0376ddcd-20270102`, yang tetap ada di server. Tidak ada perubahan skema,
jadi rilis lama berjalan di database yang sama tanpa syarat.
