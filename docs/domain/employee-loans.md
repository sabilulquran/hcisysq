# Pinjaman Pegawai

**Status:** ACCEPTED (Paket 1) — spesifikasi ini mengizinkan implementasi Paket 1. Aturan bisnis yang belum tertulis ditandai `DRAFT` dan memakai default paling masuk akal.
**Spesifikasi:** LOAN-001
**Tanggal:** 2026-11-02
**Terkait:** APR-001, ORG-002, ORG-004, PAY-001, PAY-002, PAY-003, NOTIF-004, AUTH-011, ENG-LIST-001, TRIP-001
**Roadmap:** `docs/product/roadmap.md` §G, `docs/product/hcis-capability-map.md` §5, `docs/design/employee-self-service-experience.md` (Keuangan Saya)

## 1. Tujuan

Pegawai YSQ kadang membutuhkan pinjaman (kasbon) untuk keperluan mendesak. Di HCIS legacy (Laravel `hcysq/hcis-ysq`) modul pinjaman sudah ada, tetapi jadwal cicilannya tidak pernah tersambung ke gaji: potongan di slip datang dari kolom `POTONGAN KASBON` spreadsheet Keuangan yang diketik ulang tiap bulan. Akibatnya sisa pinjaman tidak dapat dipercaya dan tidak ada jejak siapa mencatat pembayaran.

Yang dituju Paket 1:

- pegawai mengajukan pinjaman dari HCIS dan melihat status, jadwal cicilan, pembayaran, dan sisanya;
- persetujuan berjalan lewat approval engine APR-001 yang sama dengan cuti dan perjalanan dinas: rantai disnapshot saat pengajuan;
- Keuangan mencatat **pencairan**, yang sekaligus menetapkan jadwal cicilan;
- Keuangan mencatat **pembayaran** (termasuk potongan gaji yang tampil di slip resmi) dan **pelunasan**, dan dapat **mengoreksi** pembayaran yang salah tanpa menghapusnya;
- sisa pinjaman selalu sama dengan pokok dikurangi pembayaran yang berlaku, dan database menolak keadaan lain;
- setiap langkah tercatat sebagai riwayat dan audit event.

## 2. Batas

Termasuk (Paket 1):

- pengajuan oleh pegawai untuk dirinya sendiri, dengan pratinjau cicilan dan penyetuju;
- persetujuan berurutan lewat APR-001 (rantai §16 di `STRUCTURE`, rantai lama di `LEGACY`);
- pencairan, jadwal cicilan, pencatatan pembayaran, pelunasan, dan koreksi pembayaran oleh Keuangan;
- pembatalan sebelum pencairan oleh pegawai atau Keuangan;
- register Keuangan/HC dengan filter status dan pencarian peminjam (typeahead);
- notifikasi in-app melalui NOTIF-004.

**Tidak** termasuk:

| Di luar lingkup | Alasan |
| --- | --- |
| **Potongan cicilan otomatis lewat payroll** | Paket 2 (§9), **dibangun 2026-11-17 di balik sakelar `LOAN_PAYROLL_DEDUCTION_ENABLED` yang default-nya mati**. Jalur slip resmi PAY-001/PAY-002 tidak berubah. |
| Bunga, biaya administrasi, denda keterlambatan | D-02: pinjaman tanpa bunga. Tidak ada kolom untuknya. |
| Restrukturisasi (ubah tenor/nominal setelah cair), penghapusan (write-off) | Belum ada aturan. Koreksi hanya lewat pembayaran dan koreksi pembayaran (D-12). |
| Plafon berbasis gaji atau batas cicilan per gaji | Membaca gaji membutuhkan data payroll yang belum resmi di HCIS. Keuangan menilainya saat mencairkan (D-03). |
| Penyelesaian sisa pinjaman saat pegawai berhenti | Paket 2 (§9.3). Paket 1 hanya menampilkan sisa di register. |
| Migrasi pinjaman legacy | Keputusan D5 rencana migrasi: arsip saja (§11). |
| Nomor pinjaman / surat perjanjian | Legacy memakai `KSB-YYYYMM-NNN` dan surat persetujuan `SPP`. Belum dibangun; identitas pinjaman di Paket 1 adalah id-nya. |
| Pemberitahuan ke Ketua Yayasan untuk total pinjaman ≥ Rp2.000.000 | Ada di legacy sebagai notifikasi informasi saja. Tidak dibawa sampai ada keputusan (D-01). |

## 3. Keputusan

| # | Keputusan | Status |
| --- | --- | --- |
| D-01 | **Digantikan keputusan pemilik 2026-11-18 (LOAN-002, §16).** Rantai kasbon menjadi **approver unit → Kepala Keuangan → Direktur → Ketua Yayasan → Bendahara Yayasan**, ditambah **Pembina** sebagai langkah teratas bila pokok melebihi ambang (D-17). Atasan langsung keluar dari rantai. Kunci alur rollout ORG-004 tetap `LOAN`; tanpa baris rollout, mode `LEGACY`, dan di `LEGACY` rantai lama (atasan langsung → approver unit) berlaku tanpa perubahan sama sekali. **Keuangan tetap bukan tahap approval**: Staf Keuangan hanya mencairkan (D-14), dan pencairan oleh Keuangan tetap gerbang terakhir. Resolver APR-001 tetap tidak boleh membaca teks jabatan — kursi dipetakan HC ke stable key jabatan ORG-004 di registri kursi (D-16). | DRAFT |
| D-02 | **Tanpa bunga**, sesuai praktik lembaga keagamaan dan legacy. Total cicilan = pokok. | DRAFT |
| D-03 | Pokok **Rp100.000 sampai Rp10.000.000**, bilangan bulat rupiah. Batas bawah dari legacy; legacy tidak punya batas atas. | DRAFT |
| D-04 | Tenor **3, 6, atau 12 bulan**, sama dengan pilihan legacy. | DRAFT |
| D-05 | **Tidak ada syarat masa kerja**; syaratnya hanya pegawai `active` dengan akun aktif (sama dengan legacy). | DRAFT |
| D-06 | **Satu pinjaman terbuka per pegawai** (`IN_REVIEW`, `APPROVED`, `DISBURSED`), sama dengan legacy. Dijaga route dan indeks unik parsial database. | DRAFT |
| D-07 | Cicilan = pokok ÷ tenor **dibulatkan ke bawah ke Rp1.000**; **cicilan terakhir menanggung sisanya**, sehingga jumlah jadwal selalu tepat sama dengan pokok. Contoh Rp1.000.000 / 3 = Rp333.000, Rp333.000, Rp334.000. | DRAFT |
| D-08 | Pembatalan hanya **sebelum pencairan**: pegawai atau Keuangan, status `IN_REVIEW`/`APPROVED`, alasan wajib. Setelah cair, pinjaman hanya selesai lewat pelunasan. | DRAFT |
| D-09 | Pencairan oleh Keuangan: tanggal cair tidak setelah hari ini dan tidak sebelum persetujuan akhir (WIB); cara `CASH` atau `TRANSFER`; cicilan pertama paling cepat **bulan setelah pencairan** (default bulan itu) dan paling lambat tiga bulan sesudahnya, karena jadwal tidak dapat dikoreksi. Jadwal dibuat sekali dan tidak dapat diubah. | DRAFT |
| D-10 | Pembayaran: nominal bulat positif, **tidak boleh melebihi sisa**, tanggal antara tanggal cair dan hari ini. Cara `CASH`, `TRANSFER`, atau `PAYROLL_DEDUCTION` (potongan gaji yang **dicatat manual** setelah tampil di slip resmi). Pembayaran sebesar sisa = **pelunasan**; status menjadi `PAID_OFF`. Pembayaran sebagian dan pelunasan dipercepat diperbolehkan. | DRAFT |
| D-11 | Pembayaran mengisi cicilan **paling awal lebih dulu**. Karena pengisiannya kumulatif, status tiap cicilan dihitung dari total pembayaran yang berlaku; tidak ada alokasi yang disimpan, sehingga koreksi tidak meninggalkan sisa alokasi. Cicilan yang bulannya sudah lewat dan belum lunas ditandai "lewat bulan". | ACCEPTED |
| D-12 | Pembayaran tidak pernah dihapus. Kesalahan dikoreksi dengan menandai pembayaran `REVERSED` beserta alasan (10–500); sisa dan status dihitung ulang (pinjaman lunas dapat kembali `DISBURSED`). | DRAFT |
| D-13 | `loans.read` dan `loans.manage` dibawa **`finance_officer`** ("Staf Keuangan (Kasbon)", pemegang register kasbon PAY-003). `human_capital_admin` hanya membawa `loans.read`. Keduanya berscope organisasi; Super Admin tidak menerimanya lewat kompatibilitas legacy. | DRAFT |
| D-14 | **Pemisahan tugas:** pemegang `loans.manage` tidak dapat mencairkan, mencatat atau mengoreksi pembayaran, maupun membatalkan pinjamannya sendiri (403 `LOAN_SELF_ACTION_FORBIDDEN`). Approver dalam rantai pinjaman itu (sudah memutuskan atau belum) tidak dapat mencairkannya (403 `LOAN_APPROVER_CANNOT_DISBURSE`), sehingga tidak ada satu orang yang membawa pinjaman dari persetujuan sampai uang keluar. Pemohon tidak pernah menjadi approver-nya sendiri (resolver APR-001 membuangnya). | ACCEPTED |
| D-15 | **Nominal tidak pernah muncul di log, notifikasi, atau metadata riwayat.** Nominal hanya ada di kolom uang dan di respons kepada orang yang berhak melihatnya (§6). | ACCEPTED |
| D-16 | Uang disimpan sebagai `bigint` rupiah dan dihitung dengan `bigint` di domain; tidak pernah floating point. API membawanya sebagai bilangan bulat JSON; pecahan atau string ditolak 400, tidak dibulatkan. | ACCEPTED |

