# MOBILE-001 — Aplikasi seluler HCIS

**Status:** DRAFT / DISCOVERY — rancangan untuk dibahas, bukan spesifikasi implementasi

**Tanggal:** 2026-12-14 · **Pemilik keputusan:** Kepala HCM

Dokumen ini menjawab satu pertanyaan: kalau HCIS punya aplikasi di HP, bentuknya apa,
isinya apa, dan apa yang sengaja ditinggal di layar besar.

## 1. Masalah yang sebenarnya

Diukur di production pada 14 Desember 2026:

| | Jumlah |
| --- | --- |
| Pegawai aktif | 97 |
| Akun dibuatkan | 81 |
| Akun yang **pernah dipakai masuk** | **5** |
| Akun masih berstatus undangan | 74 |

HCIS sudah punya lebih dari tiga puluh layar pegawai — presensi, slip gaji, cuti,
pengumuman, kartu pegawai, dokumen, pelatihan, kinerja, reimbursement, kasbon,
perjalanan dinas, persetujuan atasan. Semuanya sudah ditulis dan jalan. (Tugas checklist
dikeluarkan dari HCIS pada 2027-01-02 dan akan menjadi paket tugas di Kerja SQ.)

Jadi **yang kurang bukan fitur, melainkan pintu masuk.** Tujuh puluh empat orang
menerima undangan dan tidak pernah masuk. Rancangan ini dinilai dari satu angka itu,
bukan dari kelengkapan daftar fitur. Aplikasi seluler yang memuat semuanya tapi tetap
tidak dibuka adalah kegagalan; aplikasi yang hanya bisa presensi tapi dipakai 97 orang
setiap pagi adalah keberhasilan.

Konsekuensinya satu hal lagi: **jangan tambah fitur baru untuk aplikasi ini.** Semua
yang ada di R1 di bawah sudah ada di HCIS hari ini.

## 2. Bentuk aplikasi: native, diunduh dari toko aplikasi

**Keputusan owner, 14 Desember 2026: aplikasi native, bukan PWA.** Rancangan ini
mengikuti keputusan itu. Usul awal PWA dan alasannya dicatat di §10 sebagai riwayat,
bukan sebagai pilihan yang masih terbuka.

### 2.1 Teknologi: React Native dengan Expo

| Pilihan | Nilai | Alasan |
| --- | --- | --- |
| **React Native + Expo** | **Dipilih** | Bahasa yang sama dengan HCIS (TypeScript), jadi satu orang bisa merawat keduanya. Tipe klien API dipakai bersama. Expo menyediakan kamera, lokasi, penyimpanan aman, notifikasi, sidik jari, dan **pembaruan OTA**: perbaikan JavaScript sampai ke HP tanpa menunggu tinjauan toko |
| Flutter | Tidak | Lebih rapi dan konsisten, tapi Dart adalah bahasa kedua yang harus dirawat seumur HCIS |
| Kotlin + Swift murni | Tidak | Dua basis kode. Tidak ada tim untuk itu |

Expo paket gratis mencakup 1.000 pengguna aktif bulanan untuk pembaruan OTA — 97 pegawai
masuk dengan sangat longgar.

### 2.2 Android dulu, iOS menyusul

Android dirilis lebih dulu. iOS ditunda sampai ada yang benar-benar memerlukannya,
karena biayanya berulang dan tinjauannya lambat.

| | Android | iOS |
| --- | --- | --- |
| Biaya akun | USD 25, sekali | USD 99, **per tahun** |
| Tinjauan toko | Otomatis, cepat | Manusia, berhari-hari |
| Membangun aplikasi | Bisa dari mana saja | Butuh Mac, atau build awan Expo |

### 2.3 Yang didapat dari native, dan itu nyata

- Notifikasi dorong jalan di kedua platform tanpa syarat apa pun.
- Antrean presensi tertunda **bertahan meski aplikasi ditutup** — penting di gerbang
  dengan sinyal buruk.
- Buka aplikasi dengan sidik jari atau wajah.
- Ada di laci aplikasi, tidak hilang saat pegawai membersihkan data browser.
- Kelak bisa: pengingat terjadwal, dan alarm saat tiba di lokasi.

## 2A. Harga yang dibayar, supaya tidak jadi kejutan

1. **Basis kode kedua, selamanya.** Web HCIS tetap hidup — sisi pengelola tidak akan
   pindah ke HP. Jadi mulai sekarang ada dua antarmuka untuk satu sistem.
