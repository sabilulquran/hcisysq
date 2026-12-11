# Panduan HC: menggaji honor per konten Pj. Media lewat HCIS

Berlaku sejak migration `0197`. Spesifikasi: `docs/domain/payroll-calculation-v1.md` §5.6.

## Apa yang berubah

Sebelumnya HC mengalikan sendiri "jumlah konten × tarif" di luar HCIS, lalu mengetik hasil
rupiahnya ke input periode **Insentif Pj. Media**. HCIS tidak pernah memeriksa perkalian itu.

Sekarang **HCIS yang mengalikan**. HC mengisi dua hal di tempat yang berbeda:

| Apa | Di mana | Kapan |
|---|---|---|
| **Tarif per konten** (rupiah, mis. 40000) | Admin → Payroll → Referensi → tab **Profil kompensasi** → "Buka profil baru" → kolom *Tarif per konten Pj. Media* | Sekali, dan hanya diubah bila tarifnya berubah |
| **Jumlah konten disetujui** (cacahan, mis. 12) | Layar periode → panel **Input periode** → jenis *Jumlah konten Pj. Media* | Setiap periode gaji |

Slip akan memuat baris `PJ_MEDIA` sebesar `jumlah × tarif`, dengan keterangan "12 konten x 40000".

## Aturan yang perlu diingat

1. **Orang yang punya tarif per konten tidak boleh lagi diisi "Insentif Pj. Media (rupiah)".**
   Bila keduanya terisi, periode ditahan dengan `PJ_MEDIA_INPUT_CONFLICT`. Pilih satu: hapus
   input rupiahnya dan isi jumlah kontennya.
2. **Jumlah konten wajib diisi setiap periode, termasuk `0`.** Bila tidak diisi sama sekali,
   periode ditahan dengan `PJ_MEDIA_COUNT_MISSING`. Mengisi `0` berarti "bulan ini tidak ada
   konten yang disetujui" dan sah; membiarkannya kosong berarti "belum ada yang memeriksa".
3. **Jumlah konten tanpa tarif ditolak** (`PJ_MEDIA_RATE_MISSING`): isi dulu tarif pada profil.
4. Orang yang **tidak** punya tarif per konten tetap seperti sebelumnya: ketik insentifnya dalam
   rupiah lewat "Insentif Pj. Media (rupiah)".
5. Di layar **Kesiapan Data Payroll** (sebelum periode dibuka), orang yang punya tarif per konten
   muncul sebagai **peringatan** `PJ_MEDIA_COUNT_MISSING`. Itu wajar: jumlah kontennya memang
   baru bisa diisi setelah periodenya ada. Peringatan ini tidak menghalangi pembukaan periode.
6. Honor per konten ikut menjadi dasar rata-rata upah **THR** (`payroll-thr.md` H4), tanpa
   pengaturan tambahan.

## Yang perlu diisi agar Santi Trisnawati bisa digaji lewat HCIS

Santi Trisnawati — Kreator Konten Lepas, Taman Tahfizh, kategori `LEPAS`, Perjanjian Kerja
10.057/YSQ/VI/2026 (9 Juli 2026 s.d. 30 Juni 2027), honor **Rp40.000 per konten** yang
diselesaikan dan disetujui. Perpindahan kategorinya sudah tercatat; profil kompensasinya
**masih kosong** dan sengaja tidak diisi oleh pekerjaan ini.

Yang harus HC lakukan, berurutan:

1. **Buka profil kompensasi** untuk kepegawaian Santi (tab Profil kompensasi), berlaku sejak
   tanggal yang HC tentukan, dengan sekurang-kurangnya:
   - *Tarif per konten Pj. Media*: `40000`;
   - *Bank*, *Nomor rekening*, *Nama pemilik rekening* — tanpa ini periode ditahan
     (`BANK_ACCOUNT_MISSING`);
   - *Segmen BPJS*: sesuai keadaannya (pekerja lepas umumnya `BELUM_TERDAFTAR`);
   - *Pendidikan* dan *pola kerja* boleh dikosongkan: jalur honorarium tidak memakai skala gaji.
   - *Status PTKP* tidak diperlukan selama TER harian pegawai tidak tetap menyala; isi bila
     layar kesiapan memintanya.
2. **Pastikan NIK tercatat** bila bukti potong diperlukan (`TAX_IDENTITY_MISSING` hanya
   peringatan).
3. **Setiap periode gaji**, setelah rekap konten diverifikasi, isi input periode *Jumlah konten
   Pj. Media* untuk Santi — angka konten, bukan rupiah. Isi `0` bila tidak ada.
4. Jangan mengisi "Insentif Pj. Media (rupiah)" untuk Santi.

Setelah langkah 1 dan 3, HCIS menghitung sendiri `jumlah × Rp40.000` dan baris itu masuk bruto,
slip, PPh21, serta dasar rata-rata upah THR.

> Catatan: tarif Rp40.000 di atas berasal dari Perjanjian Kerja Santi. Dokumen kebijakan
> (`payroll-calculation-v1.md` §10 butir 5) menyebut nilai awal Rp30.000 dan Rp40.000 untuk
> penugasan yang ditetapkan tertulis; HCIS tidak memilihkan tarif, HC yang mengisinya per orang.
