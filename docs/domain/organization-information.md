# ORG-017 Paket 3 — Informasi organisasi

**ID spesifikasi:** ORG-017 (Paket 3 dari tiga)
**Status:** ACCEPTED untuk yang tertulis di sini, kecuali butir bertanda `DRAFT` pada §9.
**Keputusan owner:** 26 Desember 2026.
**Paket lain:** `docs/domain/my-position.md` (Paket 1 "Jabatan Saya", Paket 2 bagan bersama).

## 1. Mengapa ini ada

Owner memutuskan bagan organisasi menjadi sumber utama, dan pegawai dapat membuka jabatannya
sendiri: posisinya, arah yayasan, arah unit, uraian jabatan, dan ukuran penilaiannya. Paket 1 dan 2
membangun layarnya. Yang belum ada adalah dari mana kalimat-kalimat itu datang.

Owner menjawabnya dengan dua kalimat:

> "bagian input data informasinya belum dirancang dari mana. Harus ada antar mukanya, jangan via
> code lgsg."

> "Kasih opsi impor dari excel atau csv dan ada fitur download template."

Maka seluruh isi modul ini ditulis orang lewat layar HCIS. **Tidak ada** jalur seed, tidak ada
migrasi yang memuat kalimat, tidak ada berkas yang perlu disunting, dan tidak ada perintah server.
Migrasi `0206_organization_information.sql` hanya membuat tempatnya, tanpa satu baris isi pun.

## 2. Aktor

| Aktor | Boleh |
| --- | --- |
| Administrator HC (`organization_information.manage`) | Membuka layar, menyimpan draf, menerbitkan, menarik, mengunduh templat, mengimpor |
| Pegawai | Membaca yang **sudah terbit** lewat "Jabatan Saya"; tanpa izin apa pun |
| Lainnya | Tidak melihat layar ini dan tidak dapat memanggil rutenya (403) |

Kepala unit belum diberi kunci apa pun di sini: §9 D-09.

## 3. Tiga jenis subjek

| Jenis | Berapa barisnya | Terikat pada |
| --- | --- | --- |
| **Yayasan** (`FOUNDATION`) | Tepat satu | — |
| **Unit** (`UNIT`) | Satu per unit pada bagan terbit | `organization_nodes.stable_key` |
| **Jabatan** (`POSITION`) | Satu per jabatan pada bagan terbit | `organization_positions.stable_key` |

Pengikatan memakai `stable_key`, bukan id baris, sehingga uraian jabatan tidak lepas dari
jabatannya ketika bagan diterbitkan ulang (ORG-004 memberi baris baru pada tiap change set).

## 4. Bentuk isi

Disimpan sebagai `jsonb`; bentuknya dijaga pemeriksa bidang buatan sendiri di
`organization-information.ts` (`normalizeContent`, murni, tanpa zod — zod hanya dipakai di rute
untuk bentuk query dan body) serta CHECK kasar di migrasi.

Tiga batas berdiri berurutan dan harus tetap begitu: batas per bidang (kalimat 2.000, butir 500),
lalu batas satu naskah utuh di API (60.000 karakter, jawabannya 400), lalu CHECK di database
(120.000). Satu jabatan yang terisi penuh sampai batas tiap bidangnya berukuran sekitar 37.000
karakter — bila CHECK database turun di bawah angka itu, isian yang diterima API akan ditolak
database dan pengisi mendapat 500.

| Jenis | Bidang |
| --- | --- |
| Yayasan | `vision` (teks), `mission` (daftar), `values` (daftar `{title, description}`) |
| Unit | `vision` (teks), `mission` (daftar) |
| Jabatan | `purpose` (teks), `responsibilities`, `authorities`, `targets` (tiga daftar) |

Batas: teks panjang 2.000 karakter, satu butir 500, judul nilai 120, penjelasan nilai 500; misi dan
nilai 20 butir, tanggung jawab 30, wewenang dan target 20. Butir kosong dibuang sebelum disimpan.

"Hubungan kerja" **tidak** ada di sini: ia diturunkan dari bagan (Paket 1) dan tidak pernah
diketik.

`targets` adalah ukuran khusus jabatan. Ia tampil di bawah rubrik penilaian sebagai catatan dan
**tidak mengubah perhitungan nilai**: PERF-001 tetap seperti apa adanya.

