# Checklist Kepegawaian — Orientasi Pegawai Baru, Serah Terima Jabatan, Pembebasan Tanggungan Pegawai Keluar

**Status:** DIKELUARKAN DARI HCIS pada 2027-01-02 — keputusan owner: "Tugas ceklist pegawai baru sebaiknya pindah ke kerja saja nanti buat semacam set package pegawai baru. Jadi tolong hapus dari hcis". Menu Tugas Checklist (`/app/checklists`), layar Checklist Kepegawaian (`/admin/checklists`), seluruh rute `/me/checklist-tasks*` dan `/admin/checklists*`, modul `apps/api/src/modules/checklists/`, runner pemicu dari tindakan kepegawaian, dan pengingatnya dihapus dari kode. Diukur di production pada hari yang sama (baca-saja, rilis `hcis-0376ddcd-20270102`): 0 checklist berjalan, 0 tugas, 0 riwayat, 0 pengingat; hanya isi bawaan migration (25 tugas pustaka, 4 template, 36 tugas template). Tidak ada data asli yang hilang. Delapan tabel `checklist_*` dan fungsi trigger dari migration `0189` **dibiarkan** (`DRAFT`: dihapus lewat migration tersendiri setelah rilis stabil, supaya rilis lama tetap bisa dipulihkan). Penggantinya adalah paket tugas "pegawai baru" di Kerja SQ (SQ Hub ADR-0016, KERJA-IMPL-005), yang belum dibangun. Peringatan aset di dialog Pemberhentian (ASSET-001) **tetap ada** dan tidak bergantung pada modul ini. Isi di bawah adalah catatan rancangan yang pernah berlaku, disimpan sebagai bahan untuk Kerja SQ.

**Status sebelumnya:** ACCEPTED — spesifikasi ini mengizinkan implementasi. Isi template dan aturan yang belum tertulis di dokumen mana pun ditandai `DRAFT` dan memakai default paling masuk akal (aturan owner 2026-10-26).
**Spesifikasi:** EMP-014 (bagian HCIS dari CHECKLIST-001)
**Tanggal:** 2026-12-10
**Keputusan arsitektur:** SQ Hub ADR-0016 *Templated checklist engine shared by HCIS and Kerja SQ* (`sabilulquran/SQ-Hub`, `docs/architecture/adr/0016-templated-checklist-engine.md`). Pasangan di Kerja SQ: KERJA-IMPL-005 (paket tugas berperan).
**Terkait:** EMP-005 (tindakan kepegawaian dan mode rollout), ASSET-001 (Aset SQ), CAL-001 (pola runner dan Kirim SQ), NOTIF-003 (jam kirim), ORG-004 (struktur, pengikatan `LEADER`)
**Implementasi (dihapus 2027-01-02; hanya migration `0189` dan tabelnya yang masih ada):** `apps/api/src/modules/checklists/` (`engine.ts` byte-identik dengan Kerja SQ, `org-facts.ts`, `domain.ts`, `service.ts`, `runner.ts`, `routes.ts`); migration `0189_employment_checklists.sql`; `apps/web/src/pages/AdminChecklistsPage.tsx`, `EmployeeChecklistTasksPage.tsx`; kontrak `docs/api/checklists.openapi.yaml`.

## 1. Ringkasan

Saat HC mencatat tindakan kepegawaian di Riwayat Kepegawaian (EMP-005), HCIS membuat **checklist** dari template yang cocok: daftar tugas dengan penanggung jawab dan tenggat yang dihitung dari tanggal berlaku tindakan itu. Pegawai yang mendapat tugas melihatnya di **Layanan Pegawai → Tugas Checklist**, menerima pengingat di HCIS dan WhatsApp (Kirim SQ), dan menandainya selesai. HC memantau semuanya di **Administrasi → Checklist Kepegawaian**.

Bentuk datanya sama dengan paket tugas Kerja SQ (ADR-0016 D2): pustaka tugas → template → checklist berjalan dengan tugas yang disalin, dan aturan penugasan dijalankan oleh berkas aturan yang sama persis di kedua repositori (ADR-0016 D1, dikunci `apps/api/test/fixtures/checklist-conformance.v1.json`).

## 2. Bentuk data (migration 0189)

