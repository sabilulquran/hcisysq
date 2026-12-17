# DEMO-001 — Menjalankan HCIS di laptop untuk presentasi Pengurus

Status: berlaku sejak 17 Desember 2026. Untuk presentasi Senin, 21 Desember 2026.

Demo berjalan dari salinan data production di laptop, bukan dari Mi8. Angka gaji
sudah diganti angka dummy, dan NIK, NPWP, nomor rekening, nomor telepon serta foto
sudah dihapus atau disamarkan. Nama, jabatan, unit dan tanggal tetap asli supaya
demonya bermakna.

## 1. Menyalakan

Tiga perintah, masing-masing di jendela PowerShell sendiri, dari folder checkout HCIS.

Database lokal (PostgreSQL 18 portable, tanpa Docker):

```powershell
& "C:\Users\sabilulquran\tools\pg18\pgsql\bin\pg_ctl.exe" -D "C:/Users/sabilulquran/tools/pgdata-hcis-demo" -l "C:/Users/sabilulquran/tools/pgdata-hcis-demo/server.log" start
```

API:

```powershell
npm run dev:api
```

Web:

```powershell
npm run dev:web
```

Lalu buka **http://localhost:5173**.

Mematikan database setelah selesai:

```powershell
& "C:\Users\sabilulquran\tools\pg18\pgsql\bin\pg_ctl.exe" -D "C:/Users/sabilulquran/tools/pgdata-hcis-demo" stop
```

## 2. Akun demo

Semua akun pegawai dan organ memakai **kata sandi seragam 12 karakter yang
disepakati**. Panjangnya 12 karena itulah minimum yang sudah berlaku di HCIS
untuk kata sandi aktivasi; aturannya tidak diubah sedikit pun untuk demo.
Akun **Super Admin** memakai kata sandi sendiri sepanjang **14 karakter**, karena
jalur break-glass Super Admin memang menuntut minimum yang lebih panjang.

Kedua kata sandi itu tidak ditulis di repository; nilainya ada di
`apps/api/.env.local` pada laptop (`HCIS_DEMO_PASSWORD` dan
`HCIS_DEMO_SUPER_ADMIN_PASSWORD`), yang tidak pernah masuk git.

| Email | Peran saat demo | Yang terlihat |
| --- | --- | --- |
| `naylahalmera9@gmail.com` | Pegawai biasa | Hanya Ruang Pegawai: Beranda, Kehadiran, Clock In/Out, Cuti, Slip Gaji, Profil. Tidak ada tab Administrasi. |
| `imadjinasi1994@gmail.com` | Human Capital | Ruang Pegawai + menu HC (Validasi Cuti, Cuti Terencana, Penyelesaian Kehadiran) + tab **Administrasi** lengkap: Data Pegawai, Struktur Organisasi, Akun & Akses, Impor Pegawai. |
| `ichwanudin14@gmail.com` | Direktur | Tab **Administrasi** berisi Payroll, PPh21 Tahunan, Simulasi Kenaikan Gaji, Laporan HR. Tidak bisa mengubah data pegawai. |
| `admin@hcis.sabilulquran.or.id` | Super Admin | Seluruh menu administrasi. **Perlu kode autentikator** (lihat di bawah). |

Seluruh 96 pegawai berstatus aktif punya akun dengan kata sandi yang sama, jadi
akun lain boleh dipakai bila ingin menunjukkan unit tertentu. Emailnya sama dengan
email pegawai di HCIS; pegawai yang di data tidak punya email memakai
`pegawai-<nomor induk>@demo.hcis.local`.

Akun-akun itu diaktifkan lewat **alur aktivasi akun yang sesungguhnya** — persis
yang dilalui pegawai ketika mengikuti tautan aktivasinya. Skrip demo tidak menulis
`password_hash` sendiri.

### Kode autentikator Super Admin

Akun Super Admin tetap wajib memakai autentikator — aturan itu dijaga oleh database
dan tidak dilonggarkan untuk demo. Kode enam digit yang sedang berlaku dicetak oleh:

```powershell
$env:HCIS_DEMO_SEED="1"; npm run demo:totp
```

Kode berganti tiap 30 detik, dan perintah ini cukup untuk seluruh demo — tidak
perlu memindai apa pun ke ponsel. Bila tetap ingin memakai aplikasi autentikator di
ponsel, rotasikan kredensialnya sendiri dan pindai URI yang dicetaknya:

```powershell
$env:HCIS_ALLOW_BREAK_GLASS="1"; $env:HCIS_BREAK_GLASS_PASSWORD="<kata sandi Super Admin 14 karakter>"; npm run auth:break-glass -- --rotate-credential --reason "menyiapkan autentikator demo" --apply
```

## 3. Yang tidak muncul di mode lokal

Mode lokal mematikan jalur Akun SQ (OIDC), jadi hal-hal berikut **tidak ada atau
tidak berfungsi** saat demo. Semuanya normal di production.

| Tidak muncul / tidak jalan | Sebab |
| --- | --- |
| Tombol "Masuk dengan Akun SQ" | Diganti form email + kata sandi. |
| "Masuk dengan Google" di halaman masuk | Memang belum diaktifkan; tombolnya menjawab "belum diaktifkan". |
| Kanal admin peran (AUTH-014) | `HCIS_ROLE_ADMIN_ENABLED` menolak hidup tanpa `AUTH_MODE=oidc`. |
| Portal Organ Yayasan / ringkasan tata kelola, keputusan organ, pembacaan gaji organ | `GOVERNANCE_*` menolak hidup tanpa `AUTH_MODE=oidc`. |
| Titipan orang Aset SQ | Klien Aset SQ butuh `AUTH_MODE=oidc`. |
| Papan skor Al-Qur'an pada penghargaan | Klien Al-Qur'an butuh `AUTH_MODE=oidc`. |
| Peluncur aplikasi SQ Suite (ikon kotak-kotak di kanan atas) | Alamatnya diturunkan dari SQ Hub, yang tidak ada di laptop. |
| Undangan aktivasi akun lewat SQ Hub, notifikasi Kirim SQ (WhatsApp/email) | Keduanya memanggil SQ Hub. |
| Ekspor direktori organisasi | `ORG_DIRECTORY_EXPORT_ENABLED=0` di env lokal. |
| Kartu pegawai yang memuat pasfoto, bukti foto presensi mobile | Dihapus saat penyamaran: isinya terenkripsi dengan kunci production dan tidak bisa dibuka di laptop. |
| Jurnal lengkap permintaan mesin fingerprint | Hanya 11.006 baris yang masih dirujuk tabel lain yang ikut disalin, bukan 1,29 juta baris (607 MB). Halaman ADMS lain tetap jalan. |
| PPh21 Tahunan & 1721-A1 | Kebijakan `PPH21_ANNUAL` memang belum dimuat; sama seperti di production. |

## 4. Menyegarkan data menjelang hari-H

Bila data perlu diambil ulang dari production, ulangi tiga langkah ini. Keduanya
menolak jalan bila `DATABASE_URL` bukan localhost.

1. Ambil dump dari Mi8 (hanya membaca), restore ke database lokal. PostgreSQL
   production berjalan di bawah Termux, bukan di dalam chroot:

   ```powershell
   ssh mi8vps-root "export PATH=/data/data/com.termux/files/usr/bin:`$PATH; set -a; . /data/local/ubuntu26/srv/hcis/shared/final.env; set +a; pg_dump `"`$DATABASE_URL`" -Fc -Z6 --no-owner --no-privileges --exclude-table-data=public.attendance_adms_request_journal | base64" > "$env:TEMP\hcis.dump.b64"
   ```

   Simpan berkas dump **di luar repository**, dan hapus setelah restore berhasil.

2. Samarkan:

   ```powershell
   $env:HCIS_DEMO_ANONYMIZE="1"; npm run demo:anonymize
   ```

3. Pasang kata sandi dan akun demo:

   ```powershell
   $env:HCIS_DEMO_SEED="1"; npm run demo:logins
   ```

## 5. Asumsi DRAFT

