# Domain Glossary

**Status:** DISCOVERY

Istilah pada UI, API, database, dokumentasi, dan test harus menggunakan definisi yang sama.

## Istilah ekosistem SQ Suite

Ditetapkan di [SQ-Hub ADR-0014](https://github.com/sabilulquran/SQ-Hub/blob/main/docs/architecture/adr/0014-sq-suite-ecosystem-structure.md) (ACCEPTED 2026-11-16); daftar aplikasi dan portal ada di [STRUKTUR-001](https://github.com/sabilulquran/SQ-Hub/blob/main/docs/product/struktur-sq-suite.md) dan tidak disalin ke sini.

| Istilah | Definisi |
|---|---|
| SQ Suite | Seluruh ekosistem aplikasi Yayasan Sabilul Qur'an. Menggantikan istilah "SQ Core", yang hanya tersisa pada nama teknis dan catatan lama. |
| SQ Hub | Halaman awal dan peluncur aplikasi di `hub.sabilulquran.or.id`. Bukan nama keseluruhan. |
| Portal | Pintu masuk untuk satu kelompok pengguna dengan jenis akunnya: Portal Admin, Portal Pegawai, Portal Organ, Portal Keluarga, Portal Pelamar, Situs publik. |
| Aplikasi | Sistem yang mengurus satu bidang dan memegang data serta aturannya. HCIS adalah aplikasi; begitu juga Aset SQ, Karir SQ, dan Kirim SQ. Aplikasi lain tidak disebut "modul". |
| Modul | Bagian di dalam satu aplikasi, misalnya Cuti, Presensi, dan Payroll di dalam HCIS. |
| Wajah | Cara satu aplikasi tampil di satu portal. HCIS punya wajah Kelola dan Layanan mandiri di Portal Pegawai serta wajah Laporan di Portal Organ. |
| Platform SQ Hub | Istilah dokumen teknis untuk layanan bersama SQ Suite di repository `SQ-Hub`: SQ Hub (halaman awal dan peluncur aplikasi), Akun SQ (login), Admin SQ (akun, Application Access, peran), dan Direktori Organisasi. Tulis nama bagiannya bila yang dimaksud hanya salah satunya. |

## Istilah domain HCIS

| Istilah | Definisi awal |
|---|---|
| Employee / Pegawai | Individu yang memiliki atau pernah memiliki hubungan kerja dan menjadi principal utama untuk akses HCIS. Status aktif menentukan akses operasional. |
| Candidate / Kandidat | Individu pada proses rekrutmen yang belum menjadi pegawai. Guard dan datanya harus terpisah dari employee sampai boundary hire/activation yang diterima. Kandidat adalah pengguna Karir SQ (Portal Pelamar), bukan HCIS. |
| Employment / Hubungan Kerja | Hubungan formal seorang person/employee dengan satu legal entity untuk periode tertentu. Kontrak, assignment, payroll, leave, dan status statutory dapat bergantung pada employment ini. |
| Employment Action / Tindakan Kepegawaian | Perubahan administratif bermakna historis seperti penempatan, promosi, demosi, mutasi, perpanjangan kontrak, atau perubahan kompensasi yang menghasilkan record effective-dated dan audit. |
| Decision Document / Surat Keputusan | Dokumen pendukung/dasar administratif bagi suatu employment action. Nomor dan file dokumen bukan pengganti structured effective-dated domain fact. |
| Perjanjian Kerja (PK) | Kontrak kerja antara YSQ dan pegawai; dasar mulai kontrak dan perpanjangan kontrak. Berbeda dari Surat Keputusan: nomor, jenis, dan field-nya terpisah (EMP-010, D-08). |
| Employment Term / Masa Kepegawaian | Periode effective-dated dalam satu employment dengan satu status kepegawaian (mis. kontrak ke-2, tetap). Perpanjangan membuat term baru; term lama tidak dihapus. DRAFT (EMP-005 Package 1). |
| Placement / Penempatan | Record effective-dated yang menyatakan unit dan jabatan tempat employee bekerja dalam satu employment (utama atau tambahan). Bukan authority ORG-004; incumbency tetap milik ORG-004. DRAFT (EMP-006 Package 1). |
| Baseline / Data Awal Kepegawaian | Record employment/term/placement pertama yang dibentuk dari employee master saat migrasi; menandai bahwa riwayat sebelum tanggal baseline tidak tercatat. DRAFT. |
| Legal Entity / Badan Hukum | Boundary organisasi formal yang dapat memiliki struktur ORG-004, site, employment, payroll, leave, dan attendance scope sendiri bila ORG-007 diaktifkan. Bukan sinonim tenant SaaS. |
| Entity Context / Konteks Entitas | Legal entity yang berlaku untuk satu data bisnis, selalu diturunkan dari employment dan tidak pernah dari account/employee. Konteks yang tidak terselesaikan berarti akses ditolak. DRAFT (ORG-007, ADR-0005). |
| Unit | Bagian organisasi tempat pegawai ditugaskan. Struktur dan kewenangannya perlu diverifikasi. |
| Position / Posisi | Jabatan atau fungsi organisasi yang dapat memengaruhi akses dan approval. |
| Job Classification / Klasifikasi Jabatan | Kelas pekerjaan effective-dated dengan kode stabil (mis. `FUNC_GURU`) yang menjadi kunci tabel tunjangan payroll. Hidup di luar change set ORG-004, tidak menyimpan nilai uang, dan tidak memberi approval authority. DRAFT (ORG-011). |
| Grade / Golongan | Tingkat klasifikasi yang opsional dan hanya membawa urutan (`rank_order`) untuk tampilan dan laporan. Tidak menyimpan nominal dan tidak menjadi dasar gaji pokok; skala gaji pokok tetap pendidikan terakhir x MKG (PAY-003). DRAFT (ORG-011). |
| Direct Manager / Atasan Langsung | Pegawai yang ditetapkan sebagai atasan operasional utama untuk approval tertentu. Tidak selalu identik dengan role aplikasi. |
| Organization Snapshot | Satu change set ORG-004 yang memuat struktur efektif bertanggal; identitas snapshot tidak sama dengan ordered external version/cursor. |
| Organization Directory | Projection read-only fakta struktur yang bersumber dari HCIS untuk pencarian, navigasi, integrasi, dan distribusi lintas aplikasi (Direktori Organisasi di platform SQ Hub); bukan editor/master kedua dan bukan pemilik workflow aplikasi. |
| Stable Business Identifier | Identifier domain yang dimaksudkan bertahan lintas versi/snapshot; tidak boleh disamakan otomatis dengan primary-row id. |
| Organ Yayasan | Pembina, Pengurus, atau Pengawas Yayasan Sabilul Qur'an. Keanggotaan organ dicatat di platform SQ Hub, bukan di HCIS, dan tidak memberi permission HCIS. Organ masuk lewat Portal Organ. |
| Board Access / Akses Panel Organ Yayasan | Izin membaca `/board` dan governance summary: akun `FOUNDATION_BOARD` aktif, atau akun `EMPLOYEE` aktif dengan role Panel Organ Yayasan (`board.read`) yang efektif. ACCEPTED (ORG-010). |
| Governance Summary | Ringkasan agregat read-only HCIS untuk organ yayasan: wajah Laporan HCIS, ditampilkan di Portal Organ (SQ-Hub ADR-0012; di dokumen lama disebut "Ringkasan Yayasan", SQ-Hub ADR-0009). Kontrak HUB-IMPL-021 v1. Tanpa data pribadi. ACCEPTED (ORG-010). |
| Role | Kelompok kewenangan tingkat tinggi, misalnya pegawai atau super admin. |
| Peran dari jabatan (AUTH-015) | Peran yang dipegang seseorang karena ia memegang (utama atau Plt) jabatan yang ditautkan ke peran itu di struktur terbit hari ini. Pindah otomatis bersama jabatan; tidak pernah membawa permission `access.*`. Lawannya: pemberian langsung. |
| Permission | Kemampuan spesifik terhadap aksi/resource. Permission lebih presisi daripada role. |
| Policy | Aturan otorisasi yang menilai actor, aksi, dan resource. |
| Approval Request | Permintaan bisnis yang membutuhkan satu atau lebih keputusan. |
| Approval Step | Tahap berurutan atau paralel yang harus diputuskan oleh approver tertentu. |
| Approver | Actor yang berwenang memutuskan satu approval step. |
| Requester | Actor yang mengajukan permintaan. |
| Audit Event | Catatan append-oriented mengenai aksi, actor, waktu, target, dan metadata aman. |
| Working Day | Hari yang dihitung sebagai hari kerja berdasarkan kalender, jadwal, unit, dan aturan yang berlaku. |
| Leave Balance | Hak cuti yang tersedia setelah memperhitungkan entitlement, penggunaan, koreksi, dan periode. Untuk Cuti Tahunan: jumlah entri ledger (`leave-balance-ledger.md`, LEAVE-011). |
| Shift | Definisi jam/pola kerja seperti jam mulai, jam selesai, grace/tolerance, dan konteks lokasi yang menjadi expectation schedule; bukan bukti bahwa pegawai benar-benar hadir pada jam tersebut. |
| Work Schedule / Jadwal Kerja | Penetapan shift/OFF kepada pegawai pada tanggal atau pola periode tertentu. Backend dapat versioned/effective-dated walau operator memakai bahasa Jadwal. |
| Attendance Event | Bukti kehadiran atau aktivitas terkait kehadiran pada waktu tertentu. |
| Attendance Daily Result | Hasil resolusi kehadiran untuk satu employee/work date berdasarkan schedule, evidence, approved leave/permission, dan correction/justification yang berlaku; detail provenance tetap dapat ditelusuri. |
| Payroll Component | Definisi semantik baris payroll, misalnya earning, deduction, atau employer cost. Bukan nilai aktual pegawai pada periode tertentu. |
| Recurring Compensation | Assignment kompensasi berulang/effective-dated pada employment, misalnya gaji pokok atau tunjangan tetap. |
| Payroll Adjustment | Penambahan/pengurangan satu periode atau koreksi terkontrol dengan alasan, actor, source, dan audit. |
| Employer Cost / Company Cost | Biaya yang ditanggung pemberi kerja untuk payroll period dan tidak otomatis menjadi take-home pay pegawai. |
| Statutory Profile | Fakta effective-dated pada employee/employment yang diperlukan untuk perhitungan statutory, misalnya klasifikasi pajak/BPJS/risk bila kebijakan memerlukannya. |
| Payroll Period | Periode perhitungan dan penerbitan payroll; window input dapat memakai cutoff yang berbeda dari bulan kalender bila kebijakan menetapkan. |
| Payslip | Dokumen hasil payroll untuk satu pegawai dan satu periode dengan akses sangat terbatas. |
| Loan | Pinjaman pegawai dengan principal, tenor/cicilan, status, approval, dan rekonsiliasi. |
| Masa kritis | LEAVE-009: rentang tanggal (pekan ujian, PPDB, pembagian rapor, akhir tahun ajaran) yang ditetapkan HC untuk seluruh yayasan atau satu unit. Cuti Tahunan dan cuti terencana yang beririsan dengannya tidak diblokir; pegawai diperingatkan dan masa kritisnya dicatat pada pengajuan. Sejak D-12 (2026-11-18) tidak ada tahap tinjauan HC tambahan: kepala unit yang menyetujui yang bertanggung jawab. |
| Tinjauan masa kritis | LEAVE-009, **dihapus 2026-11-18 (D-12)**: dulu keputusan setuju/tolak oleh HC pemegang mandat persetujuan (`leave.hc.approve`) atas cuti di masa kritis. Tinjauan yang sudah diputus tetap tersimpan sebagai riwayat. |
| Pinjaman / Kasbon | LOAN-001: pinjaman pegawai tanpa bunga. Pokok (principal) dibayar dalam tenor 3/6/12 cicilan bulanan. "Kasbon" dan "pinjaman" adalah hal yang sama. |
| Pencairan | LOAN-001: Keuangan menyerahkan uang pinjaman yang sudah disetujui; saat itu jadwal cicilan ditetapkan dan tidak dapat diubah. |
| Cicilan / Angsuran | LOAN-001: satu baris jadwal per bulan. Pembayaran mengisi cicilan paling awal lebih dulu. |
| Sisa pinjaman | LOAN-001: pokok dikurangi jumlah pembayaran yang berlaku (tidak dikoreksi). |
| Pelunasan | LOAN-001: pembayaran sebesar sisa pinjaman; pinjaman menjadi Lunas. |
| Reimbursement | REIMB-001: penggantian biaya kerja yang sudah dibayar pegawai, berdasarkan bukti dan batas kategori. Satu klaim berisi 1–10 baris biaya. |
| Klaim (reimbursement) | REIMB-001: pengajuan penggantian biaya; mulai sebagai draf, lalu disetujui atasan langsung dan approver unit lewat APR-001. |
| Verifikasi Keuangan | REIMB-001: Keuangan memeriksa bukti dan menetapkan nominal disetujui per baris (boleh lebih kecil dari yang diklaim, dengan alasan). |
| Bukti (receipt) | REIMB-001: berkas PDF/JPG/PNG yang menunjukkan pembayaran; disimpan terenkripsi tanpa nama berkas asli. |
| Field Assignment / Tugas Luar | Tugas harian pegawai di luar lokasi kerja tanpa menginap (paling lama 7 hari), diajukan pegawai dan disetujui lewat APR-001 (ATT-015). Yang disetujui menjadi status kehadiran `field_assignment` pada hari kerja tanpa scan; tidak pernah membuat punch. |
| Remote Work / WFH/WFA | Bekerja dari rumah atau lokasi lain untuk satu hari, diajukan per hari dan disetujui lewat APR-001 (ATT-015). Yang disetujui menjadi status kehadiran `remote_work` pada hari kerja tanpa scan. |
| Schedule Change Request / Ubah Jadwal | Permintaan pegawai mengganti shift-nya sendiri pada satu tanggal (ATT-015), berbeda dari Tukar Shift dengan rekan (ATT-008). Setelah disetujui, HC menerapkannya sebagai versi roster terbit. |
| Business Trip / Perjalanan Dinas | Penugasan pegawai ke luar tempat kerja untuk jangka tertentu, diajukan pegawai dan disetujui lewat APR-001 (TRIP-001). Tidak memuat biaya; biaya diklaim lewat REIMB-001 dengan menautkan perjalanannya. Sejak surat tugasnya terbit, hari kerja yang tertutup perjalanan menjadi status kehadiran `business_trip` ("Dinas") bila tidak ada cuti; tidak pernah membuat punch (TRIP-001 Paket 2). |
| Performance Review Cycle / Siklus Penilaian | Satu periode penilaian kinerja (bulanan atau tahun ajaran) dengan rubrik yang dibekukan saat siklus dibuka (PERF-001). |
| Rater / Penilai | Pegawai yang menilai kinerja seorang pegawai pada satu siklus: atasan langsung menurut struktur yang disnapshot saat pegawai masuk siklus, atau pegawai yang ditunjuk HC. |
| Predicate / Predikat Kinerja | Hasil akhir penilaian kinerja (A Sangat baik, B Baik, C Cukup, D Kurang) yang dihitung dari rata-rata berbobot skala 1–4 dan berlaku setelah disahkan HC. Belum dipakai payroll. |
| Assignment Letter / Surat Tugas | Surat bernomor yang diterbitkan HC untuk perjalanan dinas yang sudah disetujui. Tercatat di register dokumen DOC-001 (`document_kind = ASSIGNMENT`); nomor tidak pernah didaur ulang. |
| Training Program / Program Pelatihan | Wadah pelatihan internal dengan sesi terjadwal, peserta, dan daftar hadir per sesi (TRAIN-001). Kehadiran sesi bukan presensi kerja. |
| Employee Document / Dokumen Pegawai | EMP-011: pindaian dokumen pribadi pegawai (KTP, KK, NPWP, BPJS, ijazah, transkrip, sertifikat, SIM, paspor, SKCK, surat sehat, lainnya) dengan tanggal terbit dan berakhir. Status `PENDING_REVIEW`, `VERIFIED`, `REJECTED`, `WITHDRAWN`, `REPLACED`, `REMOVED`. Berbeda dari surat yang diterbitkan HCIS (DOC-001/DOC-002) dan dari register PK/SK (EMP-010). |
| Employee-Document Storage Boundary / Batas Penyimpanan Berkas Dokumen Pegawai | EMP-011 D-01: satu tempat penyimpanan berkas dokumen pegawai (arsip EMP-011 dan lampiran EMP-010), terenkripsi di database HCIS dan hanya diakses lewat port `EmployeeFileStore`. |
| Employee Card / Kartu Pegawai | EMP-012: kartu identitas pegawai ukuran CR80 (cetak dan digital) bernomor `KP-YYMM-NNNN` dengan cetakan ke-n, masa berlaku, dan QR ke halaman cek keaslian. Datanya dibekukan saat terbit; status `ACTIVE`, `REPLACED`, `REPORTED_LOST`, atau `REVOKED`. |
| Card Check Code / Kode Cek Kartu | EMP-012: kode acak 10 karakter Crockford base32 pada QR kartu pegawai; membuka halaman cek keaslian publik yang membaca status kartu dan status kepegawaian saat itu juga. Tidak diturunkan dari NIP. |
| Training Record / Catatan Pelatihan | Riwayat resmi pelatihan per pegawai: internal (dibuat saat program ditutup) atau eksternal (diajukan pegawai, diverifikasi HC), dengan jam pelatihan dan sertifikat opsional (TRAIN-001). |
| Notification | Pesan yang dipicu event melalui kanal seperti in-app, email, atau WhatsApp. |
| Help Article / Artikel Bantuan | HELP-001: FAQ (tanya-jawab) atau panduan singkat satu layanan di Pusat Bantuan, pada satu topik tetap, berstatus draf, terbit, atau arsip. Pegawai hanya membaca yang terbit. |
| Committee / Kepanitiaan | ORG-012: penugasan sementara lintas unit untuk satu kegiatan (PPDB, ujian, wisuda, Ramadhan, acara) dengan periode, susunan panitia dari pegawai, dan SK penetapan. Bukan unit organisasi, bukan tugas tambahan (`ADDITIONAL` placement), dan tidak memberi kewenangan persetujuan. |
| SK Panitia | ORG-012: surat keputusan penetapan susunan panitia; terbit di register DOC-001 dengan kode nomor `SKP`, atau dicatat nomor dan tanggalnya bila ditandatangani di luar HCIS. |
| Help Contact / Kontak HC | HELP-001: kanal resmi Human Capital (WhatsApp, telepon, email, atau lokasi) yang ditampilkan di Pusat Bantuan; dikelola HC, paling banyak 20. |
| Legacy HCIS | Implementasi sebelumnya yang digunakan untuk discovery dan sumber migrasi. |
| Synthetic Data | Data buatan yang tidak berasal dari atau sengaja menyerupai data individu nyata. |

## Aturan terminologi

- Jangan menggunakan `user` ketika yang dimaksud secara spesifik adalah employee atau candidate.
- Jangan menyebut aplikasi lain di SQ Suite sebagai "modul", dan jangan memakai "SQ Core" di dokumen hidup atau teks yang dilihat pengguna.
- Bedakan role, position, dan direct manager.
- Bedakan status request dari status approval step.
- Jangan menyebut data terhapus bila sebenarnya soft-deleted, archived, atau deactivated.
- Istilah payroll dan finansial harus disetujui pemilik proses sebelum dianggap final.
