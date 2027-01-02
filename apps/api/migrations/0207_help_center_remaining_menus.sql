-- HELP-001: the help content follows the menus that remain (owner, 2027-01-02).
-- Spec: docs/domain/help-center.md §8.5.
--
-- 1. CAL-001 left HCIS on 2027-01-02, so the topic CALENDAR and its articles go: the articles and
--    their revisions are deleted, their audit events stay (help_audit_events has no FK on purpose)
--    and one `help.article.removed` event per article records the removal.
-- 2. The topic PROFILE ("Profil & jabatan") takes its place in the fixed list (D-01), kept in step
--    with HELP_TOPICS in modules/help/domain.ts and the web topic list.
-- 3. Three guides are added for Profil Saya, Jabatan Saya and Bagan Organisasi, as DRAFT with origin
--    SEED, revision 1 without an actor and one audit event each, as 0130.
-- 4. Six articles are corrected with the 0137 rules (an untouched draft seed is corrected in place;
--    a seed HC published without ever saving is edited with version + 1, a revision and an audit
--    event; anything HC saved or archived is left alone). Here a sentence is replaced rather than
--    the whole body, so the correction also lands on the text left by 0188 and 0201:
--    - clarification follows ATT-011 §10.2a (any scheduled working day in the last 7 days; days
--      off and dates without a schedule are closed), in the FAQ and in the Clock In/Out guide;
--    - the notifications FAQ no longer lists meeting invitations;
--    - "Data Saya" became "Profil Saya" (EMP-013) in two FAQs;
--    - the leave guide names the button that exists (Lanjutkan, then the step Periksa).
--
-- Nothing is published here. Publishing is an act on the data, recorded in the audit trail of the
-- environment where it happens (docs/domain/help-center.md §8.5, scripts/server/help-publish-initial-content.sql).
--
-- Re-running is harmless: the deletes and replacements match nothing the second time and the
-- inserts skip existing rows.
--
-- Down: restore the seven CALENDAR articles and their revision 1 from the pre-migration backup
-- (the release tool takes one before applying), or leave them out: no screen reads them. To remove
-- the rest: DELETE FROM help_audit_events, help_article_revisions and help_articles for the three
-- new ids, move any other PROFILE article to GENERAL, then restore the 0150 topic CHECK. A corrected
-- sentence is put back by HC on the admin screen. An older build keeps working without the down
-- step: it lists a PROFILE article under the raw topic code and never reads CALENDAR rows.

-- As 0201: status and text are read before they are written, so HC's writes wait for this short
-- migration instead of landing in between; reading is not blocked.
LOCK TABLE help_articles IN EXCLUSIVE MODE;

INSERT INTO help_audit_events (id, event_type, article_id, reason, metadata)
SELECT gen_random_uuid(), 'help.article.removed', article.id,
       'CAL-001 (Kalender & Rapat) dikeluarkan dari HCIS pada 2027-01-02; artikelnya ikut dihapus.',
       jsonb_build_object('kind', article.kind, 'topic', article.topic, 'title', article.title,
                          'version', article.version, 'status', article.status, 'origin', article.origin,
                          'migration', '0207')
FROM help_articles article
WHERE article.topic = 'CALENDAR';

DELETE FROM help_article_revisions
 WHERE article_id IN (SELECT id FROM help_articles WHERE topic = 'CALENDAR');
DELETE FROM help_articles WHERE topic = 'CALENDAR';

ALTER TABLE help_articles DROP CONSTRAINT IF EXISTS help_articles_topic_check;
ALTER TABLE help_articles ADD CONSTRAINT help_articles_topic_check CHECK (topic IN (
  'GENERAL', 'PROFILE', 'ATTENDANCE', 'OVERTIME', 'LEAVE', 'PAYSLIP', 'TRIPS',
  'TRAINING', 'LOANS', 'REIMBURSEMENT', 'ASSETS', 'DOCUMENTS', 'PERFORMANCE', 'APPROVALS'
));

