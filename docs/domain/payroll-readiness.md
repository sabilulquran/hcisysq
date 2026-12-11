# Kesiapan Data Payroll (pemeriksaan sebelum periode dibuka)

**Status:** ACCEPTED untuk implementasi. Keputusan bertanda `DRAFT` adalah default agent 2026-12-10, menunggu konfirmasi process owner.  
**Specification:** PAY-005  
**Related:** PAY-003 (`payroll-calculation-v1.md`), PAY-003-THR (`payroll-thr.md`), EMP-005, AUTH-011, ENG-LIST-001  
**Pola acuan:** pemeriksaan "Ready to pay" pada Dynamics 365 Human Resources: data pegawai diperiksa sebelum payroll berjalan, bukan ditemukan rusak di tengah perhitungan.

HCIS sudah memiliki mesin PAY-003, tetapi belum pernah menjalankan satu periode pun. Data pegawai yang dibaca mesin (profil kompensasi, kepegawaian, rekening, PTKP, BPJS) diisi bertahap dan belum pernah diuji oleh perhitungan sungguhan. PAY-005 menambahkan **gerbang validasi di depan perhitungan**: setiap pegawai yang akan dibayar periode bulanan diperiksa kelengkapan dan konsistensi datanya, dengan tautan ke halaman tempat datanya diperbaiki.

## 1. Cakupan

Termasuk:

- pemeriksaan per pegawai dan per periode atas data yang dibaca PAY-003 untuk periode **bulanan** (`REGULAR`);
- gerbang pada transisi `DRAFT → COLLECTING` (§4);
- pemeriksaan ulang saat periode bulanan dihitung dan saat diajukan, agar data yang berubah sesudah periode dibuka tetap tertangkap (R8);
- sidik data induk per hasil perhitungan, dibandingkan saat diajukan, agar perubahan pada kepegawaian yang tetap di periode sesudah perhitungan terakhir juga tertangkap (R10);
- layar admin "Kesiapan Data Payroll" dengan ringkasan per unit, daftar per pegawai, tautan perbaikan, dan ekspor CSV (§6).

Di luar cakupan:

- **rumus perhitungan**: PAY-005 tidak mengubah satu pun rumus PAY-003. Pemeriksaan yang berasal dari mesin memanggil mesin apa adanya (§3.2);
- **iuran BPJS Ketenagakerjaan**: dibangun terpisah sebagai PAY-006 (`payroll-bpjs-ketenagakerjaan.md`); kepesertaan kosong bukan temuan kesiapan;
- **periode THR** (R2);
- penyimpanan hasil pemeriksaan (R4).

## 2. Aktor dan permission

Tidak ada permission baru. Pemeriksaan dapat dibaca oleh pemegang salah satu permission berikut (`READINESS_READER_PERMISSIONS` di `routes.ts`, sama di `authorization.ts` web):

| Permission | Pemegang (bundle) | Alasan |
|---|---|---|
| `payroll.periods.manage` | HC | yang membuka periode |
| `payroll.profiles.manage` | HC | yang memperbaiki profil kompensasi |
| `payroll.calculate` | HC | yang menjalankan perhitungan |
| `payroll.inputs.manage` | HC | yang mengisi input periode |

Direktur, Keuangan, pembaca laporan, dan Super Admin tidak membuka layar ini (R5). Tautan perbaikan hanya ditampilkan bila akun boleh membuka halaman tujuannya (`canAccessAdminPath`) **dan** boleh menulis perbaikannya (`canFollowFix`): profil dan NIK `payroll.profiles.manage`, kepegawaian dan penempatan `employment.manage`, kebijakan `payroll.policies.manage`, input periode `payroll.inputs.manage`. Selain itu temuan tetap tampil dengan nama tempat perbaikannya, tanpa tautan.

## 3. Pemeriksaan

### 3.1 Populasi

Populasi sama persis dengan `loadEmployments` di `calculation.ts`: kepegawaian yang tidak dibatalkan, legal entity sama dengan periode, `started_on ≤ akhir periode`, `ended_on` kosong atau `≥ awal periode`. Kategori pada tanggal gajian dipilih dengan logika yang sama (term terakhir yang berlaku pada tanggal gajian). Pegawai yang ikut perhitungan adalah yang kategorinya ada di `CATEGORY_BY_TERM` (TETAP, PERCOBAAN, KONTRAK, KONTRAK_HONORER, LEPAS); tes unit menjaga kesamaan daftar ini.

