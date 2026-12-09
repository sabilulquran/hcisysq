-- HELP-001 / ATT-006-UX2/UX3: the Kehadiran help articles follow the HP attendance flow that runs today.
-- Spec: docs/domain/help-center.md §8.3.
--
-- The 0130 Kehadiran guide still described the first HP screen (separate "Baca GPS", "Buka kamera"
-- and "Ambil foto" buttons that had to be pressed before Clock in), the clarification FAQ still
-- limited the form to late/incomplete/absent days, and nothing explained that a scan received is
-- not yet the official result. Four seed articles are corrected and two FAQs are added.
--
-- Nothing reaches employees from here: the corrected and new articles stay DRAFT/SEED (D-03) and
-- HC publishes them on /admin/help after reading them. HC's own edits always win; an article
-- changes only while its title and body are still the 0130 text, in the two cases of 0137/0186
-- (untouched draft corrected in place; published-but-never-saved seed edited as a normal save).
-- CR is stripped before comparing and the text written is the LF form, as in 0186.
--
-- Re-running is harmless: new FAQs use ON CONFLICT DO NOTHING and the corrections match nothing
-- once the text has changed.
--
-- Down: DELETE FROM help_audit_events WHERE article_id IN (the two new ids);
-- DELETE FROM help_article_revisions WHERE article_id IN (the two new ids);
-- DELETE FROM help_articles WHERE id IN (the two new ids). To restore the 0130 wording of an
-- untouched draft, run the draft and draft_revision parts below with old and new swapped; a
-- published one is edited back by HC on the admin screen. No other table is touched.

INSERT INTO help_articles (id, kind, topic, title, body, status, sort_order, version, origin)
SELECT seed.id::uuid, 'FAQ', 'ATTENDANCE', seed.title, seed.body, 'DRAFT', seed.sort_order, 1, 'SEED'
FROM (VALUES
  ('7c3e1a90-5b2d-4f6e-8a11-0188a7e5c045', $help$Apa arti Belum dihitung dan Ada scan baru di Riwayat kehadiran?$help$,
   $help$Riwayat 30 hari di menu Kehadiran menampilkan scan yang sudah diterima server, dari mesin maupun dari HP, begitu scan itu masuk. Status (Hadir, Terlambat, Belum lengkap, Tidak hadir), menit kerja, telat, dan lembur berasal dari perhitungan kehadiran. Presensi HP langsung dihitung saat terkirim. Scan dari mesin fingerprint tidak dihitung otomatis: statusnya baru keluar setelah Human Capital menjalankan Kalkulasi untuk tanggal itu, dan HC dapat menghitung ulang tanggal mana pun.

Belum dihitung berarti scan Anda sudah diterima, tetapi tanggalnya belum dikalkulasi HC. Ada scan baru berarti angka pada baris itu dihitung sebelum scan terbaru masuk, sehingga dapat berubah setelah HC menghitung ulang. Keduanya bukan tanda presensi gagal, jadi jangan mengirim presensi lagi karena tanda ini. Tekan Lihat rincian pada tanggalnya untuk melihat setiap scan yang diterima. Bila setelah dihitung statusnya tetap tidak sesuai, ajukan klarifikasi paling lama 7 hari ke belakang.$help$,
   45),
  ('7c3e1a90-5b2d-4f6e-8a11-0188a7e5c055', $help$Sinyal putus saat mengirim presensi. Apakah saya perlu clock in lagi?$help$,
   $help$Bila sinyal putus atau server belum menjawab, layar menampilkan Pengiriman belum terkonfirmasi beserta foto yang tadi dikirim. Tekan Coba ulang pengiriman yang sama. Data yang sama dikirim ulang dengan penanda yang sama, sehingga server tidak akan mencatat presensi dua kali; bila ternyata sudah tercatat, layar menyebut bahwa pengiriman itu sudah tercatat sebelumnya.

Penanda itu hilang bila halaman dimuat ulang atau Anda berganti HP atau browser. Sebelum mengirim lagi, buka menu Kehadiran dan periksa Riwayat, atau Lihat rincian pada tanggal hari ini. Bila scan sudah ada, jangan mengirim lagi. Bila belum ada, barulah kirim presensi baru. Tombol Mulai pengambilan baru juga meminta Anda memeriksa riwayat lebih dulu.$help$,
   55)
) AS seed(id, title, body, sort_order)
ON CONFLICT (id) DO NOTHING;

