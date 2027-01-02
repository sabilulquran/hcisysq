# HCIS-AUDIT-001 — Audit kesiapan HCIS sebelum akses diperluas

**Tanggal:** 7 Desember 2026
**Rilis yang diaudit:** `hcis-3e3dace1-20261203` (berjalan di produksi sejak 4 Des 2026 06:17 WIB)
**Basis kode:** `main` pada `e253e4f7`
**Melengkapi:** OPS-READY-001 (`docs/operations/hcis-readiness-gates-2026-10-16.md`) dan
OPS-CLOSE-001 (`docs/development/hcis-closure-list.md`). Dokumen ini tidak menggantikan keduanya;
ia menambahkan bukti bertanggal untuk butir-butir yang sebelumnya hanya berstatus "kode selesai".

## 1. Pertanyaan yang dijawab

Mana modul HCIS yang benar-benar siap dipakai 97 pegawai, mana yang baru terbukti di uji, dan mana
yang terhalang sesuatu di luar kode. Jawabannya dipisahkan karena ketiganya sering tertukar:
"sudah di-merge" bukan "sudah dirilis", dan "sudah dirilis" bukan "sudah pernah dipakai".

## 2. Cara audit dijalankan, dan apa yang tidak disentuh

Audit ini **tidak menulis apa pun ke produksi**. Yang dipakai:

- **Produksi: hanya baca.** `ssh mi8vps-root`, `psql` sebagai pemilik basis data, seluruhnya
  `SELECT`. Tidak ada akun diaktifkan, tidak ada undangan dikirim, tidak ada presensi dikirim,
  tidak ada baris pegawai diubah, tidak ada fitur produksi dinyalakan untuk keperluan audit.
- **Salinan sintetis terisolasi.** Cluster PostgreSQL sendiri di `127.0.0.1:55432`, basis data
  `hcis_audit`, 158 migrasi dijalankan dari nol, lalu diisi dua akun sintetis
  (`pegawai.audit@example.invalid` dan `admin.audit@example.invalid`) dan dua pegawai sintetis.
  Akun kedua memegang **seluruh** izin di tabel `permissions`, supaya layar admin terlihat
  sebagaimana operator yang berwenang melihatnya, bukan sebagai pesan izin.
- **API sungguhan, bukan stub.** Sapuan browser berjalan terhadap `apps/api` yang sebenarnya di
  `127.0.0.1:3001` di atas basis data sintetis itu. Sapuan pertama yang memakai stub dibuang:
  "temuan"-nya ternyata bentukan stub, bukan perilaku aplikasi.
- **Setiap tulis diblokir di browser.** Semua permintaan non-GET selain `/api/auth/login`,
  `/logout`, `/csrf` dijawab 403 oleh harness sebelum meninggalkan browser. Laporan sapuan
  mencatat "Tidak ada permintaan tulis selain login", yang berarti tidak ada satu pun pengajuan
  yang terkirim bahkan secara tidak sengaja.

## 3. Bukti yang dikumpulkan

| Bukti | Hasil |
|---|---|
| Uji API terhadap skema sungguhan (158 migrasi, cluster terisolasi) | **291 berkas / 3283 uji lulus**, 91 dilewati |
| Uji web (Vitest) | **110 berkas / 853 uji lulus** |
| Inventaris rute dari `apps/web/src/router.tsx` | **109 rute**: 3 publik, 35 pegawai, 71 admin |
| Sapuan browser terhadap API sungguhan, 3 lebar (320/390/1440) untuk pegawai, 2 (390/1440) untuk admin | **327 baris: 288 ok, 39 baris bergalat konsol di 18 rute**; **0 pengecualian JS, 0 halaman kosong, 0 respons 5xx** |
| Isi 39 baris bergalat itu | hanya `Failed to load resource`: 226× 404, 16× 409, 4× 400 — ID sintetis yang memang tidak ada dan basis data kosong. Tidak satu pun galat aplikasi |
| Lebar layar | **147 pemeriksaan, 1 gagal**: `/admin/attendance/adms/jobs` pada 390px meluber 144px |
| Batas izin | **71/71 rute admin menolak** pegawai biasa: layar "404 Halaman tidak tersedia — Alamat ini tidak tersedia untuk account Anda…", API menjawab 403 |
| Penjagaan kirim ganda | setiap layar yang menulis menonaktifkan tombolnya selama permintaan berjalan; satu-satunya `type="submit"` tanpa penjagaan adalah tombol **cari** di `AdminEmployeesPage.tsx` (tidak menulis) |

