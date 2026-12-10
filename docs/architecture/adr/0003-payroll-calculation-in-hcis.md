# ADR-0003: HCIS Menghitung Payroll (PAY-003 v1)

- **Status:** ACCEPTED
- **Date:** 2026-10-24 (PROPOSED), 2026-10-27 (ACCEPTED)
- **Related:** PAY-001, PAY-002, PAY-003, PAYSLIP-001..006, ATT-010, EMP-005, AUTH-011, ORG-010; ADR-0001, ADR-0002
- **Evidence:** `docs/domain/payroll-legacy-flow-audit.md`, `docs/domain/payroll-engine-discovery.md`, `docs/domain/payroll-calculation-v1.md`

## Context

MVP HCIS sengaja membatasi payroll pada impor dan validasi data slip (PAY-001) serta akses baca slip oleh pegawai (PAY-002). `AGENTS.md` §5 dan `docs/product/mvp.md` §7 melarang membangun payroll calculation engine untuk memenuhi layar slip MVP. Product owner sudah memasukkan perhitungan payroll ke roadmap pada 2026-09-18 (PAY-003, `planned`), tetapi PAY-003 masih discovery.

Payroll YSQ saat ini dihitung di tujuh spreadsheet Google dan tiga project Apps Script (audit 2026-10-23). Audit menemukan risiko salah bayar (data impor berbasis posisi baris, kegagalan senyap `IFERROR`, lembur hanya baris pertama, snapshot tanpa pengaman duplikasi), tidak ada penguncian periode, dan data pribadi tersebar dengan akses file-level. Hasil hitungan spreadsheet kemudian diimpor ke HCIS sebagai slip opaque.

Pada 2026-10-23 product owner memutuskan bahwa **HCIS akan menghitung payroll**. Kemungkinan adanya sistem payroll baru di masa depan tetap diakui.

## Decision

1. **Batas MVP payroll diakhiri untuk PAY-003.** HCIS boleh memiliki payroll calculation engine sebagai modul pasca-MVP sesuai `docs/domain/payroll-calculation-v1.md`. Larangan di `AGENTS.md` §5 tetap berlaku untuk surface MVP yang sudah ada (PAY-001/PAY-002 tidak boleh diam-diam menghitung ulang nilai impor).
2. **Cakupan v1** (`DRAFT`: default agent 2026-10-24 atas butir yang belum dipilih owner; `docs/domain/payroll-legacy-flow-audit.md` §6.3 butir 1 mencatat butir yang sama sebagai belum dipilih, dan keputusan owner 2026-10-24 di §6.2 mencakup D9/D10/D11 saja):
   - pegawai tetap, masa percobaan, dan PKWT/honorer;
   - insentif Pj. Media untuk pegawai aktif sebagai komponen pendapatan variabel;
   - **di luar v1:** penerima non-pegawai/pengabdian/honor lain, THR, reimbursement, dan pembayaran langsung ke bank.
3. **Lokasi modul:** modul `payroll` di dalam modular monolith (ADR-0001), dengan aturan perhitungan di `packages/domain` sebagai fungsi murni tanpa ketergantungan HTTP/database (AGENTS.md §4). Integrasi luar (impor SPP, laporan PPh21) lewat adapter (ADR-0002).
4. **Hasil payroll adalah fakta tersimpan per periode.** Finalisasi mengunci input snapshot, versi kebijakan, dan baris hasil. Nilai final tidak dihitung ulang diam-diam; koreksi hanya lewat reopen yang disetujui.
5. **Publikasi slip memakai jalur PAY-001/PAY-002 yang ada.** Hasil final dipetakan ke baris slip (label/value) dan dipublikasikan lewat alur draft → publish yang sudah terverifikasi. Tampilan slip pegawai tidak berubah.
6. **Serah bayar tanpa surat.** HCIS tidak membuat memorandum, PDF, share email, atau pesan WA untuk serah bayar. Laporan payroll final tampil di HCIS untuk Kepala Keuangan dan Direktur sesuai permission.

   *Amandemen 2026-11-18 (ADR-0008):* ADR tersendiri yang diminta amandemen di bawah sudah ada. Keputusan owner atas butir B5 membuka **hasil payroll per orang dan baris slip untuk periode `APPROVED` atau sesudahnya** kepada Pengurus Yayasan, lewat permission `payroll.governance.results.read` dan role `governance_payroll_reader` (migrasi 0180) pada surface organ. Sisa amandemen 2026-10-27 **tetap berlaku**: daftar transfer berisi nomor rekening tetap terpisah dan tetap tertutup, aksi siklus periode dan input tetap tertutup, dan agregat payroll di dasbor/ringkasan organ tetap dilarang ORG-003-F/ORG-010-F. Lihat `0008-pengurus-yayasan-membaca-gaji-per-orang.md` D-1 dan D-2.

   *Amandemen 2026-10-27:* akses Pengurus Yayasan **dikeluarkan dari v1**. ORG-003-F/ORG-010-F melarang Pengurus melihat agregat payroll dan PAYSLIP-001-F melarang slip perorangan; membuka akses itu adalah perubahan batas governance yang membutuhkan ADR tersendiri. Daftar transfer berisi nomor rekening dipisahkan dari laporan rekap (`docs/domain/payroll-calculation-v1.md` §7).