| Tabel | Isi |
| --- | --- |
| `checklist_library_tasks` | Pustaka tugas: judul, uraian, perkiraan durasi (menit), tautan (`/…` atau `https://…`), dan otomatisasi (`ASET_SQ_CLEARANCE`). |
| `checklist_templates` | Template: kode, nama, tujuan (`ONBOARDING`, `EXIT`, `HANDOVER`), jenis tindakan pemicu, jenis tenaga (`PENDIDIK`, `KEPENDIDIKAN`, atau kosong). |
| `checklist_template_tasks` | Tugas template: urutan, tugas pustaka, aturan penugasan (§4), offset hari dari tanggal acuan (±365). |
| `checklist_runs` | Checklist berjalan: template, tindakan kepegawaian pemicu (satu checklist per tindakan per template), pegawai yang bersangkutan, tanggal acuan, pemilik (akun dan pegawai pencatat), status `OPEN`/`COMPLETED`/`CANCELLED`. |
| `checklist_run_tasks` | Tugas yang disalin dari template saat checklist dibuat: penanggung jawab terpilih, alasan jatuh ke pemilik, tenggat, status `OPEN`/`DONE`/`SKIPPED`/`CANCELLED`, siapa yang menyelesaikan (akun atau `ASET_SQ_CLEARANCE`), catatan. |
| `checklist_task_events` | Riwayat yang tidak bisa diubah atau dihapus (trigger), untuk checklist dan tugas. |
| `checklist_reminders` | Antrean pengingat dan WhatsApp dengan kunci idempotensi (§7). |
| `checklist_runner_state` | Satu baris: tindakan yang dicatat sebelum migration tidak pernah dibuatkan checklist. |

Tugas disalin saat checklist dibuat. Mengubah template atau pustaka sesudahnya tidak mengubah checklist yang sudah berjalan.

## 3. Pemicu

- Checklist dibuat oleh runner di proses API (sakelar yang sama dengan CAL-001 dan NOTIF-003, `MEETING_RUNNER_ENABLED`, tidak pernah di test) dari tindakan berstatus `RECORDED` yang dicatat **sesudah migration**. Runner hanya membuat checklist ketika mode rollout kepegawaian **pada saat runner berjalan** adalah `AUTHORITATIVE`. EMP-005 hanya mencatat tindakan dalam mode itu, jadi hasilnya sama dengan "selama mode `AUTHORITATIVE`". Selama production masih `OFF`, tidak ada checklist yang dibuat. Tidak ada jalur kedua: checklist hanya lahir dari tindakan EMP-005.
- **Tindakan mundur tanggal (`DRAFT` A-09).** Tindakan yang tanggal berlakunya lebih dari 30 hari sebelum hari pencatatannya tidak membuat checklist. Mencatat riwayat (mutasi tahun lalu, baseline yang terlambat) tidak boleh membuka checklist yang semua tugasnya sudah lewat tenggat lalu mengirim pengingatnya sekaligus.
- Satu tindakan yang gagal dibuatkan checklist tidak menahan yang lain. Tindakan itu dicoba lagi setelah 1, 2, 4 menit, dan seterusnya, paling lama sejam sekali. Setiap fase runner (pembuatan, pembatalan, Aset SQ, pengingat, serah ke Kirim SQ) berdiri sendiri: fase yang gagal dicatat di log dan fase berikutnya tetap berjalan.
- Modul kepegawaian tidak diubah. Runner membaca tindakan yang sudah tersimpan, jadi mencatat tindakan tidak pernah menunggu atau gagal karena checklist.

| Tindakan | Template |
| --- | --- |
| `HIRE` dengan jenis tenaga `PENDIDIK` | Pegawai baru — guru (`ONBOARDING_PENDIDIK`) |
| `HIRE` dengan jenis tenaga `KEPENDIDIKAN` atau kosong (`DRAFT` A-07) | Pegawai baru — staf (`ONBOARDING_KEPENDIDIKAN`) |
| `TERMINATION` | Pegawai keluar (`EXIT_CLEARANCE`) |
| `TRANSFER`, `PROMOTION`, `DEMOTION` | Serah terima jabatan (`HANDOVER`) |