INSERT INTO help_articles (id, kind, topic, title, body, status, sort_order, version, origin)
SELECT seed.id::uuid, 'GUIDE', 'PROFILE', seed.title, seed.body, 'DRAFT', seed.sort_order, 1, 'SEED'
FROM (VALUES
  ('5ead2c98-b0ca-49f6-82a8-643a8b7c5b7c', $help$Panduan singkat: Profil Saya$help$,
   $help$Menu Profil Saya menampilkan data kepegawaian Anda yang tersimpan di HCIS. Halaman ini untuk membaca dan memeriksa; yang dapat Anda usulkan sendiri hanya alamat dan kontak.

1. Buka menu Profil Saya.
2. Baca bagiannya satu per satu: Informasi utama, Informasi sensitif, Kontak, Kepegawaian, Pendidikan, serta Keahlian & sertifikat. Di bawahnya ada dokumen pribadi serta perjanjian kerja dan SK Anda.
3. Pada Informasi sensitif, nomor identitas ditampilkan sebagian saja. Bagian ini hanya dapat dilihat oleh Anda dan petugas HC yang berwenang.
4. Bila alamat atau kontak berubah, tekan Ajukan perubahan alamat atau Ajukan perubahan kontak, isi data baru, lalu tekan Kirim usulan.
5. Pantau usulan Anda di daftar Usulan perubahan data saya: Menunggu keputusan, Diterima, Ditolak (beserta alasannya), atau Dibatalkan. Selama masih menunggu, Anda dapat menekan Batalkan usulan.

Usulan Anda diputuskan oleh HC. Data baru berlaku setelah usulan diterima, bukan saat dikirim. Bila tombol Ajukan perubahan tidak tampil, usulan belum dapat dikirim dari akun Anda; hubungi HC.

Data lain, seperti nama, jabatan, unit, keluarga, pendidikan, dan keahlian, dicatat oleh HC. Bila ada yang keliru, hubungi Human Capital (HC) melalui kontak di halaman Bantuan dan sebutkan data mana yang perlu diperbaiki beserta bukti pendukungnya.$help$,
   10),
  ('bb255577-8ba6-4309-bb49-86da7a346970', $help$Panduan singkat: Jabatan Saya$help$,
   $help$Menu Jabatan Saya menunjukkan kedudukan Anda di struktur organisasi yayasan: unit Anda, jabatan Anda, siapa atasan Anda, dan siapa yang menyetujui pengajuan Anda. Isinya dibaca dari bagan organisasi yang berlaku hari ini. Halaman ini hanya untuk melihat.

1. Buka menu Jabatan Saya.
2. Pada Posisi saya di struktur, lihat jalur dari pimpinan tertinggi sampai Anda. Posisi Anda bertanda Anda, dan atasan langsung Anda diberi tanda tersendiri.
3. Pada Hubungan kerja, lihat Atasan langsung, Langsung di bawah saya, dan Rekan setingkat. Yang tampil hanya nama dan nama jabatan.
4. Pada Ukuran penilaian, lihat hal-hal yang dinilai pada penilaian kinerja untuk jabatan Anda beserta bobotnya.
5. Pada Pengajuan saya disetujui siapa, lihat urutan penyetuju untuk pengajuan cuti tahunan Anda. Pengajuan lain menampilkan penyetujunya sendiri sebelum dikirim.
6. Tekan Seluruh bagan untuk membuka Bagan Organisasi.

Bagian Arah yayasan, arah unit, dan Uraian jabatan baru tampil setelah HC mengisi dan menerbitkannya. Bagian yang datanya belum ada memang tidak ditampilkan.

Bila Anda belum punya jabatan di bagan, halaman tetap menampilkan unit dan atasan Anda. Bila Anda belum tercatat di bagan sama sekali, halaman menyebutkannya dan meminta Anda menghubungi HC. Bila unit, jabatan, atau atasan yang tampil keliru, hubungi Human Capital (HC) melalui kontak di halaman Bantuan. Struktur organisasi hanya diubah oleh HC.$help$,
   20),
  ('3f8436b9-6fd1-4a6d-a7bb-6ea05e4eb339', $help$Panduan singkat: Bagan Organisasi$help$,
   $help$Bagan Organisasi menampilkan seluruh unit dan jabatan yayasan yang berlaku hari ini. Semua pegawai dapat melihatnya. Halaman ini hanya untuk melihat.

1. Buka Semua Layanan, bagian Layanan Pegawai, lalu pilih Bagan Organisasi. Anda juga dapat membukanya dari Jabatan Saya dengan menekan Seluruh bagan.
2. Tekan Temukan saya untuk langsung menuju unit Anda.
3. Tekan Jalur saya saja untuk hanya melihat unit Anda dan unit-unit di atasnya. Tekan Seluruh bagan untuk kembali.
4. Ketik di kotak Cari unit, jabatan, atau nama pejabat untuk mencari.
5. Tekan Unduh gambar bila Anda perlu menyimpan bagan.

Arti tanda di bagan: kotak bergaris utuh adalah jabatan yang terisi, kotak bergaris putus-putus adalah jabatan yang kosong, dan Plt berarti pelaksana tugas. Anggota adalah pegawai yang ditempatkan di unit itu.

Bagan hanya memuat nama dan nama jabatan, tidak memuat nomor pegawai atau kontak. Bila tertulis Bagan organisasi belum diterbitkan, HC belum menerbitkan strukturnya. Bila ada yang keliru, hubungi Human Capital (HC) melalui kontak di halaman Bantuan.$help$,
   30)
) AS seed(id, title, body, sort_order)
ON CONFLICT (id) DO NOTHING;

