# LEAVE-012 — Aturan termin Cuti Tahunan sebagai data kebijakan

Status: ACCEPTED untuk perilaku yang diputuskan owner; butir bertanda `DRAFT` adalah asumsi yang menunggu konfirmasi.
Terkait: LEAVE-003 (hak dan batas Cuti Tahunan, `leave-policy-ysq.md`), LEAVE-003 R2 (aturan semester), LEAVE-011 (ledger saldo, `leave-balance-ledger.md`), ATT-004 (konversi tanggal kehadiran), LEAVE-008 (usulan tanggal lain).

## 1. Keputusan owner

**10 Desember 2026:** hak Cuti Tahunan tenaga non-pendidikan berubah dari 3-3-3-3 (tiga hari kerja tiap tiga bulan) menjadi **6-6 per tahun**: dua semester, masing-masing 6 hari kerja. Aturan hangus dan tidak adanya sisa yang dibawa tetap berlaku; yang berubah hanya termin, dari triwulan menjadi semester. Aturan termin harus menjadi **data kebijakan yang bisa diubah**, bukan ditanam di kode.

**17 Desember 2026:** aturan 6-6 berlaku **sejak sekarang**, bukan 1 Januari 2027. Kata owner: "dari sekarang aja". Karena satu versi harus mulai 1 Januari atau 1 Juli supaya tidak ada semester yang terbelah dua aturan (Q-2), "sekarang" dijalankan sebagai **1 Juli 2026**: semester yang sedang berjalan (Juli-Desember 2026) dibaca 6 hari, dan Januari-Juni 2026 tetap memakai aturan tiga bulan yang mencatatnya. Tanggal 1 Januari 2027 pada seed 0194 adalah asumsi `DRAFT` sesi terdahulu, bukan keputusan owner. Migration 0199 memindahkannya; perubahan datanya sudah diterapkan di production pada 17 Desember 2026.

Perilaku 6-6 sendiri sudah ada sejak LEAVE-003 R2 (25 November 2026), dengan tanggal mulai 1 Januari 2027 yang disimpan sebagai variabel lingkungan `ANNUAL_LEAVE_SEMESTER_QUOTA_EFFECTIVE_FROM`, dan batas 3 serta 6 sebagai konstanta kode. LEAVE-012 memindahkan keduanya ke tabel `leave_annual_quota_rules` (migration 0194) dan memberi HC layar untuk mengelolanya.

## 2. Model

Satu baris adalah satu **versi** aturan termin:

| Kolom | Arti |
|---|---|
| `effective_from` | tanggal cuti pertama yang dibaca dengan versi ini; berlaku sampai versi berikutnya mulai |
| `scheme` | susunan termin: `QUARTER` (Januari-Maret, April-Juni, Juli-September, Oktober-Desember) atau `SEMESTER` (Januari-Juni, Juli-Desember) |
| `period_limit_days` | hari kerja yang bisa dipakai dalam satu termin |
| `note` | dasar keputusan, wajib |
| `created_by_account_id`, `created_at` | siapa dan kapan; `NULL` untuk isi awal migration |

Isi awal migration 0194 sama dengan yang berlaku sebelum migration. Semua tanggal cuti sejak 2027 dibaca sama persis; tanggal sebelumnya juga, kecuali satu kasus sempit yang dicatat di Q-7:

| Mulai | Termin | Hari per termin | Dasar |
|---|---|---:|---|
| sejak awal (`1900-01-01`) | tiga bulan | 3 | LEAVE-003-B |
| 1 Juli 2026 (seed 0194: 1 Januari 2027, dipindahkan oleh 0199) | semester | 6 | LEAVE-003 R2; keputusan owner 10 Desember 2026 dan 17 Desember 2026 |

Aturan yang dipakai adalah versi yang berlaku pada **tanggal mulai cuti**, bukan tanggal pengajuan (LEAVE-003 R2, tidak berubah). Pemakaian tetap dicatat per tiga bulan menurut tanggal mulai cuti; satu semester membaca jumlah dua triwulannya. Karena itu tidak ada pengajuan atau entri ledger yang perlu ditulis ulang ketika versi berganti.