- **Tanggal acuan** = tanggal berlaku tindakan. Offset dihitung dalam hari kalender (`DRAFT` A-01).
- **Pembatalan.** Tindakan yang dibatalkan (`REVERSAL`, status `REVERSED`) membatalkan checklist-nya yang masih berjalan: tugas terbuka menjadi `CANCELLED`, tugas yang sudah selesai tetap tercatat. Tanggal yang dikoreksi dicatat HC sebagai pembatalan lalu tindakan baru, yang membuat checklist baru (`DRAFT` A-08).
- **Pemilik** checklist adalah petugas HC yang mencatat tindakan. Bila akunnya tidak tertaut ke pegawai aktif, checklist tetap dibuat dan tugas milik pemilik tidak punya penanggung jawab sampai HC menyerahkannya (§6).

## 4. Penugasan

Setiap tugas template membawa satu aturan (ADR-0016 D3). Kosong berarti tugas pemilik.

| Aturan | Di layar | Siapa |
| --- | --- | --- |
| kosong | Petugas HC pencatat | pemilik checklist |
| `SUBJECT` | Pegawai yang bersangkutan | pegawai yang tindakannya dicatat; tetap ditugaskan walaupun sudah tidak aktif (pegawai keluar) |
| `SUBJECT_MANAGER` | Atasan langsung | `direct_manager_employee_id` bila aktif; bila tidak, pemegang jabatan induk dari jabatan utama pegawai itu, naik melewati jabatan kosong (`DRAFT` A-05) |
| `POSITION` | Pemegang jabatan | pemegang aktif jabatan itu di struktur ORG-004 yang berlaku hari ini |
| `UNIT` | Pimpinan unit | pemegang jabatan yang diikat sebagai `LEADER` unit itu (`DRAFT` A-03) |
| `PERSON` | Orang tertentu | pegawai itu, bila aktif |

- Beberapa pemegang satu jabatan: yang id-nya terkecil (`DRAFT` A-04).
- Rujukan memakai id bernamespace yang sama dengan Direktori Organisasi (`hcis:employee:…`, `hcis:org-position:…`, `hcis:org-node:…`). Tidak ada daftar orang baru; semua fakta dibaca dari master pegawai dan struktur ORG-004.
- Template bawaan (§6) hanya memakai aturan kosong, `SUBJECT`, dan `SUBJECT_MANAGER`, sehingga tidak bergantung pada jabatan tertentu di production.

## 5. Tugas yang tidak menemukan orang, dan Aset SQ

- Aturan yang tidak menemukan orang yang memenuhi syarat **jatuh ke pemilik** dan alasannya disimpan (`POSITION_VACANT`, `UNIT_WITHOUT_LEADER`, `NO_MANAGER`, `PERSON_INACTIVE`, `NO_SUBJECT`, `NOT_ELIGIBLE`, `RULE_INVALID`). Layar HC menampilkan "jatuh ke pencatat: …". Tidak ada tugas yang menggantung tanpa pemilik, kecuali pemilik sendiri tidak tertaut ke pegawai (§3); daftar checklist menghitung tugas tanpa penanggung jawab itu.
- **Kembalikan aset yayasan** (pegawai keluar) membawa otomatisasi `ASET_SQ_CLEARANCE`. Bila sambungan Aset SQ (ASSET-001 §7) aktif, runner menanyakan Aset SQ **mulai tanggal tenggatnya**, paling sering sekali per enam jam. Jawaban "bersih" seminggu sebelum keluar belum berarti apa-apa tentang aset yang diserahkan minggu itu.
  - Bila tidak ada aset yang masih dipegang, tugas selesai sendiri atas nama Aset SQ.
  - Bila masih ada aset, atau Aset SQ tidak bisa dihubungi, tugas tetap terbuka dengan keterangannya.
  - HC tetap bisa menandainya manual. Tanpa sambungan Aset SQ, tugas ini tugas manual biasa.
- **Dibuka kembali = manual.** Bila HC membuka kembali tugas yang ditutup Aset SQ (misalnya ada laptop yang belum tercatat di Aset SQ), tugas itu menjadi manual (`automation_state = MANUAL`). Aset SQ tidak menutupnya lagi.
- **Akun SQ.** Akun SQ dikelola di SQ Hub (Admin SQ); HCIS tidak punya API untuk mengakhirinya. Tugas "Akhiri Akun SQ dan akses aplikasi lain" adalah tugas manual pemilik dengan tautan ke Admin SQ.

## 6. Template bawaan (`DRAFT` A-02)

