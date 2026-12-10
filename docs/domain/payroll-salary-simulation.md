# Simulasi Kenaikan Gaji

**Status:** ACCEPTED untuk implementasi. Keputusan bertanda `DRAFT` adalah default agent 2026-12-11, menunggu konfirmasi process owner.  
**Specification:** PAY-007  
**Related:** PAY-003 (`payroll-calculation-v1.md`), PAY-005 (`payroll-readiness.md`), PAY-006 (`payroll-bpjs-ketenagakerjaan.md`), AUTH-011, ENG-LIST-001

Sebelum yayasan menaikkan gaji, HC dan Keuangan perlu tahu berapa biayanya: per unit, per pegawai, dan totalnya. PAY-007 menghitung dampak **kenaikan persentase** atau **skala gaji baru** dengan mesin PAY-003 yang sama, tanpa mengubah data apa pun.

## 1. Cakupan

Termasuk:

- dua jenis skenario: kenaikan persentase atas skala gaji pokok (semua pendidikan atau pendidikan tertentu), dan baris skala baru per pendidikan;
- angka sekarang, angka simulasi, dan selisihnya per pegawai, per unit, dan total;
- daftar pegawai yang tidak disimulasikan beserta alasannya;
- ekspor CSV per pegawai dan per unit;
- layar admin "Simulasi Kenaikan Gaji".

Di luar cakupan:

- **menyimpan skenario** atau menerapkannya. Untuk memberlakukan skala baru, HC membuat versi kebijakan `SALARY_SCALE` lewat alur kebijakan yang sudah ada;
- **PPh21** (S-2);
- input periode seperti lembur, kasbon, penyesuaian, dan reimbursement (S-1);
- periode THR.

## 2. Aktor dan permission

Tidak ada permission baru. Simulasi menampilkan angka gaji per orang, jadi hanya terbuka bagi pembaca per orang yang sudah ada (`PER_PERSON_READER_PERMISSIONS` di `routes.ts`, sama di `authorization.ts` web):

| Permission | Pemegang (bundle) |
|---|---|
| `payroll.results.read.organization` | Kepala Keuangan, Direktur |
| `payroll.calculate` | HC |
| `payroll.inputs.manage` | HC |

Admin modul (`payroll.policies.manage`, `payroll.periods.manage` saja), pembaca laporan agregat, pengesah, Super Admin, dan Pengurus Yayasan ditolak (403).

## 3. Cara menghitung

1. **Tanggal gajian.** Bulan yang dipilih memakai periode `REGULAR` bulan itu bila ada. Bila belum ada, dipakai tanggal 1 sampai akhir bulan dengan tanggal gajian 25, sama seperti PAY-005.
2. **Populasi dan profil.** Populasinya sama dengan yang dibaca PAY-005 dan perhitungan untuk tanggal gajian itu (`loadReadinessInput`), termasuk profil kompensasi yang berlaku dan kepesertaan BPJS Ketenagakerjaan (PAY-006). Honorer tidak disimulasikan (S-10).
3. **Kebijakan.** Kebijakan yang berlaku pada tanggal gajian dipakai apa adanya. Bila belum lengkap, simulasi menolak dengan `409 PAYROLL_POLICY_UNAVAILABLE`.
4. **Skenario.** Kebijakan disalin, lalu hanya `salaryScale` yang diubah:
   - `PERCENT`: setiap sel skala dikalikan `1 + persen/100`, untuk semua pendidikan atau hanya pendidikan yang dipilih;
   - `SCALE`: baris pendidikan yang ditulis diganti seluruhnya. Baris yang tidak ditulis tetap.
5. **Mesin.** Mesin PAY-003 dijalankan dua kali per pegawai, dengan kebijakan sekarang dan kebijakan simulasi. Pengali unit, pola kerja, tunjangan, BPJS, dan top-up kualifikasi khusus ikut dihitung mesin, jadi efek turunannya terlihat.
6. **Angka.** Per pegawai: gaji pokok, bruto, potongan pegawai, dibayar (sebelum PPh21), iuran pemberi kerja, dan **biaya yayasan = yang dibayar ke pegawai + potongan BPJS yang disetor yayasan atas namanya + iuran pemberi kerja**. Dengan faktor bayar 1 angka ini sama dengan bruto + iuran pemberi kerja; selama faktor masa kerja awal atau prorata berlaku, angkanya lebih kecil (S-2). Per unit dan total: jumlah angka tersebut, banyaknya pegawai, banyaknya yang terdampak (selisih biaya bukan nol), dan perubahan biaya dalam persen.
7. **Unit.** Pegawai dikelompokkan menurut unit pada profil kompensasi (`unit_ref`), sama dengan laporan periode dan sumber pengali unit. Penempatan dipakai hanya bila profil tidak menyebut unit (S-11).

