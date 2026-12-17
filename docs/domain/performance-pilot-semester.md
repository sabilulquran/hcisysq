# Pilot Penilaian Kinerja Satu Semester

**Status:** ACCEPTED (pilot) — spesifikasi ini mengizinkan implementasi butir §5. Aturan bisnis yang belum tertulis ditandai `DRAFT` dan memakai default paling masuk akal.
**Spesifikasi:** PERF-002
**Tanggal:** 2026-12-17
**Keputusan owner:** 17 Desember 2026 — "Setuju, mulai pilot satu semester." Penilaian kinerja dijalankan di modul HCIS yang sudah ada, bukan aplikasi baru; hasil pilot dipakai sebagai catatan dan bahan pembinaan, dan sambungan ke tunjangan kinerja tetap mati.
**Terkait:** PERF-001 (`performance-review.md`), ORG-004, ORG-011, AUTH-011, PAY-003, OPS-CLOSE-001
**Roadmap:** `docs/product/hcis-capability-map.md` §4

## 1. Tujuan

PERF-001 Paket 1 sudah terpasang di production sejak 3 November 2026 dan diamandemen 18 November 2026, tetapi pemakaiannya nol: tidak ada satu pun siklus maupun penilaian tercatat. Yang menahan bukan fitur, melainkan tiga hal di luar kode:

1. belum ada rubrik yang membedakan guru, tenaga kependidikan, dan pegawai umum, dan belum ada layar untuk membuatnya (API D-19/D-20 ada, layarnya tidak);
2. penilai menurut struktur belum dapat dipakai, karena rollout persetujuan masih bertumpu pada kolom atasan lama (OPS-CLOSE-001 §5 W1–W2);
3. baru 5 dari 97 pegawai aktif yang akunnya pernah dipakai, sehingga alur yang menuntut semua pegawai mengisi di layar akan mandek.

PERF-002 menutup ketiganya untuk **satu siklus percobaan**: semester ganjil 2026/2027 (1 Juli–31 Desember 2026), dinilai pada Januari 2027.

## 2. Batas

Termasuk: tiga rubrik kelompok jabatan, layar HC untuk versi rubrik, rekap predikat yang benar saat satu siklus memakai beberapa rubrik, jadwal pilot, daftar jabatan yang harus punya akun aktif, dan perlakuan pegawai tanpa akun.

**Tidak** termasuk:

| Di luar lingkup | Alasan |
| --- | --- |
| Menyalakan `PERFORMANCE_PERCENT` (tunjangan kinerja) | Keputusan owner 17 Des 2026: pilot hanya catatan dan pembinaan. Sakelar PERF-001 §11 tetap mati. |
| Mengubah mesin penilaian PERF-001 | Aturan nilai, predikat, keberatan, dan penutupan siklus dipakai apa adanya. |
| Menaikkan rollout persetujuan ORG-004 ke `STRUCTURE` | Pekerjaan OPS-CLOSE-001, bukan pilot ini. Pilot memakai penunjukan penilai oleh HC. |
| Penilaian 360, rekan sejawat, masukan wali santri | Tetap di luar lingkup PERF-001 §3. |
| Cetak LPK dan ekspor CSV | Tetap di luar lingkup PERF-001 §3; §8 menjelaskan jalan sementaranya. |

## 3. Keputusan

