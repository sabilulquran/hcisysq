# Profil Kepegawaian Saya

**Status:** ACCEPTED (keputusan Kepala HCM, review HCIS kelompok 1 Data Kepegawaian, 2026-12-03). Hal yang belum diputuskan ditandai `DRAFT`.
**Spesifikasi:** EMP-013 (profil kepegawaian lengkap milik pegawai sendiri)
**Tanggal:** 2026-12-03
**Terkait:** EMP-001, EMP-003, EMP-005/EMP-006 (D-17), EMP-007, EMP-008, EMP-009, EMP-010, EMP-011, `employment-administration-package2.md` §7.3 dan §8, AUTH-011, UX-FLOW-001, ENG-LIST-001

## 1. Tujuan

Menu **Profil** di HCIS membuka profil kepegawaian lengkap milik pegawai yang sedang masuk, di HCIS. Sebelumnya menu akun HCIS hanya menautkan ke pengaturan Akun SQ di SQ Hub (`hub.sabilulquran.or.id/account`), yang mengatur akun (sandi, keamanan, sesi), bukan data kepegawaian; layar "Data Saya" hanya memuat formulir usulan dan satu area dokumen.

Paket 2 §7.3 sudah mencatat bahwa rute baca self-service atas data pegawai sendiri "adalah layar profil pegawai tersendiri". Spesifikasi ini adalah layar itu.

## 2. Keputusan

| # | Keputusan | Status |
| --- | --- | --- |
| P-01 | Menu akun HCIS memuat dua butir terpisah: **Profil kepegawaian** (`/app/profile`, hanya untuk sesi `EMPLOYEE` yang terhubung ke data pegawai) dan **Pengaturan Akun SQ** (tautan ke SQ Hub, berlabel "Sandi, keamanan, dan sesi · dibuka di SQ Hub"). Menu samping "Data Saya" menjadi **Profil Saya** dan membuka layar yang sama; `/app/my-data` dialihkan ke `/app/profile` dengan parameter yang sama supaya tautan lama tetap bekerja. | ACCEPTED (Kepala HCM) |
| P-02 | Bagian atas profil: **Informasi utama**, **Informasi sensitif**, dan **Kontak**. | ACCEPTED (Kepala HCM) |
| P-03 | **Informasi sensitif memakai jenis data yang sudah ada di HCIS**, tanpa jenis data baru: nomor identitas tersamar (empat karakter terakhir, EMP-011 D-05) dari dokumen pribadi berstatus `VERIFIED` berjenis `KTP`, `KK`, `NPWP`, `BPJS_KESEHATAN`, `BPJS_KETENAGAKERJAAN`; alamat sesuai KTP (EMP-003, `employee_addresses.kind = 'KTP'`); anggota keluarga dan tanggungan (EMP-009: relasi, nama, tanggal lahir, penanda tanggungan). Nomor lengkap tidak pernah dikirim; nomor identitas keluarga tidak dikumpulkan (Paket 2 §8). Data payroll (PTKP, rekening, identitas pajak PAY-003) **tidak** ditampilkan di profil: aksesnya diatur modul Payroll dan slip gaji. | ACCEPTED (jenis data); pemilihan atribut `DRAFT` |
| P-04 | **Kontak**: email dan telepon di data pegawai, alamat domisili yang berlaku, kontak darurat (EMP-009). | ACCEPTED |
| P-05 | **Yang melihat:** hanya pegawai bersangkutan, lewat `GET /employees/me/profile`; pegawai diambil dari sesi, tidak pernah dari permintaan, sehingga tidak ada parameter yang dapat menunjuk pegawai lain. Petugas HCM yang berwenang membaca data yang sama lewat detail pegawai di Administrasi HCIS dengan izin yang sudah berlaku (`employees.manage` untuk data induk; `employees.read.all` untuk pendidikan, keahlian, keluarga, alamat; `employee_documents.read` untuk nomor tersamar dan berkas). Atasan tidak melihat profil bawahan (EMP-011 D-09, Paket 2 §8). Otorisasi ditegakkan di API. | ACCEPTED (Kepala HCM) |
| P-06 | Mekanisme usulan perubahan (EMP-003) dan persetujuannya **tidak berubah**: alamat dan kontak tetap diusulkan dari profil dan diputuskan satu petugas HC; keluarga, pendidikan, dan keahlian tetap dicatat HC. Perubahan minimum: tombol **Ajukan perubahan** dipindah ke bagian Kontak dan Informasi sensitif di layar profil, dan nilai sekarang kini terlihat di atas formulir. | ACCEPTED |
| P-07 | Bagian berikutnya: **Kepegawaian** (ringkasan D-17, membaca `/employees/me/employment`; saat mode rollout `OFF` tampil "Riwayat kepegawaian belum diaktifkan"), **Pendidikan** dan **Keahlian & sertifikat** (EMP-007/EMP-008, catatan yang tidak dibatalkan), **Dokumen Pribadi** per jenis (EMP-011 D-17..D-19), **Perjanjian Kerja & SK** yang sudah diterbitkan (EMP-010 §4.5.5), dan **Usulan perubahan**. | ACCEPTED |
| P-08 | Membaca profil sendiri **tidak diaudit** (bukan pengungkapan ke orang lain; pola EMP-011 D-11). Unduhan berkas tetap diaudit di modulnya. | ACCEPTED |
| P-09 | Pegawai di luar pengelolaan HCIS (EMP-005 S2B) tetap dapat membaca profilnya; tombol usulan disembunyikan dan API usulan tetap menolak (409). | ACCEPTED |