## 5. Penyimpanan

Tiga tabel, mengikuti pola HELP-001 (migrasi 0130):

- `organization_information` — satu baris per subjek, dengan **dua naskah**: `content` (naskah
  kerja yang dibuka layar) dan `published_content` (naskah yang dibaca pegawai).
- `organization_information_revisions` — satu baris per versi, menyimpan naskahnya, apakah versi
  itu yang diterbitkan, catatan perubahan, dan asalnya (`SCREEN` atau `IMPORT`).
- `organization_information_audit_events` — `INFORMATION_DRAFT_SAVED`, `INFORMATION_PUBLISHED`,
  `INFORMATION_ARCHIVED`, dengan id akun pelakunya.

## 6. Status dan keputusan

| Kode | Keputusan |
| --- | --- |
| D-01 | Tiga status: `DRAFT`, `PUBLISHED`, `ARCHIVED`. Hanya `PUBLISHED` yang dibaca pegawai. |
| D-02 | Isi tidak pernah dihapus keras. Menarik berarti `ARCHIVED`; naskahnya tetap tersimpan. |
| D-03 | Isi yang seluruh bidangnya kosong boleh disimpan sebagai draf, tidak boleh diterbitkan (422 `INFORMATION_EMPTY`). |
| D-04 | Penulisan memakai `version` sebagai penjaga: versi yang tidak cocok ditolak 409, bukan menimpa tulisan orang lain. |
| D-05 | Bagian yang tidak punya isi terbit **tidak ditampilkan sama sekali** pada "Jabatan Saya" — tanpa contoh, tanpa kalimat "belum diisi". Melanjutkan keputusan Paket 1. |
| D-06 | Naskah kerja dipisah dari naskah terbit. Menyimpan draf di atas isi yang sudah terbit tidak mengubah kalimat yang dibaca pegawai; hanya "Terbitkan" yang menyalinnya. Ini yang membuat impor aman. |
| D-07 | Subjek yang tidak ada pada bagan terbit ditolak (404 `SUBJECT_NOT_IN_CHART`). Layar ini tidak pernah membuat unit atau jabatan. |
| D-08 | Arah yayasan tidak bergantung pada bagan, jadi ia tetap tampil ketika bagan belum pernah diterbitkan. |

## 7. Layar

Satu halaman admin, `/admin/organization-information`, bernama "Informasi Organisasi" di bawah
kelompok menu Organisasi.

- Tiga pilihan di atas: **Yayasan**, **Unit**, **Jabatan**.
- Kiri: daftar unit atau jabatan dari bagan terbit, dapat dicari, berhalaman 25 (ENG-LIST-001),
  tiap baris menyebut **Belum diisi / Draf / Terbit / Ditarik**.
- Kanan: formulirnya. Daftar butir dapat ditambah dan dihapus; satu baris kosong selalu tersedia
  di bawah.
- Tombol: **Simpan draf**, **Terbitkan**, **Lihat sebagai pegawai**, **Salin dari jabatan lain**
  (atau unit lain), **Riwayat perubahan**, dan **Tarik dari pegawai** saat isinya terbit.
- Ponsel: daftar dulu, formulir menyusul setelah satu baris dipilih, dengan tombol "Kembali ke
  daftar" (UX-FLOW-001, satu langkah per layar).

## 8. Templat dan impor

Di kanan atas: **Unduh templat** dan **Impor Excel atau CSV**.

- Templat `.xlsx` berisi satu lembar petunjuk dan tiga lembar: Yayasan, Unit, Jabatan. Lembar Unit
  dan Jabatan **sudah terisi** nama dan kunci dari bagan terbit, satu baris per bagian. Templat CSV
  per jenis juga tersedia.
- Kolom: Yayasan `bagian,isi,penjelasan`; Unit `kunci,unit,bagian,isi`; Jabatan
  `kunci,jabatan,unit,bagian,isi`. Satu baris adalah satu butir, dan urutan baris menjadi urutan
  butir.
- Pencocokan memakai `kunci` lebih dulu; tanpa kunci, nama dipakai. Nama ganda ditolak dengan
  alasan yang menyebutkan jalan keluarnya (unduh templat baru).