Tidak ada dokumen yayasan yang menetapkan isi orientasi atau pembebasan tanggungan, jadi isi di bawah adalah default yang wajar untuk yayasan sekolah. Template disimpan lewat migration dan dibaca di layar HC (*Checklist Kepegawaian → template*); penyuntingan template di HCIS belum ada (§9). Offset: hari terhadap tanggal berlaku (H).

**Pegawai baru — guru** (`HIRE`, `PENDIDIK`): Lengkapi berkas kepegawaian (HC, H-3) · Kirim undangan Akun SQ untuk HCIS (HC, H-1) · Tetapkan jadwal mengajar, kelas, dan mata pelajaran (atasan, H-1) · Terbitkan SK pengangkatan dan penempatan (HC, H) · Daftarkan PIN mesin presensi (HC, H) · Sambut di hari pertama dan perkenalkan ke tim (atasan, H) · Serahkan perangkat dan kunci kerja (atasan, H) · Serahkan kurikulum dan perangkat pembelajaran (atasan, H+1) · Ikuti orientasi yayasan (pegawai, H+3) · Baca peraturan kepegawaian dan kode etik (pegawai, H+7) · Tes bacaan Al-Qur'an (tahsin) awal (atasan, H+14) · Observasi kelas pertama dan beri umpan balik (atasan, H+14) · Evaluasi akhir masa orientasi (atasan, H+30).

**Pegawai baru — staf** (`HIRE`, `KEPENDIDIKAN` atau kosong): sama tanpa jadwal mengajar, kurikulum, tahsin, dan observasi kelas; ditambah Jelaskan uraian tugas dan target tiga bulan pertama (atasan, H+1).

**Pegawai keluar** (`TERMINATION`): Serah terimakan pekerjaan dan berkas yang sedang berjalan (pegawai, H-7) · Terima serah terima dan tunjuk pengganti sementara (atasan, H-3) · Lakukan wawancara keluar (HC, H-2) · Kembalikan aset yayasan (HC, H, Aset SQ) · Kembalikan kunci, kartu pegawai, dan seragam (pegawai, H) · Akhiri Akun SQ dan akses aplikasi lain (HC, H, tautan Admin SQ) · Cabut PIN mesin presensi (HC, H+1) · Terbitkan surat keterangan kerja (HC, H+7).

**Serah terima jabatan** (`TRANSFER`, `PROMOTION`, `DEMOTION`): Serah terimakan pekerjaan dan berkas yang sedang berjalan (pegawai, H-3) · Terima serah terima dan tunjuk pengganti sementara (atasan, H) · Perbarui penempatan di struktur organisasi (HC, H) · Sesuaikan akses aplikasi dan ruang kerja (HC, H+1) · Orientasi tugas di jabatan baru (atasan, H+7).

Batasan yang diketahui (`DRAFT`): atasan ditentukan saat checklist dibuat, yaitu sebelum mutasi berlaku. Akibatnya "Orientasi tugas di jabatan baru" jatuh ke atasan **lama**. HC menyerahkannya ke atasan baru dengan *Serahkan*. Penugasan tidak ditulis ulang otomatis ketika struktur berubah (§9).

Tidak ada tugas yang menyentuh penggajian: penghentian atau penyesuaian gaji tetap berjalan di modul penggajian sendiri.

## 7. Pengingat (`DRAFT` A-06)

- Dibuat sejak 07.00 WIB di dalam jendela kirim NOTIF-003 (04.00–23.00), paling sering sekali per 15 menit.
- **Hari tenggat:** penanggung jawab, sekali.
- **Lewat tenggat:**
  - Penanggung jawab diingatkan sekali per minggu keterlambatan, **paling lama empat minggu** (H+1, H+8, H+15, H+22). Runner yang mati di H+1 tetap mengingatkan di H+2.
  - **Pemilik** diingatkan sekali, bila pemilik bukan penanggung jawabnya.
- **Hanya pegawai aktif yang diingatkan.** Tugas milik pegawai yang sudah keluar (misalnya tugas pegawai keluar setelah tanggal keluarnya) tidak lagi mengirim pengingat.
  - Baris WhatsApp yang sudah antre tidak dikirim bila penerimanya sudah tidak aktif (`inactive`).
  - Baris itu juga tidak dikirim bila tugasnya sudah diserahkan ke orang lain atau sudah ditutup (`superseded`).