Perbedaannya, laporan juga **menampilkan** orang yang dikeluarkan perhitungan tanpa tanda apa pun, supaya tidak ada yang tidak dibayar tanpa diketahui:

- kepegawaian yang masih terbuka tetapi masa kontraknya habis sebelum tanggal gajian (`TERM_LAPSED`);
- kepegawaian tanpa kategori pada tanggal gajian (`TERM_UNCLASSIFIED`);
- pegawai aktif yang dikelola HCIS tanpa catatan kepegawaian pada periode itu (`NO_EMPLOYMENT_RECORD`, hanya untuk legal entity bawaan; ORG-007 belum dibangun).

MAGANG tidak ditampilkan: di luar payroll menurut rancangan PAY-003.

### 3.2 Daftar pemeriksaan

**Menghalangi** = perhitungan pasti gagal, pegawai pasti tidak dibayar, atau angkanya pasti salah. **Peringatan** = perlu ditinjau, tetapi perhitungan tetap benar menurut data yang ada.

Kode yang ditandai *(mesin)* tidak ditulis ulang: mesin PAY-003 (`calculateEmployeePayroll`) dijalankan sekali per kepegawaian dengan input periode kosong, dan blocker yang berasal dari data induk dilaporkan dengan kode mesin. Dengan begitu pemeriksaan dan perhitungan tidak dapat berbeda pendapat tentang apa yang memblokir.

#### Tingkat periode

| Kode | Tingkat | Kapan | Diperbaiki di |
|---|---|---|---|
| `POLICY_MISSING` | Menghalangi | kebijakan berversi tidak lengkap atau tidak sah pada tanggal gajian | Kebijakan payroll |
| `PPH21_SETTINGS_INVALID` | Menghalangi | isi `PPH21_SETTINGS` yang berlaku tidak sesuai bentuk | Kebijakan payroll |
| `PPH21_TER_REQUIRED` | Menghalangi | PPh21 ditanggung yayasan aktif tetapi tabel `PPH21_TER` tidak ada atau tidak sah | Kebijakan payroll |
| `PPH21_TER_MISSING` | Peringatan | tabel `PPH21_TER` tidak ada dan PPh21 ditanggung yayasan tidak aktif (laporan PPh21 tidak dapat dibuat) | Kebijakan payroll |

#### Per pegawai: kepegawaian (EMP-005)

| Kode | Tingkat | Kapan | Diperbaiki di |
|---|---|---|---|
| `TERM_LAPSED` | Menghalangi | tidak ada kategori pada tanggal gajian, kategori terakhir adalah kategori payroll yang sudah berakhir, dan kepegawaian masih terbuka | Kepegawaian & kontrak |
| `SERVICE_END_UNRESOLVED` | Menghalangi | kepegawaian berakhir dengan tanggal `UNKNOWN` dan kategorinya ikut perhitungan (blocker perhitungan sendiri) | Kepegawaian & kontrak |
| `SERVICE_START_MISSING` | Menghalangi | TMT tidak tercatat | Kepegawaian & kontrak |
| `SERVICE_NOT_STARTED` *(mesin)* | Menghalangi | TMT setelah tanggal gajian | Kepegawaian & kontrak |
| `SERVICE_END_UNRESOLVED` | Peringatan | kepegawaian berakhir dengan tanggal `UNKNOWN` di luar perhitungan (kategori kosong, habis, atau belum diklasifikasikan); satu-satunya temuan baris itu. Baris impor baseline pegawai yang sudah keluar berbentuk begini dan masuk populasi setiap bulan, sehingga tidak boleh menahan periode | Kepegawaian & kontrak |
| `TERM_UNCLASSIFIED` | Peringatan | kategori kosong atau `BELUM_DIKLASIFIKASIKAN` pada tanggal gajian | Kepegawaian & kontrak |
| `STARTS_AFTER_PAY_DATE` | Peringatan | belum ada kategori yang berlaku sampai tanggal gajian dan masa kerja mulai sesudahnya (pegawai baru; ikut periode berikutnya) | Kepegawaian & kontrak |
| `LEFT_BEFORE_PAY_DATE` | Peringatan | kontrak dan kepegawaian berakhir sebelum tanggal gajian (tidak ikut periode ini) | Kepegawaian & kontrak |
| `CONTRACT_END_MISSING` | Peringatan | KONTRAK atau KONTRAK_HONORER tanpa tanggal berakhir (PKWT wajib berjangka) | Kepegawaian & kontrak |
| `CONTRACT_ENDS_IN_PERIOD` | Peringatan | kontrak berakhir di dalam periode dan kepegawaian tidak berakhir bersamanya | Kepegawaian & kontrak |
| `PLACEMENT_MISSING` | Peringatan | tidak ada penempatan utama pada tanggal gajian | Penempatan |
| `NO_EMPLOYMENT_RECORD` | Peringatan | pegawai aktif tanpa kepegawaian pada periode (§3.1) | Kepegawaian & kontrak |

