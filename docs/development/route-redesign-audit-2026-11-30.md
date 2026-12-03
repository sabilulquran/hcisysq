# Audit dan redesign seluruh rute HCIS (2026-11-30)

Status keseluruhan: **BELUM SELESAI**. Dokumen ini adalah ledger yang diperbarui per
kelompok rute, bukan laporan akhir.

Inventaris acuan: 110 halaman + 14 pengalihan
(`inventaris-rute-hcis-2026-11-30.csv`, di luar repository).

### Apa yang dihitung "selesai"

Supaya angka di dokumen ini tidak menyesatkan, satu rute hanya dihitung **selesai** bila
semuanya terpenuhi: dilihat dengan **data terisi** maupun **kosong**, pada **375/376px dan
1440px**, cacat yang ditemukan sudah diperbaiki atau dicatat terbuka dengan alasan, dan
gate repo dijalankan. Rute yang sekadar **berhasil dirender**, atau yang hanya diperiksa
dalam **keadaan kosong**, dicatat sebagai **teraudit sebagian** — bukan selesai. Empat
belas pengalihan belum diperiksa sama sekali dan tidak masuk hitungan mana pun.

### Cakupan yang diminta

Yang diaudit adalah **rute lapis 2, 3, dan turunannya di seluruh HCIS**, bukan satu layar
contoh. Clock In/Out hanyalah contoh yang kebetulan terlihat lebih dulu.

**Kode dibuktikan terhadap inventaris** (`cocokkan-manifest.mjs`, bukti
`apps/web/uji/bukti/cocok-manifest.json`): `router.tsx` mendeklarasikan **110** path
halaman, sama dengan CSV. Kedalaman: 5 di lapis 1, **48 di lapis 2**, **35 di lapis 3**,
13 di lapis 4, dan 9 di lapis 5 — yaitu **22 lebih dalam**. Empat belas baris yang hanya
ada di CSV persis adalah pengalihannya; semuanya hidup di `legacyAttendanceRedirects`,
bukan sebagai `path:` di router. Tidak ada path di kode yang tidak tercatat di inventaris.

### Rekap menurut tingkat pembuktian

| Tingkat | Jumlah | Rute |
| --- | --- | --- |
| **Uji buka saja** — merender isi pada HP dan desktop, belum dinilai tampilan/interaksinya | **35** | seluruh `/app` (§2.9) |
| **Uji tampilan dan interaksi** — diukur pada beberapa lebar, data terisi dan kosong | **25** | 11 cabang perangkat (§2.4, §2.6, §2.8), Detail Pegawai (§2.1–2.2), 6 Payroll dan Cetak (§2.11), Clock In/Out (§2.12), 6 turunan prioritas (§2.13) |
| **Pengalihan diperiksa** — bukan halaman redesain | **14** | §2.7 |
| **Belum disentuh sama sekali** | **51** | sisa dari 110 halaman |
| **Temuan terbuka** | **4** | §2.13: panel 960px di `/app/leave/special`; kontrol utama `/app/attendance/shift-swap` di y780; dua baris filter di `/app/attendance/team-overtime`; D-2 istilah diagnostik |
| **Diperbaiki, belum tayang** | **7 perubahan** | semuanya masih di worktree atau di draft PR; lihat tabel di bawah |

### Versi yang tayang

| Perubahan | Berkas | Keadaan |
| --- | --- | --- |
| Detail Pegawai, pemilih atasan | `AdminEmployeeDetailPage.tsx` | commit `bbd7be6a` |
| Perangkat: daftar pengguna, penanda posisi | 4 berkas | commit `78b1d467`, draft PR #431 |
| Perangkat: kartu ringkasan dua kolom | `AdminAdmsDeviceOverviewPage.tsx` | commit `7341c22c`, draft PR #431 |
| Perangkat: panel teknis diagnostik | 5 berkas | commit `7ce78fbc`, draft PR #431 |
| Perangkat: luapan formulir diagnostik | 3 berkas | commit `af25dd1c`, draft PR #431 |
| Cetak kartu: baris status galat | `AdminEmployeeCardPrintPage.tsx` | belum di-commit, belum rilis |
| Clock In/Out dan klarifikasi | 5 berkas | **tayang**, PR #432 merge `13a62ab3` |
| Penanda langkah wizard | `WizardSteps.tsx` | PR #433, commit `f92a8ed5` |
| Turunan Kehadiran dan Cuti | 4 berkas | belum di-commit (§2.14) |

Rekonsiliasi per 2026-12-01: PR #430 (`a8f257c0`) dan PR #432 (`13a62ab3`) **sudah tayang**.
PR #431 (perangkat) masih draft. Perbaikan `WizardSteps.tsx` sudah dipisahkan sebagai
PR #433 (`f92a8ed5`); salinan di worktree ini identik dengan commit itu — diperiksa dengan
`git diff f92a8ed5` yang kosong — jadi **tidak digandakan**. `AdminEmployeeCardPrintPage.tsx`
dan perubahan §2.14 belum di-commit.

Catatan lebar layar: **320px baru dipakai untuk layar Diagnostik (§2.8), Clock (§2.12), dan
wizard (§2.13)**, bukan untuk seluruh paket. Rute perangkat lain diperiksa pada 376px dan
1440px.

Variasi yang belum dapat disimulasikan: tindakan perangkat nyata — karantina, `retired`,
kegagalan perintah, dan riwayat tindakan terisi.

**Status keseluruhan: BELUM SELESAI.** Tidak ada kelompok yang dinyatakan selesai selama
masih ada temuan terbuka di dalamnya.

## 1. Lingkungan uji

Seluruh pemeriksaan berjalan di stack lokal yang terisolasi di loopback. Tidak ada
production, tidak ada checkout ADMS, dan tidak ada data pegawai nyata.

| Bagian | Nilai |
| --- | --- |
| Database | cluster PostgreSQL privat di `127.0.0.1:55432`, database `hcis_uji` |
| API | `127.0.0.1:3002`, env `apps/api/.env.uji` (tidak di-commit) |
| Web | dev server Vite di `127.0.0.1:5180`, proxy `/api` → `127.0.0.1:3002` |
| Akun | satu account sintetis dengan seluruh 90 permission, scope `organization` |
| Data | 3 pegawai, 1 unit, 1 perangkat ADMS, 1 periode payroll, 1 kartu, 1 penghargaan — semuanya karangan |

Perkakas uji ada di `apps/web/uji/`:

- `jalankan-dev.mjs` — dev server terikat loopback tanpa mengubah `vite.config.ts`
- `siapkan-db.mjs`, `benih.mjs`, `benih-param.mjs` — cluster dan data sintetis
- `cdp.mjs` — klien Chrome DevTools Protocol tanpa dependensi tambahan
- `sapu-rute.mjs` — sapu seluruh inventaris, menilai isi halaman yang benar-benar tampil
- `periksa-detail-pegawai.mjs` — pemeriksaan mendalam satu rute pada satu lebar layar

`.sesi`, `id-uji.json`, `bukti/`, dan `.env.uji` sengaja tidak masuk git.

### Catatan metode

Sapu pertama menghasilkan 72 rute `auth-gagal` dan 6 `kosong` karena stack uji mati di
tengah jalan. Angka itu **tidak dihitung** sebagai temuan desain maupun sebagai rute
selesai; rute tersebut masih harus disapu ulang di atas stack yang hidup.

Harness sapu sempat salah menilai dan sudah diperbaiki. Tiga kekeliruan yang ditemukan
dan dikoreksi, semuanya pada alat ukur, bukan pada aplikasi:

1. **Menyerah terlalu cepat.** Beberapa halaman merangkai beberapa panggilan API; harness
   berhenti begitu ada teks, sehingga layar memuat tercatat sebagai isi. Sekarang harness
   menunggu panjang teks berhenti berubah, dengan batas 30 detik.
2. **Kata "memuat" di kalimat biasa.** Deteksi status memuat sempat mencocokkan prosa
   seperti "Daftar ini memuat 200 transaksi", sehingga halaman yang sudah penuh dinilai
   macet. Sekarang hanya elemen daun pendek yang seluruhnya berupa status yang dihitung.
3. **`innerText` tidak ada pada elemen SVG.** Ikon membuat evaluasi melempar sehingga
   seluruh cabang perangkat tercatat `MEMUAT`. Elemen non-HTML sekarang dilewati.

