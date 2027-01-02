# Pengumuman dan Pengingat

**Status:** ACCEPTED (Paket 1: pengumuman) — spesifikasi ini mengizinkan implementasi NOTIF-002. NOTIF-003 (pengingat terjadwal) diputuskan dan diimplementasikan di `reminders.md` (2026-11-11); §8 di bawah tinggal sebagai catatan pertanyaan awalnya. Keputusan bisnis yang belum tertulis ditandai `DRAFT`.
**Spesifikasi:** NOTIF-002 (pengumuman), NOTIF-003 (pengingat)
**Tanggal:** 2026-10-27
**Terkait:** NOTIF-001, NOTIF-004, ORG-004, ORG-005, AUTH-011
**Roadmap:** `docs/product/roadmap.md` §G, `docs/product/hcis-capability-map.md` §6

## 1. Tujuan

Hari ini pengumuman YSQ beredar lewat grup pesan. Akibatnya tidak ada arsip, tidak ada kepastian siapa sudah membaca, dan pegawai baru tidak pernah melihat pengumuman lama.

NOTIF-002 memberi:

- satu tempat resmi pengumuman organisasi yang dapat dibaca ulang;
- sasaran yang jelas (seluruh pegawai atau unit tertentu);
- tanda baca per pegawai untuk pengumuman yang menuntut konfirmasi;
- pemberitahuan masuk ke pusat notifikasi NOTIF-004 yang sudah berjalan.

## 2. Batas

Termasuk:

- menyusun, menerbitkan, mencatat rencana waktu terbit, mengarsipkan pengumuman;
- sasaran berbasis unit organisasi;
- pengumuman penting yang meminta konfirmasi baca;
- ringkasan jangkauan dan bacaan untuk Human Capital.

**Tidak** termasuk:

| Di luar lingkup | Alasan |
| --- | --- |
| Email, WhatsApp, browser push | NOTIF-001 adapter eksternal, keputusan terpisah |
| Lampiran berkas | belum ada object storage yang disepakati; Paket 1 hanya teks |
| Komentar atau balasan pegawai | pengumuman adalah komunikasi satu arah; diskusi tetap di kanal lain |
| Pengingat terjadwal | NOTIF-003, §8 |
| Penerbitan otomatis pada waktu terjadwal | butuh penjalan, keputusan NOTIF-003 (N-07) |
| Sasaran lokasi kerja | menunggu ORG-005 (N-02) |
| Pengumuman ke luar organisasi | HCIS hanya untuk pegawai |

## 3. Keputusan

| # | Keputusan | Status |
| --- | --- | --- |
| N-01 | Pengumuman adalah **objek tersendiri**, bukan sekadar notifikasi massal. Notifikasi NOTIF-004 hanya penunjuk ke pengumuman. | ACCEPTED |
| N-02 | Sasaran Paket 1: `ALL_EMPLOYEES` dan `UNITS` (satu atau beberapa unit organisasi pegawai). `SITES` menunggu ORG-005 benar-benar ada sebagai lokasi kerja pegawai; `attendance_work_locations` adalah data kehadiran, bukan penempatan, jadi tidak dipakai sebagai sasaran. | ACCEPTED (revisi) |
| N-03 | Daftar penerima **dibekukan saat terbit** (snapshot), supaya jangkauan dan angka bacaan tidak berubah ketika organisasi berubah. | ACCEPTED |
| N-04 | Pegawai yang masuk setelah pengumuman terbit **tidak** menerima notifikasinya, tetapi tetap dapat membaca arsipnya. | DRAFT |
| N-05 | Dua tingkat: `NORMAL` (cukup dibaca) dan `PENTING` (meminta konfirmasi baca dan tampil menonjol sampai dikonfirmasi). | DRAFT |
| N-06 | Pengumuman yang sudah terbit **tidak dapat diedit**; yang ada adalah **ralat** — versi baru yang menggantikan dan menautkan ke versi lama. Versi lama baru ditandai `SUPERSEDED` **ketika ralatnya diterbitkan**, bukan saat ralat masih draf, supaya pembaca tidak pernah ditinggal tanpa versi yang berlaku. | ACCEPTED |
| N-06b | Ralat **mewarisi daftar penerima** pengumuman yang diralatnya, bukan menghitung ulang sasaran. Orang yang membaca versi lama adalah orang yang menerima ralatnya, termasuk yang sejak itu pindah unit. | DRAFT |
| N-07 | Pengumuman dapat **menyimpan waktu terbit yang direncanakan**, tetapi di Paket 1 penerbitan tetap tindakan eksplisit operator. Penerbitan otomatis pada waktunya membutuhkan penjalan terjadwal, dan itu adalah keputusan NOTIF-003 (§8); tidak ada janji otomatis yang dibuat di sini. | DRAFT (revisi) |
| N-08 | Pengumuman punya **masa tampil** opsional; setelahnya pindah ke arsip, tidak dihapus. | DRAFT |
| N-11 | Hanya pengumuman yang sudah terbit yang dapat diarsipkan. Draf dan rencana terbit tidak, karena tidak ada jalur mengembalikannya dan satu salah klik akan membuang naskah. | DRAFT |
| N-09 | Isi pengumuman adalah teks biasa dengan paragraf; tanpa HTML, tanpa skrip. | ACCEPTED |
| N-10 | Pengumuman **tidak boleh** memuat data pribadi pegawai lain, nominal gaji, atau nomor identitas. Aturan ini ditulis di layar penyusun, dan tidak ditegakkan otomatis. | DRAFT |

## 4. Objek dan status