| # | Keputusan | Status |
| --- | --- | --- |
| P-01 | Pilot memakai **satu siklus `SEMESTER` ganjil 2026/2027** (1 Juli–31 Desember 2026), bukan bulanan. Periodenya sudah berjalan dan berakhir 31 Desember 2026, sehingga penilaian dikerjakan Januari 2027 atas pekerjaan yang sudah selesai. PERF-001 mengizinkannya: batas penilaian diri dan batas penilai boleh jatuh **sesudah** periode berakhir, dan siklus ditutup pada atau sesudah 31 Desember 2026. | DRAFT |
| P-02 | **Tiga rubrik** (§4): `GURU` dan `TENDIK` sebagai versi `JOB_GROUP`, serta `UMUM` sebagai versi `DEFAULT` baru. Pegawai yang jabatannya belum terpetakan ke klasifikasi ORG-011 mana pun jatuh ke `UMUM`, bukan ke rubrik guru — itu sebabnya rubrik umum yang dijadikan `DEFAULT`. | DRAFT |
| P-03 | Batas predikat **sama untuk ketiga rubrik**: A ≥ 3,50; B ≥ 2,50; C ≥ 1,50; D mulai 1,00 (PERF-001 D-06). Hanya indikator dan bobotnya yang berbeda, supaya predikat tiga kelompok tetap dapat dibandingkan dalam satu rekap. | DRAFT |
| P-04 | Ketiga versi rubrik berlaku mulai **29 Desember 2026**. Tanggal ini bukan selera: rubrik dan penilai satu peserta diresolusi pada `min(hari ini, akhir periode)`, yang untuk siklus ganjil berarti **31 Desember 2026**. Versi rubrik yang baru berlaku 1 Januari 2027 tidak akan pernah terpakai pada siklus pilot. | ACCEPTED (konsekuensi PERF-001 §7.2) |
| P-05 | **Penilai ditunjuk HC** selama rollout persetujuan masih `LEGACY`. Resolusi otomatis tetap dicoba lebih dulu; peserta yang penilainya kosong muncul di rekap siklus (`raterMissing`) dan HC menunjuk penilainya satu per satu dengan alasan "atasan belum tercatat di struktur". | DRAFT |
| P-06 | **Pegawai tanpa akun aktif tetap menjadi peserta.** Penilaian dirinya dilewati: setelah batas penilaian diri lewat, penilai boleh langsung memberi nilai (PERF-001 D-08), jadi tidak ada siklus yang tertahan oleh pegawai yang tidak dapat masuk. Konsekuensinya diterima dengan sadar: pegawai itu tidak melihat nilainya di layar dan **tidak dapat mengajukan keberatan**; hasilnya disampaikan atasan langsung secara lisan dalam percakapan pembinaan, dan HC membaca hasilnya dari layar rekap. | DRAFT |
| P-07 | **Penilai wajib punya akun aktif**; tanpa itu penilaian tidak bergerak. Daftar jabatannya di §7. Rekap siklus sudah menandainya (`raterAccountNotReady`). | ACCEPTED |
| P-08 | Direktur dan jabatan yang atasannya adalah organ yayasan **ditunjuk penilainya oleh HC** atas arahan Ketua Yayasan, karena akun yayasan (`FOUNDATION_BOARD`) tidak pernah menjadi penilai (PERF-001 §3). Bila Ketua Yayasan tidak menunjuk siapa pun, peserta itu dikeluarkan dari siklus dengan alasan tertulis. | DRAFT |
| P-09 | Hasil pilot dipakai untuk **catatan riwayat dan percakapan pembinaan** saja. Predikat D ditindaklanjuti pembinaan tertulis oleh atasan dan HC; dua siklus D berturut-turut baru menjadi bahan pertimbangan perpanjangan kontrak. Tidak ada akibat gaji, promosi, atau kontrak yang otomatis pada pilot. | DRAFT |
| P-10 | **Rekap predikat harus benar saat satu siklus memakai beberapa rubrik.** Sampai hari ini rekap hanya mengenal kode predikat milik rubrik siklus (PERF-001 §15.1 TL-1), sehingga penilaian dengan kode predikat dari rubrik kelompok dapat hilang dari hitungan. Pilot memakai tiga rubrik sekaligus, jadi TL-1 diperbaiki di sini. | ACCEPTED |

## 4. Tiga rubrik (DRAFT)

Skala tetap 1–4 (4 Sangat baik, 3 Baik, 2 Cukup, 1 Kurang). Jumlah bobot tepat 100.

### 4.1 `UMUM` — pegawai umum dan penunjang (versi `DEFAULT`)