7. **Pengesahan dua tahap.** Kepala HCM mengajukan finalisasi; Direktur mengesahkan. Reopen periode final membutuhkan persetujuan Direktur.
8. **Kebijakan statutori berversi.** BPJS Kesehatan mengikuti peraturan (gaji pokok + tunjangan tetap, batas bawah UMK, batas atas Rp12.000.000); PPh21 ditanggung yayasan dan dilaporkan dari nominal yang benar-benar dibayar.
9. **Portabilitas ke sistem payroll lain.** Input periode, hasil, dan baris komponen memakai kode komponen stabil dan dapat diekspor, sehingga perhitungan dapat dipindahkan ke sistem lain tanpa kehilangan histori.

## Amandemen 2026-12-10: sambungan ke aplikasi Keuangan (`DRAFT`)

**Status:** `DRAFT`, diambil agent di bawah instruksi berdiri owner 2026-10-26/27. Amandemen ini **tidak** mengubah perilaku HCIS sekarang dan tidak mengizinkan implementasi. Ia berlaku saat rilis Keuangan yang bersangkutan dan spesifikasi HCIS penerimanya sama-sama ACCEPTED.
**Sumber:** KEU-001 revisi 1 §6.3 (`SQ-Hub/docs/product/keuangan-module-design.md`) dan ADR-0017 SQ-Hub (dimensi bersama Unit, Sumber Dana, Program, Pos).

Keuangan adalah aplikasi SQ Suite sendiri yang memiliki kas, bank, tagihan, dan pengeluaran. Rancangannya menaruh pencatatan uang keluar dan masuk di Keuangan, sehingga empat titik di HCIS perlu disambungkan:

- **A1. Pembagian.** HCIS tetap pemilik hitungan payroll, status periode, daftar transfer, dan register pinjaman. Keuangan memiliki fakta bahwa uang sudah keluar atau masuk. Setiap fakta dicatat di satu tempat, lalu dikirim ke pemilik datanya lewat API pemilik itu.
- **A2. Konfirmasi bayar (keputusan 6, payroll-calculation-v1 §6), mulai Keuangan R3.** Kasir membayar di Keuangan, lalu Keuangan memanggil API internal HCIS untuk transisi `APPROVED → PAYMENT_CONFIRMED`. Panggilan itu memakai identitas layanan Keuangan dan membawa identitas orang yang membayar (`issuer + sub`). Audit `payroll.payment.confirmed` mencatat orang itu beserta penanda sumber `keuangan`. Begitu jalur ini menyala, sakelar HCIS mematikan aksi konfirmasi manual; sebelum itu, `payroll.payments.confirm` manual tetap berlaku. Keputusan 6 "serah bayar tanpa surat" tidak berubah: yang ditambahkan hanya pertukaran data antar aplikasi.
- **A3. Ringkasan ke Keuangan saat `APPROVED`.** Isinya periode, total dibayar, jumlah penerima, dan rekap per Unit (ID Directory `hcis:org-node:<uuid>`) dengan Pos `GAJI` (ADR-0017 SQ-Hub D4, D7). Tidak ada nomor rekening atau angka per orang. Batas Pengurus Yayasan tidak berubah (keputusan 6, ADR-0008, ORG-003-F/ORG-010-F): ringkasan ini untuk aplikasi Keuangan, dan Keuangan **tidak** menampilkan agregat Pos `GAJI` di wajah Laporan untuk Portal Organ selama batas itu berlaku.
- **A4. Potongan pendidikan anak (`CHILD_EDU`, payroll-calculation-v1 §4).** Mulai Keuangan R5, input ini dibaca dari daftar potongan per pegawai per periode milik Keuangan lewat adapter (keputusan 3). HCIS hanya menerima total per pegawai beserta rujukan. Saat `PAYMENT_CONFIRMED`, HCIS mengirim nilai `CHILD_EDU` yang benar-benar dipotong per pegawai; buka ulang menghasilkan versi baru. Sampai R5, HC tetap mengetiknya, boleh dari CSV yang disediakan Keuangan R1.
- **A5. Pinjaman pegawai (LOAN-001 §5.5–5.6).** Mulai Keuangan R3, pencairan dicatat dari Keuangan lewat API pencairan HCIS (`disbursedOn`, `method`, `reference` = nomor voucher Keuangan, `firstDueMonth`) dengan identitas orang yang membayar. HCIS tetap menegakkan D-09 dan D-14 LOAN-001 terhadap orang itu, dan aksi cairkan manual dimatikan sakelar. Mulai Keuangan R2, pembayaran pinjaman tunai/transfer dicatat lewat API pembayaran HCIS dengan cara yang sama. Potongan gaji pinjaman tetap otomatis di HCIS (payroll-calculation-v1 §3.5).
- **A6. Yang tidak berubah.** Keputusan 2 (pembayaran langsung ke bank tetap di luar v1; Keuangan membayar secara manual), 4, 5, 7, 8, dan 9.