**T-1 dibedakan, bukan temuan desain.** Owner melihat `/admin/employees` menampilkan tiga
baris pada uji manual, sedangkan harness mencatat nol. Itu akibat kekeliruan (1) di atas:
harness memotret sebelum tabel terisi. T-1 dicoret sebagai temuan aplikasi dan dicatat
sebagai cacat alat ukur yang sudah diperbaiki.

## 2. Kelompok yang sudah dikerjakan

### 2.1 `/admin/employees/$employeeId` — detail pegawai (SELESAI)

Peran: account dengan `employees.read.all`, `employment.read/manage`,
`employee_documents.read`. Viewport diperiksa: 375px dan 1440px.

Temuan sebelum perubahan:

| # | Temuan | Bukti |
| --- | --- | --- |
| 1 | Enam tab bagian menggulir mendatar di 375px, sehingga bagian paling kanan tidak terlihat | pengamatan manual owner + `overflow-x-auto` pada tablist |
| 2 | Judul kartu memakai sisa bahasa Inggris: "Employee master", "Reporting line", "Account akses" | sumber halaman |
| 3 | Ringkasan menumpuk empat kartu berisi form ubah, sehingga layar kecil menjadi gulungan panjang | sumber halaman |
| 4 | Atasan langsung yang berlaku hanya terbaca dengan membuka daftar pilihan | sumber halaman |
| 5 | Pemilih atasan langsung berisi pegawai tanpa pencarian — menyalahi ENG-LIST-001 | `docs/development/list-pagination-standard.md` |

Perubahan di `apps/web/src/pages/AdminEmployeeDetailPage.tsx`:

- tablist membungkus (`flex-wrap`) menggantikan gulir mendatar; chip memakai label
  singkat sedangkan nama lengkap bagian tetap menjadi nama aksesibel dan tooltip;
- judul kartu menjadi "Data pokok pegawai", "Atasan langsung", "Account & akses";
- email dan nomor HP terverifikasi kini terbaca langsung sebagai fakta; form ubahnya
  dilipat di balik "Ubah kontak terverifikasi";
- atasan langsung yang berlaku tampil sebagai teks; form ubahnya dilipat di balik
  "Ubah atasan langsung";
- pemilih atasan langsung mendapat kotak pencarian (nama, NIP, unit) dengan keadaan
  kosong yang tertulis.

Kemampuan yang dipertahankan dan dibuktikan ulang: seluruh detail tetap dapat dicari,
aksi edit tetap ada, hak akses tetap menentukan tab yang tampil, `?tab=` tetap melekat
melewati reload, tombol kembali tetap ada, identitas visual tidak berubah.

Hasil verifikasi:

| Pemeriksaan | 375px | 1440px |
| --- | --- | --- |
| Jumlah tab bagian | 6 | 6 |
| Tablist menggulir mendatar | tidak | tidak |
| Baris tab | 2 | 1 |
| Elemen meluber keluar layar | 0 | 0 |
| `?tab=kepegawaian` bertahan setelah reload | ya | ya |
| Tab aktif setelah reload | Kepegawaian | Kepegawaian |
| Tombol kembali ke daftar | ada | ada |
| Pencarian atasan langsung | ada | ada |
| Galat konsol | 0 | 0 |

Bukti mentah: `apps/web/uji/bukti/detail-pegawai-375px.json` dan
`detail-pegawai-1440px.json` (tidak di-commit).

Gate yang dijalankan setelah perubahan, semuanya lulus:

| Gate | Hasil |
| --- | --- |
| `tsc -p apps/web/tsconfig.json --noEmit` | lulus |
| `vitest run` (apps/web) | 107 berkas, 795 test, lulus |
| `eslint .` (apps/web) | lulus |
| `vite build` (apps/web) | lulus, 2117 modul |

### 2.2 Regresi pemilih atasan langsung (SELESAI)

Ditemukan owner di browser setelah perubahan 2.1: pada "Ubah atasan langsung", memilih
kandidat lalu mengetik kata yang tidak cocok membuat daftar jatuh ke "Belum ditetapkan"
padahal `managerId` masih memegang kandidat lama. Yang terlihat berbeda dari yang akan
disimpan, dan tombol Simpan tetap aktif.

Sebab: daftar opsi hanya berisi hasil pencarian, sehingga `<select>` kehilangan opsi yang
nilainya sedang aktif.

Perbaikan di `AdminEmployeeDetailPage.tsx`, tanpa endpoint baru dan tanpa mengubah aturan
atasan atau izin:

- opsi yang sedang aktif selalu disisipkan ke daftar meskipun pencarian tidak
  mencocokkannya, dan ditandai "— terpilih";
- nilai tersimpan yang tidak ada di daftar kandidat tetap tampil memakai nama atasan dari
  detail pegawai;
- "Belum ditetapkan" kini hanya terpilih bila memang dipilih;
- pesan nol hasil menyebutkan bahwa pilihan aktif tetap ditampilkan.

Verifikasi browser, urutan persis yang diminta, pada 375px dan 1440px:

| Langkah | Terlihat | Nilai yang akan disimpan | Selaras |
| --- | --- | --- | --- |
| 0 awal | Belum ditetapkan | kosong | ya |
| 1 pilih kandidat | Bahrul Uji Kedua · UJI-0002 — terpilih | id kandidat | ya |
| 2 saring sampai nol hasil | Bahrul Uji Kedua · UJI-0002 — terpilih | id kandidat | ya |
| 3 hapus kata cari | Bahrul Uji Kedua · UJI-0002 — terpilih | id kandidat | ya |
| 4 pilih Belum ditetapkan | Belum ditetapkan | kosong | ya |

Tidak ada perubahan yang dikirim ke server selama uji. Galat konsol: 0.
Tab URL/reload dan viewport diperiksa ulang dan tetap sama seperti tabel di §2.1.

Istilah juga dirapikan: kalimat "menjadi input resolver approval ... ditolak oleh backend"
diganti menjadi "dipakai untuk menentukan jalur persetujuan pegawai ini. Pilihan yang
membuat rantai atasan berputar akan ditolak saat disimpan."

Bukti: `apps/web/uji/bukti/pemilih-atasan-375px.json`, `pemilih-atasan-1440px.json`.

### 2.3 Cabang perangkat/ADMS — audit pendek (BELUM SELESAI)

**Koreksi atas laporan sebelumnya.** Entri ini sempat menyebut "11 rute diaudit dengan data
terisi". Itu menyesatkan. Yang benar: daftar perangkat dan sepuluh rute detail **berhasil
dirender di desktop**, tetapi transaksi, pengguna, Data Mesin, dan riwayat tindakan saat itu
semuanya memakai **tabel kosong**. Halaman yang hanya berhasil render atau hanya
memperlihatkan keadaan kosong **tidak dihitung selesai**. Empat belas pengalihan juga masih
menunggu dan tidak dihitung.

Rute: `/admin/attendance/devices/$deviceId` dan sembilan turunannya, ditambah daftarnya.
Peran: account sintetis dengan seluruh permission. Viewport: 1440px. Data: satu perangkat
sintetis `UJI-ADMS-0001` tanpa riwayat koneksi.

| Rute | Hasil | Kategori |
| --- | --- | --- |
| `/transactions` | "Transaksi mesin" + "Pemulihan periode panjang" tampil; tabel "Tidak ada data" | kosong (tidak ada transaksi sintetis) |
| `/users` | "Antrian review mapping" + "Pengguna mesin"; tabel "Tidak ada data" | kosong |
| `/settings` | "Identitas & lokasi", "Waktu & absensi", "Pengiriman data" terisi | isi |
| `(ringkasan)` | "Aksi cepat" + "Informasi mesin"; aksi mati dengan alasan "Perlu pengujian perangkat" | fitur terblokir, beralasan |
| `/biometrics` | "Pengelolaan biometrik belum diaktifkan" | fitur terblokir oleh saklar environment |
| `/data` | "Kode kegiatan" dan "Pesan untuk mesin", keduanya kosong dengan kalimat yang jelas | kosong |
| `/commands` | layar Maintenance | cacat desain D-1 (diperbaiki) |
| `/operations` | layar Maintenance | cacat desain D-1 (diperbaiki) |
| `/maintenance` | "Perawatan aman", "Riwayat tindakan", "Pensiunkan mesin", "Perawatan lanjutan", "Tindakan berisiko tinggi" | isi |
| `/diagnostics` | sepuluh bagian teknis, 10.964 karakter | isi, lihat D-2 |

Tidak ada elemen yang meluber keluar layar di seluruh sepuluh rute, dan tidak ada galat
konsol maupun respons API ≥400.