- Setiap pengingat menjadi notifikasi HCIS (bila pegawai punya akun) dengan tautan `/app/checklists`, atau `/admin/checklists/<id>` untuk pemilik, dan satu baris antrean WhatsApp.
- WhatsApp dikirim lewat Kirim SQ dengan pola CAL-001: baris diklaim dengan lease, Kirim SQ dipanggil di luar transaksi, percobaan ulang memakai kunci idempotensi yang sama (`checklist:<tugas>:<pegawai>:<jenis>:<periode>`), coba lagi setelah 1, 5, dan 30 menit, kedaluwarsa di akhir jendela kirim hari itu. Daftar izin NIP CAL-001 (K-17) berlaku. Pegawai tanpa nomor dilewati (`no_phone`). Tidak ada kunci API di kode: perangkat dan kredensial Kirim SQ dibaca dari konfigurasi yang sudah ada.
- Teks WhatsApp hanya memuat judul tugas, nama checklist, nama pegawai yang bersangkutan, tenggat, dan tautan HCIS. Tidak ada NIP, alasan keluar, atau data gaji.

## 8. Layar dan izin

Tidak ada izin baru dan modul autentikasi tidak diubah. Checklist adalah bagian dari pencatatan tindakan kepegawaian, jadi memakai izin EMP-005.

| Layar / rute | Siapa |
| --- | --- |
| Checklist Kepegawaian (`/admin/checklists`, `/admin/checklists/<id>`); `GET /admin/checklists`, `/admin/checklists/{id}`, `/admin/checklists/templates` | `employment.read` |
| Tandai selesai, lewati (catatan wajib), buka kembali, serahkan ke pegawai aktif lain; `POST /admin/checklists/tasks/{id}/close|reopen|assign` | `employment.manage` |
| Tugas Checklist (`/app/checklists`); `GET /me/checklist-tasks`, `POST /me/checklist-tasks/{id}/done` | akun `EMPLOYEE` aktif; hanya tugas yang ditugaskan ke pegawai miliknya. Tugas orang lain menjawab 404. |

- Checklist selesai sendiri ketika tidak ada tugas terbuka, dan terbuka lagi bila satu tugas dibuka kembali. Semua perubahan masuk riwayat.
- Mencari pegawai untuk *Serahkan* memakai pencarian daftar pegawai yang sudah ada (butuh `employees.manage`). Tombol ubah hanya tampil bagi pemegang `employment.manage`; API tetap memeriksanya.
- Layar pegawai tidak menampilkan catatan HC dan alasan tugas jatuh ke pencatat (keduanya selalu `null` di `/me/checklist-tasks`). Catatan lewati pada tugas atasan di checklist pegawai keluar bisa memuat hal yang tidak perlu dibaca penanggung jawab.
- Tautan tugas hanya jalur HCIS (`/…`, bukan `//…` atau `/\…`) atau `https://`, tanpa spasi atau karakter kontrol. Aturan ini dijaga di database (pustaka dan tugas) dan diulang di layar.

## 9. Yang sengaja tidak dikerjakan

- Paket bersama (shared package) antara HCIS dan Kerja SQ — ADR-0016 D1 memilih bentuk data yang sama dan berkas aturan yang identik.
- Penyuntingan pustaka dan template dari layar HCIS. Template berubah lewat migration; layar menampilkannya read-only.
- Ketergantungan antartugas selain urutan. Urutan hanya urutan tampil.
- Lampiran berkas pada tugas: hanya tautan.
- Mengakhiri Akun SQ dari HCIS: tetap tugas manual ke Admin SQ.
- Checklist di luar tindakan kepegawaian, dan pembuatan checklist untuk tindakan yang dicatat sebelum migration.
- Menulis ulang penanggung jawab tugas yang sudah dibuat ketika struktur berubah.
- Integrasi Microsoft 365/Teams/Graph; notifikasi hanya lewat HCIS dan Kirim SQ.

## 10. Uji