| Indikator | Bobot |
| --- | --- |
| Hasil kerja | 30 |
| Disiplin dan kehadiran | 25 |
| Akhlak dan adab | 20 |
| Kerja sama dan komunikasi | 15 |
| Inisiatif dan pengembangan diri | 10 |

### 4.2 `GURU` — pendidik (versi `JOB_GROUP`)

| Indikator | Bobot |
| --- | --- |
| Mutu pembelajaran dan capaian santri | 30 |
| Akhlak dan adab | 25 |
| Disiplin dan kehadiran | 20 |
| Kerja sama dan komunikasi | 15 |
| Inisiatif dan pengembangan diri | 10 |

Akhlak berbobot lebih besar daripada rubrik umum; itulah contoh yang owner pakai saat D-20 diputuskan.

### 4.3 `TENDIK` — tenaga kependidikan (versi `JOB_GROUP`)

| Indikator | Bobot |
| --- | --- |
| Hasil kerja dan ketertiban administrasi | 30 |
| Pelayanan kepada santri, wali, dan rekan | 25 |
| Disiplin dan kehadiran | 20 |
| Akhlak dan adab | 15 |
| Inisiatif dan pengembangan diri | 10 |

### 4.4 Kode klasifikasi jabatan

Versi `JOB_GROUP` menyebut **kode klasifikasi jabatan ORG-011**, tidak pernah teks nama jabatan. Kode yang dipakai dipilih HC saat membuat versi rubrik, dari katalog klasifikasi yang berlaku: keluarga `FUNCTIONAL` untuk `GURU`, keluarga `SUPPORT` yang bertugas di unit pendidikan untuk `TENDIK`. Bila katalog klasifikasi masih kosong atau belum terpasang pada pegawai, seluruh peserta jatuh ke `UMUM` dan rekap menandainya (`withoutJobRubric`); itu bukan kegagalan, hanya pilot yang berjalan dengan satu rubrik sampai klasifikasi diisi.

## 5. Yang dibangun

| # | Perubahan | Alasan |
| --- | --- | --- |
| P-B1 | **Layar HC untuk versi rubrik** di `/admin/performance`: daftar versi (nomor, cakupan, tanggal berlaku, kode jabatan, jumlah penilaian yang memakainya, pembuat) dan formulir versi baru (indikator, bobot, predikat, tanggal berlaku, cakupan `DEFAULT`/`JOB_GROUP` dengan pemilih kode klasifikasi). API `GET`/`POST /admin/performance/rubric-versions` sudah ada sejak 18 Nov 2026 dan tidak diubah. | Tanpa layar ini HC tidak dapat membuat tiga rubrik §4, sehingga D-20 tidak pernah dapat dipakai. |
| P-B2 | **Rekap predikat lintas rubrik** (TL-1): rekap siklus menghitung setiap kode predikat yang benar-benar dipakai penilaian final pada siklus itu, bukan hanya kode milik rubrik siklus. Kode di luar rubrik siklus tampil di bawahnya dengan label yang dibaca dari rubrik yang dibekukan pada penilaian. | Pilot memakai tiga rubrik; tanpa ini jumlah per predikat dapat kurang tanpa tanda apa pun. |

Tidak ada migrasi database, tidak ada permission baru, tidak ada event audit baru. Versi rubrik tetap append-only dan barisnya sendiri yang menjadi catatan audit (PERF-001 §9).

## 6. Jadwal pilot (DRAFT)