## 3. Actor, prasyarat, input, state

- **Actor:** sesi `EMPLOYEE` yang akun-nya terhubung ke `employees.id`.
- **Prasyarat:** sesi aktif; akun pegawai terhubung. Akun non-pegawai (Admin, Pengurus Yayasan) mendapat 403 `EMPLOYEE_ACCOUNT_REQUIRED`; menu Profil kepegawaian tidak tampil untuk mereka.
- **Input:** tidak ada.
- **State:** hanya baca. Tidak ada transisi baru; perubahan tetap lewat EMP-003 (usulan) dan EMP-011 (usulan unggah).

## 4. API

`GET /employees/me/profile` — sesi pegawai, tanpa permission. Jawaban `Cache-Control: no-store`:

| Bagian | Isi | Sumber |
| --- | --- | --- |
| `main` | NIP, nama, status, status kepegawaian (teks master), jenis pegawai, unit, jabatan, jabatan fungsional/struktural, tanggal mulai, atasan langsung (nama), pendidikan (teks master), `managementScope` | `employees` |
| `sensitive.identityNumbers` | per jenis `KTP`/`KK`/`NPWP`/`BPJS_KESEHATAN`/`BPJS_KETENAGAKERJAAN`: `numberMasked` dari dokumen `VERIFIED` terbaru, atau `null` | `employee_documents` |
| `sensitive.ktpAddress` | alamat KTP yang berlaku hari ini (WIB) | `employee_addresses` |
| `sensitive.family` | anggota keluarga yang berlaku dan tidak dibatalkan: relasi, nama, tanggal lahir, jenis kelamin, tanggungan | `employee_family_members` |
| `contact` | email, telepon, alamat domisili yang berlaku, kontak darurat (nama, relasi, telepon, urutan) | `employees`, `employee_addresses`, `employee_family_members` |
| `education`, `skills` | catatan yang tidak dibatalkan, beserta status verifikasi | `employee_education`, `employee_skills` |

Catatan bebas (`notes`) dan alasan pembatalan yang ditulis HC tidak dikirim. Daftar keluarga, pendidikan, dan keahlian dibatasi oleh data satu pegawai (puluhan baris paling banyak) sehingga tidak dipaginasi; ini pengecualian ENG-LIST-001 yang dicatat di sini (`DRAFT`: bila lebih dari 50 baris, API mengirim 50 baris pertama menurut urutan tampilnya — keluarga per hubungan, pendidikan terbaru dulu, keahlian per jenis — dengan `truncated: true`, dan halaman menampilkan pemberitahuan "Menampilkan 50 baris pertama", sesuai ENG-LIST-001-C). Kontak darurat diambil dengan kuerinya sendiri, bukan dari daftar keluarga yang sudah dibatasi, dan membawa penandanya sendiri (`emergencyContactsTruncated`).

Kegagalan: 401 `UNAUTHENTICATED`; 403 `EMPLOYEE_ACCOUNT_REQUIRED`; 404 `EMPLOYEE_NOT_FOUND` bila baris pegawai sudah dihapus dari master.

## 5. Layar

`/app/profile` (lebar ponsel didukung; font isi 14 px, label 12 px):

1. Kepala: nama, NIP, unit · jabatan.
2. Tiga kartu: **Informasi utama**, **Informasi sensitif** (dengan keterangan "Hanya Anda dan petugas HC berwenang yang dapat melihat bagian ini"), **Kontak**. Tombol **Ajukan perubahan alamat** dan **Ajukan perubahan kontak** membuka pop-up yang ada (`?usulan=alamat|kontak`).
3. **Kepegawaian**, **Pendidikan**, **Keahlian & sertifikat**.
4. **Dokumen Pribadi**: satu baris per jenis (EMP-011 D-18) dengan jumlah dan status; baris membuka rute dalam `/app/profile/dokumen/{jenis}`.
5. **Perjanjian Kerja & SK**: dokumen yang sudah diterbitkan, dengan tombol Unduh.
6. **Usulan perubahan** (daftar yang sudah ada).

State memuat, kosong, galat, dan terlarang ditampilkan per bagian; kegagalan satu bagian tidak menyembunyikan bagian lain.

## 6. Acceptance criteria

| # | Kriteria | Bukti |
| --- | --- | --- |
| EMP-013-A | `/employees/me/profile` hanya mengembalikan data pegawai dari sesi; tanpa sesi 401, akun non-pegawai 403; tidak ada parameter yang menunjuk pegawai lain. | `employee-profile-self.postgres.test.ts` |
| EMP-013-B | Nomor identitas hanya tersamar (empat karakter terakhir) dan hanya dari dokumen `VERIFIED`; dokumen `PENDING_REVIEW`/`REJECTED` tidak muncul. | postgres test |
| EMP-013-C | Catatan HC (`notes`) dan data yang dibatalkan tidak dikirim. | postgres test |
| EMP-013-D | Menu akun memuat **Profil kepegawaian** (sesi pegawai) dan **Pengaturan Akun SQ** yang terpisah dan berlabel. | `AppShell.test.tsx` |
| EMP-013-E | `/app/my-data` dialihkan ke `/app/profile`. | router test |