## 4. Pegawai yang tidak disimulasikan

| Alasan | Kapan |
|---|---|
| `NOT_IN_PAYROLL` | tidak punya profil kompensasi yang bisa dihitung mesin |
| `PAID_FROM_INPUTS` | honorer: dibayar dari kehadiran dan jam mengajar, bukan dari skala (S-10) |
| `BLOCKED`, `SERVICE_END_UNRESOLVED` | kepegawaian berakhir pada tanggal yang belum diketahui; perhitungan juga mengecualikannya |
| `BLOCKED` dengan kode mesin | mesin menolak menghitung, misalnya `EDUCATION_NOT_MAPPED` atau `MKG_OUT_OF_SCALE` |

`blockedIn` menyebut di mana penolakan terjadi: `CURRENT` (data sekarang), `SIMULATED` (karena skenario, misalnya skala baru lebih pendek dari MKG pegawai), atau `BOTH`. Layar mengarahkan perbaikan data ke Kesiapan Data Payroll.

Temuan mesin yang tidak membuat angka tidak diketahui (S-4) tidak mengecualikan pegawai. Temuan itu tampil sebagai catatan pada barisnya: rekening belum terisi, berhenti di tengah periode, dan kasbon melebihi sisa. Pegawai yang gajinya melewati target kualifikasi khusus tetap disimulasikan dengan potongan yang diwajibkan D1, dan diberi catatan "Ditahan pada target kualifikasi khusus" (S-9).

## 5. Keputusan DRAFT

| ID | Keputusan | Alasan |
|---|---|---|
| S-1 | Input periode kosong: tanpa lembur, kasbon, penyesuaian, reimbursement, dan input kehadiran. Tarif kinerja dibaca dari profil, bukan dari tautan PERF-001. | Yang disimulasikan adalah gaji tetap bulanan; angka satu bulan tertentu akan mengaburkan dampak kenaikan. Bila `PERFORMANCE_PERCENT` aktif, angka "sekarang" bisa sedikit berbeda dari hasil periode; selisih akibat kenaikan tidak terpengaruh. |
| S-2 | PPh21 tidak dihitung. Biaya yayasan = yang dibayar ke pegawai + potongan BPJS yang disetor + iuran pemberi kerja. | PPh21 dipotong dari penghasilan pegawai, bukan biaya tambahan yayasan, dan perhitungannya bergantung pada bulan dalam tahun pajak. Faktor bayar ikut dihitung karena yang keluar dari kas adalah yang dibayar. |
| S-3 | Persentase harus bukan nol, antara -50 dan 100. Skala baru: 1 sampai 60 kolom MKG per pendidikan, tiap nilai 0 sampai 1.000.000.000. | Di luar rentang itu hampir pasti salah ketik. |
| S-4 | `BANK_ACCOUNT_MISSING`, `LEAVING_WITHOUT_PRORATION`, dan `LOAN_EXCEEDS_BALANCE` menjadi catatan, bukan pengecualian. | Mesin baru menaikkannya setelah semua angka dihitung; angkanya tetap utuh. |
| S-5 | Sel skala hasil persentase tidak dibulatkan; pembulatan mengikuti mesin pada baris gaji. | Sama dengan skala lama yang memang tidak selalu rupiah bulat. |
| S-6 | Akses mengikuti pembaca angka per orang yang sudah ada, tanpa menunggu periode disahkan. **Perlu konfirmasi owner:** pemegang `payroll.results.read.organization` saja (Direktur, Kepala Keuangan) dengan ini melihat gaji tetap per orang, termasuk pegawai baru, sebelum periode bulan itu disahkan; §7.3 menahan hasil periode sampai disahkan. | Simulasi membaca data induk hari ini, bukan hasil periode, dan pengambil keputusan kenaikan adalah Direktur dan Keuangan. Sesuai arahan: hanya pemegang permission per orang yang ada. Alternatif bila owner menolak: tanpa `payroll.calculate`/`payroll.inputs.manage`, tampilkan total per unit saja. |
| S-7 | Setiap pembacaan (termasuk ganti halaman) dan setiap ekspor dicatat di `payroll_audit_events` tanpa nominal. | Angka per orang dibaca, sama seperti laporan periode. |
| S-8 | Skenario tidak disimpan. | Simulasi adalah alat bantu keputusan, bukan data. Memberlakukan skala tetap lewat versi kebijakan. |
| S-9 | Gaji yang melewati target kualifikasi khusus ditahan pada target: simulasi memakai potongan penyesuaian yang diwajibkan D1. | Perhitungan sungguhan menolak membayar di atas target sampai potongan itu diisi, jadi kenaikan skala tidak menambah biaya untuk pegawai itu kecuali targetnya ikut dinaikkan. |
| S-10 | Honorer tidak disimulasikan dan tercantum di daftar pengecualian. | Honorer dibayar per kehadiran dan jam mengajar, bukan dari skala. Dengan input kosong angkanya Rp0, yang akan terbaca seperti gaji sungguhan dan mengecilkan persentase perubahan. |
| S-11 | Unit = unit pada profil kompensasi (`unit_ref`); penempatan hanya bila profil kosong. | Sama dengan pengelompokan laporan periode dan sumber pengali unit, jadi angka per unit bisa dicocokkan dengan laporan periode. |