INSERT INTO help_article_revisions (id, article_id, version, kind, topic, title, body, status)
SELECT gen_random_uuid(), article.id, 1, article.kind, article.topic, article.title, article.body, article.status
FROM help_articles article
WHERE article.id IN ('5ead2c98-b0ca-49f6-82a8-643a8b7c5b7c', 'bb255577-8ba6-4309-bb49-86da7a346970',
                     '3f8436b9-6fd1-4a6d-a7bb-6ea05e4eb339')
  AND NOT EXISTS (SELECT 1 FROM help_article_revisions r WHERE r.article_id = article.id AND r.version = 1);

INSERT INTO help_audit_events (id, event_type, article_id, metadata)
SELECT gen_random_uuid(), 'help.article.created', article.id,
       jsonb_build_object('kind', article.kind, 'topic', article.topic, 'title', article.title,
                          'version', 1, 'origin', 'SEED', 'migration', '0207')
FROM help_articles article
WHERE article.id IN ('5ead2c98-b0ca-49f6-82a8-643a8b7c5b7c', 'bb255577-8ba6-4309-bb49-86da7a346970',
                     '3f8436b9-6fd1-4a6d-a7bb-6ea05e4eb339')
  AND NOT EXISTS (
    SELECT 1 FROM help_audit_events e WHERE e.article_id = article.id AND e.event_type = 'help.article.created'
  );