## 3. Siapa membaca

Setiap pembaca kuota meminta versi aturan dari tabel pada setiap permintaan (`loadAnnualLeaveQuotaRules`), jadi versi yang ditambahkan HC berlaku pada permintaan berikutnya tanpa restart:

- pengajuan, pratinjau, dan ringkasan Cuti Tahunan pegawai;
- usulan tanggal lain (LEAVE-008);
- konversi tanggal kehadiran ke Cuti Tahunan (ATT-004);
- ledger saldo (LEAVE-011): hak (`ACCRUAL`) tiap termin adalah hari per termin versi yang berlaku, dan pergantian versi memindahkan hak sebesar selisihnya, tanpa menghapus entri;
- pratinjau HC dan layar Konfigurasi Cuti.

Tabel kosong (database yang belum menjalankan 0194, atau dikosongkan manual) jatuh kembali ke `ANNUAL_LEAVE_SEMESTER_QUOTA_EFFECTIVE_FROM`, persis seperti sebelum LEAVE-012. Bila keduanya kosong, berlaku aturan tiga bulan. Variabel lingkungan itu tetap diterima tetapi tidak lagi menentukan apa pun selama tabel berisi.

## 4. Alur HC

Aktor: pemegang `leave.configuration.manage` (Admin HC). Tidak ada permission baru.

| Langkah | Endpoint | Hasil |
|---|---|---|
| Melihat versi dan aturan hari ini | `GET /admin/leave/configuration` → `annualQuota.rules`, `currentEffectiveFrom`, `source` | daftar versi, versi yang berlaku hari ini ditandai, versi yang belum mulai bisa dihapus |
| Menambah versi | `POST /admin/leave/annual-quota-rules` `{effectiveFrom, scheme, periodLimitDays, note}` | `201`; audit `leave.annual_quota_rule.created` |
| Menghapus versi yang belum mulai | `DELETE /admin/leave/annual-quota-rules/{effectiveFrom}` | `204`; audit `leave.annual_quota_rule.deleted` |

Audit masuk `access_audit_events`. Penambahan mencatat `{effectiveFrom, scheme, periodLimitDays, note}`; penghapusan juga mencatat `createdByAccountId` dan `createdAt`, karena baris itu hilang bersama catatan dan pembuatnya. Tidak ada data pegawai.

Penolakan:

| Kode | Status | Kapan |
|---|---:|---|
| `INVALID_ANNUAL_QUOTA_RULE` | 400 | body tidak valid, field asing, catatan kosong atau lebih dari 500 karakter |
| `ANNUAL_QUOTA_RULE_START_NOT_HALF_YEAR` | 400 | tanggal mulai bukan 1 Januari atau 1 Juli (Q-2) |
| `ANNUAL_QUOTA_RULE_NOT_ANNUAL_RIGHT` | 400 | jumlah hari semua termin setahun bukan 12 (Q-6) |
| `ANNUAL_QUOTA_RULE_NOT_FUTURE` | 409 | tanggal mulai hari ini atau sudah lewat; versi yang sudah berjalan tidak dihapus (Q-3) |
| `ANNUAL_QUOTA_RULE_EXISTS` | 409 | sudah ada versi yang mulai pada tanggal itu |
| `ANNUAL_QUOTA_RULE_REQUESTS_FILED` | 409 | ada pengajuan yang masih dihitung pada rentang yang akan dibaca ulang (Q-4); jumlahnya ada di `governedRequests` |
| `ANNUAL_QUOTA_RULE_NOT_FOUND` | 404 | menghapus versi yang tidak ada |
| `ANNUAL_QUOTA_RULES_NOT_SEEDED` | 409 | tabel kosong (0194 belum dijalankan atau dikosongkan); pesan untuk HC meminta menghubungi tim pengelola HCIS |

