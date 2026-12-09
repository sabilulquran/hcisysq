# Panduan presensi di Pusat Bantuan — catatan kerja 2026-12-09

**Spesifikasi:** HELP-001 §8.3 dan §10 (`docs/domain/help-center.md`), ATT-006-UX2/UX3, ORG-005-3
**Diminta oleh:** Kepala HCM, agar panduan presensi bisa dibaca sebelum mencoba presensi HP.
**Batas:** tidak ada akun yang diaktifkan, tidak ada Clock in/out, tidak ada perubahan data production, tidak ada kalkulasi production. Inspeksi production hanya read-only (`BEGIN TRANSACTION READ ONLY … ROLLBACK`).

## 1. Temuan

| # | Temuan | Bukti (2026-12-09) |
| --- | --- | --- |
| T1 | `/app/help` menampilkan "Panduan sedang disiapkan" karena **tidak ada satu artikel pun yang terbit**: 87 artikel, semuanya `DRAFT`. | `SELECT status, count(*) FROM help_articles` → `DRAFT 87`. Menjawab V12 OPS-CLOSE-001. |
| T2 | Isi awal Kehadiran (7 artikel, semuanya draf awal versi 1 yang belum disentuh HC) menjelaskan layar presensi HP lama: tombol "1. Baca GPS / 2. Buka kamera / 3. Ambil foto", kotak "Persiapan presensi", klarifikasi hanya untuk tanggal terlambat/belum lengkap/tidak hadir, dan tidak menyebut beda scan diterima dengan hasil kalkulasi. | Teks 0130 dibandingkan dengan `ClockFlow.tsx`, `EmployeeMobileAttendancePage.tsx`, `EmployeeAttendancePage.tsx`, `attendanceClarification.ts`; md5 judul dan isi di production sama persis dengan teks 0130. |
| T3 | Layar Clock In/Out menulis "Lokasi pada jadwal: belum terhubung … presensi ini akan ditandai untuk ditinjau" hanya dari lokasi **shift**, padahal server memakai lokasi **unit** bila shift kosong (ORG-005-3). Bila HC memasang lokasi pada unit, layar tetap memperingatkan hal yang tidak terjadi. Kehadiran › Rincian hari ini punya celah yang sama ("Lokasi: Tidak ditetapkan"). | `geofence-location.ts`, `mobileReadiness.hasWorkLocation/workLocationSource` sudah dikirim API tetapi tidak dibaca layar. |
| T4 | Pesan galat lokasi menyuruh "coba Baca GPS lagi"; tombolnya kini bernama "Coba baca lokasi lagi". | `mobileCapture.ts` |
| T5 | Dialog kamera tertahan di "Membuka kamera..." di browser audit. Ini perilaku perangkat/izin browser audit (getUserMedia tidak selesai), bukan perubahan kode; panduan kini memberi langkah bila itu terjadi. Foto, potong 1:1, pratinjau, GPS, dan pengiriman **belum dibuktikan di perangkat nyata** dan tidak diuji di sini (dilarang mengirim presensi production). | Laporan audit browser 2026-12-09. |

## 2. Yang diubah

- **Migration `0188_help_center_attendance_guide.sql`**: mengoreksi 4 artikel Kehadiran (panduan, lupa absen, di luar area, kamera/lokasi gagal) dan menambah 2 FAQ (Belum dihitung / Ada scan baru; sinyal putus). Semua tetap `DRAFT`/`SEED`; tidak ada yang tampil ke pegawai sampai HC menerbitkannya. Suntingan HC tidak pernah ditimpa (HELP-001 §8.1/§8.3).
- **`/app/help?topik=attendance`** membuka topik Kehadiran langsung. Tautan **Panduan** di header Kehadiran dan **Panduan presensi** di Clock In/Out.
- **Keterangan lokasi** di Clock In/Out dan Kehadiran mengikuti lokasi yang benar-benar dipakai server (shift, lalu unit, lalu "belum terhubung" dengan peringatan tinjauan).
- Pesan galat lokasi menyebut tombol yang ada.

