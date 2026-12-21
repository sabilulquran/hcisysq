# Verifikasi rilis production — `hcis-b9b3abec-20261221`

**Spec ID:** OPS-MI8-REL-001
**Tanggal:** 21 Desember 2026
**Cutover:** 08:35:03 WIB = **01:35:03 UTC** (jauh dari jam 19 UTC, jam backup)
**Rilis sebelumnya:** `hcis-b7564aa2-20261220`
**Migrasi diterapkan pada rilis ini:** **nol** (175 migrasi bundel sudah terpasang; `pending migrations: none` pada preflight)

## Isi

Satu PR: [#502](https://github.com/sabilulquran/hcisysq/pull/502) — `fix(AUTH-002-INVITE): hentikan tautan kata sandi mati di detail pegawai`, merge sebagai `b9b3abec6f53660785b25d4e505410a90ee1583b`.

Di mode Akun SQ (`AUTH_MODE=oidc`, yang berlaku di production), `POST /admin/access/accounts/:id/activation` selalu menjawab `409 ACTIVATION_USES_INVITATION` untuk akun pegawai. Aturan itu sudah ditulis sejak AUTH-002-INVITE dan layar Akun & Akses sudah mengikutinya, tetapi layar detail pegawai masih menawarkan dua tombol yang memanggilnya:

| Tombol | Sebelum rilis ini |
|---|---|
| **Buat tautan aktivasi** | tidak pernah bisa berhasil; selalu berakhir pada penolakan |
| **Siapkan akun & tautan aktivasi** | akunnya **dibuat**, lalu permintaan tautan ditolak. Penolakan itu berdiri **sebelum** `reload()`, jadi akun yang sudah terlanjur jadi tidak pernah muncul di layar dan tampak gagal dibuat |

Keterangannya juga menjanjikan "Tautan aktivasi berlaku 24 jam", sedangkan tautan yang sebenarnya dipakai berumur 12 jam dan diterbitkan Akun SQ.

Sekarang `GET /admin/employees/:employeeId` ikut mengirim `activationMethod` — ungkapan yang sama persis dengan yang sudah dipakai daftar akun di berkas rute yang sama — dan layar detail pegawai memakainya untuk menawarkan yang benar-benar bisa dijalankan: mengarahkan ke Akun & Akses, dan **Siapkan akun** berhenti setelah akunnya jadi. Selama modenya belum diketahui (bidangnya kosong, dan halaman ini dirender sebelum jawabannya tiba karena tidak ada layar tunggu), layar berperilaku seperti mode Akun SQ.

## Preflight (dry-run bersih lebih dulu)

```
bundle ok: hcis-b9b3abec-20261221 sha256=6eb444ae243499067f0d6623a99663476ce1783b7f6e55b2a347927bc1a3aa2d migrations=175
release_lock=free
current_release=hcis-b7564aa2-20261220
target_release=absent
free_data_mb=7475
biometric_collection=OFF
database=sqcore_hcis
worker_pid=22523
pending migrations: none
preflight OK
```

Bundel diunduh dari run `50707474001` (`build-mi8-release.yml`, `target_sha=b9b3abec…`), **18.181.659 byte**, `sha256sum -c` → OK.

## Gate kandidat — 7/7 PASS

`api /health`, `api /ready`, `web / status`, `web / no-store`, `web /login`, `web entry asset immutable`, `web missing asset 404` → `candidate_gate=PASS`.

## Cutover dan verifikasi — 11/11 PASS

```
previous_release=hcis-b7564aa2-20261220
current -> releases/hcis-b9b3abec-20261221
worker_stop pid=22523 ; worker_start pid=18959 after 1s
restarted hcis hcis-web at 2026-12-21 08:35:03
running_release=hcis-b9b3abec-20261221 after ~22s
PASS api release / web release / api /health / api /ready / web / no-store
PASS current symlink / worker alive / exactly one worker
PASS public /api/health / public /login / public /assets/does-not-exist.js
release_lock=released
```

Tidak ada rollback. Kunci rilis dilepas.

## Bukti bahwa perbaikannya benar-benar disajikan, bukan sekadar terpasang

Rilis yang terpasang belum tentu rilis yang dilihat orang, jadi keduanya diperiksa terpisah.

| Pemeriksaan | Hasil |
|---|---|
| `readlink /srv/hcis/current` | `releases/hcis-b9b3abec-20261221` |
| `cwd` proses `hcis-web` | `/srv/hcis/releases/hcis-b9b3abec-20261221/apps/web/dist` |
| Entry asset pada `index.html` rilis ini | `/assets/index-BMn9xSy1.js` (sebelumnya `index-BCQ4qIj6.js`) |
| sha256 berkas itu **di direktori rilis** | `fdcc46f9db21e196…` |
| sha256 berkas yang sama **diambil dari `https://hcis.sabilulquran.or.id`** | `fdcc46f9db21e196…` — **sama** |
| Penanda teks baru di berkas yang diambil dari jalur publik | "Lanjutkan dengan Kirim aktivasi" ditemukan 1× |
| Teks lama "berlaku 24 jam" | masih 1× — benar, ia memang tetap ada untuk mode lokal (development) |
| `api=200`, `login=200` lewat jalur publik | ya |

## Gate kualitas sebelum merge

| Gate | Hasil |
|---|---|
| `apps/web` typecheck | 0 galat |
| `apps/api` typecheck | 0 galat |
| `apps/web` lint | 0 galat, 85 peringatan (sebelumnya 84; tambahannya `react-refresh/only-export-components`, jenis yang repo ini sudah punya 75) |
| `apps/web` test | 1027 lulus / 131 berkas |
| `apps/web` build | lulus |
| CI PR #502 | `Typecheck, lint, test, build, migrate` **pass 4m48s** |

Kedua uji baru dibuktikan merah dengan mencabut perbaikannya:

- `AdminEmployeeDetailPage.aktivasi.test.ts` — bentuk lama aturannya dipasang kembali → **1 gagal dari 4**.
- `activation-method-consistency.test.ts` — bidang barunya dicabut dari rute → **1 gagal dari 2**; dan komentar prosa yang menyebut nama bidangnya ditambahkan → uji **tetap hijau**, membuktikan perbaikan temuan kedua.

## Putaran review independen

Wajib menurut AGENTS §8 karena menyentuh alur aktivasi akun. Dijalankan pada diff penuh PR #502; dua temuan, keduanya diperbaiki sebelum merge pada `1622494b`, dan dicatat di [komentar PR](https://github.com/sabilulquran/hcisysq/pull/502#issuecomment-7898514242).

1. **important** — bidang `activationMethod` yang kosong dulu berarti "tawarkan jalur lama", dan halaman ini tidak punya layar tunggu, jadi tiap pemuatan sekejap menampilkan tombol lama beserta janji "berlaku 24 jam" — persis teks yang dibuang PR ini.
2. **nit** — uji penjaga memindai seluruh berkas, jadi menyebut nama bidangnya di dalam komentar akan memerahkannya pada perubahan yang tidak ada hubungannya.

## Yang **tidak** berubah

Tidak ada perubahan rute, izin, audit, payroll, atau migration. Perilaku server aktivasi tetap seperti AUTH-002-INVITE dan AUTH-003-WA: pembuatan tautan, masa berlakunya, penggugurannya, dan batas satu-per-satu. Tidak ada undangan yang dikirim, tidak ada tautan yang diterbitkan, tidak ada akun yang diaktifkan, tidak ada pilot yang dinyalakan, dan `AKUN_MAIL_MODE` tetap bawaannya. Mode lokal (development) tidak berubah perilakunya kecuali selama jawaban belum tiba.

## Yang masih terbuka

- ~~**Belum pernah ada satu orang pun yang menyelesaikan aktivasi lewat tautan WhatsApp.**~~ **Koreksi, hari yang sama:** itu keliru. NIP …181 membuat kata sandinya lewat tautan WhatsApp pada **20 Des 11:28 WIB** (`staff_activation_links.consumed_at` di SQ Hub) dan masuk ke HCIS pada **21 Des 08:22:45 WIB** (`auth.activation.invitation_completed` + `auth.oidc.login.succeeded`). Pengukuran yang keliru itu hanya melihat basis data HCIS, yang baru berubah ketika orangnya masuk. Rinciannya di OPS-CLOSE-001, koreksi 2026-12-21.
- **Organ Yayasan belum punya jalur aktivasi yang terbukti** — jalurnya ada di SQ Hub dan hanya lewat surel, dengan TOTP wajib.
- **W16 belum bergerak:** 91 dari 97 pegawai aktif kelompok hak cutinya kosong, jadi Beranda pegawai menyambut mereka dengan "Kelompok hak cuti belum diatur."
- Di repo `SQ-Hub`: tautan yang digugurkan karena ada tautan baru jatuh ke `ACTIVATION_LINK_INVALID`, yang berbunyi "Pastikan tautan disalin utuh" — seolah pegawainya salah menyalin.
