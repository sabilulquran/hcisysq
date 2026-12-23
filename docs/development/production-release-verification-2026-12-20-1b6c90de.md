# Catatan verifikasi rilis production — 20 Desember 2026

HCIS `hcis-1b6c90de-20261220`. Rilis HCIS saja; SQ Hub tidak disentuh dan tetap
`hub-37b8f395-20261219`.

## Isinya

**AUTH-003-WA lanjutan / UI-TOAST-001 — umpan balik tombol aktivasi terlihat tanpa menggulir.**

Temuan dari pemakaian nyata hari ini, bukan dari pemeriksaan kode. Tombol "Buat tautan aktivasi
(untuk WhatsApp)" bekerja, tetapi hasilnya diumumkan sebagai spanduk di puncak halaman, sementara
pemakainya sudah menggulir jauh ke bawah di daftar pegawai. Ia tidak melihat apa pun terjadi,
menyimpulkan tombolnya rusak, dan nyaris menekannya berkali-kali. **Tiap tekanan menggugurkan
tautan aktivasi sebelumnya**, jadi akibatnya bukan sekadar rasa bingung: tautan yang sudah
dikirim bisa mati sebelum dipakai.

| Repo | PR | Commit merge |
|---|---|---|
| HCIS | [#498](https://github.com/sabilulquran/hcisysq/pull/498) | `1b6c90decf760e88b03e16304d7bc834968188f4` |

Yang berubah:

1. Seluruh pemberitahuan halaman Akun & Akses kini **toast melayang** di sudut layar (`fixed`,
   `z-70`, di atas bilah navigasi ponsel). Spanduk puncak halaman dihapus seluruhnya — satu pola,
   bukan dua. Standarnya ditulis sebagai UI-TOAST-001 di `docs/design/ui-guidelines.md`.
2. Kabar berhasil memakai `role="status"`, galat memakai `role="alert"`; **galat tidak pernah
   hilang sendiri**, kabar berhasil bertahan sekurangnya 6 detik dan lebih lama untuk pesan
   panjang. Kedua wilayah hidupnya terpasang kosong sejak halaman dibuka, karena wilayah hidup
   yang lahir berbarengan dengan isinya kerap tidak diumumkan sama sekali.
3. Tiap penampilan bernomor baru, jadi menekan tombol yang sama dua kali tetap terlihat dua kali.
4. Kotak tautan aktivasi dan kotak hasil "Kirim aktivasi" menggulirkan dirinya ke dalam pandangan
   dan mengambil fokus pada tiap kejadian baru, menghormati `prefers-reduced-motion`.
5. Kegagalan papan klip kini kabar **galat**, bukan kabar berhasil, dan berdiri sampai ditutup —
   pemakai memang harus menyalin sendiri.
6. Kegagalan memuat daftar akun pindah ke dekat daftarnya, bukan ke toast, supaya muat ulang yang
   gagal tidak menghapus kabar keberhasilan tindakan yang baru saja berhasil.

## Migrasi

**Nol migrasi.** Preflight: `pending migrations: none`. Perubahannya seluruhnya di `apps/web`;
tidak ada rute, izin, kontrak API, atau skema yang bergerak.

## Gerbang dan verifikasi

Dry-run preflight lebih dulu: `release_lock=free`, `current_release=hcis-20bdfbb6-20261219`,
`free_data_mb=8065`, `biometric_collection=OFF`, `pending migrations: none`, `preflight OK`.

Gerbang kandidat (API :3391, web :3291, lalu keduanya dihentikan) **lulus 7/7**: `api /health`,
`api /ready`, `web / status`, `web / no-store`, `web /login`, `web entry asset immutable`,
`web missing asset 404`.

Sesudah peralihan, seluruh pemeriksaan verify **PASS**: `api release`, `web release`,
`api /health`, `api /ready`, `web / no-store`, `current symlink`, `worker alive`,
`exactly one worker`, `public /api/health`, `public /login`,
`public /assets/does-not-exist.js`. Rilis berjalan sebagai `hcis-1b6c90de-20261220` setelah ~18
detik; worker pid 22059; kunci rilis dilepas.

Waktu cutover 20 Desember 2026 pukul 11:43 WIB (04:43 UTC) — jauh dari jam 19 UTC.

**Bukti perbaikannya benar-benar disajikan**, bukan sekadar terpasang: berkas
`assets/index-ByQp1PfX.js` pada rilis yang berjalan memuat label tombol toast
("Tutup pemberitahuan"), dan berkas yang sama diambil lewat jalur publik
`https://hcis.sabilulquran.or.id/assets/index-ByQp1PfX.js` memuatnya juga.

## Gate kualitas sebelum merge

| Gate | Hasil |
|---|---|
| `npm --prefix apps/web run typecheck` | 0 error |
| `npm --prefix apps/web run lint` | 0 error, 83 warning (= baseline `main`) |
| `npx vitest run` (apps/web) | 999 lulus / 129 berkas, 19 uji baru |
| `npm --prefix apps/web run build` | lulus |
| CI `Typecheck, lint, test, build, migrate` | pass 6m40s |

Dua uji inti diperiksa dengan **mencabut perbaikannya** dan memastikan ujinya gagal: `fixed` →
`absolute` pada pembungkus toast menjatuhkan "melayang di atas halaman", dan `perluSorot` yang
selalu `false` menjatuhkan "menyorot lagi ketika tombol yang sama ditekan ulang".

Satu putaran review independen dijalankan karena menyentuh alur autentikasi (AGENTS §8): tiga
temuan, semuanya diperbaiki sebelum merge, tercatat pada
[komentar PR #498](https://github.com/sabilulquran/hcisysq/pull/498#issuecomment-7880486799).

## Yang tidak berubah

Tidak satu pun tautan atau undangan dikirim. Tidak ada akun yang diaktifkan. Tidak ada pilot yang
dinyalakan. Perilaku server tidak disentuh: pembuatan tautan, masa berlakunya, penggugurannya, dan
batas "satu per satu ke nomor pegawai itu sendiri" tetap seperti AUTH-003-WA. `AKUN_MAIL_MODE` di
SQ Hub tetap `keycloak`, dan `final.env` tetap tidak memuat satu pun kunci `AKUN_MAIL_*`.

## Yang masih terbuka

Halaman admin lain masih memakai spanduk pemberitahuan di puncak halaman dan punya cacat yang
sama. Aturannya sudah ditulis di `ui-guidelines.md` — diperbaiki saat disentuh — tetapi menyapu
seluruh halaman sekaligus belum dikerjakan.