#### Per pegawai: profil kompensasi (PAY-003 §3.3)

| Kode | Tingkat | Kapan | Diperbaiki di |
|---|---|---|---|
| `PROFILE_MISSING` | Menghalangi | tidak ada profil yang berlaku pada tanggal gajian | Profil kompensasi |
| `EDUCATION_NOT_MAPPED` *(mesin)* | Menghalangi | pendidikan kosong atau tidak ada di skala | Profil kompensasi |
| `MKG_OUT_OF_SCALE` *(mesin)* | Menghalangi | MKG di luar tabel skala | Kebijakan payroll |
| `UNIT_NOT_MAPPED` *(mesin)* | Menghalangi | unit profil tidak dikenal kebijakan pengali | Profil kompensasi |
| `WORK_PATTERN_NOT_MAPPED` *(mesin)* | Menghalangi | pola kerja tidak ada di kebijakan | Profil kompensasi |
| `POSITION_NOT_MAPPED` *(mesin)* | Menghalangi | jabatan tidak ada di kebijakan tunjangan | Profil kompensasi |
| `BANK_ACCOUNT_MISSING` | Menghalangi | nomor rekening atau nama pemilik kosong | Profil kompensasi |
| `BANK_ACCOUNT_INVALID` | Menghalangi | nomor rekening bukan angka (spasi, titik, dan tanda hubung diperbolehkan) atau di luar 6–20 digit | Profil kompensasi |
| `BANK_ACCOUNT_SHARED` | Menghalangi | digit rekening yang sama tercatat pada pegawai lain (blocker tingkat periode PAY-003 §5.4 yang belum diterapkan perhitungan) | Profil kompensasi |
| `PTKP_MISSING` | Menghalangi | tidak satu pun profil orang itu memuat status PTKP | Profil kompensasi |
| `PTKP_UNKNOWN` | Menghalangi | status PTKP orang itu tidak dikenali tabel TER (atau pola `TK/0..3`, `K/0..3` bila TER belum dimuat) | Profil kompensasi |
| `PTKP_CONFLICT` | Menghalangi | dua kepegawaian orang yang sama membawa PTKP berbeda | Profil kompensasi |
| `BPJS_ACTIVE_DATE_MISSING` | Menghalangi | bergaji, segmen `PPU_YAYASAN` tanpa tanggal aktif (iuran diam-diam nol) | Profil kompensasi |
| `PROFILE_UNIT_DIFFERS` | Peringatan | unit profil berbeda dari unit penempatan utama | Profil kompensasi |
| `PROFILE_OLDER_THAN_PLACEMENT` | Peringatan | penempatan tercatat berubah setelah profil dibuka | Profil kompensasi |
| `BANK_NAME_MISSING` | Peringatan | nama bank kosong (dicetak daftar transfer) | Profil kompensasi |
| `BANK_HOLDER_DIFFERS` | Peringatan | kata-kata nama pemilik rekening dan nama pegawai tidak saling memuat | Profil kompensasi |
| `BPJS_NOT_REGISTERED` | Peringatan | bergaji, segmen `BELUM_TERDAFTAR` | Profil kompensasi |
| `BPJS_STARTS_AFTER_PAY_DATE` | Peringatan | bergaji, tanggal aktif BPJS setelah tanggal gajian | Profil kompensasi |
| `TEACHING_HOURS_MISSING` | Peringatan | PENDIDIK bergaji tanpa jam mengajar per pekan | Profil kompensasi |
| `PERFORMANCE_RATE_MISSING` | Peringatan | bergaji, masa kerja ≥ 12 bulan, kedua persentase kinerja kosong, dan sambungan PERF-001 mati | Profil kompensasi |
| `TAX_IDENTITY_MISSING` | Peringatan | NIK belum tercatat (dibutuhkan 1721-A1 dan e-Bupot, bukan perhitungan bulanan) | NIK/NPWP |
| `LEAVING_WITHOUT_PRORATION` *(mesin)* | Peringatan | berhenti di tengah periode tanpa faktor prorata; diselesaikan dengan input periode | Input periode |
| `SPECIAL_QUALIFICATION_NEGATIVE` *(mesin)* | Peringatan | kualifikasi khusus negatif tanpa penyesuaian; diselesaikan dengan input periode | Input periode |
| `PJ_MEDIA_COUNT_MISSING` *(mesin)* | Peringatan | profil membawa tarif per konten Pj. Media; jumlah kontennya diisi per periode (PAY-003 §5.6). Di dalam periode kode yang sama **menghalangi** | Input periode |