## 4. Actor

| Actor | Tindakan |
| --- | --- |
| Pegawai (pemohon) | Pratinjau cicilan dan penyetuju, mengajukan, membatalkan sebelum cair, melihat jadwal, pembayaran, sisa, dan riwayat miliknya |
| Approver tahap aktif | Melihat pemohon, keperluan, pokok, dan tenor pada antreannya; menyetujui atau menolak tahap `pending` miliknya |
| Pemegang `loans.read` (Keuangan, HC) | Register seluruh pinjaman beserta jadwal, pembayaran, dan riwayat; pencarian peminjam |
| Pemegang `loans.manage` (Keuangan) | Mencairkan, mencatat pembayaran dan pelunasan, mengoreksi pembayaran, membatalkan sebelum cair — kecuali pinjamannya sendiri (D-14) |
| Sistem | Snapshot rantai, transisi, jadwal, invarian uang, audit, notifikasi |

**Di luar pengelolaan HCIS (EMP-005 S2B §8.7; keputusan owner D-20, 23 November 2026).**
Data pegawai yang ditandai di luar pengelolaan HCIS — staf BUMY dan Pengurus Yayasan — hanya dapat dibaca. Ia
**tidak dapat mengajukan pinjaman baru, termasuk pratinjaunya**: pengajuan baru dijawab `409
EMPLOYEE_OUTSIDE_HCIS_READ_ONLY`, "Data Anda di luar pengelolaan HCIS, jadi pengajuan baru tidak dapat dibuat.
Riwayat Anda tetap terbaca. Hubungi Human Capital bila ini keliru." — pesannya menyebut apa yang masih
berjalan dan langkah berikutnya, dan tidak pernah mengatakan akunnya tidak aktif. Ia juga tidak pernah dipilih
sebagai approver. Yang tetap jalan: seluruh pembacaan, riwayat sebelum penandaan, dan pembatalan pengajuan
yang sudah berjalan. Aturan ini mulanya hanya ditetapkan untuk cuti (S2B-b, 11 November 2026); keputusan owner
D-20 pada 23 November 2026 memperluasnya ke seluruh layanan mandiri, termasuk modul ini. Rinciannya, termasuk
yang masih `DRAFT`, ada di `employment-administration-package1.md` §8.7.

## 5. Alur dan state

### 5.1 Pengajuan

Precondition: akun `EMPLOYEE` aktif yang terhubung ke pegawai `active`, tanpa pinjaman terbuka (D-06).

Input: `principal` (bilangan bulat rupiah), `tenorMonths` (3/6/12), `purpose` (10–1000), `idempotencyKey` (UUID).

Langkah, dalam satu transaksi:

1. kunci baris pegawai (`FOR UPDATE`), sehingga dua pengajuan bersamaan diperiksa berurutan;
2. bila `idempotencyKey` sudah dipakai pegawai ini, kembalikan pengajuan yang sama (replay, bukan duplikat);
3. validasi D-03, D-04, D-06;
4. resolusi rantai APR-001 (D-01): atasan langsung dan approver unit menjadi pegawai konkret, pemohon dibuang, approver ganda digabung;
5. setiap approver harus pegawai aktif dengan akun aktif; bila tidak, pengajuan **gagal** dengan pesan konfigurasi — tidak ada rantai setengah jadi;
6. simpan pinjaman `IN_REVIEW`, tahap pertama `pending`, sisanya `waiting`, snapshot resolusi;
7. audit `loan.request.submitted`, notifikasi ke approver tahap pertama (tanpa nominal).

Pratinjau (`POST /loans/me/preview`) menjalankan langkah 3–5 tanpa menyimpan dan mengembalikan perkiraan jadwal dengan cicilan pertama bulan depan; bulan pastinya ditetapkan saat pencairan.

Kegagalan (409 kecuali disebut lain): `LOAN_PRINCIPAL_OUT_OF_RANGE`, `LOAN_TENOR_OUT_OF_RANGE`, `LOAN_ALREADY_OPEN`, `DIRECT_MANAGER_MISSING`, `UNIT_APPROVER_MISSING`, `APPROVAL_CHAIN_EMPTY`, `APPROVER_NOT_ACTIVE`, `APPROVER_ACCOUNT_NOT_READY`; input tidak valid (termasuk pecahan rupiah) 400 `INVALID_LOAN_REQUEST`; akun bukan pegawai aktif 403 `EMPLOYEE_NOT_ACTIVE`.

> Konsekuensi yang diketahui: sebelum akun pemimpin diaktifkan, pengajuan di production berhenti di `APPROVER_ACCOUNT_NOT_READY`. Itu perilaku yang benar (APR-001-E). Alurnya diuji dengan data sintetis di test integrasi.

### 5.2 State pinjaman

