# Verifikasi rilis production — `hcis-4889dd05-20261203`

**Spec ID:** OPS-MI8-REL-001 (catatan pelaksanaan)
**Tanggal:** 2026-12-03
**Operator:** agen, atas permintaan owner (keputusan owner 2026-10-27, dan perintah owner 2026-12-03 untuk menuntaskan ATT-006-UX2 sampai production)
**Hasil:** **berhasil**; verify lulus pada percobaan pertama, tanpa rollback. Satu temuan operasional terbuka: **dua proses `sq-core-worker.sh`** sesudah cutover (lihat §Temuan).

| | |
|---|---|
| SHA | `4889dd05ad80590e216966462eb04417be757c04` (merge PR #435, ATT-006-UX2) |
| Rilis sebelumnya / sasaran rollback | `hcis-13a62ab3-20261201` |
| Build | run 47110638446, bundle `hcis-4889dd05-20261203.tar.gz`, sha256 `3068c40bd89fab4bbbcdecbdbc52d8884e8f3eccd0423a7fc38dbb1b53812e2d`, 158 migrasi |
| Terpasang di | `/srv/hcis/releases/hcis-4889dd05-20261203` |
| Migrasi diterapkan | **tidak ada** — `preflight`: "pending migrations: none", `migrate` no-op |
| Backup pra-rilis | `/srv/hcis/backups/pre-release/hcis-4889dd05-20261203-20261203T130051Z.dump` (47 MB, sha256 `28b34f84c715ad9c…`, `pg_restore --list` terbaca) |
| Cutover | 3 Des 2026 **20:01 WIB** (13:01 UTC), di luar jam backup 19 UTC |
| Launcher / worker | `2311684f7a63b4ac` → `5b0e46c7b1b12f03`; `2e875ef80af286d8` → `f40474cd8c471e98` |
| Worker pid | 23192 → 23457 (pid file); lihat §Temuan |
| Sehat kembali | ~28 detik |
| Lock | diambil dan dilepas; `release_lock=released` |

## Isi rilis

ATT-006-UX2 (`docs/domain/attendance-engine-mobile.md`): tombol Clock in/Clock out di Beranda
menurut status hari ini, membuka pop-up berisi alur presensi yang sama dengan
`/app/attendance/clock`; foto persegi 720×720 yang bisa digeser/diperbesar, dikompresi di perangkat,
dan pratinjau final = Blob yang diunggah; server memeriksa tipe/ukuran/dimensi foto sebelum
menyentuh database (`apps/api/src/modules/attendance/mobile-photo.ts`). Tidak ada migrasi, perubahan
izin, audit, atau data pegawai.

## Prasyarat yang diperiksa sebelum apply

- PR #435: CI run 47109626350 hijau pada head `5e3889e8`; pohon merge commit identik dengan head itu.
- Review independen dua putaran (agen reviewer terpisah), semua temuan diperbaiki.
- Tidak ada lock rilis; ruang `/data` 16,5 GB bebas; biometric OFF; database `sqcore_hcis`.
- 13:00 UTC — di luar jam backup 19 UTC.

## Dry-run

`preflight` lalu `all` tanpa `--apply`, semua fase lolos:

```
target is current origin/main
bundle ok: hcis-4889dd05-20261203 sha256=3068c40b… migrations=158
release_lock=free  current_release=hcis-13a62ab3-20261201  biometric_collection=OFF
pending migrations: none
preflight OK
```

## Gerbang kandidat

API `:3391` dan web `:3291`: `/health`, `/ready`, `/`, `/login`, aset entry `immutable`, aset hilang
404 — `candidate_gate=PASS`.

## Verifikasi setelah cutover

```
PASS api release      PASS web release
PASS api /health      PASS api /ready          PASS web / no-store
PASS current symlink  PASS worker alive
PASS public /api/health   PASS public /login   PASS public /assets/does-not-exist.js
```

Dibuktikan terpisah (read-only):

- proses API berjalan dari `cwd` `/srv/hcis/releases/hcis-4889dd05-20261203/apps/api` (satu proses);
- `https://hcis.sabilulquran.or.id` — `/api/health` `{"status":"ok"}`; `/login`, `/app`,
  `/app/attendance/clock` 200 `text/html`; `/assets/does-not-exist.js` 404;
- aset entry yang disajikan publik `assets/index-DxW-E9EA.js` identik byte-per-byte dengan aset di
  bundel (sha256 `dd557e50cea25df0…`) dan memuat `Ambil foto untuk`, `Atur posisi foto`,
  `Selesaikan pengiriman yang tertunda`, `Presensi sedang dikirim`, `Clock out (belum ada clock in)`;
- `dist/modules/attendance/mobile-photo.js` ada di rilis dan dipanggil `workforce-routes.js`;
- `api.log` sesudah cutover: 0 entri level error (50).

Pengamatan 10 menit (13:04–13:14 UTC, 10 sampel tiap ±1 menit): API lokal `{"status":"ok"}`, web
lokal 200, publik `/api/health` ok, satu proses API dari rilis baru, dan jumlah baris
`launch service=hcis` di `sq-core-worker.log` tetap 435 — tidak ada peluncuran ulang. Jumlah proses
`sq-core-worker.sh` tetap dua (lihat §Temuan).

## Temuan

**Dua worker sesudah cutover.** `release-mi8.sh` menghentikan worker lama (KILL) dan menyalakan
worker baru dengan `setsid` (pid 23457, tercatat di `sq-core-worker.pid`). Pada detik yang sama
`start-services.sh` (dijalankan berkala dari Magisk, grup proses `magiskd` 689) melihat pid file
belum menunjuk worker hidup dan menyalakan worker kedua (pid 23426). Akibatnya dua worker mengawasi
layanan yang sama: baris log tampil ganda, dan bila layanan turun keduanya bisa meluncurkan ulang.
Layanan sendiri tidak ganda (satu proses API HCIS).

Pembersihan (KILL pid 23426, yang tidak ada di pid file) **belum dilakukan**: izin untuk
mematikan proses production ditolak bagi agen pada sesi ini. Butuh keputusan owner/operator.
Perbaikan permanen yang disarankan: `restart_worker` menulis pid file sebelum worker lama dimatikan,
atau `start-services.sh` memeriksa proses `sq-core-worker.sh` yang hidup, bukan hanya pid file.

## Yang belum dibuktikan di production

- Pop-up Beranda dan alur kamera belum dibuka di domain production: rute ber-login lewat SSO dan
  agen tidak mengisi kredensial; tidak ada akun uji sintetis di production. Tidak ada presensi yang
  dikirim ke production. Pembuktian perilaku dilakukan di lingkungan uji dengan data sintetis
  (61 pemeriksaan browser di 320/390/1440, PR #435).
- Ukuran foto nyata dari kamera HP belum diukur; uji sintetis memberi 720×720 ±104 KB.