Honorer dan pekerja lepas (KONTRAK_HONORER, LEPAS) dibayar per kehadiran dan per jam (PAY-003 §5.2), sehingga BPJS, jam mengajar, dan persentase kinerja tidak diperiksa untuk mereka. Tarif per konten Pj. Media diperiksa untuk siapa pun yang memilikinya, bergaji maupun tidak.

Dua blocker Pj. Media lain (`PJ_MEDIA_INPUT_CONFLICT`, `PJ_MEDIA_RATE_MISSING`) hanya dapat timbul dari input periode yang sudah diketik, sedangkan pemeriksaan ini selalu berjalan dengan input kosong, jadi keduanya tidak pernah muncul di layar ini.

PTKP dinilai **per orang**, sama dengan laporan PPh21 (`pph21.ts`): status boleh tercatat di profil kepegawaian mana pun milik orang itu; pengecualian PPh21 pada salah satu profilnya mengecualikan orang itu (PTKP dan NIK tidak diperiksa); dan bila TER harian pegawai tidak tetap (P10, PAY-003 §7.5) menyala dan semua kepegawaian berbayarnya honorer/lepas, PTKP tidak diperlukan.

Pesan temuan tidak memuat nominal, nomor rekening, NIK, atau nilai PTKP.

## 4. Kapan dijalankan dan keputusan

1. **Otomatis** saat HC menjalankan "mulai kumpulkan input" (`start_collecting`, `DRAFT → COLLECTING`) pada periode bulanan, setelah tabel transisi mengizinkan aksi itu dan sebelum periode berpindah state.
2. **Otomatis setiap kali periode bulanan dihitung** (`calculate`, R8): aturan yang hanya dimiliki PAY-005 menjadi blocker pada hasil pegawai yang terkena.
3. **Otomatis saat periode bulanan diajukan** (`submit`, R8, R10): pemeriksaan lengkap dijalankan lagi sesudah tabel transisi mengizinkan pengajuan; temuan menghalangi menolak pengajuan. Lalu populasi dan sidik data induk run perhitungan terakhir dibandingkan dengan data sekarang.
4. **Kapan saja** dari layar atau `GET /payroll/readiness?month=YYYY-MM`. Bila periode bulanan bulan itu sudah ada, tanggal periodenya yang dipakai; bila belum, dipakai awal/akhir bulan dan tanggal gajian bawaan tanggal 25 (`createPeriod`).

