# PAY-006 Iuran BPJS Ketenagakerjaan di payroll

Status: `IMPLEMENTED` di balik sakelar mati (2026-12-10). Keputusan B1–B10 adalah default agent `DRAFT` sampai dikonfirmasi owner/Keuangan. Bab ini memperluas `payroll-calculation-v1.md` (PAY-003); aturan di sana tetap berlaku kecuali disebut lain di sini.

## 1. Cakupan

Termasuk:

- iuran empat program BPJS Ketenagakerjaan untuk pegawai bergaji (`computePermanent`, PAY-003 §5.1): Jaminan Hari Tua (JHT), Jaminan Kecelakaan Kerja (JKK), Jaminan Kematian (JKM), Jaminan Pensiun (JP), bagian yayasan dan bagian pegawai;
- batas upah JP dan kelas risiko JKK sebagai isi kebijakan berversi, bukan angka di kode;
- kepesertaan per profil kompensasi (tanggal mulai, ikut JP atau tidak);
- akibatnya pada PPh21 masa (TER), PPh21 tahunan dan 1721-A1, slip PAY-003, ringkasan biaya yayasan, dan surat keterangan penghasilan (DOC-001).

Di luar cakupan:

- honorer dan pekerja lepas (`KONTRAK_HONORER`, `LEPAS`), B3;
- Jaminan Kehilangan Pekerjaan (JKP): iurannya diambil dari rekomposisi JKK dan dibayar pemerintah, tidak menambah biaya yayasan maupun potongan pegawai (PP 6/2025);
- THR: angka THR tidak berubah karena THR hanya memakai komponen upah. Kebijakan yang berlaku tetap ikut terbaca saat periode THR dihitung: id versinya tercatat di `policy_version_ids` hasil THR, dan versi yang rusak menolak perhitungan THR juga (gagal tertutup, sama dengan kebijakan lain);
- pelaporan ke SIPP BPJS Ketenagakerjaan dan pembayaran iuran.

## 2. Dasar hukum dan tarif

| Program | Yayasan | Pegawai | Dasar | Sumber |
|---|---|---|---|---|
| JHT | 3,7% | 2% | upah sebulan | PP 46/2015 |
| JKK | 0,24% / 0,54% / 0,89% / 1,27% / 1,74% menurut kelompok risiko | — | upah sebulan | PP 44/2015, rekomposisi PP 6/2025 (0,14% untuk JKP diambil dari tarif ini, total yayasan tetap) |
| JKM | 0,30% | — | upah sebulan | PP 44/2015 |
| JP | 2% | 1% | upah sebulan, paling tinggi batas upah JP | PP 45/2015; batas upah naik tiap 1 Maret |

Batas upah JP 2025: Rp10.547.400. Batas 2026 yang dipakai sebagai usulan: **Rp11.086.300 mulai 2026-03-01** (diberitakan dari surat edaran BPJS Ketenagakerjaan B/1226/022026; **belum diverifikasi ke naskah resmi**, B9).

Pajak: iuran JKK dan JKM yang dibayar pemberi kerja adalah penghasilan pegawai (premi asuransi yang dibayar pemberi kerja, PMK 168/2023). Iuran JHT dan JP bagian yayasan bukan penghasilan. Iuran JHT dan JP bagian pegawai mengurangi penghasilan neto tahunan. **Pembacaan ini belum dikonfirmasi konsultan pajak**, sama seperti catatan PAY-003 §5.3.

## 3. Data

### 3.1 Komponen (migration 0190)

| Kode | Nama di slip | Kategori | Urutan |
|---|---|---|---|
| `BPJS_TK_JHT_EE` | Iuran JHT | DEDUCTION | 212 |
| `BPJS_TK_JP_EE` | Iuran Jaminan Pensiun | DEDUCTION | 214 |
| `BPJS_TK_JHT_ER` | JHT ditanggung yayasan | EMPLOYER_COST | 310 |
| `BPJS_TK_JKK` | Jaminan Kecelakaan Kerja | EMPLOYER_COST | 320 |
| `BPJS_TK_JKM` | Jaminan Kematian | EMPLOYER_COST | 330 |
| `BPJS_TK_JP_ER` | Jaminan Pensiun ditanggung yayasan | EMPLOYER_COST | 340 |