Metrik produksi (7 Des 2026, hanya baca):

| Angka | Nilai | Artinya untuk kesiapan |
|---|---|---|
| Pegawai aktif | 97 | populasi sasaran |
| Akun | 81, dengan **5 aktif** dan 74 diundang | HCIS belum dibuka; aktivasi adalah langkah terakhir |
| Pegawai aktif tanpa atasan langsung | **95 dari 97** | rantai persetujuan mode `LEGACY` gagal tertutup |
| Unit tanpa `leave_approver` | **7** | sama |
| `organization_rollout_settings` | **0 baris** | persetujuan masih mode `LEGACY` (ORG-004) |
| Presensi harian | 2 842 baris; 48–53 pegawai per hari kerja; ADMS terakhir masuk 7 Des 07:53 WIB | jalur mesin hidup dan sehat |
| Pemetaan PIN ADMS | 65 | 32 pegawai aktif belum terpetakan ke mesin |
| Payslip | 5 202 | impor PAY-001 sudah berjalan |
| Artikel Help | 87 | Pusat Bantuan terisi |
| Notifikasi dalam aplikasi | 65 | jalur notifikasi hidup |
| Cuti, tukar shift, WFH/dinas luar, dokumen pegawai, nomor surat, surat terbit, SK, periode payroll | **0 baris semuanya** | belum pernah dipakai seorang pun |
| Lembur | 1 | sekali, oleh penguji |
| Permintaan dokumen HC | 1 | sekali, oleh penguji |
| Klarifikasi presensi | 0 | belum pernah dipakai |

## 4. Tabel kesiapan

Status yang dipakai:

- **HIDUP** — sudah dipakai di produksi dengan data nyata.
- **SINTETIS** — lulus uji otomatis dan sapuan browser di atas data sintetis; belum pernah dipakai
  dengan data nyata oleh seorang pun.
- **MENUNGGU DATA** — kodenya SINTETIS, tetapi alurnya tidak dapat selesai di produksi sampai data
  HCM dilengkapi.
- **MENUNGGU KEPUTUSAN** — ada pertanyaan yang hanya owner yang boleh menjawab.

| Modul (jumlah rute) | Status | Bukti | Penghalang | Tindakan | Pemilik |
|---|---|---|---|---|---|
| Presensi mesin / ADMS (17 admin) | **HIDUP** | 2 842 baris harian, ADMS masuk 7 Des 07:53 WIB, 48–53 pegawai/hari | 32 pegawai aktif belum punya pemetaan PIN | lengkapi pemetaan PIN sebelum akses diperluas | HC |
| Presensi saya + jam masuk (3 pegawai) | **HIDUP** | layar presensi dirilis `3e3dace1`, 123/123 pemeriksaan browser produksi 4 Des | — | — | — |
| Payslip pegawai + admin (3) | **HIDUP** (baca) | 5 202 payslip terimpor | `payroll_periods` 0 — mesin hitung PAY-003 belum dipakai | tetap jalur impor PAY-001/002; PAY-003 menunggu parallel run | HC |
| Pusat Bantuan (2) | **HIDUP** | 87 artikel, 87 revisi | — | — | — |
| Notifikasi (1) | **HIDUP** | 65 notifikasi terkirim | — | — | — |
| Organisasi, jabatan, pegawai, impor pegawai (8 admin) | **HIDUP** | 1 439 keanggotaan, 1 111 node, 326 employment | — | — | — |
| Akses & peran (1) | **HIDUP** | 8 peran, 120 pemetaan izin, 452 audit akses | — | — | — |
| **Cuti** — tahunan, khusus, terencana, kalender, periode kritis (8) | **MENUNGGU DATA** | uji API+web lulus; sapuan browser bersih | **95 dari 97 pegawai tanpa atasan langsung; 7 unit tanpa approver**; mode `LEGACY` gagal tertutup | isi `direct_manager_employee_id` dan `leave_approver_employee_id` sebelum cuti dibuka | HC |
| **Persetujuan** (`/app/approvals`) (1) | **MENUNGGU DATA** | sama | sama — tanpa atasan, antrean selalu kosong | sama | HC |
| **Tukar shift** (2) | **SINTETIS** | lulus uji; 0 permintaan di produksi | juga terhalang rantai persetujuan | buka bersama Cuti; perbaiki pagination (§5.1) | Teknis + HC |
| **Lembur** (3) | **SINTETIS** | 1 permintaan uji di produksi | rantai persetujuan | buka bersama Cuti | HC |
| **WFH / dinas luar** (2) | **SINTETIS** | lulus uji; 0 permintaan | rantai persetujuan | buka bersama Cuti | HC |
| **Klarifikasi presensi** (2) | **SINTETIS** | 0 klarifikasi | **perbedaan spesifikasi vs rilis (§6)** | keputusan owner | Owner |
| **Data Saya** (1) | **SINTETIS** | sapuan bersih di 320/390/1440 | belum pernah dibuka pegawai | — | — |
| **Kalender** (1) | **SINTETIS** | sapuan bersih | — | — | — |
| **Dokumen pegawai + permintaan dokumen** (4) | **SINTETIS** | 1 permintaan uji; 0 dokumen, 0 surat terbit | — | — | — |
| **Nomor surat** (2) | **SINTETIS** | 0 nomor terbit | penerbit/urutan nomor belum disiapkan | siapkan `letter_issuers` dan penghitung sebelum dibuka | Sekretariat |
| **SK / dokumen keputusan** (1) | **SINTETIS** | 0 SK | — | — | — |
| Dinas luar & uang muka, pinjaman, reimbursement, penghargaan, kinerja, pelatihan, kepanitiaan, pengumuman, kartu pegawai (18) | **SINTETIS** | sapuan bersih, 0 baris di semuanya | rantai persetujuan untuk yang memakai approval | buka bertahap sesudah Cuti terbukti | HC |
| Portal Organ (`/board`) (1) | **SINTETIS** | sapuan bersih | — | — | — |
| Layanan antar-aplikasi (`/app/services`, `/admin/services`) (4) | **SINTETIS** | sapuan bersih | — | — | — |
| Rute publik (`/activate`, `/cek/$code`, `/verifikasi/penghargaan/$code`) | **SINTETIS** | sapuan bersih; 404 pada kode sintetis adalah perilaku yang benar | — | — | — |