| # | Keputusan (`DRAFT`, default agent 2026-12-10) | Alasan |
|---|---|---|
| R1 | Temuan **menghalangi** menolak pembukaan periode (`409 PAYROLL_READINESS_BLOCKED`); pegawai tidak dikeluarkan diam-diam dari periode | PAY-003 fail closed di tingkat periode (§5.4: periode tidak dapat diajukan bila ada blocker), dan `calculation.ts` sengaja tidak membuang pegawai yang datanya kurang ("Leaving them out would hide them"). Mengeluarkan pegawai berarti tidak membayar orang tanpa keputusan siapa pun. v1 tidak punya override. |
| R2 | Gerbang tidak berlaku untuk periode THR | populasi THR berbeda (masa tenggang 30 hari, kategori berhak sendiri, PAY-003-THR) |
| R3 | "Kembalikan" dan "setujui buka ulang" yang berakhir di `COLLECTING` tidak digerbang | periode itu sudah pernah dibuka; menolaknya justru menahan perbaikan. Perhitungan dan pengajuan berikutnya tetap memeriksa (R8). |
| R4 | Hasil tidak disimpan; dihitung saat diminta | tidak perlu migration atau tabel baru; hasil selalu mencerminkan data terkini |
| R5 | Pembaca: `payroll.periods.manage`, `payroll.profiles.manage`, `payroll.calculate`, `payroll.inputs.manage` | yang membuka periode dan yang memperbaiki datanya; layar memuat nama dan NIP tetapi tidak memuat angka |
| R6 | Daftar per pegawai tidak dipaginasi (§8) | dibatasi jumlah pegawai satu bulan, seperti PAY-003 §7.1 |
| R7 | Audit pada setiap pemeriksaan gerbang dan setiap ekspor CSV; membaca layar tidak diaudit | sama dengan pola laporan PAY-003; gerbang adalah keputusan, ekspor membawa data keluar |
| R8 | Aturan yang hanya dimiliki PAY-005 (`READINESS_ONLY_BLOCKING`: `TERM_LAPSED`, `BANK_ACCOUNT_MISSING`, `BANK_ACCOUNT_INVALID`, `BANK_ACCOUNT_SHARED`, `PTKP_MISSING`, `PTKP_UNKNOWN`, `PTKP_CONFLICT`, `BPJS_ACTIVE_DATE_MISSING`) diperiksa lagi **setiap kali periode bulanan dihitung**, di dalam transaksi perhitungan. Pegawai yang terkena **ditandai**: temuan menjadi blocker pada baris hasilnya, sehingga blocker periode naik dan pengajuan tertolak (`PAYROLL_BLOCKERS_PRESENT`). Perhitungan tidak ditolak seluruhnya. Blocker ditambahkan sesudah semua angka final (termasuk PPh21 ditanggung yayasan) dan diberi tanda `readiness: true`; pembacaan PPh21 dari hasil tersimpan (laporan PPh21, selisih PPh21 THR atas gaji bulan yang sama, `reports.ts loadPph21SourceRows`) tidak menghitung blocker bertanda itu, sehingga tidak satu angka pun berubah. Kode yang sudah dinaikkan mesin (rekening kosong pada nilai dibayar positif) tidak digandakan dan tidak bertanda. Kepegawaian yang keluar dari populasi perhitungan karena kontraknya habis (`TERM_LAPSED`) mendapat baris hasil tanpa angka yang membawa blocker itu, sama dengan `PROFILE_MISSING`. Saat **diajukan**, pemeriksaan lengkap dijalankan lagi dan temuan menghalangi menolak pengajuan (`409 PAYROLL_READINESS_BLOCKED`), karena perubahan profil atau kepegawaian sesudah perhitungan terakhir tidak meninggalkan blocker di hasil tersimpan (hanya perubahan input yang membuat perhitungan basi). Pengajuan juga membandingkan kepegawaian yang ikut perhitungan menurut data sekarang dengan isi run perhitungan terakhir; bila ada yang masuk (kontrak diperpanjang, pegawai baru dicatat terlambat) atau keluar (akhir kepegawaian sebelum awal periode dicatat terlambat), pengajuan ditolak `409 PAYROLL_CALCULATION_STALE` dengan jumlahnya. Perubahan **di dalam** kepegawaian yang tetap di populasi sesudah perhitungan terakhir (akhir di tengah periode, kategori lain, profil diubah) ditangkap R10 | konsisten dengan alur PAY-003: `calculation.ts` sudah menyimpan blocker per pegawai dan tidak membuang pegawai yang datanya kurang; menolak seluruh perhitungan akan menyembunyikan angka pegawai lain yang datanya benar. Kode lain yang menghalangi sudah menjadi blocker perhitungan sendiri (`CALCULATION_OWNED_BLOCKING`); tes unit menjaga setiap kode menghalangi berada di tepat satu daftar |
| R10 | Setiap hasil periode bulanan menyimpan **sidik data induk** yang dibaca perhitungan (`payroll_results.master_snapshot`, migration 0191, `master-snapshot.ts`): tiga digest md5 atas (1) kepegawaian: mulai, mulai masa kerja, akhir, dasar dan ketelitian akhir, legal entity, jenis staf, dibatalkan atau tidak, dan apakah orangnya masih punya kepegawaian dengan yayasan yang sama sesudah akhir periode (rehire yang dicatat atau dibatalkan sesudah perhitungan menentukan Pasal 17 atau TER untuk PPh21 ditanggung yayasan, §7.2); (2) ketentuan kerja yang berlaku pada tanggal gajian: id dan kategori; (3) profil kompensasi yang berlaku pada tanggal gajian: seluruh kolom kecuali tanggal tutup dan kolom pencatatan. Sidik diambil di awal transaksi perhitungan, sebelum populasi dan profil dibaca, sehingga perubahan yang masuk selama perhitungan berjalan terbaca sebagai perubahan (alarm palsu yang meminta satu hitung lagi, bukan perubahan yang lolos). Saat **diajukan**, sidik run terakhir dibandingkan dengan data sekarang; bila ada yang berbeda, pengajuan ditolak `409 PAYROLL_CALCULATION_STALE` berisi `masterData: { changed, employment, term, profile, unrecorded }` (jumlah saja). Hasil tanpa sidik (dihitung sebelum R10) atau kepegawaian yang tidak lagi tercatat dihitung `unrecorded` dan ikut menolak (gagal tertutup). Profil penerus yang mulai **sesudah** tanggal gajian hanya menutup profil yang berlaku dan bukan perubahan. Periode THR tidak menyimpan sidik dan tidak diperiksa (R2). Sengaja lebih ketat daripada mesin (`DRAFT`): akhir kepegawaian yang jatuh sesudah periode, jenis staf, dan kolom profil yang tidak dibaca mesin tetap dihitung perubahan, sehingga paling banyak meminta satu hitung ulang. Karena profil disidik dari seluruh barisnya, migration berikut yang menambah kolom pada `payroll_compensation_profiles` membuat periode bulanan yang sudah dihitung dan belum diajukan harus dihitung ulang; catat itu di catatan rilis migration tersebut. Pemeriksaan berjalan pada pool sebelum transaksi transisi, sama dengan R8; perubahan yang masuk di antara keduanya (jendela milidetik) tidak tertangkap | perubahan seperti ini tidak meninggalkan blocker di hasil tersimpan, tidak menggeser populasi, dan bukan perubahan input, sehingga tanpa sidik periode dapat diajukan dengan angka yang dihitung dari data lama. Digest, bukan salinan data, agar rekening dan angka profil tidak tersalin ke baris hasil. Hanya data induk yang dibaca untuk kepegawaian itu; input periode tetap dijaga aturan "perhitungan lebih baru dari setiap input" PAY-003 |
| R9 | "Sahkan" tidak digerbang ulang | Direktur tidak dapat memperbaiki data induk; jalannya adalah "kembalikan". Data yang berubah antara diajukan dan disahkan belum tertangkap; menggerbang sahkan adalah tindak lanjut bila diperlukan |