Penambahan dan penghapusan mengunci tabel aturan (`SHARE ROW EXCLUSIVE`) selama pemeriksaan, sehingga dua HC tidak bisa sama-sama lolos. Setiap transaksi yang menulis sesuatu yang diperiksa dengan aturan ini (pengajuan, penerimaan usulan tanggal LEAVE-008, konversi ATT-004, penyesuaian ledger oleh HC) membaca aturan dengan kunci `SHARE` sampai commit. `SHARE` tidak saling menghalangi, jadi pengajuan tidak saling menunggu; tetapi perubahan HC menunggu pengajuan yang sedang berjalan selesai lalu menghitungnya, dan pengajuan yang datang sesudahnya membaca versi baru. Tanpa kunci ini pengajuan yang diperiksa dengan versi lama bisa tercatat di rentang yang baru saja dibaca ulang, dan Q-4 tidak berlaku.

Daftar versi (`annualQuota.rules`) dikirim utuh tanpa paginasi. Ini pengecualian ENG-LIST-001 yang disengaja: Q-2 membatasi paling banyak dua versi per tahun, jadi daftarnya tetap pendek (puluhan baris dalam beberapa dekade).

Versi semester adalah keputusan owner, tetapi selama belum mulai tetap bisa dihapus HC (Q-3), karena owner meminta aturan ini menjadi data kebijakan yang bisa diubah. Penghapusan meminta konfirmasi di layar dan tercatat di audit lengkap dengan catatan dasar keputusannya. Sejak versi semester berjalan (1 Juli 2026), layar HC tidak lagi bisa mengubahnya: koreksinya memerlukan keputusan owner dan migration, seperti 0199.

## 5. Asumsi `DRAFT`