### 3.2 Kebijakan berversi `BPJS_KETENAGAKERJAAN` (opsional, sakelar)

```json
{
  "source": "PP 46/2015 (JHT), PP 44/2015 jo. PP 6/2025 (JKK, JKM), PP 45/2015 (JP); batas upah JP 2026 SE BPJS TK B/1226/022026 (DRAFT)",
  "enabled": true,
  "jht": { "employerRate": 0.037, "employeeRate": 0.02 },
  "jkk": { "riskClass": "SANGAT_RENDAH", "rate": 0.0024 },
  "jkm": { "rate": 0.003 },
  "jp": { "employerRate": 0.02, "employeeRate": 0.01, "wageCap": 11086300 },
  "wageFloor": null
}
```

- `riskClass`: `SANGAT_RENDAH`, `RENDAH`, `SEDANG`, `TINGGI`, `SANGAT_TINGGI` (lima kelompok PP 44/2015). `rate` tetap diisi angka agar tarif yang dipakai tercatat di versi, bukan diturunkan diam-diam dari kelas.
- Setiap tarif 0..0,2; `wageCap` bilangan bulat positif; `wageFloor` boleh `null`.
- Kunci yang salah tulis (misalnya `wagefloor`) ditolak, tidak dibaca sebagai kosong.
- Saat `enabled: true` keempat program wajib ada. `{ "source": "...", "enabled": false }` cukup untuk mematikan.
- Versi yang rusak atau ganda menggagalkan perhitungan (`PAYROLL_POLICY_MISSING`), tidak diam-diam kembali ke tanpa iuran.
- Batas upah JP berubah tiap 1 Maret: buka versi baru bertanggal 1 Maret; versi lama tertutup sehari sebelumnya (PAY-003 §3).

### 3.3 Profil kompensasi

Dua kolom baru di `payroll_compensation_profiles`, ikut aturan bawa-maju profil (kolom yang tidak dikirim diambil dari profil yang berlaku):

| Kolom | Arti |
|---|---|
| `bpjs_tk_active_from date NULL` | Tanggal mulai kepesertaan. `NULL` = bukan peserta (keadaan semua profil setelah migrasi). |
| `bpjs_tk_pension_active boolean NOT NULL DEFAULT true` | Ikut JP. `false` untuk peserta yang tidak wajib JP (misalnya sudah mencapai usia pensiun). |

Pemuatan awal (PAY-003-MIG) menerima `bpjsTkActiveFrom` dan `bpjsTkPensionActive`; berkas yang tidak menyebutnya membawa kepesertaan yang berlaku pada tanggal itu, sehingga pemuatan tidak pernah mengakhiri kepesertaan diam-diam.

Di layar "Referensi Payroll", formulir profil punya pilihan BPJS Ketenagakerjaan (tetap / mulai ikut pada tanggal / berhenti) dan JP (tetap / ikut / tidak ikut).

## 4. Rumus

Berlaku hanya bila versi `BPJS_KETENAGAKERJAAN` yang berlaku pada tanggal gajian `enabled` **dan** profil punya `bpjs_tk_active_from ≤ tanggal gajian`.