| Tanggal | Langkah | Pelaku |
| --- | --- | --- |
| 18–28 Des 2026 | Aktifkan akun para penilai (§7). Lengkapi klasifikasi jabatan pegawai bila masih kosong. | HC, owner |
| 29 Des 2026 | Buat tiga versi rubrik §4, berlaku 29 Des 2026 (P-04). | HC |
| 30 Des 2026 | Buat siklus `SEMESTER` "Ganjil 2026/2027": periode 1 Jul–31 Des 2026, batas penilaian diri **12 Jan 2027**, batas penilaian atasan **26 Jan 2027**. Tambah seluruh pegawai aktif sebagai peserta. Tunjuk penilai untuk peserta yang kosong (P-05, P-08). | HC |
| 2 Jan 2027 | Buka siklus. Rubrik tiap peserta dibekukan ulang saat ini (PERF-001 §7.3). | HC |
| 2–12 Jan 2027 | Penilaian diri bagi pegawai yang akunnya aktif. | Pegawai |
| 13–26 Jan 2027 | Penilaian atasan. Sejak 13 Jan penilai boleh menilai peserta yang tidak mengisi penilaian diri. | Penilai |
| sejak 13 Jan 2027 | Masa keberatan 7 hari per penilaian, berjalan sejak nilai dikirim. Pengesahan HC menyusul setelah masa itu lewat atau pegawai menerima nilainya. | Pegawai, HC |
| sampai 9 Feb 2027 | HC mengesahkan atau mengembalikan penilaian. | HC |
| 10 Feb 2027 | Tutup siklus. Penilaian yang belum dinilai menjadi `UNRATED`. | HC |
| Februari 2027 | Percakapan pembinaan atasan–pegawai, termasuk penyampaian hasil kepada pegawai tanpa akun (P-06). Evaluasi pilot sebelum memutuskan semester genap. | Atasan, HC, owner |

Siklus pertama **tidak realistis dimulai pada Desember 2026**: periodenya baru berakhir 31 Desember, dan akun penilai belum aktif. Yang dapat dikerjakan pada Desember hanyalah persiapan; penilaian nyata berjalan Januari 2027.

## 7. Akun yang harus aktif

Supaya pilot berjalan, yang wajib punya akun aktif adalah **penilai dan HC**, bukan seluruh pegawai. Daftarnya menurut jabatan, mengikuti struktur Direktori ORG-004 yang berisi 51 simpul:

| Kelompok | Perkiraan jumlah | Catatan |
| --- | --- | --- |
| Kepala Unit (`UNIT`) | 14 | Termasuk lima unit pendidikan: PKBM, Pesantren Tahfizh, SDIT, SMPIT, Taman Tahfizh |
| Ketua Tim (`TEAM`) | 20 | Penilai bagi anggota timnya |
| Kepala Divisi (`DIVISION`) | 10 | Penilai bagi kepala unit dan ketua tim di bawahnya |
| Direktur (`DIRECTORATE`) | 5 | Penilai bagi kepala divisi |
| Human Capital | 2 | Kepala HC dan satu admin HC dengan `performance.manage`; satu akun lagi dengan `performance.read` bila ada |
| Organ yayasan (`FOUNDATION`) | 2 | **Tidak** menjadi penilai (P-08); tidak perlu akun untuk pilot ini |

Jadi sekitar **49 akun penilai ditambah 2 akun HC**, bukan 97. Jumlah pastinya mengikuti simpul yang benar-benar punya pemimpin dan benar-benar punya anggota; simpul tanpa anggota tidak menambah penilai. Pemimpin yang memimpin lebih dari satu simpul tetap satu akun.

## 8. Pegawai tanpa akun

| Hal | Perlakuan pada pilot |
| --- | --- |
| Menjadi peserta | Ya, seluruh pegawai aktif ditambahkan |
| Penilaian diri | Dilewati; penilai menilai setelah 12 Jan 2027 tanpa menunggu |
| Melihat nilai di layar | Tidak dapat |
| Mengajukan keberatan | Tidak dapat selama akunnya belum aktif; bila akunnya aktif sebelum masa keberatan habis, haknya utuh |
| Menerima hasil | Lisan dari atasan langsung dalam percakapan pembinaan, dengan HC membaca hasilnya dari layar rekap |
| Tanda sudah dibaca | Tidak terisi; rekap menampilkannya apa adanya, dan itu bukan pelanggaran alur |