- Baris yang unit atau jabatannya tidak ada pada bagan **ditolak**, tidak dibuatkan.
- **Pratinjau dulu:** tombol "Periksa berkas" menjalankan impor kering; tidak ada yang tersimpan
  sebelum pengisi menyetujuinya. Laporannya menyebut tiap baris bermasalah beserta alasannya dalam
  kalimat biasa, dan tiap subjek beserta akibatnya. Pratinjau memakai **batas panjang yang sama**
  dengan penyimpanan, per bagian — bila berbeda, sebuah baris bisa disebut "ok" lalu penyimpanannya
  gagal tanpa menyebut baris mana.
- Panelnya mengikuti UX-FLOW-001: langkah "periksa" menggantikan langkah "pilih berkas", tombol
  simpan baru muncul sesudah hasil pemeriksaan tampil, dan daftar serta formulir di bawahnya
  disembunyikan selama impor berjalan.
- Draf disusun **ulang** dari berkas, bukan ditambalkan ke draf lama. Berkas yang hanya memuat
  sebagian bagian karena itu membuat bagian lainnya kosong, dan catatan pratinjau menyebutkan
  bagian mana saja yang akan terisi sebelum pengisi menyetujuinya.
- Satu baris salah membatalkan **seluruh berkas** (422); tidak ada impor separuh jalan.
- Hasil impor selalu mendarat sebagai **draf** (`origin = IMPORT`). Subjek yang sudah terbit
  ditandai jelas: kalimat yang dibaca pegawai tidak berubah sampai seseorang menekan Terbitkan.
- Batas: berkas 2 MiB, 2.000 baris, templat 5.000 baris. Isi berkas diperlakukan sebagai data:
  rumus tidak pernah dijalankan, sel yang diawali `= + - @` ditulis dengan penjaga saat diekspor
  dan penjaganya dilepas saat dibaca (SEC-13, sama dengan impor ORG-011).

## 9. Asumsi DRAFT

| Kode | Asumsi | Yang perlu owner putuskan |
| --- | --- | --- |
| D-09 `DRAFT` | `organization_information.manage` hanya dipegang Administrator HC. | Apakah Kepala HC, atau kepala unit untuk unitnya sendiri, juga boleh mengisi dan menerbitkan. |
| D-10 `DRAFT` | Hasil impor mendarat sebagai draf, tidak pernah langsung terbit. | Apakah HC boleh memilih "terbitkan sekaligus" untuk impor besar pertama kali. |
| D-11 `DRAFT` | Satu naskah per jabatan, bukan per golongan atau per rumpun. | Apakah uraian jabatan yang sama perlu dipakai ulang lintas unit secara otomatis. |

## 10. Bukti uji

| Berkas | Yang dijaga |
| --- | --- |
| `apps/api/test/org017-organization-information.test.ts` | Bentuk isi, batas panjang, isi kosong, hanya naskah terbit yang keluar, pembacaan templat dan berkas impor |
| `apps/api/test/org017-organization-information-route.postgres.test.ts` | Izin, draf tidak mengubah yang terbit, versi bentrok, subjek di luar bagan, pratinjau dan impor, penarikan, templat |
| `apps/web/src/pages/AdminOrganizationInformationPage.test.tsx` | Penanda status, formulir per jenis, pratinjau pegawai, laporan impor |
| `apps/web/src/pages/EmployeeMyPositionPage.test.tsx` | Bagian yang belum terbit hilang seluruhnya; ukuran khusus jabatan sebagai catatan di bawah rubrik |

## 11. Rute

| Metode | Rute | Izin |
| --- | --- | --- |
| GET | `/admin/organization-information/subjects` | `organization_information.manage` |
| GET | `/admin/organization-information` | `organization_information.manage` |
| GET | `/admin/organization-information/revisions` | `organization_information.manage` |
| PUT | `/admin/organization-information` | `organization_information.manage` |
| POST | `/admin/organization-information/archive` | `organization_information.manage` |
| GET | `/admin/organization-information/template` | `organization_information.manage` |
| POST | `/admin/organization-information/imports` | `organization_information.manage` |

Pegawai membacanya lewat `GET /employees/me/position` (Paket 1), yang kini membawa `foundation`,
`unitDirection`, dan `jobDescription` — ketiganya `null` selama belum diterbitkan.