```text
IN_REVIEW -> APPROVED      (tahap terakhir disetujui)
IN_REVIEW -> REJECTED      (salah satu tahap menolak)
IN_REVIEW -> CANCELLED     (pegawai atau Keuangan, dengan alasan)
APPROVED  -> DISBURSED     (Keuangan mencairkan; jadwal dibuat)
APPROVED  -> CANCELLED     (pegawai atau Keuangan, dengan alasan)
DISBURSED -> PAID_OFF      (pembayaran yang berlaku = pokok)
PAID_OFF  -> DISBURSED     (pembayaran dikoreksi, D-12)
REJECTED / CANCELLED -> terminal
```

`APPROVED` dan `DISBURSED` dipisah karena persetujuan atasan bukan penyerahan uang. Legacy menyatukannya (`approved_at` = `disbursed_at`), sehingga tanggal cair yang sebenarnya hilang.

### 5.3 State tahap approval

```text
waiting -> pending -> approved
                   -> rejected
waiting/pending -> cancelled   (pinjaman dibatalkan; riwayat tahap tidak dihapus)
```

Satu tahap `pending` per pinjaman dijaga indeks unik parsial (APR-001-G). Keputusan mengunci baris pinjaman lalu tahap (`FOR UPDATE`), urutan yang sama dengan pembatalan, sehingga keputusan yang berbarengan dengan pembatalan menunggu, bukan deadlock.

### 5.4 Keputusan approval

Hanya approver yang tersimpan pada tahap `pending` yang dapat memutuskan; lainnya 403 `APPROVAL_FORBIDDEN`. Tahap yang bukan aktif 409 `STEP_NOT_PENDING`. Menolak mewajibkan catatan (5–1000). Menyetujui tahap terakhir membuat pinjaman `APPROVED` dan memberi tahu pegawai; Keuangan melihatnya di register dengan filter "Disetujui, menunggu pencairan".

### 5.5 Pencairan

Actor `loans.manage`, bukan pemilik pinjaman (D-14). Precondition `APPROVED` dan pegawai masih `active` (bila tidak: 409 `LOAN_EMPLOYEE_NOT_ACTIVE`; Keuangan membatalkan pinjamannya). Input `disbursedOn`, `method` (`CASH`/`TRANSFER`), `reference` opsional (≤200), `firstDueMonth` opsional (`YYYY-MM`).

Dalam satu transaksi: tolak approver pinjaman itu (D-14), validasi D-09 (`LOAN_DISBURSED_IN_FUTURE`, `LOAN_DISBURSED_BEFORE_APPROVAL`, `LOAN_FIRST_DUE_TOO_EARLY`, `LOAN_FIRST_DUE_TOO_LATE`), buat jadwal D-07 (`tenorMonths` baris), pinjaman → `DISBURSED`, audit `loan.disbursed`, notifikasi pegawai. Status lain: 409 `LOAN_NOT_DISBURSABLE`.

*Catatan 2026-12-10 (`DRAFT`, amandemen ADR-0003 A5).* Saat aplikasi Keuangan R3 menyala, pencairan dibayar dari Keuangan. Sebelum voucher dibayar, Keuangan memanggil pemeriksaan tanpa menulis di sini untuk orang yang akan membayar: D-14 terhadap orang itu, D-09 terhadap tanggal, status `APPROVED`, dan pegawai `active`. Setelah uang keluar, pencairan dicatat lewat API atas nama orang itu dengan `reference` berisi nomor voucher Keuangan, dan pemeriksaan yang sama dijalankan lagi. Aksi cairkan manual dimatikan sakelar. Pembayaran tunai/transfer §5.6 mengikuti pola yang sama mulai Keuangan R2, dan koreksi D-12 atas pembayaran bersumber Keuangan hanya dimulai dari Keuangan.

### 5.6 Pembayaran dan pelunasan

Actor `loans.manage`, bukan pemilik. Precondition `DISBURSED` (lainnya 409 `LOAN_NOT_REPAYABLE`). Input `amount`, `paidOn`, `method`, `reference` (≤200, misalnya nomor bukti atau periode slip), `note` (≤500), `idempotencyKey`.

Dalam satu transaksi dengan baris pinjaman terkunci: replay bila kunci sudah dipakai untuk pinjaman ini dengan nominal, tanggal, dan cara yang sama (kunci yang sama dengan nilai lain: 409 `IDEMPOTENCY_KEY_REUSED`; pengajuan pinjaman diperlakukan sama untuk pokok dan tenor); validasi D-10 (`LOAN_PAYMENT_DATE`, `LOAN_PAYMENT_EXCEEDS_BALANCE`); simpan pembayaran; `paid_total` bertambah; status `PAID_OFF` bila sama dengan pokok; audit `loan.payment.recorded` (dan `loan.paid_off`); notifikasi pegawai tanpa nominal.

### 5.7 Koreksi pembayaran

Actor `loans.manage`, bukan pemilik. Alasan 10–500. Pembayaran harus `ACTIVE` dan milik pinjaman itu (lainnya 404 `LOAN_PAYMENT_NOT_FOUND` / 409 `LOAN_PAYMENT_ALREADY_REVERSED`). Pembayaran → `REVERSED` dengan aktor, waktu, dan alasan; `paid_total` berkurang; status dihitung ulang; audit `loan.payment.reversed`; notifikasi pegawai.

### 5.8 Pembatalan

Input `reason` (pegawai 5–500, Keuangan 10–500). Tahap `waiting`/`pending` menjadi `cancelled`. Pembatalan oleh Keuangan memberi tahu pegawai. Status yang tidak mengizinkan: 409 `LOAN_NOT_CANCELLABLE`.

## 6. Permission dan visibilitas nominal

| Permission | Arti | Pembawa |
| --- | --- | --- |
| `loans.read` | Register pinjaman, detail, jadwal, pembayaran, riwayat; pencarian peminjam | `finance_officer`, `human_capital_admin` |
| `loans.manage` | Mencairkan, mencatat dan mengoreksi pembayaran, membatalkan sebelum cair | `finance_officer` |

Akses pegawai ke pinjamannya sendiri adalah kepemilikan dari sesi; pinjaman pegawai lain tidak dapat dibedakan dari yang tidak ada (404). Akses approver adalah kepemilikan tahap snapshot: approver hanya melihat pokok, tenor, keperluan, dan identitas pemohon untuk tahap yang sedang menunggunya.

`payroll.loans.manage` (register kasbon PAY-003) **tidak** membuka LOAN-001, dan `loans.*` tidak membuka PAY-003.

Migrasi `0123` menambah izin ke role yang sudah ada, jadi rilisnya berdiri sendiri (DOC-001 D-17, OPS-MI8-REL-001 §4.5). `HC_ADMIN_PERMISSIONS` dan allowlist `HCIS_PERMISSIONS` berubah dalam perubahan yang sama.

## 7. Audit, riwayat, dan kerahasiaan

Tabel `employee_loan_events` adalah riwayat per pinjaman sekaligus audit event, append-only (trigger menolak UPDATE/DELETE):

`loan.request.submitted`, `loan.approval.approved_step`, `loan.request.approved`, `loan.request.rejected`, `loan.request.cancelled`, `loan.disbursed`, `loan.payment.recorded`, `loan.payment.reversed`, `loan.paid_off`.

Setiap event memuat aktor, waktu (`clock_timestamp()`), dan metadata aman: id tahap/pembayaran, cara bayar, tanggal, bulan cicilan pertama, jumlah cicilan, tenor. **Tidak pernah nominal** (D-15). Alasan penolakan, pembatalan, dan koreksi disimpan sebagai `note`. Nominal pembayaran dibaca dari `employee_loan_payments`, yang juga append-only kecuali transisi `ACTIVE → REVERSED`.