WITH changes(id, old_text, new_text, change_note) AS (VALUES
  ('4c7fa90b-0f67-56c3-ae00-a03fef434ecf',
   $help$Klarifikasi dapat diajukan untuk hari ini dan paling lama 7 hari ke belakang, apa pun status tanggal itu.$help$,
   $help$Klarifikasi dapat diajukan untuk hari kerja Anda yang berjadwal, dari hari ini sampai 7 hari ke belakang, apa pun status tanggal itu, termasuk hari yang tertulis Hadir. Hari libur dan tanggal yang tidak ada jadwal kerjanya tidak dapat diklarifikasi, jadi tombolnya tidak muncul di sana.$help$,
   $help$Klarifikasi hanya untuk hari kerja berjadwal dalam 7 hari terakhir; hari libur dan tanggal tanpa jadwal ditutup (ATT-011 §10.2a, keputusan owner 2027-01-02).$help$),
  ('a8dbc441-2de2-50f5-b214-251ebdf67dfb',
   $help$Klarifikasi dapat diajukan untuk hari ini dan paling lama 7 hari ke belakang.$help$,
   $help$Klarifikasi dapat diajukan untuk hari kerja Anda yang berjadwal, dari hari ini sampai 7 hari ke belakang. Hari libur dan tanggal yang tidak ada jadwal kerjanya tidak dapat diklarifikasi.$help$,
   $help$Klarifikasi hanya untuk hari kerja berjadwal dalam 7 hari terakhir; hari libur dan tanggal tanpa jadwal ditutup (ATT-011 §10.2a, keputusan owner 2027-01-02).$help$),
  ('039578d1-10b3-5d5e-8414-2ab0ffd0ed1f',
   $help$penilaian kinerja, undangan rapat, dan slip gaji yang baru terbit$help$,
   $help$penilaian kinerja, dan slip gaji yang baru terbit$help$,
   $help$Undangan rapat tidak lagi ada: CAL-001 dikeluarkan dari HCIS pada 2027-01-02.$help$),
  ('ebd5d44b-ea4f-5daa-ac89-155c523e27bd',
   $help$Buka menu Data Saya, lalu tekan$help$,
   $help$Buka menu Profil Saya, lalu tekan$help$,
   $help$Menu Data Saya sudah bernama Profil Saya (EMP-013).$help$),
  ('6ca42c90-6ba7-55e3-936b-6d7943cc4ba7',
   $help$lewat Data Saya hanya alamat dan kontak$help$,
   $help$lewat Profil Saya hanya alamat dan kontak$help$,
   $help$Menu Data Saya sudah bernama Profil Saya (EMP-013).$help$),
  ('54750e5f-aacd-5103-acc2-5986ba954135',
   $help$Tekan Lanjutkan atau Periksa pengajuan, lalu baca ringkasannya$help$,
   $help$Tekan Lanjutkan, lalu baca ringkasan pada langkah Periksa$help$,
   $help$Tombol Periksa pengajuan tidak ada; tombolnya Lanjutkan dan langkahnya bernama Periksa.$help$)
),
draft AS (
  UPDATE help_articles article
     SET body = replace(replace(article.body, chr(13), ''), changes.old_text, changes.new_text), updated_at = now()
    FROM changes
   WHERE article.id = changes.id::uuid
     AND article.origin = 'SEED' AND article.status = 'DRAFT' AND article.version = 1
     AND article.published_at IS NULL
     AND position(changes.old_text in replace(article.body, chr(13), '')) > 0
  RETURNING article.id, article.kind, article.topic, article.title, article.body, changes.change_note
),
draft_revision AS (
  UPDATE help_article_revisions revision
     SET body = draft.body
    FROM draft
   WHERE revision.article_id = draft.id AND revision.version = 1
  RETURNING revision.article_id
),
live AS (
  UPDATE help_articles article
     SET body = replace(replace(article.body, chr(13), ''), changes.old_text, changes.new_text),
         version = article.version + 1, updated_at = now()
    FROM changes
   WHERE article.id = changes.id::uuid
     AND article.origin = 'SEED' AND article.status = 'PUBLISHED'
     AND position(changes.old_text in replace(article.body, chr(13), '')) > 0
     AND NOT EXISTS (SELECT 1 FROM help_article_revisions saved
                      WHERE saved.article_id = article.id AND saved.actor_account_id IS NOT NULL)
  RETURNING article.id, article.kind, article.topic, article.title, article.body, article.status,
            article.version, changes.change_note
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
                            'version', 1, 'origin', 'SEED', 'migration', '0207')
    FROM draft
  RETURNING id
)
INSERT INTO help_audit_events (id, event_type, article_id, reason, metadata)
SELECT gen_random_uuid(), 'help.article.edited', live.id, live.change_note,
       jsonb_build_object('kind', live.kind, 'topic', live.topic, 'title', live.title,
                          'version', live.version, 'status', live.status,
                          'origin', 'SEED', 'migration', '0207')
  FROM live;
