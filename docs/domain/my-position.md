# Jabatan Saya

**Status:** ACCEPTED untuk Paket 1 (keputusan owner 2026-12-26: "Ya, bangun"). Hal yang belum diputuskan owner ditandai `DRAFT`.
**Spesifikasi:** ORG-017 (kedudukan pegawai sendiri pada bagan, dan informasi jabatan yang menyertainya)
**Tanggal:** 2026-12-26
**Terkait:** ORG-004 (resolver kewenangan), ORG-008 (`organization-designer-ux-spec.md`), ORG-011, ORG-013, ORG-016, PERF-001 (`performance-review.md`), AUTH-011, EMP-013, HELP-001 (pola isi berstatus), UX-FLOW-001, ENG-LIST-001

> **Paket 3** — dari mana kalimat visi, misi, nilai, arah unit, dan uraian jabatan datang: `docs/domain/organization-information.md` (layar pengisian Human Capital, impor Excel/CSV). Bagian 2, 3, dan 4 di halaman ini membaca naskah yang **terbit** di sana, dan tetap tersembunyi selama belum ada.

## 1. Tujuan

Keputusan owner 26 Desember 2026 menjadikan **bagan organisasi sumber utama**: akses, peran, dan persetujuan akan mengikuti bagan. Langkah pertamanya adalah membuat bagan itu berguna bagi pegawai, bukan hanya bagi Human Capital.

Sebelum ORG-017 tidak ada satu pun layar pegawai yang membaca bagan terbit. Bagan hanya ada di `/admin/organization` di balik izin `organization.manage`, dan `Profil Saya` masih membaca kolom lama (`employees.organizational_unit_id`, `employees.direct_manager_employee_id`). Akibatnya seorang guru tidak punya cara melihat di mana ia berdiri, siapa atasannya menurut bagan, atau dengan apa kerjanya diukur.

**Jabatan Saya** adalah satu layar yang menjawab itu, dibaca dari bagan **terbit** dan dari aturan yang sudah ada — bukan dari salinan yang diketik ulang.

Pekerjaannya dibagi tiga paket:

| Paket | Isi | Status |
| --- | --- | --- |
| 1 | Layar pegawai `Jabatan Saya` dan `GET /employees/me/position`: posisi di struktur, hubungan kerja, ukuran penilaian, pratinjau penyetuju. | Spesifikasi ini |
| 2 | Penggambar bagan bersama untuk Human Capital dan pegawai (`/app/organization`), beserta amendemen ORG-008. | Berikutnya |
| 3 | Layar pengisian **Informasi organisasi** (visi, misi, nilai, arah unit, uraian jabatan) beserta impor Excel/CSV. | Berikutnya |

## 2. Keputusan