Isi panduan pegawai yang baru (ringkas): tempat membuka (Beranda, Clock In/Out, Kehadiran/Hadir); izin kamera dan lokasi, alamat https; ambil foto → atur 1:1 → pratinjau akhir → kirim satu kali; Clock out lalu cek Riwayat; presensi HP langsung dihitung saat terkirim, sedangkan scan mesin menunggu Kalkulasi HC (Belum dihitung / Ada scan baru); klarifikasi hari ini atau 7 hari ke belakang, Justifikasi vs Koreksi waktu; kamera/lokasi gagal; lokasi belum terhubung dan tanda Perlu ditinjau HC; Belum dihitung / Ada scan baru; jangan mengirim presensi kedua tanpa memeriksa Riwayat — gunakan Coba ulang pengiriman yang sama.

## 3. Alur HCM (layar admin)

Pusat Bantuan tidak memuat bantuan ruang admin (HELP-001 §2), jadi alur HC dicatat di sini.

| Kebutuhan | Layar | Yang dilakukan |
| --- | --- | --- |
| Menerbitkan panduan | `/admin/help`, filter topik Kehadiran | Baca tiap artikel (bertanda "Draf awal — perlu ditinjau"), sunting bila perlu, tekan Terbitkan per artikel. Setelah terbit, pegawai melihatnya di `/app/help?topik=attendance`. Isi kontak HC di tab Kontak agar kartu "Hubungi Human Capital" tidak kosong. |
| Memantau scan hari ini | `/admin/attendance/daily` (Pantauan Hari Ini) | Scan mesin dan HP beserta pengecualian. |
| Meninjau presensi HP yang ditandai | `/admin/attendance/action-queue` (Perlu Tindakan) dan Laporan dan Kalkulasi › Data Transaksi, filter Perlu ditinjau | Presensi tetap tersimpan; bila perlu diperbaiki, lewat koreksi beralasan. |
| Menghitung status resmi | `/admin/attendance/reports` (Laporan dan Kalkulasi) | Pilih lingkup dan tanggal, jalankan Kalkulasi, tinjau tabel. Presensi HP sudah dihitung saat terkirim (`materializeAttendanceResult` di rute clock); scan mesin baru dihitung lewat Kalkulasi. Sampai dihitung, pegawai melihat "Belum dihitung"; scan yang masuk sesudah hasil dibuat memberi tanda "Ada scan baru" sampai dihitung ulang. Jumlah "belum dihitung" berubah setiap hari; angka saat audit bukan angka tetap. |
| Memutus klarifikasi pegawai dan koreksi HC | `/admin/attendance/corrections` (Perbaikan Absen) | Pengajuan pegawai dan input HC dalam satu daftar. Terima alasan (justifikasi) atau Perbaiki jam (koreksi). Menyetujui menghitung ulang tanggal itu; scan asli tidak diubah. |

## 4. Konfigurasi lokasi akun Kepala HCM yang kurang

Read-only, 2026-12-09:

- Kepala HCM (unit primer **Human Capital Management**) memakai shift **"Yayasan Umum — Reguler"** dan **"Yayasan Umum — Rabu"** sejak 2026-10-24. **Kedua shift tidak memilih lokasi kerja** (masing-masing dipakai 8 pegawai).
- **Tidak satu pun dari 51 unit** pada struktur terbit yang berlaku ("Kursi Staf Kasir untuk peran kasbon", 2026-11-10) terhubung ke lokasi kerja, termasuk Human Capital Management dan induknya.
- Lokasi kerja yang ada hanya dua, keduanya aktif dengan titik dan radius 60 m: **Pesantren Tahfizh Sabilul Qur'an** dan **SDIT Tahfizh Sabilul Qur'an**. Shift "Regular" (0 pegawai) memakai lokasi Pesantren.

Akibatnya setiap presensi HP Kepala HCM — dan seluruh pegawai yang shiftnya tanpa lokasi — tercatat `unassigned_location` dan ditandai **perlu ditinjau HC**. Ini bukan kegagalan presensi; presensinya tetap tersimpan.

