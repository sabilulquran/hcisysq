# UX-NAV-001 — Navigasi aplikasi HCIS (sidebar desktop, bilah bawah ponsel)

Status: ACCEPTED (keputusan owner 22 Desember 2026), dengan asumsi `DRAFT` yang ditandai di §5.

Keputusan owner, kata-katanya: *"apa ngga sebaiknya sebagian dipindahkan, bikin navigasinya,
kalau desktop sidebar, kalau mobile bottom navigation. kalau bisa ini jadi syarat untuk semua
aplikasi biar ngga kaya website biasa."*

Artinya untuk HCIS: setiap ruang staf berdiri di atas navigasinya sendiri — sidebar tetap di
desktop, bilah navigasi bawah di ponsel dengan paling banyak lima slot dan "Lainnya" sebagai slot
kelima yang membuka lembar dari bawah. Aturan lintas aplikasi adalah **syarat 3** di `docs/design/sq-core-app-shell.md`
repository `SQ-Hub` (merge `5776a1a`): sidebar 248 px yang menyempit jadi rel ikon 56 px antara
768 dan 1023 px, bilah bawah paling banyak lima slot dengan "Lainnya" yang kelima, urutan sidebar
boleh berbeda dari urutan bilah bawah, dan bilah bawah tidak boleh menutupi isi terakhir halaman.
Dokumen ini mencatat penerapannya di HCIS dan apa yang dijaga uji.

## 1. Di mana navigasinya digambar

`apps/web/src/layouts/CoreShell.tsx` — satu rangka untuk dua ruang:

| | Ponsel (<768 px) | `md` (≥768 px) | `lg` (≥1024 px) |
|---|---|---|---|
| Sidebar | tersembunyi | rel ikon 56 px, nama layar di `title` dan untuk pembaca layar | 248 px berlabel (`w-sidebar` = `--spacing-sidebar: 15.5rem`); nama panjang turun ke baris kedua, tidak dipotong |
| Bilah bawah | melayang, 4 tujuan + "Lainnya", menghormati `env(safe-area-inset-bottom)` | tersembunyi | tersembunyi |

Isi konten memakai `pb-32` di ponsel, jadi baris terakhir sebuah daftar tidak pernah tertutup
bilah; dari `md` ruang itu dikembalikan (`md:pb-12`).

`AdminShell` dan `AppShell` hanya menyusun daftar tujuan lalu menyerahkannya ke `CoreShell`.

## 2. Ruang pegawai (`/app`)

Sidebar, dua kelompok:

- **Saya** — Beranda, Kehadiran, Clock In/Out, Cuti & Izin, Kalender, Slip Gaji, Profil Saya,
  Kartu Pegawai, Semua Layanan, Al-Qur'an, Bantuan.
- **Tugas** — Persetujuan, Lembur Tim (hanya atasan), tugas Human Capital (Validasi Cuti, Cuti
  Terencana, Penyelesaian Kehadiran) sesuai izin, dan Panel Organ Yayasan bila `board.read`.

Bilah bawah: **Beranda · Hadir · Cuti · Persetujuan · Lainnya** — lima tujuan tetap yang sudah
ditetapkan di `employee-self-service-experience.md` §Navigation dan tidak diubah di sini. Alasan
pilihannya: tiga yang pertama adalah pekerjaan harian setiap pegawai, Persetujuan adalah satu-
satunya tujuan yang isinya menunggu orang lain, dan daftar yang tetap membuat ibu jari hafal
tempatnya ketika HCIS bertambah layar.

## 3. Ruang administrasi (`/admin`)

Sidebar mengikuti kelompok menu yang ada: Ringkasan · Pegawai · Organisasi · Waktu & Kehadiran ·
Cuti · Gaji · Laporan · Sistem · Modul. Setiap baris muncul hanya bila akun boleh membukanya
(`canAccessAdminPath`, `attendanceSectionHref`); UX-NAV-001 tidak mengubah satu pun aturan itu.

Bilah bawah: **Ringkasan · Pegawai · Kehadiran · Cuti · Lainnya**. Alasan pilihannya: tiga
pekerjaan HC yang paling sering dibuka dari ponsel adalah data pegawai, kehadiran harian, dan
cuti; selebihnya (gaji, organisasi, akses, laporan) adalah pekerjaan meja yang hampir selalu
dibuka dari desktop.