## 6. API

`POST /payroll/salary-simulation` (kontrak lengkap di `docs/api/payroll.openapi.yaml`).

- Body: `month` (`YYYY-MM`, tahun 20xx), `scenario`, `format` (`json` | `csv`), `view` (`employees` | `units`, untuk CSV), `page`, `pageSize` (maks 100), `unitId` (JSON saja; `none` untuk pegawai tanpa unit).
- JSON: `scope`, `report` (`totals`, `units`, `rows` satu halaman, `excluded`), `rowsPage`. Selalu `Cache-Control: no-store`.
- CSV: `simulasi-gaji-pegawai-YYYY-MM.csv` atau `simulasi-gaji-unit-YYYY-MM.csv`, UTF-8 BOM, CRLF. NIP diawali tanda kutip agar nol di depan tidak hilang di spreadsheet.
- Galat: `400 PAYROLL_INVALID_SIMULATION`, `401`, `403`, `409 PAYROLL_POLICY_UNAVAILABLE`.

POST dipakai karena skenario skala bisa panjang. Route ini tidak menulis apa pun selain baris audit.

## 7. Layar

`/admin/payroll/salary-simulation`, menu Payroll → "Simulasi Kenaikan Gaji".

- Formulir: bulan gaji (bawaan bulan depan), jenis skenario, persentase dan pendidikan, atau teks skala baru satu baris per pendidikan (`S1: 2.000.000; 2.100.000; ...`).
- Ringkasan: jumlah pegawai, yang terdampak, yang tidak disimulasikan, selisih biaya yayasan, dan selisih gaji pokok per bulan.
- Tabel per unit (utuh) dan tabel per pegawai (berhalaman, `PaginationBar`, bisa difilter per unit).
- Tombol unduh CSV per unit dan per pegawai.
- Daftar pegawai yang tidak disimulasikan, dilipat.

## 8. Privasi dan audit

- Aksi audit: `payroll.salary_simulation.read` dan `payroll.salary_simulation.exported`.
- Payload: tanggal gajian, jenis skenario, persentase dan pendidikan (untuk `PERCENT`), banyaknya baris dan pengecualian, dan `view` untuk ekspor. Tidak ada nominal gaji, nama, NIK, atau rekening.
- Tidak ada log aplikasi yang memuat angka per orang.

## 9. Kegagalan dan rollback

Tidak ada migration dan tidak ada data yang ditulis selain audit. Rollback cukup dengan mengembalikan versi aplikasi; baris audit yang sudah tercatat tetap sah.

## 10. Tes

- `apps/api/test/payroll-salary-simulation.test.ts`: skenario hanya mengubah skala, pengali unit ikut, honorer tidak berubah, pengecualian, penolakan karena skenario, agregasi per unit dan total, CSV, payload audit tanpa nominal.
- `apps/api/test/payroll-routes.test.ts` ("PAY-007 salary simulation route"): siapa boleh dan ditolak, validasi skenario, kebijakan belum lengkap, CSV per pegawai dan per unit, audit setiap panggilan, tidak ada penulisan lain.
- `apps/api/test/auth011-postgres.integration.test.ts` dan manifest AUTH-011: route baru tercatat dengan ketiga permission.
- `apps/web/src/lib/payrollSalarySimulation.test.ts`: pembacaan teks skala, format angka, dan akses layar.