Kerahasiaan log: PostgreSQL menaruh baris yang gagal — termasuk nominal — di `detail` galat. Route pinjaman memetakan balapan unik yang wajar (pinjaman terbuka kedua, tahap aktif, kunci idempotensi) ke 409. Galat database lain — termasuk CHECK atau trigger invarian uang, yang berarti cacat kode, bukan balapan — menjadi 500 yang **dicatat** dengan kode, nama constraint, dan pesan saja; `detail` dibuang sebelum mencapai error handler. Pesan CHECK dan trigger hanya menyebut aturan, tidak pernah angka.

## 8. Notifikasi (NOTIF-004, kategori `system`)

- tahap menjadi `pending` → approver tahap itu;
- disetujui akhir / ditolak → pegawai;
- dicairkan (menyebut bulan cicilan pertama) → pegawai;
- pembayaran dicatat, pelunasan, koreksi pembayaran → pegawai;
- dibatalkan oleh Keuangan → pegawai.

Judul dan isi notifikasi tidak memuat nominal (D-15). Notifikasi ditulis dalam transaksi yang sama dengan transisinya dan idempoten per `eventKey`.

## 9. Kontrak Paket 2 dengan payroll (dibangun 2026-11-17, sakelar default MATI)

**Status 2026-11-17.** Potongan otomatis (§9.2 butir 1–5) **sudah dibangun** di balik sakelar `LOAN_PAYROLL_DEDUCTION_ENABLED` (bawaan `0`); rincian implementasi dan keputusan `DRAFT` L1–L5 ada di `payroll-calculation-v1.md` §3.5. **Menyalakan sakelar tetap menunggu keputusan owner bahwa PAY-003 menjadi jalur slip resmi** (butir 6); sebelum itu production berperilaku persis seperti Paket 1. Peringatan pinjaman di dialog Pemberhentian (§9.3) belum dibangun.

### 9.1 Kondisi hari ini

- Jalur slip resmi tetap PAY-001/PAY-002 (impor). Potongan kasbon di slip datang dari data impor, bukan dari LOAN-001.
- PAY-003 sudah punya register kasbon sendiri (`payroll_loans`, `payroll_loan_deductions`, komponen `LOAN` "Potongan kasbon", izin `payroll.loans.manage`) yang dipakai mesin hitung selama parallel run (`docs/domain/payroll-calculation-v1.md` §3.4).
- Di Paket 1, Keuangan mencatat potongan gaji yang tampil di slip resmi sebagai pembayaran `PAYROLL_DEDUCTION` di LOAN-001, dengan periode slip di `reference`. Selama parallel run PAY-003, Keuangan masih mengisi register kasbon PAY-003 secara terpisah; kedua register belum saling membaca.

### 9.2 Kontrak (dibangun; dinyalakan setelah PAY-003 menjadi jalur slip resmi)

1. **Satu sumber pinjaman.** Pinjaman LOAN-001 yang `DISBURSED` menjadi sumber register kasbon PAY-003: `payroll_loans` mendapat kolom `employee_loan_id` (unik, nullable untuk kasbon lama) dengan `principal` = pokok dan `instalment` = cicilan dasar D-07. Kasbon tidak lagi diketik dua kali. *Implementasi:* baris cermin dibuat oleh perhitungan payroll saat sakelar menyala, bukan oleh pencairan, sehingga kode LOAN-001 tetap tidak menulis tabel `payroll_*` dan pinjaman yang cair sebelum sakelar menyala ikut tercakup.
2. **Usulan potongan per periode.** Mesin PAY-003 mengusulkan potongan periode = jumlah cicilan yang jatuh pada bulan periode dan belum lunas menurut D-11, dibatasi sisa pinjaman. Keuangan tetap dapat mengubahnya per periode (perilaku `payroll_loan_deductions` hari ini), dan aturan kunci di `CALCULATED` tetap berlaku.
3. **Potongan final menjadi pembayaran.** Saat periode mencapai `APPROVED`, setiap `payroll_loan_deductions` yang tertaut ke pinjaman LOAN-001 menulis satu pembayaran `PAYROLL_DEDUCTION` dengan sumber `(period_id, loan_id)` yang unik selama `ACTIVE` (`employee_loan_payments.source_payroll_period_id`, migration 0156), sehingga ulangan tidak menggandakan. Pembukaan ulang periode (`reopen`) membalik pembayaran itu lewat koreksi D-12 dengan alasan otomatis. Selama sakelar menyala, pencatatan manual `PAYROLL_DEDUCTION` ditolak (`LOAN_PAYROLL_DEDUCTION_AUTOMATIC`) dan pembayaran bersumber payroll tidak dapat dikoreksi dari register pinjaman (`LOAN_PAYMENT_FROM_PAYROLL`).
4. **Tidak ada potongan melebihi sisa** — sudah menjadi blocker PAY-003 (`PAYROLL_LOAN_EXCEEDS_BALANCE`); sisa yang dipakai adalah sisa LOAN-001.
5. **Uang tetap `bigint` rupiah** di kedua sisi; tidak ada pembulatan baru.
6. Perubahan ini menyentuh payroll dan migration, jadi wajib review independen dan baru boleh setelah keputusan pemilik bahwa PAY-003 menjadi jalur slip resmi.

### 9.3 Pemberhentian (Paket 2)

Dialog Pemberhentian (EMP) menampilkan peringatan bila pegawai masih punya pinjaman `DISBURSED` dengan sisa, seperti peringatan aset ASSET-001. Peringatan tidak memblokir (DRAFT); penyelesaian sisa lewat pelunasan tunai atau potongan gaji terakhir dicatat Keuangan dengan D-10.

## 10. Penyimpanan

```text
employee_loans                pinjaman, snapshot resolusi, pencairan, paid_total
employee_loan_approval_steps  snapshot rantai APR-001
employee_loan_instalments     jadwal, dibuat sekali saat pencairan, tidak dapat diubah
employee_loan_payments        pembayaran append-only; koreksi = status REVERSED
employee_loan_events          riwayat dan audit, append-only
```

Aturan database (migrasi `0122`):

- semua nominal `bigint` dengan `CHECK` 0 < nominal ≤ 1.000.000.000 (jauh di bawah 2^53, aman sebagai bilangan bulat JSON);
- `employee_loans` unik pada `(employee_id, idempotency_key)`; indeks unik parsial satu pinjaman terbuka per pegawai (D-06);
- `CHECK` status: `DISBURSED`/`PAID_OFF` ⇔ data pencairan lengkap; `paid_total` 0 sebelum cair; `PAID_OFF` ⇔ `paid_total = principal_amount` ⇔ `paid_off_at` terisi; `0 ≤ paid_total ≤ principal_amount`;
- **trigger invarian uang yang ditunda sampai COMMIT** (`employee_loan_assert_money`): pinjaman cair punya tepat `tenor_months` cicilan yang jumlahnya sama dengan pokok; pinjaman yang belum cair tidak punya cicilan atau pembayaran; `paid_total` sama dengan jumlah pembayaran `ACTIVE`;
- cicilan dan event tidak dapat di-UPDATE/DELETE; pinjaman dan pembayaran tidak dapat di-DELETE; pembayaran hanya dapat berubah `ACTIVE → REVERSED` beserta kolom koreksinya;
- catatan pengujian: test integrasi menjalankan trigger tertunda lewat `SET CONSTRAINTS ALL IMMEDIATE`, karena COMMIT route menjadi savepoint di dalam transaksi test;
- `employee_loan_approval_steps` unik pada `(loan_id, step_order)`, satu `pending` per pinjaman;
- tidak ada endpoint hapus.