**Slot yang kosong diisi.** Akun yang izinnya sempit — Staf Keuangan, Pembaca Laporan, pengelola
dokumen — tidak memegang Pegawai/Kehadiran/Cuti, dan bilahnya dulu menyusut menjadi satu tab
"Ringkasan" plus "Lainnya", sehingga seluruh pekerjaan hariannya berada di balik lembar. Slot
yang kosong kini diisi dari menu yang **sudah tampil di sidebar akun itu**, menurut urutan
sidebar (`adminMobileItems`). Tidak ada izin yang dilebarkan: tujuan yang tersembunyi tetap
tersembunyi.

## 4. Navigasi lokal di dalam satu tujuan

Tab bagian Kehadiran (`AttendanceSectionTabs`), navigasi Manajemen ADMS (`AdmsManagementNav`),
rangka detail perangkat (`DeviceDetailShell`), tab Kasbon & Acuan Payroll, dan tautan kembali
`EmployeeAttendanceNavigation` adalah navigasi **di dalam** satu tujuan, bukan saingan navigasi
utama. Semuanya digambar di dalam `<main>`, jadi tidak pernah bertumpuk dengan bilah bawah.

Halaman HCIS yang panjang (Kasbon & Acuan Payroll, Akun & Akses, Struktur Organisasi, Buku Nomor
Surat — dikeluarkan dari HCIS pada 2027-01-02 —, Kehadiran pegawai) sudah membagi dirinya dengan tab atau pop-up detail, dan beranda
pegawai berhenti di sekitar 1,8 layar ponsel. Jadi pada 22 Desember 2026 tidak ada halaman HCIS
yang dipecah menjadi tujuan baru — memecahnya hanya akan menambah langkah tanpa menambah
keterbacaan.

## 5. Asumsi `DRAFT`

1. **Panel Organ Yayasan (`/board`) berdiri tanpa sidebar dan bilah bawah.** Ia hanya satu tujuan
   — ringkasan organisasi, dengan persetujuan di layar yang sama. Navigasi aplikasi bagi anggota
   organ ada di Portal Organ (STRUKTUR-001), dan pegawai pemegang `board.read` datang dari
   sidebar `/app` yang tetap satu klik lewat tombol "Beranda HCIS". Begitu panel ini bertambah
   tujuannya, ia mengikuti aturan yang sama seperti rangka lain.
2. **Dua halaman cek publik** (kartu pegawai EMP-012 D-11, sertifikat penghargaan REWARD-001 §9)
   berdiri tanpa navigasi aplikasi: pembacanya tanpa sesi dan tidak punya tujuan lain.
3. **Nama spesifikasi `UX-NAV-001`** dipakai di repo ini karena aturan di `SQ-Hub` ditulis
   sebagai "syarat 3" tanpa ID tersendiri. Bila repository itu kelak menetapkan ID lain, dokumen
   ini dan komentar kode mengikutinya.

## 6. Apa yang dijaga uji

- `apps/web/src/app-shell.test.ts` — setiap rangka aplikasi di repo ini (berkas yang menggambar
  `<header>` dengan lambang sendiri) wajib punya sidebar desktop dan bilah bawah ponsel, selain
  yang terdaftar di `PENGECUALIAN_NAVIGASI` beserta alasannya; dan lebar sidebar tetap 15.5rem
  (248 px) dengan rel ikon 56 px, supaya HCIS tidak melenceng sendiri dari ekosistem.
- `apps/web/src/layouts/CoreShell.test.tsx` — sidebar memuat seluruh tujuan, bilah bawah paling
  banyak lima slot dengan "Lainnya" di slot kelima, area aman dihormati, konten tidak tertutup,
  dan tujuan yang tidak masuk bilah tetap terjangkau dari lembar "Lainnya".
- `apps/web/src/layouts/AdminShell.test.tsx` — isi bilah bawah administrasi, termasuk pengisian
  slot kosong yang tidak pernah memunculkan tujuan di luar menu yang sudah disaring izin.
- `apps/web/src/layouts/AppShell.test.tsx` — bilah bawah pegawai tetap empat tujuan plus katalog.