2. **Jalur masuk baru di API, wajib, dan harus pertama.** HCIS hari ini hanya mengenal
   sesi cookie browser; token `Bearer` di kode yang ada hanya untuk panggilan
   antaraplikasi. Aplikasi native butuh OAuth2 Authorization Code + PKCE langsung ke
   Akun SQ, dengan access token dan refresh token disimpan di penyimpanan aman
   perangkat, dan API menerima `Authorization: Bearer` untuk rute pegawai. Ini
   menyentuh autentikasi, jadi wajib lewat review independen.
3. **Akun Play Store atas nama yayasan, bukan pribadi.** Akun pribadi yang dibuat
   setelah 13 November 2023 wajib uji tertutup dengan 12 penguji selama 14 hari
   berturut-turut sebelum boleh rilis publik. Akun organisasi tidak kena syarat itu,
   tetapi perlu nomor D-U-N-S yang pengurusannya bisa sampai 30 hari. **Urus ini lebih
   dulu**, karena ia jalur kritis yang paling panjang.
4. **Versi lama akan tetap beredar.** Di web semua orang selalu di versi terbaru; di
   native tidak. API harus punya ambang versi minimum yang memaksa pembaruan, kalau
   tidak pegawai dengan aplikasi lama akan gagal diam-diam.
5. **Rilis jadi lebih lambat.** Perbaikan JavaScript bisa lewat OTA, tapi apa pun yang
   menyentuh kode native menunggu toko.

## 3. Cakupan: tiga lapis, dan satu daftar yang tidak ikut

Patokannya: **apa yang dilakukan orang sambil berdiri, dalam waktu kurang dari satu
menit.** Itu lapis pertama. Sisanya menyusul atau tetap di layar besar.

### 3.1 Lapis 1 — R1, yang dipakai tiap hari

| Fitur | Sudah ada di HCIS | Kenapa di HP |
| --- | --- | --- |
| Presensi masuk/pulang, foto + GPS | `EmployeeMobileAttendancePage` | Inti. Dilakukan di gerbang, bukan di meja |
| Status hari ini dan riwayat bulan berjalan | `EmployeeAttendancePage` | Pertanyaan pertama tiap pegawai: "absen saya masuk tidak?" |
| Slip gaji — lihat dan unduh | `EmployeePayslipsPage` | Alasan paling kuat orang membuka aplikasi HR |
| Saldo cuti dan pengajuan cuti | `EmployeeAnnualLeavePage`, `EmployeeLeavePage` | Sering, singkat, dan saldonya baru jadi ledger (LEAVE-011) |
| Pengumuman dan notifikasi | `EmployeeAnnouncementsPage`, `EmployeeNotificationsPage` | Satu-satunya alasan aplikasi perlu memanggil penggunanya |
| Kartu pegawai dan profil ringkas | `EmployeeCardPage`, `EmployeeProfilePage` | QR dipakai di lapangan; profil untuk koreksi data sendiri |

Enam baris, empat tab: **Presensi · Gaji · Cuti · Saya**.

### 3.2 Lapis 2 — R2, setelah R1 benar-benar dipakai

Persetujuan atasan (cuti, lembur, klarifikasi presensi), klarifikasi presensi sendiri,
izin dan WFH, tukar shift. (Checklist orientasi dan pegawai keluar tidak lagi di HCIS sejak
2027-01-02; penggantinya paket tugas "pegawai baru" di Kerja SQ.)

Persetujuan sengaja tidak di R1: hari ini tidak ada yang mengajukan apa pun, jadi tidak
ada yang perlu disetujui. Begitu R1 dipakai, antreannya muncul dan R2 jadi mendesak.

### 3.3 Lapis 3 — R3, yang jarang

Reimbursement, kasbon dan angsuran, perjalanan dinas dan uang muka, pelatihan dan
sertifikat, penilaian kinerja, dokumen pribadi, surat.

### 3.4 Yang tidak akan ada di seluler

Seluruh sisi pengelola: administrasi pegawai, struktur organisasi, perangkat ADMS dan
fingerprint, periode gaji dan perhitungannya, impor, laporan, pengaturan kebijakan.
Pekerjaan itu butuh tabel lebar, dua tangan, dan ketelitian; memindahkannya ke layar
kecil menambah risiko salah, bukan mengurangi.