Rollback migrasi:

- **Kode:** rilis sebelumnya tidak mendaftarkan route `/loans/*`; tabel baru tidak dibaca kode lama, jadi rollback rilis aman tanpa menyentuh database.
- **Skema `0122`:** perintah `-- Down:` di berkas migrasi. Hanya boleh dijalankan selama belum ada pinjaman di production; setelah ada data, ekspor terenkripsi dulu (data uang tidak boleh hilang diam-diam).
- **Izin `0123`:** `DELETE FROM role_permissions WHERE permission_key LIKE 'loans.%'; DELETE FROM permissions WHERE permission_key LIKE 'loans.%';`.

## 11. Data legacy

Rencana migrasi (`docs/migration/legacy-migration-and-freeze-plan.md`, D5) mengusulkan **arsip saja** untuk pinjaman legacy, karena rekonsiliasi sisa pinjaman kritis dan data cicilan legacy tidak tersambung ke slip. LOAN-001 Paket 1 tidak mengimpor apa pun. Pinjaman legacy yang masih berjalan dicatat ulang oleh Keuangan sebagai pinjaman baru hanya bila pemilik memutuskan demikian (TBD, bagian D5).

## 12. API

Pegawai: `GET /loans/me` (halaman), `GET /loans/me/:id`, `POST /loans/me/preview`, `POST /loans/me`, `POST /loans/me/:id/cancel`.

Approver: `GET /loans/approvals` (halaman), `POST /loans/approvals/:stepId/decision`.

Keuangan/HC: `GET /admin/loans` (halaman, filter status dan pegawai), `GET /admin/loans/borrowers` (typeahead peminjam, halaman), `GET /admin/loans/:id`, `POST /admin/loans/:id/disburse`, `POST /admin/loans/:id/payments`, `POST /admin/loans/:id/payments/:paymentId/reverse`, `POST /admin/loans/:id/cancel`.

Kontrak lengkap: `docs/api/employee-loans.openapi.yaml`, tag `Employee Loans`. Daftar mengikuti ENG-LIST-001: `page`/`pageSize` default 25 maks 100 dengan `total`, filter sebelum `LIMIT`. Detail pinjaman memuat jadwal (≤12 baris, D-04) dan pembayaran satu pinjaman, dibatasi oleh pinjamannya sendiri. Filter pegawai di register memakai typeahead atas **peminjam saja**, sehingga `loans.read` tidak membuka direktori pegawai yang lebih luas.

## 13. Layar

- Pegawai: `/app/loans` di Keuangan Saya — formulir dengan input rupiah tanpa pecahan, pilihan tenor, pratinjau cicilan dan penyetuju; daftar berhalaman; detail dengan sisa, jadwal, pembayaran, tahap, riwayat; tombol batal sebelum cair.
- Approver: bagian "Pinjaman" di halaman Persetujuan, menampilkan pokok dan tenor.
- Keuangan/HC: `/admin/loans` — register berhalaman selebar halaman dengan filter status dan typeahead peminjam; detail sebagai pop-up (`?pinjaman=<id>`) (aturan app-shell "Detail views open as a pop-up", 2026-11-13); formulir pencairan; formulir pembayaran dengan tombol isi sisa untuk pelunasan; koreksi per pembayaran; batalkan sebelum cair. Pemegang `loans.read` saja tidak melihat tombol tindakan.

State loading, kosong, galat, terlarang (403), dan mobile wajib ada di ketiga layar.

## 14. Acceptance criteria

- LOAN-001-A: pegawai aktif dapat mengajukan dan melihat pinjamannya; pegawai lain tidak dapat membaca atau membatalkannya.
- LOAN-001-B: rantai approval disnapshot saat pengajuan; mengubah atasan sesudahnya tidak mengubah tahap yang tersimpan.
- LOAN-001-C: approver yang tidak memegang tahap aktif menerima 403; keputusan ganda hanya menghasilkan satu transisi.
- LOAN-001-D: resolver yang gagal atau approver dengan akun belum aktif menggagalkan pengajuan tanpa menyimpan apa pun.
- LOAN-001-E: pokok/tenor di luar batas, pecahan rupiah, dan pinjaman terbuka kedua ditolak; pengajuan dengan kunci yang sama di-replay.
- LOAN-001-F: pencairan hanya dari `APPROVED` oleh pemegang `loans.manage`, menghasilkan jadwal yang jumlahnya tepat sama dengan pokok; cicilan pertama tidak sebelum bulan setelah pencairan.
- LOAN-001-G: pembayaran mengisi cicilan paling awal lebih dulu, tidak dapat melebihi sisa, dan pembayaran sebesar sisa membuat pinjaman `PAID_OFF`.
- LOAN-001-H: koreksi pembayaran tidak menghapus apa pun, menghitung ulang sisa, dan dapat mengembalikan pinjaman lunas ke `DISBURSED`.
- LOAN-001-I: riwayat dan notifikasi tidak memuat nominal.
- LOAN-001-J: tanpa `loans.read` register menjawab 403; tanpa `loans.manage` tindakan menjawab 403; Super Admin legacy dan `payroll.loans.manage` tidak menerima `loans.*`.
- LOAN-001-K: pemegang `loans.manage` tidak dapat memproses pinjamannya sendiri.
- LOAN-001-L: database menolak `paid_total` yang tidak sama dengan pembayaran berlaku, jadwal yang tidak sama dengan pokok, dan perubahan/penghapusan riwayat uang.
- LOAN-001-M: route dan tabel LOAN-001 tidak menulis tabel `payroll_*`. Paket 2 (§9.2): hanya modul payroll yang menulis pembayaran LOAN-001 bersumber periode, dan hanya saat periode disahkan atau dibuka ulang; kolom `source_payroll_period_id` dan cermin `payroll_loans.employee_loan_id` adalah satu-satunya tautan.

## 15. Asumsi DRAFT yang perlu dikonfirmasi pemilik produk