Asumsi lain (`DRAFT`):

- A1. Nomor kartu BPJS Kesehatan tidak disimpan dan tidak dibaca mesin, sehingga tidak diperiksa.
- A2. NIK kosong hanya peringatan: perhitungan bulanan tidak membacanya; 1721-A1 dan e-Bupot membutuhkannya.
- A3. Rekening sah = 6 sampai 20 digit setelah spasi, titik, dan tanda hubung dibuang.
- A4. Nama pemilik rekening dianggap cocok bila kata-kata nama yang lebih pendek semuanya ada pada nama yang lebih panjang (tanpa membedakan huruf besar dan tanda baca).

## 5. API

| Method | Path | Permission | Keterangan |
|---|---|---|---|
| GET | `/payroll/readiness?month=YYYY-MM` atau `?periodId=<uuid>` (`&format=csv`) | salah satu dari R5 | tepat satu dari `month`/`periodId`; `409 PAYROLL_READINESS_NOT_APPLICABLE` untuk periode THR |
| POST | `/payroll/periods/:periodId/transitions` `{ action: "start_collecting" }` | `payroll.periods.manage` (tidak berubah) | periode bulanan dengan temuan menghalangi: `409 PAYROLL_READINESS_BLOCKED` berisi jumlah pegawai dan temuan, bukan daftar nama |
| POST | `/payroll/periods/:periodId/transitions` `{ action: "submit" }` | `payroll.submit` (tidak berubah) | sesudah precondition PAY-003 (hasil terbaru, tanpa blocker) lolos: periode bulanan dengan temuan menghalangi ditolak `409 PAYROLL_READINESS_BLOCKED`, bentuk sama; populasi berubah sesudah perhitungan terakhir ditolak `409 PAYROLL_CALCULATION_STALE` berisi `population: { added, removed }` (R8); data induk kepegawaian yang tetap di periode berubah sesudah perhitungan terakhir ditolak `409 PAYROLL_CALCULATION_STALE` berisi `masterData: { changed, employment, term, profile, unrecorded }` (R10) |
| GET | `/payroll/employments?employmentId=<uuid>` | tidak berubah | penyaring baru untuk tautan dari layar ini ke profil kompensasi |