```text
upah_tk   = BASIC + Σ komponen tunjangan tetap (daftar yang sama dengan BPJS Kesehatan, tanpa batas bawah/atas BPJS Kesehatan)
            bila wageFloor ≠ null: max(upah_tk, wageFloor)
JHT_EE    = ROUND(upah_tk × jht.employeeRate)
JHT_ER    = ROUND(upah_tk × jht.employerRate)
JKK       = ROUND(upah_tk × jkk.rate)
JKM       = ROUND(upah_tk × jkm.rate)
upah_jp   = min(upah_tk, jp.wageCap)
JP_EE     = ROUND(upah_jp × jp.employeeRate)   (0 bila bpjs_tk_pension_active = false)
JP_ER     = ROUND(upah_jp × jp.employerRate)   (0 bila bpjs_tk_pension_active = false)
baris bernilai 0 tidak ditulis
POTONGAN  = potongan PAY-003 §5.1 + JHT_EE + JP_EE
iuran_pegawai = JHT_EE + JP_EE
DIBAYAR   = NETTO                                                    bila faktor_bayar = 1
          = ROUNDUP((NETTO − REIMBURSE + iuran_pegawai) × faktor_bayar) + REIMBURSE − iuran_pegawai   selain itu
```

Contoh fiktif (upah Rp3.000.000, SANGAT_RENDAH, ikut JP): JHT_EE 60.000; JP_EE 30.000; JHT_ER 111.000; JKK 7.200; JKM 9.000; JP_ER 60.000.

## 5. Akibat di tempat lain

| Tempat | Perubahan |
|---|---|
| PPh21 masa (TER), `pph21.ts` | `bruto = dibayar + premi BPJS Kes (bila sakelarnya) + JKK + JKM`, JKK dan JKM utuh, tanpa sakelar tambahan (B6). Baris laporan dan total punya `employerRiskPremium`; catatan CSV menyebut angkanya. |
| PPh21 tahunan dan 1721-A1, `pph21-annual.ts` | JKK + JKM masuk baris 5 (premi asuransi). JHT_EE + JP_EE selalu masuk pengurang iuran pensiun/JHT, utuh, tanpa perlu dicantumkan di `pensionContributionComponents` (B7). |
| Slip PAY-003 | JHT_EE dan JP_EE tampil sebagai potongan biasa. Bagian yayasan tampil sebagai **satu baris** "Iuran BPJS Ketenagakerjaan ditanggung yayasan" di blok "Ditanggung yayasan", hanya bila `PAYSLIP_LAYOUT.employerBlock` berlaku (B8). Tanpa blok itu bagian yayasan tidak tampil, sama seperti baris `EMPLOYER_COST` lain. |
| Laporan periode | `employerCostSummary.bpjsKetenagakerjaan` = Σ empat baris yayasan; `total` ikut memuatnya. |
| Surat keterangan penghasilan (DOC-001) | Label blok baru dikenali, sehingga surat dari slip dengan baris itu tidak ditolak. |
| Kesiapan data (PAY-005) | Tidak berubah: kepesertaan kosong bukan blocker. |

## 6. Keputusan `DRAFT` (default agent 2026-12-10)