| # | Keputusan | Status |
| --- | --- | --- |
| P-01 | **Yang melihat:** hanya pegawai bersangkutan, lewat `GET /employees/me/position`. Pegawainya diambil dari sesi, tidak pernah dari permintaan, jadi tidak ada parameter yang dapat menunjuk orang lain. Tidak ada permission baru. | ACCEPTED |
| P-02 | **Jawabannya sempit dengan sengaja.** Yang dikirim hanya nama unit, nama jabatan, nama orang, penanda Plt, indikator rubrik beserta bobot, dan rantai penyetuju. Tidak ada `employeeId`, `stableKey`, nomor pegawai, surel, nomor telepon, atau status akun. Route designer admin (`GET /admin/organization/designer`) **tidak** dipakai ulang, justru karena memuat hal-hal itu. | ACCEPTED |
| P-03 | **Sumbernya bagan terbit**, lewat `repository.loadEffectiveSnapshot(hari ini)`. Tidak bergantung mode rollout: `organization_rollout_settings` menentukan rantai persetujuan mana yang mengikat, bukan apa yang boleh dilihat pegawai tentang strukturnya. | ACCEPTED |
| P-04 | **Bagian yang datanya belum ada tidak ditampilkan sama sekali** — tanpa teks contoh, tanpa "belum diisi", tanpa kerangka kosong. Visi, misi, nilai, arah unit, dan uraian jabatan baru muncul setelah Paket 3 mengisinya. | ACCEPTED (owner) |
| P-05 | **Pegawai tanpa jabatan di bagan tetap mendapat halaman**: unitnya, rantai ke atas lewat pemimpin unit, dan atasannya. Ia disebut "Anggota &lt;unit&gt;", bukan kursi kosong. | ACCEPTED |
| P-06 | Pegawai yang tidak tercatat di bagan sama sekali tetap mendapat halaman, dengan satu keterangan yang mengarahkannya ke Human Capital. Halaman tidak pernah kosong tanpa penjelasan. | ACCEPTED |
| P-07 | **Hubungan kerja diturunkan dari bagan, tidak pernah diketik**: atasan langsung, yang langsung di bawah saya, dan rekan setingkat. Pada Paket 3 bagian ini muncul lagi di dalam Uraian jabatan, tetap sebagai turunan. | ACCEPTED |
| P-08 | **Ukuran penilaian** menampilkan indikator rubrik PERF-001 yang berlaku bagi jabatan saya hari ini beserta bobotnya, lewat aturan pemilihan yang sudah ada (`selectRubricVersion`). Layar ini hanya menampilkan; penilaian tetap membekukan rubriknya sendiri pada review, dan tidak ada angka yang berubah karenanya. | ACCEPTED |
| P-09 | **Pratinjau penyetuju** memakai rantai **cuti tahunan** (`leave.annual`, `LINE_AND_UNIT`) sebagai wakil "pengajuan saya disetujui siapa". Alasannya: hampir setiap pegawai pernah mengajukan cuti, dan bentuk rantainya yang paling umum di HCIS. Pengajuan lain tetap menampilkan penyetujunya sendiri sebelum dikirim. | `DRAFT` (asumsi, menunggu koreksi owner) |
| P-10 | Rantai yang **tidak dapat diselesaikan resolver tidak menjadi pesan galat di layar pegawai**: bagiannya tidak ditampilkan, dan kedudukannya tetap terlihat. Masalah konfigurasi adalah urusan Human Capital (ORG-008 Kesiapan), bukan beban pegawai. | ACCEPTED |
| P-11 | Membaca kedudukan sendiri **tidak diaudit** (bukan pengungkapan ke orang lain; pola EMP-013 P-08). | ACCEPTED |
| P-18 | **Kepanitiaan adalah bagian terakhir halaman ini** (keputusan owner 2027-01-02: "Kepanitian saya rasa bisa digabung saja di jabatan saya ... di paling bawah ada section khusus bagi yg terdaftar sebagai panitia"). Aturan dan datanya milik ORG-012 (`committees.md` D-21): halaman ini hanya menempatkannya. Bagian itu memanggil rutenya sendiri (`GET /me/committees/overview`, lalu `/me/committees`), **bukan** `GET /employees/me/position`, sehingga jawaban P-02 tetap sempit dan kepanitiaan tampil juga saat bagan belum terbit. Mengikuti P-04: bagi yang bukan panitia tidak ada judul, tidak ada "belum ada kepanitiaan". Detail satu kepanitiaan terbuka sebagai pop-up dari `?committee=<id>`, parameter yang dipakai tautan notifikasi. | ACCEPTED (owner) |
| P-12 | Nama rekan satu unit dan bawahan langsung boleh dilihat pegawai. Yang dibagikan hanya **nama dan nama jabatan**, setara dengan papan struktur yang ditempel di kantor. | `DRAFT` (asumsi) |

## 3. Actor, prasyarat, input, state

- **Actor:** sesi `EMPLOYEE` yang akunnya terhubung ke `employees.id` dan belum dihapus.
- **Prasyarat:** sesi aktif. Akun bukan pegawai (Administrator, Pengurus Yayasan) mendapat `403 EMPLOYEE_ACCOUNT_REQUIRED`; menu Jabatan Saya tidak tampil bagi mereka. Tanpa sesi: `401 UNAUTHENTICATED`.
- **Input:** tidak ada. Tanggalnya selalu hari ini menurut waktu Jakarta.
- **State:** hanya baca. Tidak ada transisi, tidak ada audit event baru, tidak ada migrasi.

## 4. Urutan layar

Satu halaman, urut dari atas:

1. **Posisi saya di struktur** — jalur dari puncak sampai saya, saya ditandai "Anda" dan atasan langsung ditandai sendiri; di dalamnya **Hubungan kerja** (atasan langsung, langsung di bawah saya, rekan setingkat).
2. **Arah yayasan** — visi, misi, nilai. *Paket 3; sampai itu ada, bagian ini tidak dirender.*
3. **Arah unit** — visi dan misi unit kerja saya. *Paket 3.*
4. **Uraian jabatan** — tujuan, tanggung jawab, wewenang, dan Hubungan kerja. *Paket 3.*
5. **Ukuran penilaian** — indikator rubrik yang berlaku beserta bobotnya.
6. **Pengajuan saya disetujui siapa** — rantai penyetuju, berurutan.
7. **Kepanitiaan** — kepanitiaan yang menetapkan saya sebagai panitia: rekap tahun berjalan, yang sedang berjalan, dan riwayat. *Hanya dirender bagi yang pernah menjadi panitia (P-18).*

Sakelar **Jalur saya / Seluruh bagan** menyusul pada Paket 2, ketika halaman bagan pegawai ada. Sebelum itu sakelarnya tidak ditampilkan, karena tidak ada tujuan untuk dibuka.

Ponsel lebih dulu (lebar 375), lalu laptop. Setiap sasaran sentuh minimal 44px. Halaman ini bukan alur bertahap, jadi UX-FLOW-001 tidak mengikatnya.

## 5. API

`GET /employees/me/position` — sesi pegawai, tanpa permission, `Cache-Control: no-store`.

| Kolom | Isi |
| --- | --- |
| `asOf` | Tanggal berlaku yang dipakai (hari ini, waktu Jakarta). |
| `employeeName` | Nama pegawai yang sedang masuk. |
| `published` | Salah bila belum ada change set `PUBLISHED` yang berlaku; `position` lalu `null`. |
| `position.placed` | Saya punya keanggotaan unit atau jabatan pada bagan. |
| `position.unit` | `{ name, path }` — `path` adalah nama unit dari puncak ke unit saya. |
| `position.position` | `{ title }` atau `null`. |
| `position.chain` | Dari puncak ke saya. Tiap langkah: `unitName`, `positionTitle` (null untuk langkah "anggota unit"), `name`, `acting`, `filled`, `isMe`, `isDirectManager`. |
| `position.directManager` | Langkah rantai yang ditandai atasan langsung, atau `null`. |
| `position.reports` / `reportsTotal` | Yang langsung di bawah saya, dipotong pada 50 dengan jumlah sebenarnya tetap dilaporkan. |
| `position.peers` / `peersTotal` | Rekan setingkat, aturan potong yang sama. |
| `rubric.indicators` | `{ label, description, weight }`. |
| `approvalChain` | `[{ name, sources }]`, atau `null` bila tidak dapat ditentukan. |

### 5.1 Bagaimana rantai dibentuk

Dari saya ke atas, lalu dibalik:

- Bila saya memegang jabatan: langkah berikutnya adalah **jabatan induknya**; bila jabatan itu tidak punya induk, **pemimpin unit induk** (memanjat ke leluhur terdekat yang punya binding `LEADER`, persis seperti resolver ORG-004).
- Bila saya tidak memegang jabatan: langkah berikutnya adalah **pemimpin unit saya** (dengan pemanjatan yang sama).
- Berhenti saat tidak ada langkah berikutnya, saat sebuah kursi berulang (penjaga terhadap bagan melingkar), atau setelah 24 langkah.
- Kursi kosong tetap menjadi satu langkah dengan `filled: false`; ia tidak dilewati, karena justru kekosongan itulah yang perlu terlihat.

Langkah "Anda" selalu memuat **saya**, bukan pemegang `PRIMARY` kursi yang sama: satu kursi boleh punya pejabat tetap dan Plt sekaligus (pejabatnya cuti panjang), dan tanpa aturan ini seorang Plt akan melihat nama pejabat tetap ditandai "Anda". Pemeriksaan independen 26 Des 2026.

