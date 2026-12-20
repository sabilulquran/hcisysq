# Catatan verifikasi rilis production — 20 Desember 2026 (rilis kedua)

HCIS `hcis-b7564aa2-20261220`. Rilis HCIS saja; SQ Hub tidak disentuh dan tetap
`hub-37b8f395-20261219`.

## Isinya

**UI-TOAST-001 — sapuan pemberitahuan halaman admin.**

Lanjutan langsung dari rilis pagi ini (`hcis-1b6c90de-20261220`), yang memperbaiki satu halaman.
Cacatnya ada di banyak halaman: pemberitahuan hasil tindakan ditaruh sebagai spanduk di puncak
halaman, sementara tombolnya berdiri jauh di bawah dalam daftar yang panjang. Pemakai tidak
melihat apa pun terjadi, menyimpulkan tombolnya rusak, dan menekannya lagi.

| Repo | PR | Commit merge |
|---|---|---|
| HCIS | [#500](https://github.com/sabilulquran/hcisysq/pull/500) | `b7564aa24696f45ad2403d4697f4ebaf1605f71a` |

Yang berubah:

1. **18 halaman admin** pindah ke pola UI-TOAST-001. Sepasang `useState` untuk `notice`/`error`
   diganti kait `useKabar()`, dua baris spanduk diganti satu `<Toast>`. Nama `setNotice` dan
   `setError` dipertahankan, jadi tidak satu pun penangan tindakan ikut berubah. Halaman yang
   disapu: Akun & Akses, Detail Pegawai, Struktur Organisasi, Klasifikasi Jabatan, Pengumuman,
   Slip Gaji, Perbaikan Absen, Lembur, Jadwal per tanggal, Manajemen ADMS, dan tujuh halaman tab
   mesin fingerprint.
2. **Kotak tautan aktivasi di Detail Pegawai** kini menggulirkan dirinya ke dalam pandangan dan
   mengambil fokus. Tombolnya berdiri di baris 715 halaman itu, kotak hasilnya dirender di baris
   388: cacat AUTH-003-WA yang sama, di halaman kedua, ditemukan pada putaran review.
3. **`apps/web/src/pages/kabar-admin.test.ts`** menjaga dua arah: 18 halaman yang sudah pindah
   diperiksa satu per satu, dan 24 halaman yang sengaja ditinggalkan tercatat beserta alasannya.
   Halaman admin baru yang memakai spanduk puncak halaman membuat uji itu merah.

## Migrasi

**Nol migrasi.** Preflight: `pending migrations: none`. Perubahannya seluruhnya di `apps/web`;
tidak ada rute, izin, kontrak API, audit, payroll, atau skema yang bergerak.

## Gerbang dan verifikasi

Dry-run preflight lebih dulu: `release_lock=free`, `current_release=hcis-1b6c90de-20261220`,
`free_data_mb=7924`, `biometric_collection=OFF`, `pending migrations: none`, `preflight OK`.

Gerbang kandidat (API :3391, web :3291, lalu keduanya dihentikan) **lulus 7/7**: `api /health`,
`api /ready`, `web / status`, `web / no-store`, `web /login`, `web entry asset immutable`,
`web missing asset 404`.

Sesudah peralihan, seluruh pemeriksaan verify **PASS 11/11**: `api release`, `web release`,
`api /health`, `api /ready`, `web / no-store`, `current symlink`, `worker alive`,
`exactly one worker`, `public /api/health`, `public /login`,
`public /assets/does-not-exist.js`. Rilis berjalan sebagai `hcis-b7564aa2-20261220` setelah ~18
detik; worker pid 22523; kunci rilis dilepas.

Waktu cutover 20 Desember 2026 pukul 12:35 WIB (05:35 UTC) — jauh dari jam 19 UTC.

**Bukti perbaikannya benar-benar disajikan**, bukan sekadar terpasang: `current` menunjuk
`/srv/hcis/releases/hcis-b7564aa2-20261220`, proses `hcis-web` berjalan dari direktori itu, berkas
masuk web berganti dari `assets/index-ByQp1PfX.js` (rilis sebelumnya) menjadi
`assets/index-BCQ4qIj6.js`, dan berkas yang diambil lewat jalur publik berukuran sidik jari sama
(`sha256` diawali `e816c5f10e649e84`) dengan berkas di dalam rilis yang berjalan serta memuat label
tombol toast. `api/health` dan `/login` publik keduanya 200.

## Gate kualitas sebelum merge

| Gate | Hasil |
|---|---|
| `npm --prefix apps/web run typecheck` | 0 error |
| `npm --prefix apps/web run lint` | 0 error, 84 warning (dasar `main` 83) |
| `npx vitest run` (apps/web) | 1023 lulus / 130 berkas, 24 uji baru |
| `npm --prefix apps/web run build` | lulus |
| CI `Typecheck, lint, test, build, migrate` | pass 6m32s |

Tambahan satu warning adalah peringatan dependency `'load'` yang jenisnya sudah ada enam di repo;
ia muncul di `AdminAnnouncementsPage` karena `setError` bukan lagi setter `useState`.

Dua uji inti diperiksa dengan **mencabut perbaikannya**: `toastSesudahDikosongkan` dipaksa selalu
`null` menjatuhkan dua uji pengosongan saluran, dan `<Toast>` di `AdminEmployeeDetailPage` diganti
spanduk lama menjatuhkan uji penjaga sapuan. Keduanya hijau lagi sesudah dipulihkan.

Satu putaran review independen dijalankan karena menyentuh alur aktivasi akun (AGENTS §8): tiga
temuan, semuanya diperbaiki sebelum merge, tercatat pada
[komentar PR #500](https://github.com/sabilulquran/hcisysq/pull/500#issuecomment-7881048612).
Yang penting di antaranya: dengan satu saluran toast, 23 penangan yang menulis
`setNotice("Tersimpan."); setError(null);` akan menghapus kabar berhasil sebelum sempat terbaca.

## Yang tidak berubah

Tidak satu pun tautan atau undangan dikirim. Tidak ada akun yang diaktifkan. Tidak ada pilot yang
dinyalakan. Perilaku server tidak disentuh. `AKUN_MAIL_MODE` di SQ Hub tetap `keycloak`.

## Yang masih terbuka

19 halaman admin belum disapu, dan spanduk pada layar pegawai belum disentuh sama sekali.
Semuanya tercatat di `kabar-admin.test.ts`, jadi tidak ada yang hilang dari catatan; aturannya
tetap diperbaiki saat disentuh. `AdminAdmsDeviceUsersPage` perlu penanganan tersendiri karena satu
state `error` di sana dipakai juga sebagai pesan validasi di dalam dialog.