| # | Keputusan | Alasan |
|---|---|---|
| B1 | Sakelar = versi kebijakan `BPJS_KETENAGAKERJAAN`. Tanpa versi, atau `enabled: false`, hasil, `policy_version_ids`, PPh21, dan slip sama persis dengan sebelumnya. | Pola `PERFORMANCE_PERCENT`/`PPH21_SETTINGS`: berlaku-efektif dan teraudit. Tes regresi mematok angka enam kasus pegawai dari `main`. |
| B2 | Kepesertaan per profil (`bpjs_tk_active_from`, `bpjs_tk_pension_active`), bukan per unit atau jenis hubungan kerja. | Status peserta per orang berbeda-beda; profil sudah berlaku-efektif. |
| B3 | Honorer dan pekerja lepas tidak dihitung di v1. Tanggal mulai kepesertaan pada profil mereka diabaikan tanpa peringatan; jangan mengisinya sampai owner memutuskan. | Upahnya dari kehadiran dan jam; kepesertaan BPJS TK bukan penerima upah mereka belum diputuskan. |
| B4 | Iuran pegawai dipotong penuh, di luar faktor bayar (masa kerja awal 80% atau prorata). Bila faktor sangat kecil (keluar di hari pertama bulan) dan ada potongan lain, nilai dibayar bisa negatif: perhitungan memblokir `NEGATIVE_PAYABLE` seperti biasa. HC menyelesaikannya per kasus: menunda cicilan kasbon/pinjaman bulan itu, atau mengakhiri kepesertaan sebelum bulan itu bila iuran bulan itu memang tidak dilaporkan. | Yayasan menyetor iuran sebulan penuh; faktor bayar tidak mengurangi kewajiban iuran. |
| B5 | Upah = gaji pokok + tunjangan tetap (daftar BPJS Kesehatan), tanpa batas bawah/atas BPJS Kesehatan; `wageFloor` opsional (misalnya UMK). | Definisi upah PP 44/2015; daftar tunjangan tetap tidak digandakan. |
| B6 | JKK dan JKM bagian yayasan masuk bruto PPh21 masa dan 1721-A1 baris 5, tanpa sakelar terpisah. JHT_ER dan JP_ER bukan penghasilan. | PMK 168/2023; berlaku hanya bila B1 menyala, sehingga masa yang sudah disahkan tidak bergeser. |
| B7 | JHT_EE dan JP_EE selalu mengurangi penghasilan neto tahunan. | Pengurang wajib; tidak boleh bergantung pada konfigurasi. |
| B8 | Bagian yayasan di slip satu baris jumlah, hanya di blok "Ditanggung yayasan". | Slip tetap ringkas; rincian ada di laporan periode. |
| B9 | Satu kelas risiko JKK per versi, usulan `SANGAT_RENDAH` 0,24% (pendidikan); batas upah JP usulan Rp11.086.300 mulai 2026-03-01. | Kelas risiko yayasan ditetapkan BPJS TK saat pendaftaran; angka harus dicocokkan dengan sertifikat kepesertaan dan SE resmi sebelum versi dibuka. |
| B10 | Pembulatan per baris ke rupiah terdekat (`ROUND`). | Sama dengan BPJS Kesehatan PAY-003. |

## 7. Mengaktifkan (belum dilakukan di production)

1. Keuangan/HC mencocokkan kelas risiko JKK dan batas upah JP dengan sertifikat kepesertaan dan SE terbaru (B9).
2. Pemegang `payroll.profiles.manage` mengisi tanggal mulai kepesertaan (dan JP) di profil pegawai peserta.
3. Pemegang `payroll.policies.manage` membuka versi `BPJS_KETENAGAKERJAAN` dengan payload §3.2, bertanggal tanggal gajian pertama yang memakainya (bukan berlaku mundur).
4. Hitung periode, bandingkan iuran dengan tagihan BPJS TK bulan yang sama sebelum mengesahkan.

## 8. Privasi, audit, rollback

- Tidak ada permission baru: kebijakan memakai `payroll.policies.manage`, profil memakai `payroll.profiles.manage`; keduanya sudah tercatat audit `payroll.policy.*` dan `payroll.profile.*`.
- Tidak ada angka per orang di log.
- Rollback tanpa rilis: buka versi `{ "source": "...", "enabled": false }`; periode berikutnya kembali tanpa iuran. Rollback skema: komentar `-- Down:` di migration 0190 (hapus kolom profil, enam komponen bila belum dipakai baris hasil, dan nilai CHECK `policy_key`).

## 9. Tes

`apps/api/test/payroll-bpjs-ketenagakerjaan.test.ts`:

- regresi: enam kasus pegawai (tetap tanpa BPJS, tetap dengan BPJS Kes keluarga dan jabatan, masa kerja awal 80%, prorata dengan penggantian biaya, half day kualifikasi khusus, honorer) memberi angka yang sama persis dengan `main` tanpa kebijakan, dengan kebijakan tetapi bukan peserta, dan dengan tanggal mulai sesudah tanggal gajian;
- iuran dasar, tunjangan tetap di dasar upah, batas upah JP, `wageFloor`, JP mati, kelas risiko, pembulatan, faktor masa kerja awal dan prorata;
- validasi dan resolusi kebijakan (mati, rusak, ganda);
- PPh21 masa, 1721-A1 baris 5, pengurang iuran pensiun, slip, label DOC-001, `employerCostSummary`.