| # | Pertanyaan | Default yang dipakai | Legacy |
| --- | --- | --- | --- |
| D-01 | Siapa yang menyetujui? | **Dijawab pemilik 2026-11-18 (§16):** approver unit → Kepala Keuangan → Direktur → Ketua Yayasan → Bendahara Yayasan (+ Pembina di atas ambang); Keuangan mencairkan | Garis atasan → Kepala HCM → Kepala Keuangan → Direktur |
| D-17 | Berapa ambang Pembina? | `DRAFT` Rp5.000.000 — pemilik belum menetapkan angkanya. Disimpan sebagai baris konfigurasi bertanggal, bukan konstanta kode | Tidak ada |
| D-18 | Kursi belum dipetakan atau kosong? | `DRAFT` gagal tertutup dengan kode yang menyebut kursinya; HC melihatnya lebih dulu di layar kesiapan kursi | Tidak ada |
| D-19 | Pemohon menduduki salah satu kursi? | `DRAFT` pengajuannya ditolak; rantai tidak dipendekkan | Tidak ada |
| D-20 | Satu orang menduduki dua rung? | `DRAFT` kedua langkah tetap berdiri; ia menyetujui dua kali, dan itu terlihat | Tidak ada |
| D-21 | Kepala unit mengajukan kasbon? | `DRAFT` ditolak dengan `LOAN_UNIT_APPROVER_SELF`; HC menunjuk pejabat pengganti | Tidak ada |
| D-02 | Ada bunga? | Tidak | Tidak |
| D-03 | Batas pokok? | Rp100.000 – Rp10.000.000 | Min Rp100.000, tanpa maksimum |
| D-04 | Pilihan tenor? | 3, 6, 12 bulan | 3, 6, 12 bulan |
| D-05 | Syarat masa kerja? | Tidak ada, cukup pegawai aktif | Tidak ada |
| D-06 | Boleh dua pinjaman berjalan? | Tidak | Tidak |
| D-07 | Pembulatan cicilan? | Ke bawah Rp1.000, sisa di cicilan terakhir | Dua desimal, sisa di cicilan terakhir |
| D-08 | Pembatalan setelah cair? | Tidak; selesaikan lewat pelunasan | Tidak ada jalur |
| D-10 | Cara bayar dan pelunasan dipercepat? | Tunai, transfer, potong gaji (dicatat manual); sebagian dan pelunasan dipercepat boleh | Tandai satu cicilan lunas |
| D-12 | Koreksi pembayaran? | Ditandai dikoreksi dengan alasan, tidak dihapus | Tidak ada |
| D-13 | Siapa mengelola? | Staf Keuangan (Kasbon); HC hanya membaca | Kepala Keuangan/HCM |

## 16. LOAN-002 — rantai persetujuan kasbon (keputusan pemilik 2026-11-18)

**Status:** `DRAFT` — ditulis dari keputusan pemilik, angka ambang belum ditetapkan.
**Tanggal:** 2026-11-18
**Terkait:** APR-001, ORG-004, ORG-013, AUTH-010-K, ATT-011 D-10 (pola registri kursi)