## 5. Pekerjaan teknis yang ditemukan

### 5.1 Tukar shift melanggar ENG-LIST-001 (bukan penghalang rilis, tetapi harus diperbaiki)

`apps/api/src/modules/attendance/shift-swap-routes.ts` memotong diam-diam:

- ±baris 563 — daftar tukar shift milik pegawai sendiri: `LIMIT 200`, mengembalikan `{ items }`
  tanpa `page`/`pageSize`/`total`;
- ±baris 883 — antrean HC: `LIMIT 500`, bentuk yang sama.

ENG-LIST-001 menuntut pagination server-side dengan `total`, dan melarang `LIMIT` yang memotong
tanpa memberi tahu. Dengan 0 permintaan di produksi hari ini, batas itu belum pernah tersentuh;
begitu tukar shift dibuka untuk 97 pegawai, antrean HC akan memotong pada 500 tanpa tanda.
**Tidak diperbaiki di sini**: modul ini sedang ditinjau di chat review fitur yang terpisah, dan dua
perubahan pada berkas yang sama akan bertabrakan. Dicatat sebagai pekerjaan, bukan sebagai gate.

### 5.2 Satu layar admin meluber di layar ponsel

`/admin/attendance/adms/jobs` pada lebar 390px meluber 144px. Layar admin ADMS dipakai operator di
meja, jadi dampaknya kecil, tetapi 146 pemeriksaan lebar lainnya lulus — ini satu-satunya.

### 5.3 Pemetaan PIN ADMS belum lengkap

65 pemetaan untuk 97 pegawai aktif. Pegawai yang belum terpetakan tidak akan punya baris presensi
harian sama sekali, dan pada hari pertama akses diperluas itu akan terbaca sebagai "sistem tidak
mencatat saya". Ini pekerjaan data HC, bukan kode.

## 6. Yang menunggu keputusan owner: kebijakan klarifikasi presensi

> **Diputuskan 2027-01-02: owner memilih pilihan B**, dengan batasan yang direkomendasikan di bawah
> (hari libur dan tanggal tanpa jadwal ditutup). Aturannya kini ditegakkan server dan tertulis di
> ATT-011 §10.2a (`docs/domain/attendance-operational-simplification-spec.md`). Bagian ini
> dipertahankan sebagai catatan temuan; "Jangan dibuka sampai owner menjawab" di §7 sudah terjawab.

**Temuan, bukan usulan perubahan.** ATT-011 §10.2 di
`docs/domain/attendance-operational-simplification-spec.md` menulis:

> "Riwayat 30 hari dengan tombol **Ajukan klarifikasi** pada hari **Terlambat, Belum lengkap, atau
> Tidak hadir**, hari ini sampai 7 hari ke belakang."