```text
Announcement
  DRAFT -> SCHEDULED -> PUBLISHED -> ARCHIVED
  DRAFT -> PUBLISHED
  PUBLISHED -> SUPERSEDED   (oleh ralat, N-06)
```

Saat `PUBLISHED`:

1. daftar penerima dihitung dari struktur yang berlaku dan disimpan sebagai snapshot (N-03);
2. satu notifikasi NOTIF-004 dikirim per penerima, dengan `event_key` stabil sehingga pengiriman ulang idempoten;
3. pengumuman menjadi dapat dibaca di `/app/announcements`.

`ARCHIVED` dan kedaluwarsa masa tampil **diturunkan dari tanggal**, bukan dari job terjadwal, dengan pola yang sama seperti DOC-002.

Keadaan yang dilihat pembaca diturunkan saat dibaca: `HIDDEN`, `DUE` (waktu terbit yang direncanakan sudah lewat tetapi operator belum menerbitkan), `PUBLISHED`, `ARCHIVED`, `SUPERSEDED`. `DUE` hanya pengingat bagi operator; pengumuman itu belum punya penerima, jadi tidak terlihat oleh pegawai mana pun.

## 5. Permission

| Permission | Arti |
| --- | --- |
| `announcements.read` | Melihat daftar dan statistik pengumuman seluruh organisasi |
| `announcements.manage` | Menyusun, menerbitkan, meralat, mengarsipkan |

Keduanya masuk bundel `human_capital_admin`. Super Admin tidak menerimanya lewat kompatibilitas legacy. Pegawai membaca pengumuman miliknya melalui endpoint self, bukan permission.

Pengumuman bersasaran unit **tidak** memberi hak baca lintas unit: pegawai hanya melihat pengumuman yang menyasar dirinya, ditambah yang menyasar seluruh pegawai.

## 6. Penyimpanan

```text
announcements                 isi, tingkat, status, jadwal, masa tampil, ralat
announcement_audiences        aturan sasaran per pengumuman (ALL_EMPLOYEES atau UNITS)
announcement_recipients       snapshot penerima + waktu baca/konfirmasi
announcement_audit_events     jejak transisi
```

`announcement_recipients` unik pada `(announcement_id, employee_id)`.

## 7. Acceptance criteria

- NOTIF-002-A: pegawai hanya melihat pengumuman yang menyasar dirinya atau seluruh pegawai.
- NOTIF-002-B: menerbitkan dua kali (retry) tidak menggandakan notifikasi maupun baris penerima.
- NOTIF-002-C: memindahkan pegawai ke unit lain setelah terbit tidak mengubah daftar penerima maupun angka bacaan.
- NOTIF-002-D: pengumuman `PENTING` meminta konfirmasi; konfirmasi tercatat dengan waktu dan tidak dapat dilakukan untuk orang lain.
- NOTIF-002-E: pengumuman yang sudah terbit tidak dapat diedit; ralat membuat versi baru, dan versi lama menjadi `SUPERSEDED` hanya setelah ralat itu diterbitkan.
- NOTIF-002-I: ralat yang diterbitkan menjangkau persis penerima pengumuman yang diralatnya (N-06b).
- NOTIF-002-J: rencana waktu terbit yang sudah lewat tidak membuat pengumuman tampil terbit; tidak ada penerima dan tidak ada notifikasi.
- NOTIF-002-F: pengumuman yang belum diterbitkan (draf maupun terjadwal) tidak terlihat oleh pegawai mana pun, karena daftar penerima baru ada setelah penerbitan.
- NOTIF-002-G: isi dirender sebagai teks, bukan HTML.
- NOTIF-002-H: pengumuman yang melewati masa tampil pindah ke arsip tanpa job terjadwal.

## 8. NOTIF-003 — pengingat (DISCOVERY)

Pengingat berbeda dari pengumuman: sumbernya adalah keadaan data, bukan karangan manusia. Contoh yang nyata di YSQ: kontrak akan berakhir, surat peringatan akan habis masa berlakunya, permintaan surat menggantung, cuti belum diputuskan.

Yang harus diputuskan sebelum implementasi:

1. **Penjalan.** Mi8VPS tidak memakai systemd/cron per-layanan. Pilihan: worker `sq-core-worker.sh` yang sudah ada, atau penjadwal di dalam proses API. Keduanya butuh keputusan operasional, bukan hanya kode.
2. **Idempotensi.** Satu pengingat per objek per jendela waktu, tahan terhadap proses yang dijalankan dua kali.
3. **Daftar aturan pengingat** dan ambang harinya (H-30, H-7, H-1?).
4. **Penerima**: pegawai ybs, atasan, atau Human Capital.
5. **Kanal**: in-app saja, atau menunggu NOTIF-001.

(Pengingat rapat dihapus bersama CAL-001 pada 2027-01-02; kalimat berikut adalah catatan lama.) Untuk pengingat rapat, kelima pertanyaan dijawab oleh CAL-001 (`meeting-calendar.md` §9.3): penjalan di dalam proses API, satu baris per rapat/pegawai/aturan, H-30 menit, peserta yang tidak berhalangan, in-app dan WhatsApp lewat Kirim SQ. Aturan pengingat lain tetap perlu jawaban sendiri.

Kelima pertanyaan dijawab untuk semua aturan di `reminders.md` (NOTIF-003 Paket 1, 2026-11-11): penjalan di proses API di balik saklar CAL-001, idempotensi per aturan/kejadian/penerima, katalog aturan dan ambangnya, penerima per aturan, kanal in-app dan WhatsApp.