Pemilik menolak ketiga pilihan yang ditawarkan untuk pertanyaan B2 daftar sign-off HC ("Pinjaman
pegawai: siapa yang menyetujui?") dan menetapkan rantai baru:

> Atasan langsung tidak perlu. approver unit, ka. keu, Direktur, ketua yayasan, bendahara yayasan.
> staf keuangan untuk pencairan saja. ada misalnya plafon tertentu pembina juga masuk approval teratas.

### 16.1 Rantai

| Urutan | Langkah | Dari mana |
| --- | --- | --- |
| 1 | Approver unit | Unit pemohon, lewat resolver ORG-004 (tidak berubah) |
| 2 | Kepala Keuangan | Kursi `KEPALA_KEUANGAN` di registri kursi |
| 3 | Direktur | Kursi `DIREKTUR` |
| 4 | Ketua Yayasan | Kursi `KETUA_YAYASAN` |
| 5 | Bendahara Yayasan | Kursi `BENDAHARA_YAYASAN` |
| 6 | Pembina | Kursi `PEMBINA`, **hanya bila pokok melebihi ambang** (D-17) |

Atasan langsung keluar dari rantai. **Staf Keuangan tidak pernah menjadi tahap approval**: ia hanya
mencairkan, dan D-14 (penyetuju tidak boleh mencairkan) berlaku apa adanya — siapa pun yang duduk di
rantai pinjaman ini, memutuskan atau belum, tidak dapat sekaligus menyerahkan uangnya.

Rantai ini hanya berlaku saat rollout ORG-004 untuk `LOAN` berada di `STRUCTURE`. Di `LEGACY` — yang
dijalankan produksi hari ini untuk setiap workflow — dan di `SHADOW`, perilaku tidak berubah sama
sekali: atasan langsung lalu approver unit, dari dua kolom legacy.

### 16.2 Registri kursi (D-16)

Resolver APR-001 **tidak boleh membaca teks jabatan** (AUTH-010-K; `access-model.md` §342;
`dynamic-organization-structure.md` §786). Ketua Yayasan, Bendahara Yayasan, dan Pembina juga tidak
dimodelkan di mana pun sebagai principal yang dapat menyetujui. Jadi lima kursi di atas adalah
**kunci kursi** dalam himpunan tertutup, dan Human Capital memetakan tiap kunci ke **stable key
jabatan ORG-004** di tabel `organization_approval_seats` (migrasi 0177), bertanggal, tambah-dan-akhiri
saja, dengan audit — persis pola `attendance_overtime_eligibility_rules` (ATT-011 D-10, migrasi 0146).
Sistem tidak pernah menebak pemetaannya, dan tidak ada seed: repo tidak memegang stable key produksi
mana pun.

`approvalSeatReadiness()` (`apps/api/src/modules/organization/approval-seats.ts`) memberi HC keadaan
tiap kursi terhadap struktur yang berlaku (keadaannya di §16.2.1). Sejak ORG-013-1a (2026-12-04),
setiap kursi yang terpetakan dan berlaku dinilai dengan **panggilan resolver dan validator kelayakan
yang sama** dengan rantai kasbon saat pengajuan (`resolveApprovalSeatInSnapshot`, `BLOCK`
dipaksakan): PRIMARY lalu ACTING, kursi berpejabat yang belum siap menahan, kursi tanpa incumbency
kosong. Layar tidak lagi menghitung keadaannya sendiri dari baris PRIMARY saja, jadi layar dan
runtime tidak dapat berbeda.
Ini permukaan baca, dibuka lewat `GET /admin/organization/approval-seats` (permission
`organization.manage`); ia memperingatkan, tidak pernah memblokir atau menyunting apa pun.

**Jalur tulisnya** ada di Pengaturan > Kursi persetujuan, dengan permission yang sama:

| Route | Untuk apa |
| --- | --- |
| `GET /admin/organization/approval-seats` | Kesiapan kelima kursi, kursi yang **belum pernah** dipetakan, dan riwayat pemetaannya |
| `GET /admin/organization/approval-seats/targets` | Pemilih jabatan dari struktur yang berlaku; HC memilih dari bagan, tidak pernah mengetik nama jabatan |
| `POST /admin/organization/approval-seats` | Memetakan satu kursi |
| `POST /admin/organization/approval-seats/:id/end` | Mengakhiri satu pemetaan, dengan alasan |

Tiga aturan yang dijaga jalur tulis ini:

1. **`seat_label` diturunkan dari struktur terbit, tidak pernah diambil dari pemanggil.** Body yang
   membawa `seatLabel` ditolak mentah-mentah (`.strict()`), bukan diam-diam dibuang. Seluruh
   larangan membaca teks jabatan runtuh kalau label bisa dikirim dari luar: kursi akan dinamai oleh
   apa pun yang diketik orang, bukan oleh jabatan yang ditunjuknya.
2. **Pemetaan tidak pernah berlaku mundur** (`DRAFT`, disetujui 2026-11-18). Langkah persetujuan
   sudah disnapshot saat pengajuan, jadi pemetaan mundur tidak dapat mengubah rantai yang sudah
   berjalan — ia hanya menjelaskannya ulang, yang lebih buruk daripada menolak.
3. **Mengakhiri pemetaan tetap diizinkan**, meskipun akibatnya seluruh kasbon berhenti (D-18).
   Layar memperlihatkan akibatnya **sebelum** tombolnya ditekan — kursi mana yang akan kosong,
   sejak tanggal berapa, dan bahwa yang terhenti adalah kasbon siapa pun, bukan satu pengajuan —
   dan HC memilih sendiri tanggal berakhirnya. "HC yang memutuskan" berarti memutuskan **kapan**,
   bukan hanya apakah.
4. **Tanggal berakhir paling awal adalah hari ini, bukan kemarin.** Pemetaan yang berlaku hari ini
   sudah menjelaskan setiap rantai yang teresolusi hari ini; mengakhirinya kemarin akan membuat
   registri menyatakan kursi itu tidak berlaku pada hari yang jelas-jelas ia berlaku — persis
   kemunduran yang dilarang aturan 2, lewat pintu yang lain. Pemetaan berhenti berlaku pada hari
   **setelah** `lastDay`. Pemetaan yang belum pernah mulai berlaku tetap dapat diakhiri sebelum
   tanggal mulainya, dan periodenya menjadi kosong.

### 16.2.1 Keadaan kursi yang diperlihatkan

| Keadaan | Artinya |
| --- | --- |
| `READY` | Terpetakan, jabatannya berlaku, dan resolver kasbon mendapat pejabat yang layak. `resolvedIncumbentKind` menyebut `PRIMARY` atau `ACTING`; `ACTING` berarti pejabat tetapnya belum siap dan langkah ini akan diputus Plt yang menduduki kursi itu (ORG-013-1a). |
| `UNMAPPED` | Belum pernah dipetakan. Keadaan awal produksi untuk kelima kursi. |
| `POSITION_NOT_IN_FORCE` | Jabatan yang dipetakan sudah tidak ada di struktur yang berlaku. |
| `VACANT` | Jabatannya ada, tetapi tidak ada baris PRIMARY/ACTING yang berlaku (`seatState: VACANT`). Kursi berpejabat tidak pernah dilaporkan `VACANT`. |
| `SEAT_HELD_BY_REQUESTER` | Hanya saat ditanyakan untuk satu pegawai (D-19): ia menduduki kursi ini. |
| `ACCOUNT_CAPABILITY_MISSING` | Kursi berpejabat, tetapi pejabat yang menahan (pejabat tetap, lalu Plt bila ada) tidak memegang `loans.governance.approve` (`notReadyReason: CAPABILITY_MISSING`, `seatState: HELD_NOT_READY`). Setiap kasbon tertahan di kursi ini dengan `LOAN_APPROVAL_SEAT_UNAVAILABLE`. Perannya diberikan lewat kanal SQ Hub (AUTH-014), bukan dari layar ini. |
| `HOLDER_ACCOUNT_NOT_ACTIVE` | ORG-013-1a: kursi berpejabat, tetapi akun pejabatnya belum aktif (`invited`/`suspended`/`inactive`) dan tidak ada Plt yang siap (`notReadyReason: ACCOUNT_NOT_ACTIVE`, `seatState: HELD_NOT_READY`). Kasbon tertahan, tidak dialihkan. |
| `HOLDER_NOT_ELIGIBLE` | Kursi berpejabat, tetapi pejabatnya tidak layak karena alasan lain (misalnya pegawai nonaktif) dan tidak ada Plt yang siap; `notReadyReason` menyebut alasannya. |
| `NOT_RESOLVABLE` | Data kursi tidak dapat di-resolve dengan pasti (misalnya dua PRIMARY, atau akun Organ Yayasan bentrok dengan data pegawai); `resolutionCode` menyebut kode resolvernya. |

Layar ini menilai **kursi saja**. Rung pertama rantai adalah approver unit si pemohon, yang bukan
kursi dan tidak pernah diperiksa di sini — jadi kelima kursi yang siap berarti rantai tidak
terhalang di sisi kursi, bukan bahwa setiap kasbon pasti dapat berjalan.

### 16.3 Ambang Pembina (D-17, `DRAFT`)

Pemilik menyebut "plafon tertentu" tanpa angka. Default `DRAFT` **Rp5.000.000** dipakai, dan pokok
harus **melebihi** ambang (Rp5.000.000 tepat tidak memanggil Pembina). Angkanya disimpan sebagai baris
konfigurasi bertanggal di `employee_loan_approval_policy_versions` (migrasi 0177), **bukan konstanta
TypeScript**, sehingga mengubahnya adalah satu baris baru, bukan rilis. Tidak ada baris sama sekali
adalah galat konfigurasi (`LOAN_APPROVAL_POLICY_NOT_CONFIGURED`), bukan "tidak ada ambang".

### 16.4 Principal akun Organ Yayasan (ORG-013-5)

Kursi Ketua Yayasan, Bendahara Yayasan, dan Pembina biasanya dipegang akun (`holderSource = ACCOUNT`),
bukan pegawai. Migrasi 0178 mencerminkan 0023: `employee_loan_approval_steps.approver_employee_id`
menjadi NULL-able, mendapat `approver_account_id`, dengan CHECK XOR. Aturan ORG-013-1 berlaku utuh:

- memegang kursi **tidak pernah** memberi capability; akun harus aktif **dan** memegang role
  `governance_loan_approver` (permission `loans.governance.approve`, migrasi 0178);
- akun organ yang emailnya cocok dengan pegawai aktif ditolak (`CONFLICT`), dan self-approval
  diperiksa ulang saat keputusan lewat pencocokan email yang sama dengan cuti;
- principal akun memutuskan lewat `/loans/approvals` yang sudah ada dengan sesi cookie Organ
  Yayasan, dengan transisi dan audit APR-001 yang sama; `/loans/me`, register, dan pencairan tetap
  tertutup untuknya.

Notifikasi NOTIF-004 berkunci pegawai, jadi langkah milik akun tidak menghasilkan notifikasi
in-app. Hitungan "menunggu keputusan Anda" di `GET /governance/summary` sudah menghitung langkah
kasbon milik akun (tidak hanya cuti), sehingga Panel Organ Yayasan memperlihatkannya. Tidak ada
nominal di jalur mana pun.

**Yang belum ada, dan harus ada sebelum rantai ini dipakai di produksi.** Pintu API-nya lengkap:
`GET /loans/approvals` dan `POST /loans/approvals/:stepId/decision` menerima sesi cookie Organ
Yayasan, dan ringkasan portal menghitung langkahnya. **Layar keputusannya belum ada.** Portal Organ
Yayasan hidup di repo `sq-organ`; layar kasbon di sana adalah **kode di repo lain**, bukan
konfigurasi, dan belum dibangun. Sampai layar itu ada, kasbon yang sampai ke langkah Ketua Yayasan,
Bendahara Yayasan, atau Pembina di `STRUCTURE` akan berhenti di situ: akunnya melihat ada yang
menunggu, tetapi tidak punya tempat untuk memutuskannya. Lihat §16.6 butir 4.

### 16.5 Konsekuensi yang disengaja (D-18, D-19)

Dengan kursi tetap, **satu kursi yang belum dipetakan atau kosong memblokir setiap kasbon di lembaga**,
bukan pengajuan satu orang. Hari ini approver yang hilang adalah masalah satu orang. Perilaku yang
dipilih tetap **gagal tertutup**, konsisten dengan aturan all-or-nothing APR-001 yang sudah ada: tidak
ada yang disimpan, dan pesan galat **menyebut kursinya** (`LOAN_APPROVAL_SEAT_UNMAPPED`,
`LOAN_APPROVAL_SEAT_UNAVAILABLE`), supaya HC tahu persis apa yang harus diperbaiki. Permukaan kesiapan
di §16.2 ada supaya HC melihatnya sebelum ada yang terblokir. Kursi **tidak pernah memanjat ke jabatan
induknya**: Direktur yang kosong tidak boleh diselesaikan menjadi siapa pun di atas Direktur.

Pemohon yang menduduki salah satu kursi membuat pengajuannya ditolak (`LOAN_APPROVAL_SEAT_SELF`),
bukan rantainya dipendekkan: rantai yang lebih pendek dari yang diputuskan pemilik bukan rantai itu.
Ini berlaku untuk kursi yang dipegang pegawai maupun yang dipegang akun Organ Yayasan: pemohon yang
punya akun organ terpisah pemegang salah satu kursi ditolak **saat pengajuan**, dicocokkan dengan
aturan email yang sama dengan ORG-013-1 butir 5. Kalau tidak, pengajuannya lolos lalu mengunci —
pada tahap keputusan `governanceActorIsRequester` menolak approve maupun reject, dan kasbon
menggantung di `IN_REVIEW` tanpa ada yang dapat bertindak.

Catatan yang perlu diketahui orang berikutnya: **hari ini jalur itu tidak terjangkau**, karena aturan
`CONFLICT` ORG-013-1 lebih dulu menolak akun organ yang emailnya cocok dengan pegawai aktif, sehingga
kursinya tidak pernah teresolusi. Pemeriksaan di route tetap dipertahankan dan **bukan kode mati**.
Alasannya dua. Pertama, yang menutup celah itu adalah aturan **pemberian role**, bukan invarian
resolver; aturan pemberian dapat dilonggarkan orang lain kelak tanpa menyadari ada yang
bergantung padanya, sementara yang ditahan di sini adalah kasbon yang terkunci permanen tanpa jalan
keluar. Kedua, predikatnya sama persis dengan gerbang keputusan, sehingga pengajuan tidak akan pernah
mulai menerima principal yang nanti ditolak saat memutuskan.

**D-21 (`DRAFT`) — kepala unit tidak dapat mengambil kasbon, dan sistem mengatakannya apa adanya.**
Approver unit adalah rung pertama, dan seorang kepala unit adalah approver unit bagi dirinya
sendiri. Rantainya karena itu tidak dapat dibentuk. Dulu hal ini tidak terlihat karena masih ada
rung atasan langsung yang menanggung pengajuannya; setelah rung itu dibuang oleh keputusan pemilik,
setiap kepala unit terkena. Kodenya **`LOAN_UNIT_APPROVER_SELF`**, bukan `UNIT_APPROVER_MISSING`:
konfigurasinya benar, dan pesan "Approver unit belum dikonfigurasi" hanya akan membuat HC mengejar
salah konfigurasi yang tidak ada. Jalan keluarnya sampai ada keputusan lain: HC menunjuk pejabat
pengganti untuk pengajuan itu.

**D-20 (`DRAFT`) — langkah tidak digabungkan.** Di setiap rantai lain, satu orang yang menduduki dua
rung menghasilkan satu langkah. Untuk rantai kursi, **tidak**. Kasus yang paling mungkin justru yang
paling sensitif: Staf Keuangan mengajukan kasbon, dan approver unitnya adalah Kepala Keuangan — rung
1 dan rung 2 pemilik akan menjadi satu langkah, lima persetujuan menjadi empat, satu tanda tangan
menanggung dua mandat, dan tidak ada apa pun di layar, audit, maupun riwayat yang mengatakannya.
Pemilik menyebut lima kursi, bukan "lima kursi kecuali orangnya sama". Jadi kedua langkah tetap
berdiri, orang yang sama menyetujui dua kali, dan itu terlihat. Jalur cuti tidak ikut berubah: di
sana rung adalah garis kewenangan, sehingga satu orang di dua rung memang satu persetujuan.

### 16.6 Yang harus benar sebelum ini dapat berjalan di produksi

Produksi menjalankan rollout ORG-004 `LEGACY` untuk setiap workflow. Sampai ketiganya benar, rantai
ini tidak pernah dijalankan dan perilaku kasbon tidak berubah:

1. **Kursi dipetakan.** HC memetakan kelima kunci kursi ke stable key jabatan ORG-004 yang benar,
   di Pengaturan > Kursi persetujuan (§16.2).
2. **Akun organ ada dan memegang role.** Ketua Yayasan, Bendahara Yayasan, dan Pembina punya akun
   `FOUNDATION_BOARD` aktif, menduduki kursinya di struktur terbit, dan diberi
   `governance_loan_approver` lewat kanal AUTH-014 (dengan alasan dan tanggal berakhir).
3. **Rollout `LOAN` di `STRUCTURE`.** Selama `LEGACY` atau `SHADOW`, rantai lama yang berlaku.
4. **Layar keputusan kasbon di Portal Organ Yayasan (repo `sq-organ`).** Ini **kode di repo lain**,
   bukan konfigurasi, dan belum dibangun. Pintu API-nya sudah ada dan ringkasan portal sudah
   menghitung langkah kasbon milik akun, tetapi tanpa layarnya kasbon akan berhenti di langkah
   kursi yang dipegang akun. Lihat §16.4.

### 16.7 Tindak lanjut yang dicatat agar tidak hilang

| # | Temuan | Rencana |
| --- | --- | --- |
| F-1 | ~~Pemetaan kursi yang sudah berakhir dapat **tumpang tindih** dengan pemetaan lain pada tanggal yang sama.~~ | **Ditutup** oleh migrasi 0181 (nomornya diambil di ujung urutan, bukan mengisi celah 0179, karena nomor di tengah akan berjalan dengan urutan relatif berbeda pada database baru dibanding yang dialami production): exclusion constraint `daterange` per `seat_key`, memakai `btree_gist` seperti ORG-004 (0021) dan EMP-010 (0056). Database yang menolaknya, bukan route; route menerjemahkan `23P01` menjadi `APPROVAL_SEAT_PERIOD_OVERLAP`. |
| F-2 | Kasbon **tidak mencatat versi ambang** yang membentuk rantainya. Tidak ada risiko retroaktif — rantainya sudah disnapshot — tetapi kalau kelak ada baris ambang yang bertanggal mundur, merekonstruksi mengapa sebuah kasbon mendapat (atau tidak mendapat) langkah Pembina menjadi menebak. | Simpan id baris ambang di `approval_snapshot` saat pengajuan. |
| F-3 | Aturan identitas e-mail ORG-013-1 butir 5 kini ditulis tangan di **enam tempat**: `assertOrganAccountIsNotEmployee`, `governanceActorIsRequester`, pemeriksaan submit kasbon, penjaga pencairan D-14, lookup kesiapan kursi, dan `requesterFor` di route kursi. Enam salinan satu aturan identitas pasti menyimpang, dan menyimpangnya tidak akan terlihat sampai ada yang lolos atau tertolak keliru. | Satukan menjadi satu fragmen SQL bersama (atau satu helper yang mengembalikannya), dipakai keenam tempat itu. |
| F-4 | `HISTORY_QUERY` di route kursi membaca seluruh riwayat pemetaan **tanpa `LIMIT`**. Hari ini terbatas dengan sendirinya — lima kursi, masing-masing beberapa baris — tetapi batas itu datang dari kebiasaan, bukan dari kode. | Beri batas eksplisit, atau halaman menurut ENG-LIST-001 kalau riwayatnya kelak panjang. |