**Keputusan yang diperlukan (bukan keputusan agent):** di titik mana staf Yayasan Umum bekerja — salah satu dari dua lokasi yang ada, atau kantor lain. Langkah aman setelah HC memutuskan, tanpa menyentuh data lain:

1. Bila kantornya belum terdaftar: `/admin/attendance/settings/locations` → tambah lokasi dengan titik (lat/long) dan radius. Mulai dari radius yang sama (60 m) dan periksa titiknya di peta sebelum menyimpan.
2. Pilih satu cara pemasangan:
   - **Shift (paling cepat):** `/admin/attendance/shifts` → edit "Yayasan Umum — Reguler" dan "Yayasan Umum — Rabu" → Lokasi kerja (absen HP) → pilih lokasinya, Berlaku mulai = besok (default). Berlaku untuk semua pemakai kedua shift (8 pegawai masing-masing), versi shift lama tetap tersimpan.
   - **Unit (lebih rapi untuk jangka panjang):** pasang lokasi pada unit induk Yayasan Umum (atau Human Capital Management saja) lewat change set struktur organisasi; unit di bawahnya mewarisi. Butuh validasi dan terbit change set dengan pemeriksa kedua.
3. Verifikasi tanpa mengirim presensi: buka `/app/attendance/clock` dengan akun Kepala HCM → Rincian jadwal dan lokasi. Setelah rilis PR ini, baris "Lokasi pemeriksaan" harus menyebut nama lokasi (dari shift) atau "lokasi unit Anda", dan peringatan tinjauan hilang. Uji presensi nyata pertama dilakukan Kepala HCM sendiri.

**Batas yang diketahui (sudah ada sebelum PR ini):** `/attendance/me/workforce` membaca lokasi untuk tanggal kalender hari ini, sedangkan rute clock memakai `resolveMobileWorkDate` yang dapat memilih shift kemarin untuk shift malam setelah tengah malam. Untuk shift lintas hari, label lokasi bisa berbeda dari lokasi yang diperiksa server pada jam-jam itu. Tidak berdampak pada shift Yayasan Umum (07.00–17.00).

**Ketidakselarasan dokumen yang dicatat:** ATT-014 (`docs/domain/attendance-report-calculation.md`) menyatakan kehadiran tidak dihitung otomatis, tetapi rute clock HP menghitung hasil tanggal itu segera setelah menyimpan. Panduan pegawai mengikuti perilaku kode yang berjalan. Penyelarasan dokumen ATT-014 di luar lingkup PR ini.

## 5. Bukti uji

- Web: `npm run typecheck:web` lulus; `npm run lint:web` 0 error; `npm run test:web` 113 berkas / 893 tes lulus (termasuk `topicFromParam`, `helpTopicHref`, `clockLocationView`).
- API: seluruh migration sampai 0188 diterapkan ke database lokal bersih (PostgreSQL 16); `help.postgres.test.ts` + `help.test.ts` 19 tes lulus, termasuk dua tes baru 0188 (koreksi draf tetap belum ditinjau; terbitan yang belum disimpan HC disunting dengan versi naik; suntingan dan arsip HC dibiarkan; baris CRLF tetap cocok; jalan ulang tidak menggandakan apa pun).
- Production read-only: md5 judul dan isi keempat artikel sama dengan teks lama di migration; migration terakhir yang diterapkan 0187, jadi 0188 satu-satunya migration tertunda.
- Browser: lihat deskripsi PR (mobile 390 px dan desktop).

## 6. Rilis

Rilis per fitur lewat OPS-MI8-REL-001: build bundle `build-mi8-release.yml` pada SHA merge, `scripts/mi8/release-mi8.sh` dry-run bersih, backup database sebelum migration 0188, gate kandidat, rollback otomatis bila verifikasi gagal, tidak pada jam 19 UTC. Migration hanya menyentuh `help_articles`, `help_article_revisions`, `help_audit_events` untuk artikel Kehadiran yang masih teks awal. Setelah rilis, artikel tetap draf: HC menerbitkannya dari `/admin/help`.