**D-1 (diperbaiki).** `/commands`, `/operations`, dan `/diagnostics` tidak menandai posisi
aktif di navigasi bagian: dua yang pertama menampilkan layar Maintenance tanpa tab mana pun
yang aktif, dan tautan "Diagnostik teknis" hanya berubah warna tanpa `aria-current`.
Perbaikan di `DeviceDetailShell.tsx`: `commands` dan `operations` dipetakan ke tab
Maintenance, dan tautan diagnostik memakai `aria-current="page"`.

Verifikasi sesudah perbaikan:

| Rute | Tab yang ditandai aktif |
| --- | --- |
| `/commands` | Maintenance |
| `/operations` | Maintenance |
| `/maintenance` | Maintenance |
| `/diagnostics` | Diagnostik teknis (`aria-current="page"`) |

Bukti: `apps/web/uji/bukti/audit-perangkat-1440px.json`.

**D-2 (terbuka).** `/diagnostics` menampilkan banyak istilah teknis mentah kepada admin:
"Biometric control plane", "Capability matrix", "Full WDMS Physical Parity", "Work Code",
serta kalimat seperti "Hanya command berstatus pending yang belum pernah delivered" dan
"`canary_pending` dikunci". Ini kelas yang sama dengan istilah backend/resolver yang sudah
dirapikan di §2.2, tetapi permukaannya luas dan sebagian adalah nama protokol WDMS yang
mungkin memang harus apa adanya. Belum diubah; perlu keputusan istilah lebih dulu.

### 2.4 `/admin/attendance/devices/$deviceId/users` — hierarki layar (SELESAI)

Temuan owner di 376px: judul "Pengguna mesin" mulai di y≈1242, di bawah panel "Antrian
review mapping" yang mulai di y≈522, bahkan ketika datanya kosong. Pekerjaan utama bagian
ini — daftar pengguna, pencarian, pagination — terdorong jauh ke bawah layar.

Sebab di kode: `AdminAdmsDevicePage.tsx` merender `MappingReviewPanel` lebih dulu, dan
panel itu selalu terbuka penuh dengan paragraf panjang, empat ubin statistik yang menumpuk
satu kolom di HP, daftar prioritas, pagination, dan catatan kaki dua baris.

Perubahan, tampilan saja — fungsi, izin, URL, brand, warna, dan aturan mapping tidak
disentuh:

- urutan **DOM** dibalik: daftar pengguna dulu, antrean menyusul. Dilakukan di DOM, bukan
  lewat CSS, supaya urutan fokus keyboard tetap sama dengan urutan yang terlihat;
- antrean menjadi panel yang dapat dibuka (`<details>`/`<summary>`) dengan `id`
  `antrean-review-mapping`. Ringkasannya tetap berguna saat tertutup: menyebut jumlah
  ("26 PIN belum terhubung · 26 rekomendasi nama sama · 0 tanpa rekomendasi") atau keadaan
  ("Semua PIN yang teramati sudah terhubung."), dengan tombol "Buka antrean"/"Tutup antrean";
- jalan pintas "Antrean review mapping" ditambahkan di baris status daftar pengguna;
- ubin statistik menjadi dua kolom di layar kecil, bukan satu;
- istilah dirapikan: "Memuat backlog mapping…" → "Memuat antrean mapping…", dan
  "similarity 87/100" → "kemiripan 87/100". Keduanya kata biasa, bukan identitas protokol,
  jadi aman diterjemahkan.

Data uji: 30 PIN sintetis (4 terhubung, 26 di antrean) lewat `benih-perangkat.mjs`, plus
jalur kosong lewat `--bersihkan`.

| Pemeriksaan | 376px terisi | 1440px terisi | 376px kosong | 1440px kosong |
| --- | --- | --- | --- | --- |
| y judul "Pengguna mesin" | **523** (dari ≈1242) | 361 | 523 | 361 |
| y kotak pencarian | 801 | 491 | 801 | 491 |
| y tabel daftar | 931 | 569 | — | — |
| y "Antrean review mapping" | 3666 | 3186 | 1309 | 807 |
| Baris tabel | 25 | 25 | 0 | 0 |
| Pagination daftar | ada | ada | — | — |
| Ringkasan antrean saat tertutup | 26 PIN belum terhubung · … | sama | Semua PIN … sudah terhubung. | sama |
| Buka lalu tutup antrean | jalan | jalan | jalan | jalan |
| Baris prioritas saat terbuka | 10 + pagination | 10 + pagination | 0 | 0 |
| Tautan "Tinjau di daftar" | 10 | 10 | — | — |
| Halaman tergeser mendatar | tidak | tidak | tidak | tidak |
| Elemen meluber di luar wadah gulir | 0 | 0 | 0 | 0 |
| Galat konsol / respons API ≥400 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |

Catatan urutan fokus: pada keadaan kosong tidak ada lompatan mundur sama sekali. Pada
keadaan terisi ada 4 lompatan, seluruhnya **di dalam baris tabel daftar pengguna**
(`SUMMARY Aksi`, `BUTTON Hubungkan`) — struktur baris tabel yang tidak disentuh perubahan
ini. Pembalikan urutan antara dua panel tidak menghasilkan lompatan.

Penanda posisi tiga rute dari §2.3 diperiksa ulang dan masih berlaku: `/maintenance`
menandai tab Maintenance, `/diagnostics` menandai "Diagnostik teknis" dengan
`aria-current="page"`.

Berkas yang diubah: `apps/web/src/pages/AdminAdmsDevicePage.tsx`,
`apps/web/src/components/attendance/device-admin/MappingReviewPanel.tsx`,
`apps/web/src/pages/AdminAdmsDeviceUsersPage.tsx`.

Bukti: `apps/web/uji/bukti/pengguna-mesin-376px-terisi.json`,
`pengguna-mesin-1440px-terisi.json`, `pengguna-mesin-376px-kosong.json`,
`pengguna-mesin-1440px-kosong.json`.

Gate yang dijalankan dan lulus: typecheck, `vitest run` (107 berkas, 795 test), `eslint .`,
`vite build`.

Diverifikasi langsung oleh owner di 376px, di luar harness: "Berikutnya" pada daftar
pengguna berpindah 25 → 5 baris (halaman 1/2 → 2/2); jalan pintas antrean benar-benar
menuju panelnya; "Berikutnya" di dalam antrean berpindah 1/3 → 2/3 dengan isi yang
berubah; tidak ada overflow halaman. Perubahan ini disimpan owner sebagai `78b1d467`
pada draft PR #431, empat berkas sumber saja.

### 2.5 Istilah pada layar diagnostik — pendirian

Berdasarkan bukti di `/diagnostics`, istilah dipilah dua:

- **Identitas protokol dipertahankan apa adanya**: WDMS, nama capability, dan kode teknis
  yang dipakai teknisi untuk mencocokkan dengan dokumen mesin.
- **Kata biasa yang kebetulan berbahasa Inggris diterjemahkan** bila tidak menghilangkan
  identitas apa pun. Dua yang sudah dikerjakan ada di §2.4 ("backlog" dan "similarity").

Judul bagian yang masih memakai istilah teknis sebagai label untuk admin tetap terbuka
sebagai D-2; perubahannya menunggu keputusan istilah karena sebagian adalah nama protokol.

### 2.6 Cabang perangkat — sapuan 11 rute pada 376px dan 1440px

Dijalankan dengan data sintetis terisi (30 PIN, 4 terhubung, 30 transaksi, 3 kode kegiatan,
2 pesan mesin) dan keadaan kosong. Predikat siap berbasis konten: navigasi bagian mesin
harus sudah terpasang dan tidak ada status memuat berjalan, dibaca dua kali berturut-turut.

| Rute | 376px terisi | Kondisi kosong | Penanda posisi | Pagination |
| --- | --- | --- | --- | --- |
| `/admin/attendance/devices` | 2 mesin terdaftar | — | Perangkat | ada |
| `(ringkasan)` | panel terbawah y=2357 | — | Ringkasan | — |
| `/users` | 25 baris | mesin kedua: "Tidak ada pengguna yang cocok" | Pengguna | **berpindah** |
| `/transactions` | 25 baris | mesin kedua: "Tidak ada data" | Transaksi | **berpindah** |
| `/data` | 3 kode + 2 pesan | "Belum ada kode kegiatan." / "Belum ada pesan." | Data Mesin | — |
| `/settings` | 3 panel terisi | — | Konfigurasi | — |
| `/biometrics` | "Pengelolaan biometrik belum diaktifkan" | sama (saklar environment) | Biometrik | — |
| `/commands` | layar Maintenance | — | **Maintenance** | — |
| `/operations` | layar Maintenance | — | **Maintenance** | — |
| `/maintenance` | 5 panel | "Belum ada riwayat tindakan." | Maintenance | — |
| `/diagnostics` | 10 bagian, y terbawah 8016 | 7482 | **Diagnostik teknis** | — |

