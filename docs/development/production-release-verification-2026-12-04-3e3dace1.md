# Verifikasi rilis production — `hcis-3e3dace1-20261203`

**Spec ID:** OPS-MI8-REL-001 (catatan pelaksanaan)
**Tanggal:** 2026-12-04
**Operator:** agen, atas permintaan owner (keputusan owner 2026-10-27, dan perintah owner 2026-12-03/04 untuk menuntaskan ATT-006-UX3 sampai production)
**Hasil:** **berhasil**; verify lulus pada percobaan pertama, tanpa rollback. Temuan dua worker yang terbuka sejak rilis sebelumnya **ditutup** pada 2026-12-04 06:48 WIB (lihat §Temuan).

| | |
|---|---|
| SHA | `3e3dace15df5c360e8ac58d968e79a79d002c574` (merge PR #440, ATT-006-UX3; head `877c0a85`) |
| Rilis sebelumnya / sasaran rollback | `hcis-4889dd05-20261203` |
| Build | run 47225180850, bundle `hcis-3e3dace1-20261203.tar.gz`, sha256 `5c77f6148b4d2dbe19ab1ea32f458c9ba447a8a1631af48ddca2732a905792a7`, 158 migrasi |
| Terpasang di | `/srv/hcis/releases/hcis-3e3dace1-20261203` |
| Migrasi diterapkan | **tidak ada** — `preflight`: "pending migrations: none", `migrate` no-op |
| Backup pra-rilis | `/srv/hcis/backups/pre-release/hcis-3e3dace1-20261203-20261203T231630Z.dump` (47.613.252 byte, sha256 `a79f4e7e519e38c2…`, `pg_restore --list` terbaca) |
| Cutover | 4 Des 2026 **06:17 WIB** (3 Des 23:17 UTC), di luar jam backup 19 UTC |
| Launcher / worker | `5b0e46c7b1b12f03` → `df3724c647cbc555`; `f40474cd8c471e98` → `5158990b3777a5e6` |
| Worker pid | 23457 → 8485 (pid file) |
| Sehat kembali | ~16 detik |
| Lock | diambil dan dilepas; `release_lock=released` |

## Isi rilis

ATT-006-UX3 (`docs/domain/attendance-engine-mobile.md`) — konsolidasi UX kehadiran, tanpa migrasi,
tanpa perubahan izin/audit, tanpa perubahan kontrak API, tanpa sentuhan `apps/api`:

1. **Satu aturan klarifikasi.** `apps/web/src/lib/attendanceClarification.ts` menjadi satu-satunya
   sumber: jendela 7 hari yang sama dengan server (`CLARIFICATION_DATE_OUT_OF_RANGE`), tanpa
   penyempitan status. `workforceAttendance.ts` me-re-export fungsi itu, bukan menyalinnya.
   Formulirnya hanya hidup di `/app/attendance`; `/app/attendance/clock` mengalihkan
   `?klarifikasi=…` dan `#clarification` ke sana.
2. **Satu ringkasan hari ini.** Di `/app/attendance/clock` kartu ringkasan penuh diganti satu baris
   (status · jadwal · aktual · telat) dengan rincian di `<details>`; saat alur presensi berjalan,
   hanya `ClockFlow` yang tampil.
3. **Satu kartu katalog.** Tiga entri (kehadiran, jadwal kerja, keterlambatan) menjadi
   **Kehadiran Saya**; kunci lama `work-schedule` dan `lateness` tetap terpetakan lewat
   `employeeServiceAliases`.
4. **Satu baris navigasi.** Baris "Tukar Shift" dibuang dari sidebar (tetap ada di katalog dan di
   `/app/attendance`); keadaan aktif dihitung `attendanceNavState()` yang dapat diuji langsung.
5. **Label yang membedakan.** "Tukar Shift dengan Rekan", "Tugas Luar, WFH & Ubah Jadwal",
   "Lembur Saya"/"Lembur saya"; `/app/attendance/team-overtime` tetap terpisah dan khusus atasan.

Berkas: `AppShell.tsx`, `attendanceClarification.ts` (baru), `workforceAttendance.ts`,
`employeeServices.ts`, `EmployeeAttendancePage.tsx`, `EmployeeMobileAttendancePage.tsx`,
`EmployeeShiftSwapPage.tsx`, `EmployeeWorkArrangementsPage.tsx`, dua berkas test, dan dokumentasi.

## Prasyarat yang diperiksa sebelum apply

- PR #440: CI run 47224326345 ("Pull Request Validation") **success** pada head `877c0a85`.
- Review independen satu putaran (agen reviewer terpisah). Tiga temuan dikonfirmasi dan diperbaiki
  di `877c0a85`: (a) `startsWith("/app/attendance")` ikut mencocokkan `/app/attendance-resolution`
  sehingga dua baris nav tampak aktif — diperbaiki dengan batas `/` dan normalisasi garis miring
  akhir; (b) vitest berjalan di environment node tanpa jsdom sehingga cabang berbasis `window`
  tidak pernah teruji — logikanya diekstrak menjadi `attendanceNavState()` dan diuji langsung;
  (c) `?klarifikasi=2026-11-31` lolos regex dan perbandingan leksikal — ditambah pemeriksaan tanggal
  kalender nyata.
- Tidak ada lock rilis; biometric OFF; database `sqcore_hcis`.
- 23:15 UTC — di luar jam backup 19 UTC.

## Dry-run

`preflight` lalu `all` tanpa `--apply`, semua fase lolos:

```
target is current origin/main
bundle ok: hcis-3e3dace1-20261203 sha256=5c77f614… migrations=158
release_lock=free  current_release=hcis-4889dd05-20261203  biometric_collection=OFF
pending migrations: none
preflight OK
```

## Gerbang kandidat

API `:3391` dan web `:3291`: `/health`, `/ready`, `/`, `/login`, aset entry `immutable`, aset hilang
404 — `candidate_gate=PASS` (7/7).

## Verifikasi setelah cutover

```
PASS api release      PASS web release
PASS api /health      PASS api /ready          PASS web / no-store
PASS current symlink  PASS worker alive
PASS public /api/health   PASS public /login   PASS public /assets/does-not-exist.js
```

Dibuktikan terpisah (read-only):

- proses berjalan dari rilis baru menurut `cwd`-nya, bukan menurut repository atau workflow:
  API pid 9043 `cwd` `/srv/hcis/releases/hcis-3e3dace1-20261203/apps/api`, web pid 9322
  `cwd` `/srv/hcis/releases/hcis-3e3dace1-20261203/apps/web/dist`; `current` →
  `releases/hcis-3e3dace1-20261203`;
- aset entry yang disajikan publik `assets/index-vZ7S8iN4.js` identik dengan aset di rilis dan
  memuat teks baru: `Kehadiran Saya`, `Tukar Shift dengan Rekan`, `Tugas Luar, WFH & Ubah Jadwal`,
  `Lembur saya`, `Ajukan untuk hari ini`, `di luar jendela klarifikasi`, `hari-ini`;
  teks lama `Riwayat dan pengajuan kehadiran` sudah tidak ada. ("Jadwal & Shift" yang tersisa
  berasal dari `adminServices.ts`, katalog admin yang memang tidak disentuh.)
- **123 pemeriksaan browser terhadap `https://hcis.sabilulquran.or.id`: 123 lulus, 0 gagal**
  (320/390/1440), termasuk 9 deep link: `?klarifikasi=<tanggal>`, `?klarifikasi=hari-ini`,
  `#clarification` di `/app/attendance/clock` (keduanya mengalih ke `/app/attendance`),
  `?transaksi=`, `?overtime=`, `?arrangement=`, `?langkah=`, `#jadwal`, `#pengajuan`;
- `api.log` sesudah cutover: 0 entri level error.

Pengamatan 11 menit sesudah cutover: API lokal `:3301/health` 200, web lokal `:3201/` 200, publik
`/healthz` 200, satu proses API dari rilis baru, tidak ada baris `launch service=hcis` baru di
`sq-core-worker.log` — tidak ada peluncuran ulang.

## Temuan

**Dua worker — ditutup.** Catatan rilis `4889dd05` meninggalkan temuan terbuka: dua proses
`sq-core-worker.sh` sesudah cutover (pid 23457 dari `release-mi8.sh` dan pid 23426 dari
`start-services.sh` Magisk). Rilis ini menghentikan pid 23457 dan menyalakan pid 8485, sehingga
pid 23426 tersisa sebagai **yatim**: ia masih memegang inode skrip yang sudah terhapus, yang
`service_pid()`-nya mencocokkan jalur rilis **lama** `hcis-4889dd05-20261203`. Selama HCIS sehat
hal itu tidak terasa, karena `ensure()` memakai probe HTTP (`:3301/health`), bukan pola jalur;
tetapi bila HCIS pernah turun, kedua worker akan meluncurkan ulang secara bersamaan.

Diperiksa sebelum dibersihkan: layanan ber-`ppid` 1 (bukan anak worker), pid file menunjuk 8485,
dan worker memerangkap TERM/INT sehingga kematiannya tidak menjatuhkan grup prosesnya.
`kill -KILL 23426` dijalankan **2026-12-04 06:48 WIB**. Sesudahnya: satu worker (8485),
`sq-core-worker.pid` = 8485, `:3301/health` 200, `:3201/` 200, publik `/healthz` 200, dan tidak ada
peluncuran ulang di log. Temuan ditutup.

Perbaikan permanen yang disarankan (belum dikerjakan): `restart_worker` menulis pid file sebelum
worker lama dimatikan, atau `start-services.sh` memeriksa proses `sq-core-worker.sh` yang hidup,
bukan hanya pid file. Tanpa itu, kondisi yang sama dapat terulang pada rilis berikutnya.

## Yang belum dibuktikan di production

- Layar ber-login tidak dibuka dengan akun nyata di production: rute ber-login lewat SSO dan agen
  tidak mengisi kredensial; tidak ada akun uji sintetis di production. **Tidak ada presensi,
  klarifikasi, atau data pegawai yang dikirim atau diubah di production.** Perilaku layar dibuktikan
  di lingkungan uji dengan data sintetis: 111 pemeriksaan browser (320/390/1440, 16 layar, seluruh
  deep link; setiap permintaan non-GET diblokir 403 oleh harness), ditambah 123 pemeriksaan terhadap
  production yang hanya menyentuh rute publik dan isi aset.
- Dampak konsolidasi pada antrean HC belum terlihat: karena aturan status dibuang, antrean
  klarifikasi kini dapat menerima pengajuan untuk hari libur dan hari berstatus "Hadir" — sama
  dengan yang selalu diterima server, tetapi sebelumnya disembunyikan oleh UI.