- `apps/api/test/checklist-engine.test.ts` — vektor bersama dan hash berkas aturan.
- `apps/api/test/checklist-domain.test.ts` — jadwal pengingat dan teks WhatsApp.
- `apps/api/test/checklists.postgres.test.ts` — mencakup:
  - pembuatan dari `HIRE`: sekali, tenggat dari tanggal berlaku, penugasan, notifikasi;
  - mode rollout dan A-07;
  - `TRANSFER` membuat serah terima, dan tindakan mundur tanggal tidak membuat checklist (A-09);
  - atasan yang keluar jatuh ke pemilik;
  - `TERMINATION` dengan Aset SQ sejak tanggal tenggat, dan pembatalannya;
  - tugas otomatis yang dibuka kembali tetap manual;
  - pengingat yang dibaca per halaman dan diserahkan ke Kirim SQ;
  - pengingat yang dibatalkan setelah *Serahkan*, dan penerima yang sudah tidak aktif;
  - *Serahkan* ke pegawai tidak aktif ditolak;
  - fase runner yang gagal dan start yang diberi jeda;
  - rute HC per izin;
  - layar pegawai: hanya tugas sendiri, tanpa catatan HC, dan 409 pada checklist yang dibatalkan.
- `apps/web/src/pages/Checklists.test.tsx` — layar HC dan pegawai, penjaga tautan, izin jalur.
- AUTH-011: delapan rute baru ada di `docs/domain/AUTH-011-admin-route-permissions.json`.

## 11. Rilis dan pemulihan

- Migration hanya membuat tabel baru dan mengisi template. Tidak ada tabel lama, izin, atau peran yang berubah.
- Tidak ada flag sendiri: fitur diam selama mode rollout kepegawaian belum `AUTHORITATIVE`.
- Pemulihan: kembalikan API ke versi sebelumnya, lalu jalankan SQL di kepala `0189_employment_checklists.sql`. SQL itu men-`DROP` tabel dan fungsi, lalu menghapus baris `schema_migrations`, supaya rilis ulang menerapkan 0189 lagi. Langkah ini sudah dilatih di database lokal (2026-12-10).

## 12. Asumsi `DRAFT`

| ID | Default | Alasan |
| --- | --- | --- |
| A-01 | Offset dalam hari kalender | Kalender kerja berbeda antarunit; hari kalender mudah ditebak |
| A-02 | Isi template §6 | Tidak ada dokumen yang menetapkannya |
| A-03 | `UNIT` = pimpinan unit (pengikatan `LEADER`) | Satu orang yang bertanggung jawab per tugas. Kerja SQ menyimpulkan pimpinan dari pohon jabatan karena Direktori belum menerbitkannya, jadi hasil keduanya bisa berbeda (ADR-0016 A-03) |
| A-04 | Beberapa pemegang jabatan: id terkecil | Pasti dan sama di kedua aplikasi |
| A-05 | Atasan = `direct_manager_employee_id`, lalu jabatan induk | Masing-masing aplikasi memakai sumbernya; artinya sama |
| A-06 | Jadwal pengingat §7: hari tenggat, lalu mingguan paling lama 4 minggu, pemilik sekali, hanya pegawai aktif | Cukup terlihat tanpa membuat orang mematikan notifikasi, dan tidak mengejar orang yang sudah keluar |
| A-07 | `HIRE` tanpa jenis tenaga memakai template staf | Pegawai tanpa jenis kebanyakan staf |
| A-08 | Tanggal yang dikoreksi = pembatalan lalu tindakan baru | Mengikuti cara EMP-005 mengoreksi tindakan |
| A-09 | Tindakan yang berlaku lebih dari 30 hari sebelum dicatat tidak membuat checklist | Mencatat riwayat bukan peristiwa baru; tanpa batas ini semua tugasnya langsung lewat tenggat |

## Riwayat

| Tanggal | Perubahan |
| --- | --- |
| 2026-12-10 | Pertama, bagian dari CHECKLIST-001 (SQ Hub ADR-0016). |
| 2026-12-10 | Review independen PR #451. Perubahan: Aset SQ hanya menutup tugas mulai tanggal tenggat, dan tugas otomatis yang dibuka kembali menjadi manual; pengingat dibatasi 4 minggu, hanya untuk pegawai aktif, dan batal setelah *Serahkan*; tindakan mundur tanggal tidak membuat checklist (A-09); fase runner berdiri sendiri; rollback menghapus baris `schema_migrations`; riwayat juga menolak TRUNCATE; tautan diperketat; layar pegawai tanpa catatan HC. |