Pada seluruh 11 rute, di kedua lebar: **tidak ada halaman yang tergeser mendatar** dan
**tidak ada elemen yang meluber di luar wadah gulirnya**. Tabel lebar memang digulir di
dalam wadahnya sendiri, dan itu tidak dihitung sebagai overflow. Tidak ada galat konsol
maupun respons API ≥400.

Penanda posisi dari §2.3 divalidasi ulang pada kesebelas rute dan semuanya benar,
termasuk ketiga rute yang diperbaiki.

Bukti: `apps/web/uji/bukti/audit-perangkat-376px-terisi.json`,
`audit-perangkat-376px-kosong.json`, `audit-perangkat-1440px-terisi.json`,
`mesin-kosong-376px.json`.

**D-3 (diperbaiki).** Ringkasan mesin menumpuk delapan kartu statistik satu kolom di bawah
640px, sehingga panel pertama yang bisa ditindaklanjuti, "Aksi cepat", baru mulai di
y≈1536 pada 376px. Kedua baris kartu diubah menjadi dua kolom sejak layar terkecil
(`grid-cols-2 xl:grid-cols-4`). Hasil: "Aksi cepat" naik ke **y=1176** (−360px), panel
terbawah 2717 → 2357, tanpa kehilangan satu kartu pun dan tanpa menyentuh warna, merek,
atau alur. Berkas: `apps/web/src/pages/AdminAdmsDeviceOverviewPage.tsx`.

**D-4 (terbuka).** `/diagnostics` setinggi 14.938px pada 376px dengan 135 elemen berukuran
11px dan sepuluh judul bagian, termasuk dua judul "Capability matrix" yang sama persis.
Ini permukaan teknisi, jadi istilahnya dipertahankan sesuai §2.5, tetapi tumpukan dan judul
gandanya adalah cacat desain nyata. Perbaikannya bukan pekerjaan kecil dan menunggu
keputusan istilah yang sama dengan D-2.

#### Variasi data yang belum dapat disimulasikan

Tabel fakta ADMS (`attendance_adms_events`, `attendance_adms_request_journal`) bersifat
**append-only dan dijaga trigger database** (`reject_attendance_adms_fact_mutation`).
Penghapusan ditolak, dan penjaga itu **tidak dilanggar**. Akibatnya, pada mesin yang sudah
pernah menerima fakta, keadaan "belum ada transaksi" dan "belum ada PIN teramati" tidak
dapat dikembalikan. Keadaan kosong karena itu diperiksa pada mesin sintetis kedua,
`UJI-ADMS-0002`, yang memang belum pernah mengirim apa pun. Yang masih **belum dapat
disimulasikan**: perangkat karantina, perangkat berstatus `retired`, kegagalan perintah,
dan riwayat tindakan terisi — semuanya butuh jalur tulis perangkat yang tidak boleh
dijalankan di luar perangkat sungguhan.

### 2.7 Empat belas pengalihan lama (SELESAI DIPERIKSA)

Pengalihan **bukan halaman yang diredesain**; yang dinilai hanya ke mana ia mendarat.
Diperiksa dengan account yang izinnya cocok, setiap alamat lama dibuka dengan query
penanda `?uji=1&halaman=3`.

Hasil: **14 dari 14 mendarat tepat seperti route manifest**
(`legacyAttendanceRedirects` di `apps/web/src/lib/attendanceNavigation.ts`). Tidak ada yang
memantul ke login, tidak ada "Halaman tidak tersedia", tidak ada galat konsol.

| Alamat lama | Mendarat di | Judul tujuan |
| --- | --- | --- |
| `/admin/attendance/calculation` | `/admin/attendance/reports` | Laporan dan Kalkulasi |
| `/admin/attendance/clarifications` | `/admin/attendance/corrections` | Perbaikan Absen |
| `/admin/attendance/mobile-evidence` | `/admin/attendance/reports?tab=transactions&source=mobile` | Laporan dan Kalkulasi |
| `/admin/attendance/settings/recalculate` | `/admin/attendance/reports` | Laporan dan Kalkulasi |
| `/admin/attendance/workforce` | `/admin/attendance` | Waktu & Kehadiran |
| `/admin/attendance/workforce/assignments` | `/admin/attendance/schedules/calendar` | Jadwal |
| `/admin/attendance/workforce/clarifications` | `/admin/attendance/corrections` | Perbaikan Absen |
| `/admin/attendance/workforce/locations` | `/admin/attendance/settings/locations` | Lokasi kerja |
| `/admin/attendance/workforce/mobile` | `/admin/attendance/reports?tab=transactions&source=mobile` | Laporan dan Kalkulasi |
| `/admin/attendance/workforce/overtime` | `/admin/attendance/overtime` | Lembur |
| `/admin/attendance/workforce/reports` | `/admin/attendance/reports` | Laporan dan Kalkulasi |
| `/admin/attendance/workforce/roster` | `/admin/attendance/schedules/calendar` | Jadwal |
| `/admin/attendance/workforce/schedules` | `/admin/attendance/shifts` | Shift |
| `/admin/attendance/workforce/shift-swaps` | `/admin/attendance/schedules/swaps` | Tukar shift |

Query yang **memang ditetapkan manifest** bertahan pada kedua pengalihan yang memilikinya:
`?tab=transactions&source=mobile` sampai utuh di tujuan.

Satu perilaku yang dicatat apa adanya, **belum disebut cacat**: query sembarang pada alamat
lama (`?uji=1&halaman=3`) **tidak ikut** dibawa ke tujuan pada keempat belas pengalihan.
Untuk alias yang tujuannya sudah pasti hal ini wajar, tetapi bila ada tautan lama di luar
aplikasi yang membawa penyaring atau nomor halaman, nilainya hilang. Perlu keputusan produk
sebelum diubah.

Bukti: `apps/web/uji/bukti/pengalihan.json`.

#### Koreksi alat ukur pada putaran ini

Dua kali harness salah, keduanya alat ukur dan bukan aplikasi:

1. **Transaksi sempat tercatat kosong** padahal datanya ada, karena layar terukur sebelum
   tabel terisi dan keadaan "Tidak ada data" tidak dapat dibedakan dari "belum dimuat".
   Predikat kini mensyaratkan navigasi bagian mesin sudah terpasang dan dua bacaan siap
   berturut-turut.
2. **`/admin/attendance/workforce/schedules` sempat tercatat tidak mengalihkan.** Sebenarnya
   ia mengalihkan benar ke `/admin/attendance/shifts`; predikatnya yang menyerah sebelum
   perpindahan terjadi. Predikat kini menunggu perpindahan alamat, bukan kestabilan.

### 2.8 `/admin/attendance/devices/$deviceId/diagnostics` — D-2 dan D-4 (SELESAI)

Keadaan sebelumnya pada 376px: halaman setinggi **14.938px**, dua judul "Capability matrix"
yang sama persis, dan **135 elemen berukuran 11px**.

Perubahan, tampilan saja — konfigurasi, aksi, data, API, izin, dan merek tidak disentuh:

- **Urutan.** Kondisi mesin ("Diagnostik mesin" beserta Muat ulang), telemetri dan INFO,
  serta temuan penting "Biometric control plane" tetap terlihat tanpa perlu dibuka.
- **Pengelompokan.** Empat permukaan teknisi yang panjang dipindahkan ke panel berlabel
  yang dapat dibuka: "Rekonsiliasi dan log aman", "Operasional WDMS", "Bukti kesesuaian
  perangkat fisik", dan "Pengiriman fisik ke perangkat". Panel memakai
  `<details>`/`<summary>` bawaan browser lewat komponen baru
  `components/attendance/device-admin/PanelTeknis.tsx`, jadi dapat dibuka dengan keyboard
  tanpa penanganan fokus tambahan. Tiap panel membawa satu kalimat isi, sehingga tidak
  perlu dibuka hanya untuk menebak isinya.