Rute baru tercatat di manifest AUTH-011 (`docs/domain/AUTH-011-admin-route-permissions.json`).

## 6. Layar

`/admin/payroll/readiness` (menu Payslip → "Kesiapan Data Payroll"):

- pilihan bulan (atau periode lewat `?periodId=` dari halaman periode), tombol periksa ulang, unduh CSV;
- status: periode dapat dibuka atau belum;
- kartu ringkasan: diperiksa, ikut perhitungan, siap, menghalangi, peringatan saja;
- temuan tingkat periode;
- tabel per unit (klik untuk menyaring);
- daftar per pegawai dengan saringan status, unit, jenis temuan, dan pencarian nama/NIP; setiap temuan menautkan ke halaman perbaikan bila akun boleh membukanya. Tampilan berupa kartu sehingga terbaca di ponsel.

Tautan perbaikan: profil → `/admin/payroll/reference?tab=profiles&employment=<id>` (pegawai langsung terpilih); kepegawaian → `/admin/employees/<id>?tab=kepegawaian`; penempatan → `?tab=penempatan`; NIK → `/admin/payroll/pph21-annual`; kebijakan → `/admin/payroll/reference?tab=policies`; input periode → halaman periode.

Halaman daftar payroll menautkan ke layar ini; halaman periode `DRAFT` bulanan menampilkan pemberitahuan sebelum dibuka dan tautan saat pembukaan ditolak.

CSV: BOM UTF-8, CRLF, kolom NIP, Nama, Unit, Kategori, Status pegawai, Tingkat, Kode, Temuan, Diperbaiki di; satu baris per temuan dan satu baris per pegawai yang siap. Sel dinetralkan dari formula (`quoteCsvCell`); NIP dipertahankan sebagai teks.

## 7. Privasi dan audit

- Temuan hanya memuat kode, tingkat, dan pesan tanpa nominal, nomor rekening, NIK, atau PTKP. NIK dibaca sebagai "ada atau tidak" (`nik_sealed IS NOT NULL`); nilai tersegel tidak pernah dibuka.
- `payroll.period.readiness_checked` (setiap pemeriksaan gerbang buka dan ajukan, lolos atau ditolak): `pay_date`, `can_open`, jumlah pegawai/temuan, jumlah per kode, dan `transition` (`start_collecting` atau `submit`); untuk `submit` juga `population_added`, `population_removed`, dan `master_data_changed` (R10). Tanpa nama, NIP, atau rekening.
- `payroll.period.calculated` periode bulanan memuat `readiness_blocker_count`: jumlah blocker yang ditambahkan pemeriksaan ini (R8).
- `payroll.readiness.exported` (setiap unduhan CSV): `pay_date`, `row_count`.
- Kedua payload lolos pemeriksaan kunci terlarang tabel audit payroll (PAY-003 §8).

## 8. Pengecualian ENG-LIST-001

Daftar per pegawai dikirim utuh tanpa paginasi server: satu laporan = satu bulan, dibatasi jumlah pegawai legal entity (sekitar 100 saat ini), dan ringkasan per unit serta status "dapat dibuka" harus dihitung atas seluruh populasi. Penyaringan dilakukan di layar. Bila jumlah pegawai melewati 1.000, pengecualian ini ditinjau ulang.

## 9. Kegagalan dan rollback