## 4. Menit pertama, yang menentukan segalanya

Tujuh puluh empat orang berhenti di langkah ini hari ini. Alurnya harus sependek
mungkin:

1. Pegawai menerima tautan lewat WhatsApp (Kirim SQ sudah jalan).
2. Tautan membuka halaman masuk Akun SQ, bukan halaman depan.
3. Setelah masuk, langsung ke layar presensi — bukan ke beranda.
4. Satu ajakan sekali saja: "Pasang di layar utama" dengan gambar langkahnya.
5. Presensi pertama selesai.

Yang harus dihindari: halaman selamat datang, tur fitur, permintaan izin beruntun di
awal. Izin kamera dan lokasi diminta **pada saat dipakai**, bukan di pembukaan.

## 5. Hal teknis yang perlu diputuskan

| Topik | Usulan |
| --- | --- |
| Masuk | **Sudah dibangun (MOBILE-002).** Sign-in berjalan di peramban sistem lewat alur OIDC yang sama dengan web; callback menyerahkan kode sekali pakai ke skema aplikasi, aplikasi menukarnya jadi token sesi lewat koneksinya sendiri, lalu menyimpannya di penyimpanan aman perangkat. Kode terikat PKCE, jadi aplikasi penyadap tidak bisa menukarnya — tapi lihat M-09 untuk aplikasi jahat yang memulai alurnya sendiri |
| Keluar | **Sisi server sudah dibangun.** Sesi HCIS dicabut, dan `/auth/logout` mengembalikan `logoutUrl` berisi `id_token_hint` dari ID token yang disimpan terenkripsi di server. Sesi Akun SQ baru benar-benar berakhir bila aplikasi membuka URL itu di peramban sistem — lihat M-08 |
| Umur sesi | Refresh token panjang supaya pegawai tidak diminta masuk tiap hari; dicabut saat pegawai keluar kerja, mengikuti jalur offboarding yang sudah ada |
| Kunci aplikasi | Sidik jari atau wajah perangkat sebagai buka cepat — di native ini murah, jadi masuk R1 |
| Notifikasi | FCM untuk Android. WhatsApp lewat Kirim SQ tetap jalur yang dijamin sampai bagi yang belum memasang. **Jangan bangun jalur ketiga** |
| Luring | Antrean presensi tertunda yang bertahan setelah aplikasi ditutup, plus cache baca (slip terakhir, jadwal hari ini, kartu pegawai) |
| Pembaruan | OTA Expo untuk perbaikan JavaScript; toko hanya untuk perubahan native |
| Versi minimum | Satu endpoint yang menyatakan versi terendah yang masih dilayani, dan layar "perbarui dulu" di aplikasi |
| Kontrak API | `docs/api/openapi.yaml` sudah ada dan jadi acuan; rute pegawai yang dipakai R1 harus ditandai sebagai kontrak publik aplikasi |

## 6. Risiko yang diukur dulu, bukan ditebak

1. **Sembilan puluh tujuh orang presensi di jam yang sama, di satu ponsel server.**
   Mi8 melayani sebelas layanan. Presensi membawa unggahan foto. Ukur dulu: ukuran foto
   setelah kompresi, lonjakan 07.00, dan apa yang terjadi bila unggahan gagal separuh.
2. **Kuota data pegawai.** Di native, unduhan pertama adalah berkas aplikasi puluhan MB
   — sekali saja, tapi harus disebut saat sosialisasi. Ukuran foto presensi tetap perlu
   batas yang disepakati.
3. **Jam HP bisa salah atau diubah.** Model evidence HCIS sudah benar di sini — server
   yang menentukan waktu — tapi pesannya ke pegawai harus jelas.
4. **Foto presensi adalah data pribadi.** Retensi dan siapa yang boleh melihatnya harus
   ditulis sebelum 97 orang mulai mengirim foto tiap hari.
5. **Token di perangkat yang hilang.** Refresh token harus bisa dicabut dari sisi
   pengelola, dan pencabutannya ikut jalur offboarding yang sudah ada.

## 7. Asumsi DRAFT