- **D-2, istilah.** Judul yang dibaca admin memakai bahasa Indonesia; pengenal protokol
  tetap apa adanya di rincian teknisi. Nama spesifikasi "Full WDMS Physical Parity",
  "Handshake & PUSH evidence", kunci `capability.key`, dan kode `RC` tidak diubah.
- **D-4, dua matriks dibedakan menurut isinya.** Yang di Operasional WDMS kini berjudul
  **"Kesiapan tindakan per kemampuan"** (status, alasan, dan cara eksekusi per kemampuan),
  dengan sublabel teknis `Capability matrix · proyeksi kesiapan`. Yang di bukti kesesuaian
  fisik berjudul **"Bukti kemampuan per perintah"** (kunci kemampuan, status, dan kode
  hasil terakhir), dengan sublabel `Capability matrix · bukti fisik`.

| Pemeriksaan | 320px | 376px | 1440px | 376px data kosong |
| --- | --- | --- | --- | --- |
| Tinggi awal halaman | 2.678px | **2.498px** (dari 14.938px) | 1.492px | 2.498px |
| Judul yang muncul ganda | 0 | **0** (dari 1) | 0 | 0 |
| Elemen berukuran 11px | 5 | **5** (dari 135) | 5 | 5 |
| Panel teknis | 5 | 5 | 5 | 5 |
| Halaman tergeser mendatar | tidak | tidak | tidak | tidak |
| Kelima panel terbuka dengan Enter dari fokus keyboard | — | **ya** | — | ya |
| Panel tertutup kembali dengan Spasi | — | ya | — | ya |
| Elemen meluber saat semua panel terbuka | — | 0 | — | 0 |
| Galat konsol / respons API ≥400 | — | 0 / 0 | — | 0 / 0 |

**Tautan langsung dipertahankan.** `#physical-delivery-controls` masih menemukan
targetnya; panel pembungkusnya terbuka sendiri dan targetnya terlihat, baik pada data
terisi maupun kosong. Penyaring, state memuat, state galat, dan tombol yang dinonaktifkan
beserta alasannya tidak diubah — hanya berpindah ke dalam panel.

Berkas yang diubah: `apps/web/src/components/attendance/device-admin/PanelTeknis.tsx`
(baru), `apps/web/src/pages/AdminAdmsDevicePage.tsx`,
`apps/web/src/pages/AdminAdmsDeviceDiagnosticsPage.tsx`,
`apps/web/src/pages/AdminAdmsDeviceOperationsPage.tsx`,
`apps/web/src/pages/AdminAdmsDevicePhysicalParityPage.tsx`.

Bukti: `apps/web/uji/bukti/diagnostik-{320,376,1440}px-terisi.json`,
`diagnostik-376px-kosong.json`.

Gate yang dijalankan dan lulus: typecheck, `vitest run` (107 berkas, 795 test), `eslint .`,
`vite build`.

Dengan ini **D-2 dan D-4 ditutup**. Yang masih tersisa pada cabang perangkat hanyalah
variasi data yang tidak dapat dibangkitkan tanpa perangkat sungguhan.

#### Pemeriksaan akhir paket Perangkat

Tiga hal yang tersisa dari pembacaan owner atas bukti §2.8, dikerjakan dan diukur terpisah
untuk keadaan panel tertutup dan terbuka.

**1. Judul kembar saat panel terbuka.** Benar: pada 320, 376, dan 1440px, membuka semua
panel memunculkan "Operasional WDMS ×2" karena judul pembungkus sama persis dengan heading
layanan di dalamnya. Judul pembungkus diubah menjadi **"Operasi dan kesiapan mesin"**;
heading layanan di dalamnya tetap "Operasional WDMS". Sesudahnya tidak ada judul kembar
pada keadaan mana pun.

**2. "Approved ADMS server port" dengan rect kanan 396.** Diperiksa visibilitas nyatanya
lebih dulu, dan temuannya dua lapis:

- Saat panel **tertutup**, kedua input itu **tidak tampak**
  (`checkVisibility()` = false). Angka 396 adalah rect basi: Chrome memakai
  `content-visibility` pada `<details>` tertutup, sehingga keturunannya masih menyimpan
  rect lama walau tidak dirender. Jadi laporan overflow saat tertutup **bukan cacat**, dan
  alat ukur sudah diperbaiki agar memakai `checkVisibility()`.
- Saat panel **terbuka**, keduanya memang tampak dan barisnya **tidak muat**: layout
  viewport melebar sendiri dari 320 → **397** dan dari 376 → **396**. Jadi ada masalah muat
  yang nyata, hanya tidak berbentuk potongan melainkan pelebaran viewport.

Perbaikannya di grid host/port: `grid-cols-[minmax(0,1fr)_4.5rem]` dan `w-full min-w-0`
pada kedua input. Tanpa `minmax(0,…)`/`min-w-0`, lebar intrinsik input menahan kolom.
Nilainya tetap `readOnly` dan perilakunya tidak berubah.

| Pemeriksaan | 320px sebelum | 320px sesudah | 376px sebelum | 376px sesudah |
| --- | --- | --- | --- | --- |
| Lebar layout viewport, panel tertutup | 320 | 320 | 376 | 376 |
| Lebar layout viewport, **semua panel terbuka** | **397** | **320** | **396** | **376** |
| Lebar input host / port saat terbuka | 217 / 96 | 90 / 72 | 217 / 96 | 146 / 72 |
| Input meluber saat terlihat | ya (viewport melebar) | **tidak** | ya | **tidak** |
| Judul kembar, panel tertutup | 0 | 0 | 0 | 0 |
| Judul kembar, semua panel terbuka | **1** | **0** | **1** | **0** |
| Halaman tergeser mendatar | tidak | tidak | tidak | tidak |
| Tinggi halaman, panel tertutup | 2.708 | 2.708 | 2.498 | 2.498 |
| Tinggi halaman, semua panel terbuka | — | 17.801 | — | 16.117 |

**3. Prop yang tidak dipakai.** `PanelTeknis` sempat menerima `id` dan `terbukaAwal`;
keduanya tidak pernah dipakai satu pun pemanggil dan sudah dihapus.

Verifikasi ulang sesudah ketiga perubahan, pada 320px dan 376px, tanpa mengklik satu pun
aksi mesin:

| Pemeriksaan | 320px | 376px |
| --- | --- | --- |
| Kelima panel terbuka dengan Enter dari fokus keyboard | ya | ya |
| Panel tertutup kembali dengan Spasi | ya | ya |
| `#physical-delivery-controls` menemukan target, panel pembungkus terbuka sendiri, target terlihat | ya | ya |
| Elemen terlihat yang meluber | 0 | 0 |
| Galat konsol / respons API ≥400 | 0 / 0 | 0 / 0 |

Berkas yang diubah pada pemeriksaan akhir ini:
`apps/web/src/components/attendance/device-admin/PanelTeknis.tsx`,
`apps/web/src/pages/AdminAdmsDevicePage.tsx`,
`apps/web/src/pages/AdminAdmsDevicePhysicalParityPage.tsx`.

Bukti: `apps/web/uji/bukti/diagnostik-{320,376}px-sebelum.json` dan
`diagnostik-{320,376}px-sesudah.json`.

Gate: typecheck lulus; `vitest run` penuh 107 berkas / 795 test lulus; empat berkas uji
pengaman ADMS yang menjaga permukaan ini (`PhysicalParitySafety`, `WdmsOperationsSafety`,
`AdmsOperatorExperience`, `BiometricControlPlaneSafety`) 15 test lulus.

### 2.9 Portal Pegawai `/app` — sapuan pertama (DIPERIKSA, BELUM DIREDESAIN)

35 halaman `/app` disapu pada **376px dan 1440px** memakai account sintetis yang tertaut ke
pegawai UJI-0001. Hasil: **35 dari 35 merender isi sebenarnya** pada kedua lebar; tidak ada
yang memantul ke login, tidak ada "Halaman tidak tersedia", dan tidak ada galat konsol.

Ini baru **sapuan**, bukan redesain: kedalaman per layar, keadaan kosong per fitur, dan
tindakan di dalamnya belum diperiksa satu per satu.

Tiga catatan dari sapuan ini:

| Rute | Pengamatan | Penilaian |
| --- | --- | --- |
| `/app/services/$serviceKey` | Sempat tercatat "Layanan tidak ditemukan" | **Bukan cacat.** Nilai uji saya salah: `time-attendance` adalah kunci **kategori**, bukan layanan. Dengan kunci layanan sah seperti `payslips`, rute ini mengalihkan ke halaman aslinya (`/app/payslips`, judul "Slip Gaji"). Ketiga puluh satu layanan pegawai berstatus `available`, sehingga layar "segera hadir" memang hanya muncul untuk kunci yang tidak dikenal. |
| `/app/attendance/shift-swap` | `GET /attendance/shift-swaps/candidates` menjawab **409** | **Aturan bisnis, bukan cacat UI.** Data sintetis tidak punya rekan satu unit dengan jadwal yang memenuhi syarat pada tanggal itu. Halaman tetap merender dan menjelaskan syaratnya. |
| `/app/employee-card` | `GET /me/employee-card/photo` menjawab **500** | **Cacat fixture saya, bukan produk.** Benih kartu menyimpan foto tiruan dengan IV dan auth tag nol, sehingga dekripsi di server gagal. Kartunya sendiri tetap tampil lengkap. Perlu benih foto yang benar-benar terenkripsi sebelum rute ini dapat dinilai tuntas. |

Bukti: `apps/web/uji/bukti/sapu-376px-app.json`, `sapu-1440px-app.json`.

### 2.10 Koordinasi payroll dan cetak

Kelompok payroll/cetak sempat dipegang sesi `hcis-98`. Sesi itu **sudah berakhir** dan tidak
ada sesi lain yang berjalan di mesin ini saat putaran ini ditutup, sehingga pembagian itu
tidak lagi mengikat. Payroll dan cetak tetap **belum dikerjakan** oleh sesi ini.

### 2.11 Payroll dan Cetak (SELESAI)

Enam rute, diperiksa pada **376px dan 1440px** dengan ID dan angka sepenuhnya sintetis.
Hanya tampilan: tidak ada payrun, approve, submit, atau kirim ke printer. Pratinjau cetak
dibuat dengan **emulasi media `print`** di browser.

| Rute | Hasil | Status |
| --- | --- | --- |
| `/admin/payroll` | Judul "Payroll", bagian "Buat periode" dan "Periode"; pagination ada tetapi mati karena hanya satu periode sintetis | SELESAI |
| `/admin/payroll/$periodId` | Judul "Payroll 2026-10" dengan empat bagian layar detail: Input periode, Rekap periode, Daftar transfer, Laporan PPh21 (TER); keadaan kosong tertulis "Belum ada input tercatat untuk periode ini."; "Simpan input" mati | SELESAI |
| `/admin/payroll/reference` | "Data acuan payroll" dengan "Buka versi baru" dan "Versi tercatat"; "Buka versi" mati | SELESAI |
| `/admin/payroll/pph21-annual` | API menjawab 409 dan layar menjelaskannya apa adanya: kebijakan PPH21_ANNUAL belum berlaku pada 2026-12-31 | SELESAI |
| `/admin/attendance/reports/print` | Tanpa parameter: penjagaan bekerja ("Alamat dokumen cetak tidak lengkap. Buka lagi dari halaman Laporan."). Dengan parameter sah: "LAPORAN KEHADIRAN HARIAN", 34 baris tabel; media cetak menumbuhkan lembar 820 → 2.451px (376) dan 900 → 1.698px (1440) | SELESAI |
| `/admin/employee-cards/print` | Tanpa parameter: galat dinyatakan. Dengan `cardIds` sintetis: "1 kartu · 2 halaman 54 × 85.6 mm" dan kartu tercetak lengkap | SELESAI |

Pada keenam rute, di kedua lebar: **tidak ada halaman yang tergeser mendatar** dan **tidak
ada elemen terlihat yang meluber**. Tidak ada galat konsol.

**Cacat yang diperbaiki — status cetak kartu yang tidak pernah berhenti memuat.**
`/admin/employee-cards/print` menampilkan "Memuat kartu…" selamanya ketika permintaan
sudah gagal, berdampingan dengan pesan galat di bawahnya. Baris status itu hanya mengenal
dua keadaan (ada data / belum ada data) dan tidak mengenal keadaan gagal.

Perbaikan di `apps/web/src/pages/AdminEmployeeCardPrintPage.tsx`: baris status kini
mengenal keadaan galat dan berbunyi **"Kartu tidak dapat dimuat"**, serta memakai
`role="status"` supaya perubahan keadaannya terbaca pembaca layar. Baris ini berada di
bilah `card-screen-only` yang memang disembunyikan saat mencetak, jadi **format dokumen
resmi, logo, dan palet tidak tersentuh**; aturan hitung, API, data, dan role juga tidak
diubah.

| Keadaan | Sebelum | Sesudah |
| --- | --- | --- |
| Tanpa `cardIds` (API 400) | "Memuat kartu…" + pesan galat, selamanya | **"Kartu tidak dapat dimuat"** + pesan galat |
| Dengan `cardIds` sintetis | "1 kartu · 2 halaman 54 × 85.6 mm" | tidak berubah |

**Dua hal yang sempat terlihat seperti cacat, ternyata bukan.** Keduanya kesalahan nilai
uji saya, dan penjagaan aplikasinya justru bekerja benar:

- `/admin/attendance/reports/print` dengan `model=harian` menolak alamatnya. `harian`
  bukan nilai model yang sah; dengan `model=daily_grid` dokumennya terbit penuh.
- `/admin/payroll/pph21-annual` menjawab 409 bukan karena cacat, melainkan karena
  kebijakan PPh21 tahunan memang belum berlaku pada data sintetis.

Satu batas yang tetap tercatat: foto pada kartu masih menjawab 500 karena benih foto saya
memakai IV dan auth tag nol (lihat §2.9). Itu cacat fixture, bukan produk, dan tidak
menghalangi penilaian tata letak kartu.

Bukti: `apps/web/uji/bukti/payroll-cetak-376px-terisi.json`,
`payroll-cetak-1440px-terisi.json`, `payroll-cetak-376px-awal.json` (keadaan sebelum
perbaikan).

Gate yang dijalankan dan lulus: typecheck, `vitest run` (107 berkas, 795 test), `eslint .`,
`vite build`.

### 2.12 `/app/attendance/clock` — Clock In/Out dan klarifikasi (SELESAI)

Dilaporkan owner dari produksi, dibaca read-only lewat browser pengguna, pada lebar efektif
342px. Direproduksi di stack lokal dengan data sintetis: nav 166px tiga baris, h1 di y283,
tombol GPS di y1210, kotak video hitam 150px walau kamera belum dibuka, dan formulir
klarifikasi tetap terbuka di dasar layar transaksi.

**Arah (Unslop).** Produk: presensi harian pegawai dari HP, satu transaksi singkat.
Karakter: cepat, tenang, pasti. Dunia: pintu masuk tempat kerja di pagi hari. Momen:
status hari ini dalam satu baris, dan pratinjau foto ketika benar-benar ada. Tanda khas:
kesiapan dibaca dari keadaan tiap langkah, bukan dari nomor di label tombol.

**Audit.** Sembilan tanda: baris lima pill membungkus tiga baris; aksi utama di luar layar
awal; kotak media kosong setinggi 150px; kartu bersarang tiga lapis; nav mengulang judul
halaman yang sedang dibuka; jargon operator pada layar pegawai ("Runtime mobile attendance",
"keyring restricted media di runtime", "assignment, dan roster"); nomor langkah dipanggang
ke label tombol ("1. Baca GPS"); formulir klarifikasi permanen; radius `rounded-[2rem]` di
luar skala.

**Perubahan.**

- Navigasi bersama diganti satu tautan kembali "Kehadiran". Kelima tujuan lama tetap ada di
  `/app/attendance` — Riwayat, Jadwal, dan Pengajuan sebagai tabnya, Clock In/Out dan Tukar
  Shift sebagai tombolnya. Karena nav ini dipakai bersama, sibling `/app/attendance/shift-swap`
  ikut bersih tanpa menyisakan baris pill.
- Header diringkas, status hari ini menjadi satu baris bernomor rata (`tabular-nums`), dan
  rincian jadwal, lokasi, serta kesiapan server dilipat di balik "Rincian jadwal dan lokasi".
- Satu area aksi: GPS, kamera, ambil foto, lalu Clock in/Clock out.
- Kotak kamera hanya tampil saat kamera sedang dibuka, aktif, atau sudah ada foto. Elemen
  `<video>` tetap terpasang di DOM sehingga `videoRef` sudah ada ketika `getUserMedia`
  selesai; yang disembunyikan adalah pembungkusnya.
- Tombol "Ambil foto" baru muncul setelah kamera aktif.
- Jargon operator diganti kalimat untuk pegawai.