- Gagal memuat data (database tidak tersedia) pada gerbang: transisi gagal dengan 500 dan periode tetap `DRAFT` (fail closed).
- Gagal memuat data saat hitung atau ajukan: perhitungan di-rollback seluruhnya, atau pengajuan gagal 500; periode tetap di state semula.
- Rilis R8: periode bulanan yang sudah terbuka atau dibuka ulang akan mendapat blocker R8 dari data lama yang belum pernah lolos PAY-005 (v1 tanpa override). Sebelum rilis, jalankan `GET /payroll/readiness` untuk setiap periode bulanan yang sedang terbuka; per 2026-12-10 belum ada periode yang pernah dibuka di production.
- Rilis R10: hasil yang dihitung sebelum migration 0191 tidak punya sidik, sehingga periode bulanan yang sudah dihitung harus dihitung sekali lagi sebelum dapat diajukan (`unrecorded`). Per 2026-12-10 belum ada periode yang pernah dibuka di production.
- Rollback R10: revert PR lalu `ALTER TABLE payroll_results DROP COLUMN master_snapshot` (komentar `-- Down:` migration 0191). Revert kode tanpa menjatuhkan kolom juga aman: kolom nullable tidak dibaca siapa pun.
- Rollback R8: revert PR. Tidak ada migration, tabel, atau permission baru; audit event yang sudah tercatat tetap valid sebagai riwayat. Tanpa PR ini, `start_collecting` kembali tanpa gerbang dan blocker PAY-003 tetap menahan pengajuan. Revert R8 saja mengembalikan pemeriksaan ke "sekali saat dibuka"; baris hasil yang sudah memuat blocker R8 tetap sah sebagai riwayat dan hilang dari angka periode pada perhitungan berikutnya.

## 10. Tes

- `apps/api/test/payroll-readiness.test.ts`: setiap kode, ringkasan per unit, urutan, payload audit tanpa data pribadi, CSV, kesamaan `PAYROLL_TERMS` dengan `CATEGORY_BY_TERM`, dan pembagian setiap kode menghalangi antara `READINESS_ONLY_BLOCKING` dan `CALCULATION_OWNED_BLOCKING` (R8).
- `apps/api/test/payroll-calculation.integration.test.ts` (R8): sesudah periode dibuka, rekening dikosongkan, PTKP diubah, dan kontrak lewat; perhitungan menandai pegawai tanpa mengubah satu angka atau baris hasil pun, pengajuan melihat perubahan sesudah perhitungan terakhir (termasuk pegawai yang masuk atau keluar populasi), blocker hilang setelah datanya diselesaikan, dan selisih PPh21 THR membaca baris gaji bertanda blocker R8 sama seperti sebelumnya.
- `apps/api/test/payroll-calculation.integration.test.ts` (R10): akhir kepegawaian di tengah periode, kategori lain, dan profil dikoreksi tertangkap walau blocker dan populasi tidak berubah; profil penerus yang berlaku pada tanggal gajian dan ketentuan kerja yang diganti (tutup lalu buka, seperti layar admin) tertangkap; rehire sesudah perhitungan untuk orang yang kepegawaiannya berakhir di periode tertangkap; profil penerus sesudah tanggal gajian tidak; hitung ulang membersihkan; hasil tanpa sidik gagal tertutup; hasil THR tidak menyimpan sidik. `apps/api/test/payroll-master-snapshot.test.ts`: perbandingan dan pesan. `apps/api/test/payroll-foundation-migration.test.ts`: kolom migration 0191.
- `apps/api/test/payroll-readiness.integration.test.ts`: PostgreSQL sungguhan, populasi, `TERM_LAPSED`, `PROFILE_MISSING`, `PTKP_MISSING`, `BANK_ACCOUNT_SHARED`, CSV, dan query legal entity bawaan.
- `apps/api/test/payroll-routes.test.ts`: izin rute, validasi query, CSV dan auditnya, gerbang 409 saat buka dan ajukan, populasi berubah saat ajukan, data induk berubah saat ajukan (R10), pemeriksaan ajukan baru berjalan sesudah precondition PAY-003 lolos, THR tidak digerbang, kembalikan tidak digerbang.
- Web: `payrollReadiness.test.ts`, `AdminPayrollReadinessPage.test.tsx`, `authorization.test.tsx`.

Semua data tes sintetis.