| # | Asumsi | Alasan |
|---|---|---|
| Q-1 | Termin semester adalah Januari-Juni dan Juli-Desember; 6 hari diberikan di awal termin (atau sejak tanggal berhak bila pegawai baru berhak di tengah termin). **Tidak lagi `DRAFT` soal tanggal:** owner menetapkan 17 Desember 2026 bahwa aturan 6-6 berlaku sejak semester berjalan, dijalankan sebagai 1 Juli 2026 (Q-2). Yang masih `DRAFT` adalah penerjemahan "sekarang" menjadi 1 Juli 2026 dan bukan 1 Januari 2026, yaitu membiarkan paruh pertama 2026 yang sudah ditutup tetap memakai aturan tiga bulan. | Susunan termin dari arahan owner; tanggalnya keputusan owner. Memundurkan ke 1 Januari 2026 akan membaca ulang setengah tahun yang sudah tutup tanpa menambah hak siapa pun. |
| Q-2 | Versi baru hanya bisa mulai 1 Januari atau 1 Juli (dijaga juga oleh CHECK di database). | Satu semester tidak pernah terbelah dua versi, sehingga tidak ada pengajuan yang dibaca dengan termin campuran. Jalur variabel lingkungan masih bisa menyebut tanggal lain; aturan pembatas semester LEAVE-003 R2 tetap menjaganya. |
| Q-3 | Hanya versi yang belum mulai yang bisa ditambah atau dihapus. Versi yang sudah berjalan tidak diubah dari layar. | Pengajuan sudah diperiksa dengan versi itu; mengubahnya diam-diam akan mengubah keputusan yang sudah diambil pegawai. Koreksi versi yang berjalan memerlukan keputusan owner dan migration. |
| Q-4 | Menambah atau menghapus versi ditolak selama ada pengajuan `in_review`/`approved` yang mulai di rentang yang akan dibaca ulang (dari tanggal versi itu sampai versi berikutnya). Usulan tanggal lain (LEAVE-008) yang belum diterima tidak dihitung: saat diterima, usulan diperiksa ulang dengan versi yang berlaku saat itu dan bisa ditolak karena batas termin. | Pengajuan itu sudah diperiksa dengan aturan lain. HC memilih tanggal yang lebih jauh, atau menunggu pengajuan itu diputus atau dibatalkan. Usulan yang belum diterima belum memakai kuota, dan bila gagal, gagalnya aman (pengajuan lama tetap). |
| Q-5 | Tidak ada entri pembuka baru, dan satu koreksi `EXPIRY`. Pemakaian yang ada dan saldo LEAVE-011 berpindah ke termin baru dengan sendirinya: pemakaian dicatat per triwulan dan semester membaca jumlah dua triwulannya; hak termin diposting sebagai selisih saat ledger dibaca. | Hak termin Juli-Desember 2026 adalah jumlah dua hak triwulan yang sudah diposting (3 + 3 = 6), jadi membaca ledger sesudah pergantian versi tidak memposting apa pun. Pengajuan yang sudah dicatat dengan kunci triwulan tetap dihitung, sekali, di semesternya. Pemakaian sebelum ledger sudah dipindahkan sebagai `OPENING` oleh migration 0192. Penyesuaian HC yang sudah diposting ke termin mendatang ikut pindah ke triwulan pertama semesternya bila susunan termin berganti; jumlahnya tidak berubah. Satu hal perlu tangan: bila versi mulai di tengah tahun, triwulan yang sudah tutup di dalam semester baru sudah terlanjur punya entri `EXPIRY`, sedangkan semesternya belum berakhir. `planAnnualLedgerPosting` hanya memposting expiry untuk termin yang sudah berakhir dan tidak pernah membatalkan yang lama, jadi layar saldo akan menunjukkan angka lebih kecil daripada yang diizinkan pemeriksaan pengajuan (pemeriksaan tidak membaca `EXPIRY`). Migration 0199 memposting entri lawan untuk Juli-September 2026; ledger tetap append-only, tidak ada baris yang dihapus. |
| Q-6 | Jumlah hari semua termin setahun selalu tepat 12 hari kerja; versi hanya mengubah pembagiannya. | Hak Cuti Tahunan LEAVE-003 adalah 12 hari, dan UU Ketenagakerjaan menetapkan paling sedikit 12 hari kerja setelah 12 bulan bekerja. Mengubah besaran hak adalah keputusan owner yang terpisah. |
| Q-7 | Batas 6 hari per semester hanya membatasi setengah tahun yang tersentuh versi semester. Sebelum LEAVE-012, begitu tanggal semester diisi, batas 6 hari itu juga ikut membatasi setiap setengah tahun sebelumnya (2025, 2026). Bedanya hanya muncul bila penyesuaian HC atau entri pembuka membuat pemakaian bersih satu triwulan di atas 3 hari. Contoh: Januari–Maret −2 dan April–Juni 4; pengajuan 5 hari di Januari 2026 dulu ditolak, sekarang diterima. Yang terdampak hanya pengajuan Desember 2026, pratinjau HC 2026, dan usulan tanggal ke 2026. | Aturan 2026 adalah 3 hari per triwulan; batas semester tidak pernah menjadi aturan tahun itu, dan komentar kode lama sendiri menyatakan batas itu tidak dimaksudkan membatasi tahun yang seluruhnya memakai aturan tiga bulan. Sebelum rilis, jalankan pemeriksaan baca-saja di production: jumlah triwulan 2026 dengan pemakaian bersih di atas 3 hari. Bila hasilnya 0, tidak ada yang berubah. Bila lebih dari 0, laporkan ke owner sebelum rilis. Dijalankan 17 Desember 2026 sebelum memindahkan tanggal berlaku: **0 triwulan**, dan memang belum ada satu pun pengajuan Cuti Tahunan maupun pemakaian 2026 di production. |
| Q-8 | Petunjuk "aturan semester mulai …" di layar pegawai hanya mengenal versi semester pertama. Bila kelak ada versi yang kembali ke tiga bulan, pegawai tidak mendapat petunjuk lebih awal; batas pengajuan tetap benar karena dibaca dari versi. | Keterbatasan yang diketahui. Belum ada versi seperti itu, dan menggeneralisasi petunjuk itu menunggu kebutuhannya. |

## 6. Teks yang ikut berubah