**Klarifikasi — eligibility ditelusuri lebih dulu.** Alur kanonik di Riwayat/Pengajuan
memakai `canClarifyDate`: hanya status `late`, `incomplete`, atau `absent`, dalam rentang
hari ini sampai 7 hari ke belakang. Formulir di Clock **tidak** memeriksa status sama
sekali, jadi ia menerima hari ini pada status apa pun. Keduanya **tidak setara**: memindahkan
klarifikasi ke alur kanonik begitu saja akan menghilangkan tindakan hari ini yang selama ini
sah. Karena itu formulir hari ini dipertahankan, tetapi sebagai **pop-up tertutup** yang
hanya terbuka atas permintaan, lewat tautan teks "Ajukan klarifikasi hari ini" di samping
tautan "Riwayat dan pengajuan kehadiran". Tidak ada kebijakan yang dilonggarkan dan tidak ada
tindakan yang dihapus.

**Kompatibilitas tautan lama.** `/app/attendance/clock#clarification` tetap berfungsi: hash
itu kini membuka pop-up yang sama. Diuji langsung, bukan hanya dibaca dari kode.

| Pemeriksaan | 342px sebelum | 342px sesudah | 320px | 375px | 1440px |
| --- | --- | --- | --- | --- | --- |
| Tinggi navigasi | **166px** (3 baris) | **44px** | 44px | 44px | 44px |
| y judul halaman | **283** | **137** | 137 | 137 | 153 |
| y tombol GPS pertama | **1210** | **558** | 582 | 558 | 492 |
| Tombol GPS di layar awal | **tidak** | **ya** | ya | ya | ya |
| Kotak video saat kamera tertutup | **150px** | **0** | 0 | 0 | 0 |
| Formulir klarifikasi permanen | **ada** | **tidak ada** | tidak | tidak | tidak |
| Tinggi halaman | 2.231 | **983** | 1.007 | 983 | 900 |
| Halaman tergeser mendatar | tidak | tidak | tidak | tidak | tidak |
| Elemen terlihat yang meluber | 0 | 0 | 0 | 0 | 0 |
| Galat konsol / API ≥400 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |

Siklus GPS dan kamera diuji dengan perangkat palsu Chrome dan posisi yang dipalsukan, tanpa
pernah menekan Clock in atau Clock out dan tanpa mengirim klarifikasi:

| Langkah | Video | Foto | Clock in/out |
| --- | --- | --- | --- |
| Awal | tersembunyi | — | mati |
| Setelah "Baca GPS" (±12 m) | tersembunyi | — | mati |
| Setelah "Buka kamera" | tampil 154px | — | mati |
| Setelah "Ambil foto" | tersembunyi | **pratinjau tampil** | **aktif** |
| Setelah "Ambil ulang foto" | tampil 154px | — | mati |

Akses klarifikasi: pada muat awal tidak ada dialog dan tidak ada formulir; `#clarification`
membuka dialog; tombol "Ajukan klarifikasi hari ini" membuka dialog yang sama; tidak pernah
ada dua formulir sekaligus.

Sibling `/app/attendance/shift-swap` pada 342px: navigasi 44px, judul di y157, tidak ada
baris pill tersisa, tidak ada overflow.

Berkas yang diubah: `apps/web/src/components/attendance/EmployeeAttendanceNavigation.tsx`,
`apps/web/src/layouts/AppShell.tsx`, `apps/web/src/pages/EmployeeMobileAttendancePage.tsx`,
serta dua berkas uji yang mengunci bentuk lama,
`apps/web/src/pages/EmployeeAttendanceLayout.test.tsx` dan
`apps/web/src/AttendanceDiscovery.test.tsx`.

Bukti: `apps/web/uji/bukti/clock-{320,342,375,1440}px-{sebelum,sesudah}.json`,
`clock-342px-sesudah-shiftswap.json`, `clock-kamera-342px.json`.

Gate yang dijalankan dan lulus: typecheck, `vitest run` (107 berkas, 795 test), `eslint .`,
`vite build`.

#### Regresi dari perubahan ini, ditemukan owner dan diperbaiki

Memindahkan klarifikasi ke pop-up membuat pesan kegagalannya tidak terbaca di HP:
`ClarificationForm` tidak punya tampilan galat sendiri, ia hanya memanggil `onError`, dan
pemanggilnya masih meneruskan ke `setError` halaman. Di HP pop-up menutup seluruh layar,
jadi peringatan itu dirender di belakangnya dan pengguna tidak pernah melihat sebab
kegagalan.

Perbaikan di `EmployeeMobileAttendancePage.tsx`: kegagalan klarifikasi memakai state
terpisah dan dirender sebagai `role="alert"` di dalam pop-up, di atas formulir. Galat GPS
dan Clock tetap memakai state halaman. State pop-up dibersihkan setiap kali ia dibuka atau
ditutup. Isi formulir tidak direset saat gagal, sehingga pengiriman bisa langsung diulang.

Diuji pada 342px dengan **mock lokal**: `POST /api/attendance/clarifications` dicegat di
browser dan dijawab 409 sintetis, jadi tidak ada klarifikasi yang benar-benar terkirim.

| Langkah | Alert di dalam pop-up | Alert di halaman belakang | Isi alasan |
| --- | --- | --- | --- |
| Pop-up dibuka | — | — | kosong |
| Setelah kirim gagal (mock 409) | **pesan 409 tampil** | **tidak ada** | **tetap terisi** |
| Escape | pop-up tertutup | — | — |
| Dibuka ulang | **bersih** | — | kosong |
| Klik "Baca GPS" saat izin lokasi ditolak, pop-up tertutup | — | **pesan izin lokasi tampil** | — |

Tepat satu permintaan dicegat; tidak ada yang diteruskan ke server. Escape, tombol tutup,
tombol Back, tautan `#clarification`, tanggal kerja, dan perilaku submit tidak berubah.

Gate ulang: typecheck lulus, `vitest run` penuh 107 berkas / 795 test lulus, `eslint .`
lulus. Bukti: `apps/web/uji/bukti/klarifikasi-galat-342px.json`.

### 2.13 Enam turunan prioritas: Kehadiran dan Cuti (BELUM SELESAI, 1 perbaikan bersama)

Rute: `/app/attendance/arrangements`, `/app/attendance/shift-swap`,
`/app/attendance/team-overtime`, `/app/leave/annual`, `/app/leave/planned`,
`/app/leave/special`. Diukur pada 375px; wizard juga pada 320px, 321px, dan 1440px.
Tidak ada pengajuan yang dikirim.

| Rute | Baris menu sekunder | Kontrol utama | Kartu bersarang | Panel terpanjang | Font <12px | Geser mendatar | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `/app/attendance/arrangements` | 0 | pilihan jenis di y385 | 1 | 848px | 2 | tidak | **temuan terbuka** |
| `/app/attendance/shift-swap` | 1 baris / 44px | **y780, di luar layar awal** | 2 | 600px | 1 | tidak | **temuan terbuka** |
| `/app/attendance/team-overtime` | **2 baris / 96px** | filter saja | 1 | 148px | 1 | tidak | **temuan terbuka** |
| `/app/leave/annual` | 0 | wizard | 2 | 188px | 1 | tidak | wizard diperbaiki |
| `/app/leave/planned` | 0 | wizard | 1 | 508px | 2 | tidak | wizard diperbaiki |
| `/app/leave/special` | 0 | pilihan pertama di y456 | 2 | **960px** | 2 | tidak | **temuan terbuka** |

**Pola bersama yang ditemukan dan diperbaiki: penanda langkah wizard terpotong di HP.**
Dilaporkan sesi lain dari verifikasi produksi, lalu diverifikasi sendiri di sini dan
ternyata lebih luas dari laporannya. `WizardSteps.tsx` hanya menampilkan label langkah
**aktif** di bawah `sm`, tetapi setiap item tetap `flex-1`, sehingga langkah yang cuma
menampilkan lingkaran nomor ikut memakan lebar dan label aktif tersisa ~24px lalu terpotong.

Perbaikan satu baris: di bawah `sm` item non-aktif `shrink-0` dan item aktif `flex-1`; dari
`sm` ke atas pembagiannya tetap rata seperti semula. Informasi langkah, `aria-current`, dan
tampilan desktop tidak berubah.

Terukur pada 321px, lebar tampil / lebar isi label aktif:

| Rute wizard | Sebelum | Sesudah |
| --- | --- | --- |
| `/app/attendance/arrangements` | **24 / 38 terpotong** | 38 / 38 |
| `/app/leave/annual` | **46 / 54 terpotong** | 54 / 54 |
| `/app/leave/planned` | **24 / 38 terpotong** | 38 / 38 |
| `/admin/employees/import` (wizard Admin) | **46 / 81 terpotong** | 81 / 81 |
| `/app/trips`, `/app/loans` | 38 / 38 | 38 / 38 |

Skenario produksi direproduksi persis, bukan disimpulkan dari rute lain: pada 321px di
`/app/leave/special`, mengklik **"Cuti Sakit"** membuka `?langkah=isi` dengan langkah aktif
indeks 1 dan judul "Cuti Sakit". Sebelum patch labelnya **24 / 38 terpotong**, sesudah patch
**38 / 38 utuh**, `aria-current` tetap ada. Angka sebelum diambil dengan mengembalikan satu
`className` sementara lalu memasangnya kembali.

Catatan alat ukur: pada percobaan pertama klik di 321px tidak terjadi karena heuristiknya
memakai jeda tetap, sehingga `/app/leave/special` tercatat tidak maju langkah. Itu cacat
skrip, bukan aplikasi; `periksa-wizard-pilihan.mjs` kini menunggu tombol bernama benar-benar
ada sebelum mengklik. Skenario itu **tidak** dicatat lulus sebelum klik dan URL-nya benar.

Diperiksa pada 320px dan 1440px juga: tidak ada yang terpotong, desktop tidak berubah.

**Temuan yang masih terbuka pada kelompok ini** — belum diperbaiki, jadi kelompok ini
**belum selesai**:

1. `/app/leave/special` — daftar tujuh kondisi, tiap kartu ±120px, pilihan pertama baru di
   y456 dan panelnya 960px di 375px.
2. `/app/attendance/shift-swap` — tombol "Ajukan tukar shift" di y780, di luar layar awal.
3. `/app/attendance/team-overtime` — tiga filter membungkus menjadi dua baris setinggi 96px.
4. `/app/attendance/arrangements` — panel 848px dengan tiga kartu pilihan tinggi.

Berkas yang diubah putaran ini: `apps/web/src/components/wizard/WizardSteps.tsx` saja.
Lima berkas PR #432, berkas perangkat draft #431, dan `AdminEmployeeCardPrintPage.tsx`
tidak disentuh.

Bukti: `apps/web/uji/bukti/cocok-manifest.json`, `turunan-375px-{awal,sesudah}.json`,
`wizard-321px-{sebelum,sesudah}.json`, `wizard-320px-sesudah.json`,
`wizard-1440px-sesudah.json`, `wizard-pilihan-321px-app-leave-special.json`.

Gate: typecheck lulus, `vitest run` 107 berkas / 795 test lulus, `eslint .` lulus,
`vite build` lulus.

### 2.14 Empat temuan turunan: diperbaiki sebagian (BELUM SELESAI)

Lanjutan §2.13. Diukur pada 375px kecuali disebut lain; tab Lembur Tim juga pada 320px dan
1440px. Tidak ada pengajuan atau keputusan yang dikirim.

| Temuan | Sebelum | Sesudah | Status |
| --- | --- | --- | --- |
| `/app/attendance/shift-swap`: tombol "Ajukan tukar shift" di luar layar awal | y780, panel 600px | **y694, di dalam layar awal 740px**, panel 542px | **ditutup** |
| `/app/attendance/team-overtime`: filter menumpuk | 2 baris / 96px, tombol aksi di dalam `role="tablist"` | **1 baris / 44px** di 375 dan 1440, tablist berisi 3 tab saja | **berkurang**, di 320px masih 2 baris / 94px |
| `/app/leave/special`: pilihan terlalu tinggi | kartu 120px, panel 960px | kartu 100px, **panel 790px** | **berkurang**, pilihan pertama masih di y456 |
| `/app/attendance/arrangements`: pilihan terlalu tinggi | panel 848px | **panel 824px**, kartu 132→124px | **berkurang** |

Perubahan, semuanya tampilan:

- **Tukar Shift.** Kepala layar diringkas (eyebrow dibuang karena tautan kembali di atasnya
  sudah menyebut Kehadiran); kartu rekan terpilih yang mengulang isi pilihan diganti satu
  baris; catatan yang memang opsional dilipat; radius `rounded-[2rem]` di luar skala
  diseragamkan menjadi `rounded-2xl` (3 tempat).
- **Lembur Tim.** Tombol "Perintahkan lembur" dikeluarkan dari `role="tablist"` — ia bukan
  tab, dan kehadirannya di baris yang sama yang mendorong tab membungkus. Tab memakai
  padding dan ukuran teks lebih kecil di bawah `sm`.
- **Cuti Khusus.** Tinggi paksa `min-h-28` pada tujuh kartu pilihan dilepas sehingga tinggi
  mengikuti isinya; `transition-all hover:-translate-y-0.5` menjadi `transition-colors`.
- **Tugas Luar & WFH.** Kartu pilihan `p-4 rounded-3xl` menjadi `p-3 rounded-2xl`.

**Fixture interaksi Lembur Tim.** Sebelumnya rute ini hanya dapat dilihat sebagai bukan
atasan, sehingga jalur persetujuannya tidak teruji. `benih-lembur-tim.mjs` menambah satu
bawahan langsung sintetis dan satu pengajuan lembur menunggu. Dengan itu terbukti: tombol
"Perintahkan lembur" muncul di barisnya sendiri (y301), item menunggu tampil dengan
"Setujui"/"Tolak", dan pagination muncul. Mengklik tab "Riwayat" memindahkan
`aria-selected` dengan benar pada 320, 375, dan 1440px. Tidak ada keputusan yang dikirim.

Catatan jujur: pada **320px tab Lembur Tim masih membungkus menjadi dua baris** (94px).
Ketiga labelnya memang tidak muat, dan menggulir mendatar ditolak di repo ini. Temuan itu
**belum ditutup**. Begitu pula pilihan pertama Cuti Khusus yang masih di y456 — yang
mengecil adalah kartunya, bukan jarak dari kepala layar.

Satu dugaan cacat **dibatalkan setelah diperiksa**: pembacaan awal mengira template literal
`className` pada kartu Cuti Khusus tidak dibuka dengan `${`, tetapi itu hanya efek
pemotongan baris saat membaca berkas. Kelas yang benar-benar dirender bersih.

Berkas yang diubah: `EmployeeShiftSwapPage.tsx`, `EmployeeTeamOvertimePage.tsx`,
`EmployeeSpecialLeavePage.tsx`, `EmployeeWorkArrangementsPage.tsx`. Lima berkas PR #432,
`WizardSteps.tsx` (#433), berkas perangkat #431, dan `AdminEmployeeCardPrintPage.tsx`
tidak disentuh.

Bukti: `apps/web/uji/bukti/turunan-375px-{awal,sesudah,sesudah2}.json`,
`lembur-tim-tab.json`.

Gate: typecheck lulus, `vitest run` 107 berkas / 795 test lulus, `eslint .` lulus,
`vite build` lulus.

## 3. Kelompok berikutnya (belum dikerjakan)

1. Payroll dan cetak: `/admin/payroll/$periodId` beserta layar cetak.
2. Rute anak pegawai di bawah `/admin/employees` dan `/app`.
3. Cabang perangkat pada 375px (audit §2.3 baru dijalankan pada 1440px).
4. Sapu penuh 110 halaman + 14 pengalihan pada 375px dan 1440px di atas stack hidup.

## 4. Temuan terbuka yang belum diperbaiki

| # | Rute | Temuan | Catatan |
| --- | --- | --- | --- |
| ~~T-1~~ | `/admin/employees` | ~~Tidak menampilkan baris tabel~~ | **dicoret.** Cacat alat ukur, bukan aplikasi; harness memotret sebelum tabel terisi. Uji manual owner menunjukkan tiga baris. Harness sudah diperbaiki. |
| T-2 | `/admin/employees/$employeeId` | Pencarian atasan langsung menyaring di sisi klien atas kandidat yang sudah dikirim API; ENG-LIST-001 meminta typeahead sisi server bila opsi melebihi 50 | butuh endpoint pencarian kandidat; sengaja tidak ditambah pada putaran ini |
| D-2 | `/admin/attendance/devices/$deviceId/diagnostics` | Istilah teknis mentah pada antarmuka admin | perlu keputusan istilah; sebagian adalah nama protokol WDMS |