Penanda atasan langsung mengikuti **jawaban resolver** (`DIRECT_MANAGER`), bukan tebakan bagan, sehingga penugasan sementara, kursi kosong yang dipanjat, dan reporting override terbaca sama seperti pada persetujuan. Bila resolver gagal, satu langkah di atas saya yang ditandai. Bila resolver **berhasil** tetapi atasan yang disebutnya tidak memegang kursi mana pun pada bagan — hal yang wajar pada mode `LEGACY` yang berjalan di production, karena atasannya berasal dari `employees.direct_manager_employee_id` — tidak ada langkah yang ditandai. Itu disengaja: menandai kursi lain berarti menyebut orang yang bukan penyetujunya. Nama atasan yang sebenarnya tetap terlihat pada pratinjau penyetuju.

Kursi terisi yang namanya tidak ikut terkirim dibedakan: `heldByAccount` benar berarti kursi dipegang **akun pengurus yayasan** (ORG-013), dan layar menulis "Dijabat pengurus yayasan"; bila salah, pejabatnya seorang pegawai yang namanya tidak terbaca, dan layar menulis "Nama pejabat tidak tersedia".

### 5.2 Bawahan langsung dan rekan setingkat

- **Bawahan**: pemegang jabatan yang induknya kursi saya, ditambah anggota unit yang kepemimpinannya jatuh ke kursi saya dan belum memegang jabatan apa pun.
- **Rekan setingkat**: pemegang jabatan dengan induk yang sama; bagi pegawai tanpa jabatan, anggota lain unitnya yang juga tanpa jabatan.
- Urutannya tetap: yang memegang jabatan dulu, lalu anggota unit; di dalam masing-masing menurut abjad.

## 6. ENG-LIST-001

Daftar orang di layar ini dibatasi 50 baris per daftar, dengan jumlah sebenarnya tetap dilaporkan ("N orang lainnya tidak ditampilkan di sini"). Pengecualian terhadap pagination server-side dicatat di sini: daftarnya adalah orang di sekitar **satu** kursi, bukan data yang bertumbuh bebas; unit terbesar di YSQ masih jauh di bawah batas itu. Bila sebuah unit melampauinya, jalan keluarnya adalah halaman bagan Paket 2, bukan pagination di layar ini.

## 7. Privasi dan keamanan

- Jawabannya tidak pernah memuat nomor pegawai, surel, nomor telepon, status akun, `employeeId`, atau `stableKey` (P-02). Diuji langsung: `org017-my-position-route.postgres.test.ts` memeriksa badan jawaban apa adanya terhadap setiap nilai itu.
- Tidak ada permission baru, tidak ada tabel baru, tidak ada migrasi.
- Pegawai di luar pengelolaan HCIS (EMP-005 S2B) tetap dapat membaca kedudukannya; layar ini tidak menulis apa pun.

## 8. Bukti uji

| Berkas | Yang dijaga |
| --- | --- |
| `apps/api/test/org017-my-position.test.ts` | Pembentukan rantai, pemanjatan ke pemimpin unit induk, kursi kosong, Plt, bawahan dan rekan, batas 50, dan bahwa bentuk publik tidak memuat satu pun id. |
| `apps/api/test/org017-my-position-route.postgres.test.ts` | Route di atas skema sungguhan: 401/403, rantai dari bagan terbit, pegawai tanpa jabatan, tanpa bagan terbit, rubrik bawaan, dan badan jawaban tanpa data pribadi. |
| `apps/web/src/pages/EmployeeMyPositionPage.test.tsx` | Aturan tampil/sembunyi §4 (tidak ada teks contoh), penanda "Anda" dan atasan, kursi kosong, Plt, kursi pengurus, dan kartu layanan. |
| `apps/web/src/pages/EmployeeMyPositionPage.test.tsx` (bagian ORG-012) dan `apps/api/test/committees.postgres.test.ts` | P-18: bagian Kepanitiaan tidak dirender bagi yang bukan panitia, riwayat tertutup sampai dibuka, daftar yang gagal mengatakannya; detail anggota tanpa id pegawai. |
| `apps/api/test/org017-my-chart.test.ts` | Paket 2: bentuk bagan pegawai, penanda diri, batas keras, dan bahwa jawabannya tidak memuat id maupun kunci bagan. |
| `apps/web/src/lib/organizationChartImage.test.ts` | Paket 2: gambar bagan yang diunduh — teks yang dilarikan, nama yang dipendekkan, satu siku per anak, kursi kosong yang ditandai. |
| `apps/web/src/components/organization/OrganizationChart.test.tsx` | Paket 2: lebar kartu, siku yang tidak menjulur, pola tree WAI-ARIA, penanda diri, alat yang hanya tampil bila berlaku, dan daftar ponsel yang memakai lipatan yang sama. |
| `apps/web/src/pages/EmployeeOrganizationPage.test.tsx` | Paket 2: jawaban API dibawa ke bentuk bagan (Plt, kursi kosong, kursi pengurus), keterangan, dan kartu layanan. |

