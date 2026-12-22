# Verifikasi rilis production — `hcis-67c3610d-20261222`

Spesifikasi: AUTH-003-WA (`docs/domain/account-activation.md`), HUB-IMPL-028 §5.
Jalur rilis: OPS-MI8-REL-001 (`docs/development/mi8vps-hcis-release.md`).

## Apa yang dirilis

PR [#513](https://github.com/sabilulquran/hcisysq/pull/513), merge `67c3610d`. Tiga keluhan owner
22 Desember 2026 dikerjakan sekaligus, kata-katanya: *"email aktivasi masih belum beres euy. terus
yg wa aktivasi kenapa dibuat copas manual ngga otomatis. dan kalau di desktop masih munculnya di
atas, bukan pop up, yg mobile belum saya tes"*.

1. **Tautan aktivasi dikirim sendiri lewat Kirim SQ**, satu pegawai per tekanan tombol. Pada jalur
   berhasil jawaban rutenya tidak memuat tautan sama sekali: tautan itu kredensial, dan alur
   salin-tempel membawanya melewati layar HC, papan klip, dan WhatsApp Web. Salin manual tinggal
   jalan cadangan ketika pengiriman tidak terjadi, selalu dengan alasannya dikatakan.
2. **Hasil kedua tombol aktivasi berdiri sebagai dialog di tengah layar**, bukan kotak di puncak
   halaman yang tidak pernah dilihat HC yang sudah menggulir ke bawah. Menutupnya mengembalikan
   fokus ke baris pegawainya. Diperiksa pada 375 px.
3. **Catatan kiriman surel berhenti menyamakan "diterima server surat kita" dengan "sampai ke
   penerima"**: kalimatnya memisahkan keduanya, garis hijaunya dicabut, dan ringkasan undangan
   tidak lagi berbunyi "Email Akun SQ terkirim".

Nilai `delivery` sengaja `handed_to_kirim`, bukan `sent`. Kirim menjawab HTTP 202 — masuk antrean,
bukan konfirmasi pengiriman — dan membuang pesan yang tidak terkirim sampai `kedaluwarsa` tanpa
memberi tahu siapa pun. Itu aturan yang sama dengan jalur surel, dan ditemukan oleh review
independen yang semula hendak dilewatkan.

## Daftar izin WhatsApp (HUB-IMPL-027)

Diperiksa di `/srv/hcis/shared/final.env` sebelum rilis: `WHATSAPP_RECIPIENT_MODE=all`, sehingga
`whatsappAllowlist()` menjawab `null` dan **tidak seorang pun tertahan**. Tiga entri yang masih
tertinggal di `WHATSAPP_ALLOWLIST` tidak berpengaruh apa pun. Pembatasan NIP percobaan **tidak lagi
berlaku**, jadi tidak ada yang perlu dibuka — dan tidak ada yang dibuka diam-diam.

Bukti jalur Kirim benar-benar hidup dari Mi8VPS: `account_activation_invitations` production
mencatat **13 baris `whatsapp_status=sent`** (dan 2 `not_allowlisted` peninggalan masa mode
`allowlist`). `KIRIM_*` kosong di `final.env` bukan masalah: `kirimSettings()` menurunkannya dari
machine client SQ Hub yang sudah dipakai HCIS.

## Review independen

Wajib, karena menyentuh alur aktivasi akun. Sepuluh temuan ditambah tiga nit; sembilan diperbaiki
sebelum merge, satu diterima apa adanya dengan alasan tertulis. Yang terpenting:

| # | Temuan | Tindakan |
|---|---|---|
| 1 | `delivery: "sent"` berbohong: Kirim menjawab 202 (antrean), bukan konfirmasi | Jadi `handed_to_kirim`; dialog menyebut pesannya bisa terbuang |
| 2 | `kirimkan()` melempar ulang galat tak dikenal → 500 atas tautan yang sudah menggugurkan tautan lama; HC kehilangan satu-satunya salinan hidup | Penutup terakhir, dan `UPDATE` audit dibungkus |
| 3 | `activationLink` tidak dibersihkan saat dialog ditutup | Dibuang bersama dialognya |
| 4 | `aria-modal` tanpa jebakan fokus: Tab keluar lalu Enter menekan tombolnya lagi | Jebakan fokus |
| 5 | Pengembalian fokus **selalu** mendarat di `<body>` (tombol disabled sudah di-blur) | Pemilih `data-aksi-akun` |
| 6 | Dua dialog bertumpuk, satu Escape membuang keduanya | Satu hasil pada satu waktu |
| 7 | Dialog undangan diam soal status WhatsApp yang gagal | Statusnya kembali, nadanya ikut turun |

Catatan jujur: uji untuk temuan 4–6 adalah uji sumber, bukan uji peramban (`apps/web` tidak memakai
jsdom). Itu menjaga agar penjagaannya tidak terhapus diam-diam, bukan membuktikan ia bekerja.

## Gate

| Gate | Hasil |
|---|---|
| CI PR #513 (`Typecheck, lint, test, build, migrate`) | **pass**, 4m37s |
| api typecheck / web typecheck | bersih |
| api lint | bersih |
| web lint | 0 error, 87 warning (satu di bawah baseline `main` 88) |
| web vitest | **1074 lulus** |
| `auth003-activation-link.test.ts` | **22 lulus** |
| api build / web build | exit 0 |
| Tampilan 375 px | ketiga bentuk dialog diperiksa dari markup nyata + CSS hasil build |

## Rilis

- Mulai 22 Desember 2026, **12:22 WIB = 05:22 UTC** — jauh dari jam 19 UTC (jam backup).
- Bundle `hcis-67c3610d-20261222`, sha256 `944073a36d7454e23aa61a0d15878ace5b4f7df904e6580cd4b462f366af9a49`, 176 migration.
- **Dry-run bersih:** `preflight OK`, target = `origin/main` saat itu, `release_lock=free`, **pending migrations: none**.
- **Nol migrasi**, jadi tidak ada perubahan skema. Backup `pg_dump` tetap dijalankan sesuai gate.
- `candidate_gate=PASS`.
- Rilis sebelumnya `hcis-8d089411-20261222`. Cutover **12:27:48 WIB**; worker lama pid 4198 →
  pid 17964; `running_release=hcis-67c3610d-20261222 after ~20s`.
- **11 verify PASS**: `api release`, `web release`, `api /health`, `api /ready`, `web / no-store`,
  `current symlink`, `worker alive`, `exactly one worker`, `public /api/health`, `public /login`,
  `public /assets/does-not-exist.js`.
- `release_lock=released`. **Tidak ada rollback.**

## Bukti dari server, bukan dari repository

- `readlink /srv/hcis/current` → `releases/hcis-67c3610d-20261222`.
- `cwd` proses `hcis-web` (pid 28471) → `/srv/hcis/releases/hcis-67c3610d-20261222/apps/web/dist`.
- Berkas yang benar-benar terpasang memuat teks barunya:
  `apps/web/dist/assets/index-BwFSo10W.js` memuat "diserahkan ke Kirim", dan
  `apps/api/dist/modules/auth/activation-link.js` memuat `handed_to_kirim`.
- **Terbukti disajikan, bukan sekadar terpasang:** `https://hcis.sabilulquran.or.id/` menunjuk
  `assets/index-BwFSo10W.js`, dan berkas itu diambil dari jalur publik memang memuat teks barunya.

## Yang tidak berubah

Tidak ada migration, tidak ada perubahan izin, tidak ada rute baru; rute `activation-link` tetap
`access.manage`. Tidak ada undangan yang dikirim, tidak ada tautan yang diterbitkan, dan tidak ada
akun yang diaktifkan oleh rilis ini. Larangan owner atas kiriman WhatsApp massal utuh.

**Rollback bila perlu:** revert `67c3610d` lalu rilis ulang. Tidak ada keadaan server atau basis
data yang perlu dipulihkan.