**Konsekuensi.** Sebelum A2–A5 dibangun, HCIS menulis spesifikasi implementasi penerimanya: endpoint internal, client layanan Keuangan dengan permission mesin yang sempit (hanya aksi A2–A5), sakelar per aksi, idempotensi, dan uji otorisasi. Karena menyentuh permission dan payroll, spesifikasi itu melewati review keamanan independen (AGENTS.md §8).

## Alternatives considered

- **Tetap impor slip dari spreadsheet (status quo).** Tidak ada risiko implementasi di HCIS, tetapi seluruh temuan audit (salah bayar, tanpa kunci periode, data tersebar) tetap ada. Ditolak owner 2026-10-23.
- **HCIS hanya menampung input, perhitungan tetap di luar.** Mengurangi pengetikan ulang, tetapi kebenaran nilai tetap bergantung pada spreadsheet dan dua sumber kebenaran harus disinkronkan. Ditolak owner 2026-10-23.
- **Langsung memakai sistem payroll pihak ketiga.** Belum ada sistem yang dipilih; aturan gaji YSQ (tabel pendidikan × MKG, kualifikasi khusus, jam mengajar) perlu didokumentasikan lebih dulu di mana pun perhitungan dijalankan. Tidak dipilih sekarang; keputusan 9 menjaga jalur ini tetap terbuka.
- **Microservice payroll terpisah.** Tidak ada kebutuhan skala; AGENTS.md §4 melarang microservice tanpa ADR. Ditolak.

## Consequences

- `AGENTS.md` §5, `docs/product/mvp.md` §7, dan `docs/product/feature-parity.yaml` (PAY-003) diperbarui bersama pengesahan ADR ini.
- Batas Foundation Board (PAYSLIP-001-F, ORG-003-F, ORG-010-F) tidak berubah: v1 tidak memberi Pengurus Yayasan permission payroll. Test otorisasi harus membuktikan penolakannya. *(Amandemen 2026-11-18, ADR-0008: Pengurus Yayasan kini dapat memegang satu permission payroll, `payroll.governance.results.read`, untuk membaca hasil per orang periode yang sudah disahkan di surface organ. Batas yang lain tetap, dan test otorisasi kini juga membuktikan apa yang tidak terbuka.)*
- Perubahan nilai dibanding spreadsheet yang disengaja (dasar BPJS, perbaikan lembur, pemisahan penyesuaian gaji, dasar PPh21) harus dijelaskan per pegawai saat parallel run.
- Auth, permission, audit, payroll, dan migration masuk kategori review tambahan (AGENTS.md §8). Setiap tahap implementasi memiliki spesifikasi implementasi dan migration rollback plan sendiri.
- Spreadsheet dibekukan hanya setelah parallel run minimal 2–3 periode lulus; sampai itu PAY-001/PAY-002 tetap jalur slip resmi.
- ADR ini tidak mengizinkan perubahan production. Rilis modul payroll ke Mi8VPS memerlukan gate kandidat, backup database sebelum migrasi, dan rollback bila verifikasi gagal (`docs/development/mi8vps-hcis-release.md`).
