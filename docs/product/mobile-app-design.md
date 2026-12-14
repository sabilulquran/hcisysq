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
perjalanan dinas, checklist, persetujuan atasan. Semuanya sudah ditulis dan jalan.

Jadi **yang kurang bukan fitur, melainkan pintu masuk.** Tujuh puluh empat orang
menerima undangan dan tidak pernah masuk. Rancangan ini dinilai dari satu angka itu,
bukan dari kelengkapan daftar fitur. Aplikasi seluler yang memuat semuanya tapi tetap
tidak dibuka adalah kegagalan; aplikasi yang hanya bisa presensi tapi dipakai 97 orang
setiap pagi adalah keberhasilan.

Konsekuensinya satu hal lagi: **jangan tambah fitur baru untuk aplikasi ini.** Semua
yang ada di R1 di bawah sudah ada di HCIS hari ini.

## 2. Bentuk aplikasi: PWA yang dipasang, bukan native

| Pilihan | Yang didapat | Yang dibayar | Nilai |
| --- | --- | --- | --- |
| **PWA terpasang** (rekomendasi) | Ikon di layar HP, layar penuh tanpa bilah alamat, notifikasi dorong, kamera dan GPS, pembaruan tanpa toko aplikasi | Di iOS harus "Add to Home Screen" dulu; tidak ada lokasi latar belakang | **Dipilih** |
| React Native / Flutter | Satu basis kode untuk dua platform, akses perangkat penuh | Basis kode kedua yang harus dirawat seumur HCIS; semua tiga puluh layar ditulis ulang; rilis lewat toko aplikasi | Tidak |
| Native Android + iOS | Terbaik di tiap platform | Dua basis kode. Tidak ada tim untuk itu | Tidak |

Alasannya tiga.

**Pertama, layarnya sudah ada.** HCIS adalah React. PWA memakai layar yang sama, jadi
pekerjaannya merapikan untuk layar kecil, bukan menulis ulang.

**Kedua, yang bisa dibeli native tidak dibutuhkan.** Yang benar-benar hanya bisa native
adalah lokasi latar belakang dan pengenalan wajah. HCIS tidak memakai keduanya:
`attendance-engine-mobile.md` menyatakan foto presensi ATT-006 adalah **evidence
visual, bukan face recognition**, dan presensi selalu dimulai oleh pegawai yang membuka
aplikasi — tidak ada pelacakan diam-diam, dan memang tidak boleh ada.

**Ketiga, servernya satu ponsel.** Mi8 tidak punya ruang untuk jalur rilis kedua, dan
yayasan tidak punya orang untuk merawatnya.

Satu hal yang harus diterima: **di iPhone, notifikasi baru hidup setelah situs
ditambahkan ke Home Screen** (iOS 16.4 ke atas). Tab Safari biasa tidak bisa menerima
notifikasi. Di Android tidak ada syarat itu.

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
izin dan WFH, tukar shift, checklist orientasi dan pegawai keluar.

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

| Topik | Usulan | Catatan |
| --- | --- | --- |
| Masuk | Authorization Code + PKCE ke Akun SQ (Keycloak) | Remember Me realm staf sudah menyala sejak 11 Desember: 7 hari, idle 12 jam. Tanpa itu aplikasi minta login tiap hari |
| Kunci layar | Belakangan: passkey/WebAuthn sebagai buka cepat | Jangan di R1 |
| Notifikasi | Web Push (VAPID) | WhatsApp lewat Kirim SQ tetap jalur utama untuk yang tidak memasang. **Jangan bangun jalur notifikasi ketiga** |
| Luring | Hanya cache baca (slip bulan terakhir, jadwal hari ini, kartu pegawai) + satu antrean presensi tertunda | Antreannya sudah ada: `getOutstandingClockAttempt` di `lib/mobileCapture` |
| Pemasangan | Add to Home Screen dulu | Play Store lewat TWA (Bubblewrap, akun pengembang USD 25, Digital Asset Links) hanya bila terbukti perlu. iOS tidak lewat App Store |
| Yang belum ada | `manifest.webmanifest`, service worker, set ikon | Hari ini `apps/web` tidak punya satu pun — hanya `favicon.png`. Ini pekerjaan nyata pertama |

## 6. Risiko yang diukur dulu, bukan ditebak

1. **Sembilan puluh tujuh orang presensi di jam yang sama, di satu ponsel server.**
   Mi8 melayani sebelas layanan. Presensi membawa unggahan foto. Ukur dulu: ukuran foto
   setelah kompresi, lonjakan 07:00, dan apa yang terjadi bila unggahan gagal separuh.
2. **Kuota data pegawai.** Unduhan awal dan ukuran foto harus punya batas yang
   disepakati, bukan apa pun yang dihasilkan kamera.
3. **Jam HP bisa salah atau diubah.** Model evidence HCIS sudah benar di sini — server
   yang menentukan waktu — tapi pesannya ke pegawai harus jelas.
4. **Foto presensi adalah data pribadi.** Retensi dan siapa yang boleh melihatnya harus
   ditulis sebelum 97 orang mulai mengirim foto tiap hari.

## 7. Asumsi DRAFT

- **M-01** Bentuknya PWA, bukan native. Dibatalkan hanya bila ada kebutuhan lokasi latar
  belakang atau pengenalan wajah — keduanya hari ini ditolak desain.
- **M-02** R1 enam fitur seperti §3.1, tidak lebih.
- **M-03** Tidak masuk Play Store di R1.
- **M-04** Notifikasi dorong hanya pelengkap; WhatsApp tetap jalur yang dijamin sampai.
- **M-05** Tidak ada fitur baru yang dibuat untuk aplikasi ini; semuanya sudah ada.

## 8. Langkah berikutnya

1. Kepala HCM memutuskan §7, terutama M-02 (isi R1).
2. Ukur yang di §6 butir 1 dan 2 di Mi8 sebelum spesifikasi ditulis.
3. Tulis `MOBILE-IMPL-001` untuk R1 saja. Tidak ada kode sebelum itu.

## 9. Referensi yang dipakai

Aplikasi HR seluler yang sebanding, dibaca 14 Desember 2026:

- [GadjianKu](https://www.gadjian.com/en/features/hr-mobile-apps) — aplikasi pegawai
  terpisah dari sisi pengelola; isinya riwayat presensi, jadwal shift, saldo cuti,
  pengajuan cuti, dan slip gaji yang bisa diunduh. Pola "aplikasi pegawai saja" yang
  sama dengan §3.4 di sini.
- [Mekari Talenta — Employee Self-Service](https://www.talenta.co/id/features/employee-self-service-ess)
  — presensi, pengajuan cuti, ubah shift, reimbursement, slip gaji, persetujuan
  bertingkat. Lapis 2 dan 3 di sini mengikuti urutannya.
- [BambooHR Mobile](https://www.bamboohr.com/platform/hr-data-and-reporting/mobile-app)
  — contoh yang justru menguatkan §3.4: aplikasinya **tidak** memuat persetujuan,
  penambahan pegawai, pelatihan, pengaturan, dan laporan. Perusahaan sebesar itu pun
  memilih sebagian.

Catatan teknis:

- [Web Push di iOS](https://firt.dev/notes/pwa-ios/) — hanya untuk situs yang sudah
  ditambahkan ke Home Screen, iOS 16.4 ke atas; Background Sync tidak didukung.
- [PWA ke Google Play lewat TWA](https://developers.google.com/codelabs/pwa-in-play) —
  Bubblewrap, Digital Asset Links, dan syarat kualitas PWA.