## 9. Yang belum diputuskan

- **P-09** (alur mana yang mewakili pratinjau penyetuju) dan **P-12** (nama rekan boleh dilihat pegawai) adalah asumsi `DRAFT`. Keduanya diambil karena ada jawaban yang masuk akal dan menunggu tidak membuat layar ini lebih baik.
- Nama fiturnya sendiri — "Jabatan Saya" — adalah usulan; owner belum mengoreksinya.

## 10. Paket 2: bagan organisasi untuk pegawai

Layar `/app/organization` ("Bagan Organisasi") menampilkan seluruh bagan terbit dengan **komponen bagan yang sama** seperti layar admin, dalam mode `readOnly`. Perilakunya, alatnya, dan aturan aksesibilitasnya dicatat sekali saja, di ORG-008 §4.3a; yang khusus di sini adalah bentuk datanya.

`GET /employees/me/organization-chart` — sesi pegawai, tanpa permission, `Cache-Control: no-store`.

| Kolom | Isi |
| --- | --- |
| `asOf` | Tanggal berlaku yang dipakai (hari ini, waktu Jakarta). |
| `published` | Salah bila belum ada change set `PUBLISHED` yang berlaku; `units` dan `positions` lalu kosong. |
| `units[]` | `key`, `name`, `parentKey`, `nodeType`, `memberCount`, `leaderPositionKey`, `visualRankOffset`. |
| `positions[]` | `key`, `unitKey`, `title`, `parentPositionKey`, `holderName`, `filled`, `acting`, `visualRankOffset`. |
| `me` | `{ unitKey, positionKey }`; keduanya `null` bila saya belum tercatat pada bagan. |
| `truncated` | Benar bila batas keras memotong bagan; layar mengatakannya. |

Keputusan tambahan:

| ID | Keputusan | Status |
| --- | --- | --- |
| P-13 | **Kunci pada jawaban ini adalah nomor urut sekali pakai** (`u1`, `p3`), bukan `stable_key`. Jawaban pegawai karena itu tidak dapat dipakai memanggil route designer admin, dan tidak ada pengenal tetap yang bocor. Urutannya tetap (menurut nama), supaya pemotongan pada batas keras selalu memilih baris yang sama. | ACCEPTED |
| P-14 | **Kursi pemimpin tidak memanjat ke unit induk** pada bagan ini, berbeda dengan rantai Paket 1. Bagan menggambar apa yang tercatat; pemanjatan adalah aturan persetujuan, bukan gambar. | ACCEPTED |
| P-15 | **Nama pejabat seluruh yayasan boleh dilihat pegawai**, sama seperti papan struktur yang ditempel di kantor. Perluasan dari P-12, yang hanya menyebut rekan satu unit. | `DRAFT` (asumsi) |
| P-16 | Halaman ini mendapat **kartu sendiri** pada katalog layanan pegawai dan tautan dari "Jabatan Saya", tetapi **tidak** menambah butir menu samping: menu "Saya" tetap pendek. | `DRAFT` (asumsi) |
| P-17 | "Unduh gambar" menghasilkan **PNG** lewat kanvas browser, dengan **SVG** sebagai jalan mundur bila browser gagal menggambarnya. Tidak ada pustaka bagan baru; tata letak gambar dihitung sendiri. | ACCEPTED |

### 10.1 ENG-LIST-001 untuk bagan

Bagan hanya berguna bila terbaca utuh, jadi satu jawaban memuat seluruh pohon. Batas kerasnya 600 unit dan 2.000 jabatan — jauh di atas YSQ hari ini — dan jawaban memberi tahu bila terpotong, sehingga tidak ada pemotongan diam-diam. Pengecualian tercatat di `docs/development/list-endpoint-classification.json`.