- **M-01** Aplikasi native, keputusan owner 14 Desember 2026. Bentuk PWA ditutup.
- **M-02** React Native + Expo, bukan Flutter atau Kotlin/Swift murni.
- **M-03** Android dirilis lebih dulu; iOS menunggu kebutuhan nyata.
- **M-04** R1 enam fitur seperti §3.1, tidak lebih.
- **M-05** Akun Play Store atas nama yayasan (organisasi), bukan pribadi.
- **M-06** Notifikasi dorong hanya pelengkap; WhatsApp tetap jalur yang dijamin sampai.
- **M-07** Tidak ada fitur baru yang dibuat untuk aplikasi ini; semuanya sudah ada di
  HCIS hari ini.

## 8. Langkah berikutnya, berurutan

1. **Urus akun Play Store atas nama yayasan sekarang.** Nomor D-U-N-S bisa makan waktu
   sampai 30 hari; ini jalur kritis terpanjang dan tidak bergantung pada kode apa pun.
2. ~~**Bangun jalur masuk token di API.**~~ **Selesai 14-15 Desember 2026:** API menerima
   sesi lewat `Authorization: Bearer` (MOBILE-001, PR #477), dan serah terima sign-in dari
   Akun SQ ke aplikasi sudah ada (MOBILE-002). Keduanya mati sampai
   `MOBILE_APP_REDIRECT_URI` diisi di `final.env`.

   Yang masih terbuka dari MOBILE-002, harus diputuskan **sebelum `MOBILE_APP_REDIRECT_URI`
   diisi di production** — tanpa kunci itu kedua rute menjawab 404:

   - **M-08 — sisi server selesai 15 Desember 2026, menunggu verifikasi ujung ke ujung.**
     Sesi yang tidak punya peramban menyimpan ID token-nya sendiri, terenkripsi di
     `auth_sessions` dengan `AUTH_ENCRYPTION_KEY` (migration `0198`), dan logout membacanya di
     statement yang mencabut sesi itu lalu menghapusnya. ID token tidak disimpan di perangkat
     **di antara** masuk dan keluar — itu yang berubah dari rencana semula, yang akan
     mengembalikannya ke aplikasi di `/auth/mobile/exchange`.

     Dua hal yang **tidak** benar dan sempat tertulis di sini: ID token tetap sampai ke aplikasi
     **saat logout**, karena ia ada di query `logoutUrl` yang dikembalikan `/auth/logout` —
     persis seperti jalur peramban. Dan klien native mengendalikan header-nya sendiri, jadi ia
     bisa mengirim cookie ID token (`__Host-hcis_oidc_id_token` di production) yang menang atas
     hint tersimpan; Akun SQ tetap
     memverifikasi tanda tangan dan audience, jadi yang bisa disodorkan hanyalah token yang
     memang sudah dipegangnya.

     **Kewajiban sisi aplikasi, dan satu-satunya yang membuat celah ini benar-benar tertutup:**
     aplikasi harus membuka `logoutUrl` itu **di peramban sistem** (Custom Tab / `ACTION_VIEW`),
     bukan di WebView dalam aplikasi dan bukan diambil dengan HTTP client-nya sendiri. Sesi Akun
     SQ ada di peramban sistem; kalau `logoutUrl` dibuka di tempat lain, sesi itu tetap hidup dan
     M-08 tetap terbuka — hanya saja semua orang mengira sudah tertutup.

     Dua hal yang harus diverifikasi di staging sebelum dinyalakan: **(a)** umur ID token di
     Keycloak biasanya menit sedangkan sesi HCIS 8 jam, jadi pastikan logout dengan hint berumur
     beberapa jam benar-benar mengakhiri sesi, bukan memunculkan layar konfirmasi; **(b)**
     `post_logout_redirect_uri` masih URL web HCIS, bukan skema aplikasi, jadi setelah logout
     Custom Tab mendarat di halaman web dan tidak menutup sendiri — itu UX yang belum dipikirkan.

     Sesi peramban tetap memakai cookie-nya dan tidak berubah.
   - **M-09 (DRAFT)** — skema aplikasi tidak dimiliki siapa pun, jadi PKCE menutup penyadapan
     tapi tidak menutup aplikasi jahat yang **memulai** alurnya sendiri dengan tantangannya
     sendiri. Bila sesi Akun SQ korban masih hidup di peramban sistem, alurnya selesai tanpa
     interaksi (korban hanya melihat jendela peramban berkedip). Yang benar-benar menutup:
     Android App Links / iOS Universal Links, yaitu target `https` yang diverifikasi lewat
     `assetlinks.json` / `apple-app-site-association` dan tidak bisa diklaim aplikasi lain —
     tapi validasi `MOBILE_APP_REDIRECT_URI` saat ini melarang `https` sama sekali. Alternatif
     lebih murah: Akun SQ menampilkan layar persetujuan untuk client seluler, sehingga alurnya
     tidak pernah selesai tanpa interaksi. Pilihan ketiga: diterima sebagai risiko.
   - **M-10 (DRAFT)** — penjaga `Sec-Fetch-Site` harus diuji di perangkat nyata (Android Custom
     Tab, iOS `ASWebAuthenticationSession`) sebelum dinyalakan. Aplikasi **wajib** memakai
     keduanya, tanpa meneruskan referrer dan tanpa WebView di dalam aplikasi: kalau peramban
     melaporkan `cross-site`, setiap sign-in gagal dengan 400 dan itu tidak akan terlihat sampai
     pengguna pertama mencoba.

   **Nama cookie berbeda antara lokal dan production (SEC-11).** Aplikasi menerima token lewat
   serah terima MOBILE-002, bukan dari cookie. Klien lain yang mengambil sesi dari `Set-Cookie`
   harus tahu namanya `__Host-hcis_session` di production dan `hcis_session` pada pengembangan
   lokal tanpa HTTPS. Klien yang membaca `hcis_session` saja akan **diam-diam kehilangan
   kredensial** di production.
3. Ukur dua hal di §6 butir 1 dan 2 di Mi8.
4. Kepala HCM memutuskan §7, terutama M-04 (isi R1).
5. Tulis `MOBILE-IMPL-001` untuk R1 Android saja. Tidak ada kode sebelum itu.

## 9. Referensi yang dipakai

Aplikasi HR seluler yang sebanding, dibaca 14 Desember 2026 — ketiganya native:

- [GadjianKu](https://www.gadjian.com/en/features/hr-mobile-apps) — aplikasi pegawai
  terpisah dari sisi pengelola; isinya riwayat presensi, jadwal shift, saldo cuti,
  pengajuan cuti, dan slip gaji yang bisa diunduh. Pola "aplikasi pegawai saja" yang
  sama dengan §3.4 di sini.
- [Mekari Talenta — Employee Self-Service](https://www.talenta.co/id/features/employee-self-service-ess)
  — presensi, pengajuan cuti, ubah shift, reimbursement, slip gaji, persetujuan
  bertingkat. Lapis 2 dan 3 di sini mengikuti urutannya.
- [BambooHR Mobile](https://www.bamboohr.com/platform/hr-data-and-reporting/mobile-app)
  — contoh yang menguatkan §3.4: aplikasinya **tidak** memuat persetujuan, penambahan
  pegawai, pelatihan, pengaturan, dan laporan. Perusahaan sebesar itu pun memilih
  sebagian.

Syarat distribusi dan alat:

- [Syarat uji tertutup Google Play](https://support.google.com/googleplay/android-developer/answer/14151465)
  — akun pribadi yang dibuat setelah 13 November 2023 wajib 12 penguji selama 14 hari
  berturut-turut sebelum boleh rilis publik. Halaman itu membatasi syaratnya pada akun
  pribadi dan tidak menyebut akun organisasi; **pembebasan untuk organisasi banyak
  disebut panduan pihak ketiga tetapi tidak dinyatakan Google secara eksplisit**, jadi
  pastikan sendiri saat mendaftar.
- [Paket EAS Expo](https://docs.expo.dev/billing/plans/) — paket gratis mencakup
  1.000 pengguna aktif bulanan untuk pembaruan OTA; 97 pegawai jauh di bawah itu.
  Angka paket berbayar berubah-ubah, periksa halaman harganya saat dibutuhkan.

## 10. Riwayat keputusan

Draf pertama dokumen ini (14 Desember 2026, pagi) mengusulkan **PWA yang dipasang**,
bukan native, dengan alasan: layarnya sudah ada sebagai React, dan yang hanya bisa
dibeli native — lokasi latar belakang dan pengenalan wajah — justru ditolak desain
presensi HCIS sendiri.

Owner memutuskan native pada hari yang sama. Yang berubah karena itu: teknologi
(§2.1), biaya dan jalur distribusi (§2A), jalur masuk token di API yang kini wajib
(§2A butir 2), dan urutan langkah (§8). **Cakupan fiturnya tidak berubah** — enam
fitur R1 di §3.1 sama persis seperti saat disepakati.