INSERT INTO help_article_revisions (id, article_id, version, kind, topic, title, body, status)
SELECT gen_random_uuid(), article.id, 1, article.kind, article.topic, article.title, article.body, article.status
FROM help_articles article
WHERE article.id IN ('7c3e1a90-5b2d-4f6e-8a11-0188a7e5c045', '7c3e1a90-5b2d-4f6e-8a11-0188a7e5c055')
  AND NOT EXISTS (SELECT 1 FROM help_article_revisions r WHERE r.article_id = article.id AND r.version = 1);

INSERT INTO help_audit_events (id, event_type, article_id, metadata)
SELECT gen_random_uuid(), 'help.article.created', article.id,
       jsonb_build_object('kind', article.kind, 'topic', article.topic, 'title', article.title,
                          'version', 1, 'origin', 'SEED', 'migration', '0188')
FROM help_articles article
WHERE article.id IN ('7c3e1a90-5b2d-4f6e-8a11-0188a7e5c045', '7c3e1a90-5b2d-4f6e-8a11-0188a7e5c055')
  AND NOT EXISTS (
    SELECT 1 FROM help_audit_events e WHERE e.article_id = article.id AND e.event_type = 'help.article.created'
  );

WITH changes(id, old_body, new_body, old_title, new_title, change_note) AS (VALUES
  ('a8dbc441-2de2-50f5-b214-251ebdf67dfb',
   $help$Menu Kehadiran menampilkan status hari ini, jadwal, jam masuk dan keluar yang tercatat, Jadwal saya untuk minggu ini dan minggu depan, Klarifikasi saya, serta Riwayat 30 hari. Catatan dari mesin fingerprint dan dari presensi HP digabung di sini.

Cara presensi lewat HP:

1. Buka menu Clock In/Out, atau tekan Buka Clock In / Out di halaman Kehadiran.
2. Periksa kotak Persiapan presensi. Server harus berstatus siap.
3. Tekan 1. Baca GPS dan izinkan akses lokasi.
4. Tekan 2. Buka kamera, izinkan akses kamera, lalu tekan 3. Ambil foto. Periksa pratinjau fotonya.
5. Tekan Clock in saat datang, atau Clock out saat pulang.
6. Tunggu pesan bahwa presensi tersimpan, beserta keterangan lokasinya, misalnya di dalam area atau di luar area dan perlu ditinjau.

Lokasi hanya dibaca saat Anda menekan Baca GPS; tidak ada pelacakan di latar belakang. Foto adalah bukti presensi, bukan pengenalan wajah, dan disimpan terenkripsi.

Presensi di luar area tetap tersimpan, tetapi ditandai perlu ditinjau HC. Bila pengiriman belum terkonfirmasi karena sinyal putus, tekan Coba ulang pengiriman yang sama; presensi tidak akan tercatat dua kali. Bila jam masuk atau pulang tidak tercatat, ajukan klarifikasi dari Riwayat 30 hari.$help$,
   $help$Panduan ini menjelaskan presensi lewat HP: dari mana membukanya, cara mengambil foto, cara memeriksa hasilnya, dan apa yang dilakukan bila ada kendala. Bila unit Anda memakai mesin fingerprint, scan dari mesin dan dari HP tampil bersama di menu Kehadiran.

Tempat membuka presensi:
- Beranda: kartu presensi hari ini menampilkan tombol Clock in, atau Clock out bila Anda sudah clock in. Tombol itu membuka jendela presensi.
- Menu Clock In/Out (di HP: Lainnya, lalu Clock In/Out), atau tombol Clock In/Out di halaman Kehadiran.
- Menu Kehadiran (di HP: Hadir) untuk melihat Riwayat, Jadwal, dan Pengajuan.

Sebelum mulai:
1. Buka HCIS di browser HP melalui alamat resminya yang diawali https. Kamera dan lokasi tidak dapat dibuka dari alamat lain.
2. Aktifkan layanan lokasi (GPS) di HP.
3. Saat browser meminta izin Kamera dan Lokasi untuk HCIS, pilih Izinkan. Bila pernah menolak, buka pengaturan situs di sebelah alamat HCIS, lalu izinkan Kamera dan Lokasi.

Langkah Clock in:
1. Tekan Clock in. Lokasi dibaca satu kali saat itu juga; tidak ada pelacakan di latar belakang.
2. Ambil foto. Kamera depan terbuka dalam bingkai persegi. Posisikan wajah di dalam bingkai, lalu tekan Ambil foto. Bila kamera belum terbuka, tekan Buka kamera.
3. Atur foto. Geser foto di dalam bingkai, atau perbesar dengan penggeser Perbesar. Yang terlihat di bingkai persegi itulah yang dikirim. Tekan Gunakan foto ini, atau Ambil ulang bila belum sesuai.
4. Periksa lalu kirim. Layar menampilkan pratinjau akhir, yaitu foto persis yang akan dikirim. Pastikan tertulis Lokasi terbaca beserta perkiraan akurasinya. Bila lokasi belum terbaca, tekan Coba baca lokasi lagi; tombol kirim baru aktif setelah lokasi terbaca. Bila foto belum sesuai, tekan Atur ulang foto.
5. Bila semuanya sudah sesuai, tekan Kirim clock in satu kali, lalu tunggu layar Presensi terkirim. Keterangannya menyebut hasil pemeriksaan lokasi, misalnya di dalam area kerja, atau di luar area kerja sehingga HC akan meninjau.

Foto adalah bukti presensi, bukan pengenalan wajah, dan disimpan terenkripsi. Foto hanya dapat diambil langsung dari kamera; galeri tidak dapat dipakai.

Clock out dan memeriksa Riwayat:
Setelah clock in tersimpan, tombol utama di Beranda dan di Clock In/Out berubah menjadi Clock out. Langkahnya sama: ambil foto, atur, periksa, lalu tekan Kirim clock out. Setelah itu tekan Lihat riwayat kehadiran, atau buka menu Kehadiran pada tab Riwayat. Scan Anda muncul di Riwayat 30 hari begitu diterima server. Tekan Lihat rincian pada tanggalnya untuk melihat setiap scan beserta sumbernya; scan HP yang perlu dicek bertanda Perlu ditinjau HC.

Scan diterima belum sama dengan status resmi:
Jam masuk dan keluar di Riwayat diambil dari scan yang sudah diterima. Status (Hadir, Terlambat, Belum lengkap, Tidak hadir), menit kerja, telat, dan lembur berasal dari perhitungan kehadiran. Presensi HP langsung dihitung saat terkirim, jadi statusnya biasanya langsung tampil. Scan dari mesin fingerprint baru dihitung setelah Human Capital menjalankan Kalkulasi untuk tanggal itu; sebelum itu barisnya bertanda Belum dihitung. Tanda Ada scan baru berarti angka pada baris itu dihitung sebelum scan terbaru masuk dan dapat berubah setelah HC menghitung ulang. HC juga dapat menghitung ulang tanggal yang statusnya sudah tampil. Tanda-tanda itu bukan berarti presensi gagal, jadi tidak perlu mengirim presensi lagi.

Bila jam tidak tercatat atau salah:
Ajukan klarifikasi dari menu Kehadiran. Untuk hari ini: tab Pengajuan, tombol Ajukan untuk hari ini. Untuk hari sebelumnya: tab Riwayat, Lihat rincian pada tanggalnya, lalu Ajukan klarifikasi. Klarifikasi dapat diajukan untuk hari ini dan paling lama 7 hari ke belakang. Pilih Justifikasi bila jam yang tercatat sudah benar tetapi ada alasan yang perlu diterima; jam aktual tidak diubah. Pilih Koreksi waktu bila jam salah atau kosong; Anda mengusulkan jam yang benar, dan catatan aslinya tetap disimpan. HC yang memutuskan.

Jangan mengirim presensi kedua hanya karena ragu. Periksa Riwayat lebih dulu. Bila layar menampilkan Pengiriman belum terkonfirmasi, tekan Coba ulang pengiriman yang sama; server tidak akan mencatatnya dua kali.$help$,
   $help$Panduan singkat: Kehadiran dan Clock In/Out$help$,
   $help$Panduan singkat: Kehadiran dan Clock In/Out$help$,
   $help$Mengikuti alur presensi HP yang berjalan: foto, atur 1:1, pratinjau akhir, kirim; lokasi dibaca saat Clock in/out; scan diterima vs hasil kalkulasi (ATT-006-UX2/UX3).$help$),
  ('4c7fa90b-0f67-56c3-ae00-a03fef434ecf',
   $help$Buka menu Kehadiran, lalu cari tanggalnya di Riwayat 30 hari. Tombol Ajukan klarifikasi muncul untuk tanggal berstatus Belum lengkap, Terlambat, atau Tidak hadir, paling lama 7 hari ke belakang.

Pilih Koreksi waktu, pilih alasan (misalnya Jam keluar belum tercatat), isi usulan jam, tulis penjelasan, lalu tekan Kirim klarifikasi. HC yang memutuskan. Statusnya tampil di Klarifikasi saya: Menunggu, Disetujui, atau Ditolak. Selama masih Menunggu, Anda dapat membatalkannya. HC juga dapat mengirim notifikasi yang meminta Anda mengajukan klarifikasi.$help$,
   $help$Buka menu Kehadiran. Untuk hari ini, buka tab Pengajuan lalu tekan Ajukan untuk hari ini. Untuk hari sebelumnya, buka tab Riwayat, tekan Lihat rincian pada tanggalnya, lalu tekan Ajukan klarifikasi. Klarifikasi dapat diajukan untuk hari ini dan paling lama 7 hari ke belakang, apa pun status tanggal itu.

Pilih Koreksi waktu, pilih alasan (misalnya Jam keluar belum tercatat), isi usulan jam masuk dan atau jam keluar, tulis penjelasan, lalu tekan Kirim klarifikasi. Bila jam keluar jatuh keesokan harinya, centang Keluar keesokan hari. HC yang memutuskan; bila disetujui, hasil tanggal itu dihitung ulang. Statusnya tampil di tab Pengajuan, bagian Klarifikasi: Menunggu, Disetujui, atau Ditolak. Selama masih Menunggu, Anda dapat menekan Batalkan.

Jangan mengirim Clock in atau Clock out baru untuk jam yang sudah lewat. Presensi selalu tercatat pada jam saat dikirim, bukan jam yang Anda maksud.$help$,
   $help$Saya lupa absen masuk atau pulang. Bagaimana memperbaikinya?$help$,
   $help$Saya lupa absen masuk atau pulang. Bagaimana memperbaikinya?$help$,
   $help$Klarifikasi kini dapat diajukan untuk setiap tanggal dalam 7 hari, dari tab Pengajuan atau Riwayat (ATT-006-UX3).$help$),
  ('88620efe-5c47-54d8-8043-3d4c57d82f08',
   $help$Ada tiga kemungkinan: posisi Anda di luar radius lokasi kerja, akurasi GPS kurang baik, atau lokasi kerja belum terhubung ke jadwal Anda. Presensi tetap tersimpan, hanya ditandai agar ditinjau HC.

Bila Anda memang bertugas di luar lokasi, ajukan klarifikasi untuk tanggal itu dengan alasan Di luar geofence dan jelaskan tugasnya. Untuk akurasi yang lebih baik, aktifkan layanan lokasi HP dan tekan Baca GPS lagi di tempat terbuka.$help$,
   $help$Presensi HP diperiksa terhadap lokasi kerja: lokasi yang dipilih HC pada shift Anda, atau, bila shift tidak memilihnya, lokasi unit Anda dalam struktur organisasi. Presensi ditandai perlu ditinjau bila posisi Anda di luar radius lokasi itu, bila akurasi GPS kurang baik, atau bila lokasi kerja Anda belum terhubung sama sekali. Presensi tetap tersimpan dan tampil di Riwayat dengan tanda Perlu ditinjau HC, jadi tidak perlu dikirim ulang.

Lokasi yang dipakai tampil di halaman Clock In/Out, pada Rincian jadwal dan lokasi. Bila tertulis lokasi kerja belum terhubung, itu pengaturan HC, bukan kesalahan Anda. Sampaikan kepada HC agar lokasi kerja Anda dipasang.

Bila Anda memang bertugas di luar lokasi, ajukan klarifikasi untuk tanggal itu dengan alasan Di luar geofence dan jelaskan tugasnya. Untuk tugas luar atau WFH, pakai juga menu Tugas Luar & WFH. Untuk akurasi yang lebih baik, aktifkan layanan lokasi HP, pindah ke tempat terbuka, lalu tekan Baca ulang lokasi sebelum mengirim.$help$,
   $help$Kenapa presensi HP saya ditandai di luar area atau perlu ditinjau?$help$,
   $help$Kenapa presensi HP saya ditandai di luar area atau perlu ditinjau?$help$,
   $help$Menyebut lokasi unit sebagai cadangan lokasi shift (ORG-005-3) dan tombol Baca ulang lokasi yang berlaku.$help$),
  ('5d0abedd-9ace-5d61-84ee-755ce119fa25',
   $help$Tombol baru aktif setelah server siap, GPS terbaca, dan foto sudah diambil. Periksa kotak Persiapan presensi untuk melihat mana yang belum siap.

Bila izin lokasi atau kamera ditolak, buka pengaturan situs di sebelah alamat HCIS lalu izinkan Lokasi dan Kamera. Bila kamera sedang dipakai aplikasi lain, tutup aplikasi tersebut. Bila server tertulis belum siap, berarti presensi HP sedang tidak dapat dipakai; hubungi Human Capital (HC) melalui kontak di halaman Bantuan.$help$,
   $help$Kamera: bila tertulis izin kamera ditolak, buka pengaturan situs di sebelah alamat HCIS lalu izinkan Kamera, periksa juga izin kamera untuk browser di pengaturan HP, lalu tekan Buka kamera. Bila kamera sedang dipakai aplikasi lain, tutup aplikasi itu. Bila layar tertahan di Membuka kamera, tutup jendela presensi, muat ulang halaman, lalu mulai lagi dari Clock in. Foto hanya dapat diambil langsung dari kamera; galeri tidak dapat dipakai.

Lokasi: bila tertulis izin lokasi ditolak, izinkan Lokasi pada pengaturan situs HCIS dan aktifkan layanan lokasi HP. Bila lokasi belum ditemukan atau melewati batas waktu, pindah ke tempat dengan sinyal lebih baik lalu tekan Coba baca lokasi lagi. Tombol kirim baru aktif setelah lokasi terbaca.

Kamera dan lokasi hanya bekerja di alamat HCIS yang diawali https. Bila halaman menyebut presensi HP belum siap atau penyimpanan foto belum siap, presensi HP sedang tidak dapat dipakai: gunakan mesin absensi bila tersedia, dan hubungi Human Capital (HC) melalui kontak di halaman Bantuan. Bila hari itu Anda tidak dapat presensi sama sekali, ajukan klarifikasi dari menu Kehadiran, paling lama 7 hari ke belakang.$help$,
   $help$Tombol Clock in atau Clock out tidak bisa ditekan. Kenapa?$help$,
   $help$Kamera atau lokasi gagal dibuka saat presensi. Apa yang harus saya lakukan?$help$,
   $help$Tombol Clock in tidak lagi menunggu GPS dan foto; artikel kini menjelaskan kamera dan lokasi yang gagal dibuka (ATT-006-UX2).$help$)
),
draft AS (
  UPDATE help_articles article
     SET title = changes.new_title, body = replace(changes.new_body, chr(13), ''), updated_at = now()
    FROM changes
   WHERE article.id = changes.id::uuid
     AND article.origin = 'SEED' AND article.status = 'DRAFT' AND article.version = 1
     AND article.published_at IS NULL
     AND article.title = changes.old_title
     AND replace(article.body, chr(13), '') = replace(changes.old_body, chr(13), '')
  RETURNING article.id, article.kind, article.topic, article.title, changes.change_note
),
draft_revision AS (
  UPDATE help_article_revisions revision
     SET title = changes.new_title, body = replace(changes.new_body, chr(13), '')
    FROM draft
    JOIN changes ON changes.id::uuid = draft.id
   WHERE revision.article_id = draft.id AND revision.version = 1
  RETURNING revision.article_id
),
live AS (
  UPDATE help_articles article
     SET title = changes.new_title, body = replace(changes.new_body, chr(13), ''),
         version = article.version + 1, updated_at = now()
    FROM changes
   WHERE article.id = changes.id::uuid
     AND article.origin = 'SEED' AND article.status = 'PUBLISHED'
     AND article.title = changes.old_title
     AND replace(article.body, chr(13), '') = replace(changes.old_body, chr(13), '')
     AND NOT EXISTS (SELECT 1 FROM help_article_revisions saved
                      WHERE saved.article_id = article.id AND saved.actor_account_id IS NOT NULL)
  RETURNING article.id, article.kind, article.topic, article.title, article.body, article.status,
            article.version, changes.change_note, changes.old_title
),
live_revision AS (
  INSERT INTO help_article_revisions (id, article_id, version, kind, topic, title, body, status, change_note)
  SELECT gen_random_uuid(), live.id, live.version, live.kind, live.topic, live.title, live.body, live.status,
         live.change_note
    FROM live
  RETURNING article_id
),
draft_audit AS (
  INSERT INTO help_audit_events (id, event_type, article_id, reason, metadata)
  SELECT gen_random_uuid(), 'help.article.seed_corrected', draft.id, draft.change_note,
         jsonb_build_object('kind', draft.kind, 'topic', draft.topic, 'title', draft.title,
                            'version', 1, 'origin', 'SEED', 'migration', '0188')
    FROM draft
  RETURNING id
)
INSERT INTO help_audit_events (id, event_type, article_id, reason, metadata)
SELECT gen_random_uuid(), 'help.article.edited', live.id, live.change_note,
       jsonb_build_object('kind', live.kind, 'topic', live.topic, 'title', live.title,
                          'version', live.version, 'status', live.status, 'previousTitle', live.old_title,
                          'origin', 'SEED', 'migration', '0188')
  FROM live;