- Pusat Bantuan, artikel hak Cuti Tahunan: migration 0195 menyebut tanggal 1 Januari 2027 dan berhenti menyebut aturan semester "mulai tanggal yang ditetapkan yayasan"; migration 0200 menggantinya dengan 1 Juli 2026. Suntingan HC tetap menang, seperti 0186.
- Layar ringkasan pegawai menata satu tahun **per setengah tahun menurut versinya**, bukan dengan skema tanggal acuan untuk seluruh tahun, sehingga 2026 tampil sebagai Januari-Maret 3, April-Juni 3, Juli-Desember 6 dan cocok dengan ledger. Sebelum versi pertengahan tahun ada, kedua cara selalu sama.
- Admin → Konfigurasi Cuti: angka per termin dibaca dari versi yang berlaku hari ini, dan bagian "Aturan termin" menampilkan dan mengelola versi.
- Layar pegawai sudah membaca batas dan termin dari API (LEAVE-003 R2); tidak ada angka yang ditulis di halaman.

Catatan rilis dan bukti verifikasi lama yang menyebut "3 hari per triwulan" adalah catatan sejarah dan tidak ditulis ulang.

## 7. Rollback

Urutannya penting:

1. Aplikasi dulu: rilis sebelum LEAVE-012 membaca `ANNUAL_LEAVE_SEMESTER_QUOTA_EFFECTIVE_FROM` lagi; production masih menyimpannya (`2027-01-01`), jadi rollback rilis saja tidak mengubah aturan seed. Versi yang ditambahkan HC sesudah seed tidak lagi dibaca; catat isinya dan beri tahu HC.
2. Baru sesudahnya database: `DROP TABLE IF EXISTS leave_annual_quota_rules;` (di header 0194). Jangan menjalankan `DROP` selagi rilis LEAVE-012 masih berjalan: semua rute Cuti Tahunan akan gagal. Untuk kembali ke tanggal di variabel lingkungan tanpa mengganti rilis, cukup `TRUNCATE leave_annual_quota_rules;`; tabel kosong jatuh kembali ke variabel itu.
- 0195 dan 0200 tidak perlu di-rollback untuk keselamatan; lihat header masing-masing migration.

Untuk membatalkan **hanya tanggal berlakunya** (kembali ke 1 Januari 2027) tanpa menyentuh rilis atau tabel lain, jalankan blok `Down` di header `0199_leave_annual_quota_semester_now.sql`: satu `UPDATE` mengembalikan versinya, dan satu `INSERT` mengembalikan entri hangus Juli-September 2026 sebagai entri lawan (ledger append-only, tidak ada `DELETE`). Salinan kedua tabel sebelum perubahan ada di Mi8 pada `/data/local/mi8vps/backup/leave-012-20261217-before.sql`.

## 8. Tes

- `apps/api/test/leave-annual-quota-rules.test.ts`: normalisasi versi, hak 12 hari, pemilihan versi per tanggal, batas pengajuan dan konversi ATT-004, hak ledger per versi; dan untuk versi 1 Juli 2026: susunan termin 2026 di bawah dua aturan sekaligus dan kecocokannya dengan ledger, tanggal cuti sebelum 1 Juli tetap tiga bulan, sisa tidak pernah berkurang dibanding aturan lama, penolakan di atas batas semester, dan ledger tidak memposting hak tambahan.
- `apps/api/test/leave-semester-quota.postgres.test.ts`: aturan dari tabel per transaksi; HC melihat, menambah, dan menghapus versi; penolakan tanggal, jumlah hari, duplikat, pengajuan yang sudah ada (tambah dan hapus), dan pegawai tanpa izin (tambah dan hapus); audit beserta catatannya; pengajuan memegang kunci `SHARE` atas tabel aturan sampai commit; jatuh kembali ke variabel lingkungan saat tabel kosong.
- `apps/api/test/help.postgres.test.ts`: migration 0195 tidak menimpa suntingan HC dan aman dijalankan ulang.
- `apps/web/src/lib/adminLeave.test.ts`, `apps/web/src/components/leave/AnnualQuotaRuleVersions.test.tsx`: tanggal mulai yang ditawarkan, pembagian 12 hari, daftar versi.
- Tes cuti lama yang ditulis untuk aturan tiga bulan memasang aturan itu per transaksi lewat `test/support/leave-quota-rules.ts` (tabel sementara bernama sama), sehingga tes paralel tidak saling mengunci.