Hal-hal berikut diputuskan tanpa dasar dokumen dan boleh diubah owner.

- **Isi kata sandi demo dipilih sendiri** (keputusan owner 17 Desember 2026: "kalau
  memang harus 12 ya sudah buat 12 sesuai aturan"). Yang 12 karakter mengulang pola
  angka yang diminta owner di awal sampai cukup panjang, dan yang 14 karakter untuk
  Super Admin meneruskan pola angka yang sama — keduanya hanya angka berurutan,
  supaya tidak ada salah ketik di depan hadirin. Nilainya hanya ada di
  `apps/api/.env.local`.
- **Peran Direktur dipasang khusus untuk demo.** Production tidak memiliki satu pun
  penugasan peran `director`, jadi akun Direktur akan terlihat persis seperti pegawai
  biasa. Skrip `demo:logins` memberi peran `director` dan `management` (cakupan
  organisasi) kepada satu pegawai aktif yang jabatan strukturalnya `Direktur`. Tidak
  ada yang ditulis ke production.
- **Nama, jabatan, unit, tanggal dan email tetap asli.** Tanpa itu demo tidak
  bermakna, dan yang hadir adalah pengurus yayasan yang sama.
- **NIK, NPWP, nomor rekening, nomor telepon, alamat dan pasfoto disamarkan atau
  dihapus**, meskipun owner hanya meminta gaji di-dummy. Semuanya akan tampil di
  layar di depan orang banyak dan tidak satu pun diperlukan untuk demo.
- **Angka gaji dummy diturunkan dari identitas pegawai**, bukan dari angka aslinya,
  jadi tidak ada hubungan apa pun dengan gaji sebenarnya. Satu orang memperoleh gaji
  pokok yang sama di semua bulan, dan setiap slip tetap menjumlah dengan benar.
  Rentangnya 2,3 juta – 6,8 juta dan dipilih bebas untuk demo.
- **Tarif kinerja tahunan dan bulanan** pada profil kompensasi adalah persentase,
  bukan rupiah; keduanya tetap diganti nilai dummy 0,5–1,0.

## 6. Catatan keamanan

- Skrip `demo:anonymize` dan `demo:logins` menolak berjalan kecuali `DATABASE_URL`
  menunjuk `127.0.0.1`, `localhost` atau `::1`, **dan** flag `HCIS_DEMO_ANONYMIZE=1`
  atau `HCIS_DEMO_SEED=1` dipasang secara eksplisit.
- Tidak ada aturan panjang kata sandi yang dilonggarkan, **dan tidak ada yang
  dilewati**. Akun pegawai dan organ diaktifkan lewat
  `AccountActivationService.issue` / `.activate` yang sama dengan yang dipakai
  halaman aktivasi, sehingga kata sandi demo harus lolos `assertActivationPassword`
  (minimal 12 karakter) seperti kata sandi siapa pun. Kredensial Super Admin
  dirotasi lewat perintah break-glass AUTH-014 §3.2 yang sebenarnya, dengan
  minimum 14 karakternya sendiri. Skrip demo tidak pernah menulis `password_hash`.
- Perintah break-glass mencetak rahasia autentikator dan kode pemulihan. Skrip demo
  membuang stdout-nya dengan sengaja, supaya rahasia itu tidak pernah mampir ke log,
  transkrip, atau laporan. Rahasianya hanya ada tersegel di database.
- Skrip tidak ikut dibangun ke `dist/`: keduanya berada di `apps/api/scripts/demo/`,
  di luar `src/`.

## 7. Catatan tambahan

- Menjalankan ulang `demo:logins` **tidak** mengganti rahasia autentikator Super Admin selama
  kata sandinya masih cocok, jadi aplikasi autentikator yang sudah dipindai tetap berlaku
  setelah data disegarkan. Rotasi hanya terjadi bila kata sandinya berubah atau akunnya
  belum punya autentikator sama sekali.
- Baris slip yang di production bernilai nol tetap nol, supaya slip tidak terlihat seolah
  semua orang menerima semua tunjangan.