Yang berjalan di produksi sesudah ATT-006-UX3 berbeda: tombolnya muncul pada **setiap** hari di
jendela 7 hari, termasuk hari libur dan hari yang berstatus "Hadir". Servernya
(`apps/api/src/modules/attendance/manual-correction-window.ts`) memang tidak pernah menyaring
status — `clarificationDateAllowed` hanya jendela tanggal — jadi penyaringan itu dulu hanya ada di
layar, dan hilang ketika layar dirapikan.

Hari ini tidak ada akibatnya: 0 klarifikasi pernah diajukan. Begitu 97 pegawai masuk, akibatnya
nyata. **Aturan bisnisnya tidak diubah tanpa keputusan owner.** Tiga pilihan:

| Pilihan | Yang dikerjakan | Konsekuensi |
|---|---|---|
| **A. Kembalikan penyaringan di layar** (sesuai spesifikasi apa adanya) | tombol hanya pada hari Terlambat / Belum lengkap / Tidak hadir | paling dekat dengan ATT-011; pegawai yang merasa hari "Hadir"-nya salah jam tidak punya jalan masuk |
| **B. Perbarui spesifikasi ke perilaku yang berjalan** | §10.2 ditulis ulang: klarifikasi boleh pada hari apa pun dalam 7 hari | pegawai bebas mengoreksi apa pun; beban verifikasi HC naik, termasuk klarifikasi pada hari libur |
| **C. Tegakkan di server** | server menolak tanggal yang statusnya bukan ketiga status itu | paling tegas dan paling sulit dibatalkan; menutup koreksi jam pada hari "Hadir" sepenuhnya |

**Rekomendasi: B, dengan satu batasan.** Alasannya: hari "Hadir" yang jamnya salah adalah kasus
nyata di jalur ADMS (satu scan terbaca, satu tidak), dan pilihan A menutup satu-satunya jalan
pegawai memperbaikinya. Batasannya: hari libur dan hari tanpa jadwal tetap ditutup, karena di sana
tidak ada yang bisa diklarifikasi. Keputusan tetap pada owner; sampai dijawab, perilaku yang
berjalan tidak diubah dan spesifikasi tidak ditulis ulang.

## 7. Go / no-go

**Boleh dibuka sekarang** untuk seluruh pegawai, tanpa menunggu apa pun:

- Presensi saya dan jam masuk, Riwayat presensi
- Payslip (baca)
- Pusat Bantuan, Notifikasi
- Data Saya, Kalender, Pengumuman
- Kartu pegawai

**Jangan dibuka sampai data HCM lengkap** (ini satu penghalang, bukan sepuluh — semuanya berdiri di
atas rantai persetujuan yang sama):

- Cuti (tahunan, khusus, terencana), Persetujuan, Tukar shift, Lembur, WFH/dinas luar, Dinas luar &
  uang muka, Pinjaman, Reimbursement, Kepanitiaan, Pelatihan, Kinerja

Syarat teknisnya satu kalimat: **isi `employees.direct_manager_employee_id` untuk 95 pegawai dan
`organizational_units.leave_approver_employee_id` untuk 7 unit.** Tanpa itu mode `LEGACY` gagal
tertutup dan setiap pengajuan berhenti sebelum sampai ke siapa pun.

**Jangan dibuka sampai owner menjawab:**

- Klarifikasi presensi (§6)

**Prasyarat operasional sebelum hari pertama:**

- lengkapi 32 pemetaan PIN ADMS yang kurang (§5.3)
- siapkan penerbit dan penghitung nomor surat bila modul surat ikut dibuka (§4)

## 8. Yang tidak diuji, dan sebabnya

- **Tidak ada pengujian dengan akun pegawai nyata.** Mengaktifkan akun adalah langkah peluncuran,
  bukan langkah audit; instruksi owner melarangnya secara eksplisit.
- **Tidak ada pengajuan nyata.** Semua tulis diblokir di browser, jadi yang terbukti adalah layar,
  kontrak, dan izin — bukan satu alur pengajuan sampai selesai dengan data produksi.
- **Tidak ada uji beban.** 97 pegawai masuk serentak pada hari pertama belum pernah disimulasikan.
- **Email/undangan tidak diuji.** Mengirim undangan dilarang dalam audit ini.
- **Sapuan memakai basis data kosong.** Layar daftar terbukti tidak pecah pada keadaan kosong;
  perilaku pagination pada data besar terbukti lewat uji API, bukan lewat browser.