Ini **bukan** keadaan yang diterima selamanya: pengaktifan akun pegawai berjalan terpisah (OPS-CLOSE-001), dan siklus berikutnya diharapkan berjalan penuh di layar.

## 9. Permission

Tidak ada permission baru. Layar versi rubrik memakai `performance.read` untuk membaca dan `performance.manage` untuk membuat, persis seperti API-nya. Pemilih kode klasifikasi membaca katalog ORG-011 dan karena itu memerlukan `job_classifications.read`; tanpa izin itu, pemilihnya berubah menjadi isian kode manual dan layar tetap berfungsi.

## 10. Layar

`/admin/performance` mendapat bagian **Versi rubrik** di luar ruang kerja siklus, karena versi rubrik milik yayasan dan bukan milik satu siklus:

- daftar versi berhalaman (ENG-LIST-001, `page`/`pageSize` default 25) dengan nomor versi, nama, cakupan, tanggal berlaku, kode klasifikasi, jumlah penilaian yang memakainya, pembuat, dan penanda versi `DEFAULT` yang berlaku hari ini;
- tombol **Versi rubrik baru** membuka pop-up (`?rubrik=baru`) berisi formulir indikator–bobot–predikat yang sama bentuknya dengan editor rubrik siklus, ditambah tanggal berlaku dan cakupan;
- versi yang sudah tersimpan tidak dapat diubah atau dihapus; layar mengatakannya, bukan menyembunyikan tombolnya saja.

State loading, kosong, galat, terlarang (403), dan mobile wajib ada.

## 11. Acceptance criteria

- PERF-002-A: HC dengan `performance.manage` dapat membuat versi rubrik `DEFAULT` dan `JOB_GROUP` dari layar; tanpa `performance.manage` formulirnya tidak muncul dan daftarnya tetap terbaca dengan `performance.read`.
- PERF-002-B: versi `JOB_GROUP` tanpa kode klasifikasi, dan versi `DEFAULT` yang menyebut kode, ditolak dengan pesan yang dapat dibaca HC.
- PERF-002-C: versi dengan jumlah bobot bukan 100 atau tanpa predikat yang mulai dari 1,00 ditolak server, dan layar menampilkan jumlah bobot berjalan.
- PERF-002-D: versi bertanggal lebih awal daripada versi terakhir ditolak (`PERFORMANCE_RUBRIC_VERSION_BACKDATED`) dan pesannya menyebut tanggal paling awal yang boleh dipakai.
- PERF-002-E: rekap siklus menghitung setiap penilaian `FINALIZED`, termasuk yang predikatnya berasal dari rubrik kelompok di luar rubrik siklus; jumlah seluruh baris predikat sama dengan jumlah penilaian `FINALIZED`.
- PERF-002-F: kode predikat di luar rubrik siklus tampil dengan labelnya sendiri, dibaca dari rubrik yang dibekukan pada penilaian.
- PERF-002-G: daftar versi rubrik berhalaman dan tidak memotong diam-diam.

## 12. Asumsi DRAFT yang perlu dikonfirmasi owner

| # | Pertanyaan | Default yang dipakai |
| --- | --- | --- |
| P-02 | Indikator dan bobot ketiga rubrik? | §4 |
| P-01 | Siklus pilot semester ganjil yang sudah lewat, atau menunggu semester genap? | Ganjil 2026/2027, dinilai Januari 2027 |
| P-09 | Akibat predikat D? | Pembinaan tertulis; dua kali D berturut-turut baru menjadi bahan pertimbangan kontrak |
| P-08 | Siapa menilai para direktur? | Ditunjuk HC atas arahan Ketua Yayasan |
| P-06 | Pegawai tanpa akun tetap dinilai? | Ya, hasilnya disampaikan lisan oleh atasan |
| §3 | Guru honorer dan paruh waktu ikut? | Ikut, memakai rubrik `GURU` yang sama |
| §3 | Siapa boleh membaca hasil selain HC dan atasan langsung? | Tidak ada yang lain |
