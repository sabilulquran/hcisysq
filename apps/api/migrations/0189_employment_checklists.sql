-- EMP-014 (CHECKLIST-001): templated checklists for onboarding, exit clearance and handover.
-- Spec: docs/domain/onboarding-exit-checklist.md. Data shape: SQ Hub ADR-0016 D2 (the same shape
-- as Kerja SQ paket tugas; the assignment rules file is byte-identical in both repositories).
--
-- What this migration does:
--   * creates seven new tables (library, templates, template tasks, runs, run tasks, an
--     append-only event log, the reminder/WhatsApp queue) and a one-row runner state;
--   * seeds four DRAFT templates (EMP-014 §6, assumption A-02);
--   * changes no existing table, no permission and no role: the screens reuse employment.read
--     and employment.manage (EMP-005), so nothing in auth is touched.
--
-- Nothing starts by itself: a checklist is created only by the API runner (MEETING_RUNNER_ENABLED=1)
-- from an employment action recorded after this migration, and only while the employment rollout
-- mode is AUTHORITATIVE. Production runs OFF, so these tables stay empty until HC turns it on.
--
-- Recovery: the tables are new and nothing else reads them. Roll the API back first, then
--   DROP TABLE checklist_reminders, checklist_task_events, checklist_run_tasks, checklist_runs,
--              checklist_template_tasks, checklist_templates, checklist_library_tasks,
--              checklist_runner_state;
--   DROP FUNCTION reject_checklist_task_event_mutation();
--   DELETE FROM schema_migrations WHERE name = '0189_employment_checklists.sql';

CREATE TABLE IF NOT EXISTS checklist_library_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9_]{2,59}$'),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 4000),
  estimated_minutes integer NULL CHECK (estimated_minutes BETWEEN 1 AND 10080),
  -- An HCIS path or an https link (a link only, no attachment: EMP-014 §9). No "//host", no "/\host"
  -- (browsers read both as another site), no whitespace or control characters.
  link_url text NULL CHECK (link_url IS NULL OR (length(link_url) <= 500 AND link_url ~ '^(/([^/\\]|$)|https://[^/\\])' AND link_url !~ '[\\[:cntrl:][:space:]]')),
  -- A task HCIS can close by itself. ASET_SQ_CLEARANCE: Aset SQ reports nothing outstanding (ASSET-001).
  automation text NULL CHECK (automation IN ('ASET_SQ_CLEARANCE')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS checklist_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z][A-Z0-9_]{2,59}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  purpose text NOT NULL CHECK (purpose IN ('ONBOARDING', 'EXIT', 'HANDOVER')),
  trigger_action_types text[] NOT NULL CHECK (
    cardinality(trigger_action_types) > 0
    AND trigger_action_types <@ ARRAY['HIRE', 'TERMINATION', 'TRANSFER', 'PROMOTION', 'DEMOTION']::text[]
  ),
  -- NULL: every staff type. A HIRE without a staff type counts as KEPENDIDIKAN (A-07).
  staff_type text NULL CHECK (staff_type IN ('PENDIDIK', 'KEPENDIDIKAN')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS checklist_template_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES checklist_templates(id) ON DELETE RESTRICT,
  sequence integer NOT NULL CHECK (sequence BETWEEN 1 AND 100),
  library_task_id uuid NOT NULL REFERENCES checklist_library_tasks(id) ON DELETE RESTRICT,
  -- ADR-0016 D3. NULL: the checklist owner's own task (the HC officer who recorded the action).
  assignment_kind text NULL CHECK (assignment_kind IN ('PERSON', 'POSITION', 'UNIT', 'SUBJECT_MANAGER', 'SUBJECT')),
  assignment_ref text NULL,
  -- Days from the anchor date (ADR-0016 D4); NULL = no due date.
  offset_days integer NULL CHECK (offset_days BETWEEN -365 AND 365),
  UNIQUE (template_id, sequence),
  CONSTRAINT checklist_template_tasks_assignment_check CHECK (
    (assignment_kind IS NULL AND assignment_ref IS NULL)
    OR (assignment_kind = 'PERSON' AND assignment_ref ~ '^hcis:employee:[0-9a-f-]{36}$')
    OR (assignment_kind = 'POSITION' AND assignment_ref ~ '^hcis:org-position:[0-9a-f-]{36}$')
    OR (assignment_kind = 'UNIT' AND assignment_ref ~ '^hcis:org-node:[0-9a-f-]{36}$')
    OR (assignment_kind IN ('SUBJECT_MANAGER', 'SUBJECT') AND assignment_ref IS NULL)
  )
);

-- One checklist per employment action and template: the runner's idempotency key.
CREATE TABLE IF NOT EXISTS checklist_runs (
  id uuid PRIMARY KEY,
  template_id uuid NOT NULL REFERENCES checklist_templates(id) ON DELETE RESTRICT,
  employment_action_id uuid NOT NULL REFERENCES employment_actions(id) ON DELETE RESTRICT,
  subject_employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  anchor_date date NOT NULL,
  owner_account_id uuid NULL REFERENCES accounts(id) ON DELETE SET NULL,
  owner_employee_id uuid NULL REFERENCES employees(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'COMPLETED', 'CANCELLED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz NULL,
  cancelled_at timestamptz NULL,
  UNIQUE (employment_action_id, template_id),
  CHECK ((status = 'COMPLETED') = (completed_at IS NOT NULL)),
  CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS checklist_runs_status_idx ON checklist_runs (status, created_at DESC);
CREATE INDEX IF NOT EXISTS checklist_runs_subject_idx ON checklist_runs (subject_employee_id);

-- The live copy: title, link and rule are copied, so a later template change never rewrites it.
CREATE TABLE IF NOT EXISTS checklist_run_tasks (
  id uuid PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES checklist_runs(id) ON DELETE RESTRICT,
  sequence integer NOT NULL CHECK (sequence BETWEEN 1 AND 100),
  template_task_id uuid NULL REFERENCES checklist_template_tasks(id) ON DELETE SET NULL,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '',
  estimated_minutes integer NULL,
  link_url text NULL CHECK (link_url IS NULL OR (length(link_url) <= 500 AND link_url ~ '^(/([^/\\]|$)|https://[^/\\])' AND link_url !~ '[\\[:cntrl:][:space:]]')),
  automation text NULL CHECK (automation IN ('ASET_SQ_CLEARANCE')),
  assignment_kind text NULL CHECK (assignment_kind IN ('PERSON', 'POSITION', 'UNIT', 'SUBJECT_MANAGER', 'SUBJECT')),
  assignment_ref text NULL,
  -- NULL only when the checklist has no owner employee either: it then sits on the HC worklist.
  assignee_employee_id uuid NULL REFERENCES employees(id) ON DELETE SET NULL,
  fallback_reason text NULL CHECK (fallback_reason IN (
    'PERSON_INACTIVE', 'POSITION_VACANT', 'UNIT_WITHOUT_LEADER', 'NO_MANAGER', 'NO_SUBJECT', 'NOT_ELIGIBLE', 'RULE_INVALID'
  )),
  due_on date NULL,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'DONE', 'SKIPPED', 'CANCELLED')),
  completed_at timestamptz NULL,
  completed_by_account_id uuid NULL REFERENCES accounts(id) ON DELETE SET NULL,
  completed_by_system text NULL CHECK (completed_by_system IN ('ASET_SQ_CLEARANCE')),
  note text NULL CHECK (note IS NULL OR length(note) <= 1000),
  automation_checked_at timestamptz NULL,
  -- MANUAL: HC reopened a task the automation had closed; the automation leaves it alone from then on.
  automation_state text NULL CHECK (automation_state IN ('OUTSTANDING', 'UNAVAILABLE', 'MANUAL')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, sequence),
  CHECK ((status IN ('DONE', 'SKIPPED')) = (completed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS checklist_run_tasks_assignee_idx ON checklist_run_tasks (assignee_employee_id, status);
CREATE INDEX IF NOT EXISTS checklist_run_tasks_due_idx ON checklist_run_tasks (due_on) WHERE status = 'OPEN';

-- Append-only history of every checklist (who started, assigned, closed or reopened what).
CREATE TABLE IF NOT EXISTS checklist_task_events (
  id uuid PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES checklist_runs(id) ON DELETE RESTRICT,
  run_task_id uuid NULL REFERENCES checklist_run_tasks(id) ON DELETE RESTRICT,
  event_type text NOT NULL CHECK (event_type IN (
    'RUN_STARTED', 'RUN_COMPLETED', 'RUN_REOPENED', 'RUN_CANCELLED',
    'TASK_DONE', 'TASK_SKIPPED', 'TASK_REOPENED', 'TASK_REASSIGNED'
  )),
  -- No ON DELETE action: the history cannot be rewritten, so an account in it cannot be deleted.
  actor_account_id uuid NULL REFERENCES accounts(id),
  actor_system text NULL CHECK (actor_system IN ('CHECKLIST_RUNNER', 'ASET_SQ_CLEARANCE')),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  CHECK (actor_account_id IS NULL OR actor_system IS NULL)
);
CREATE INDEX IF NOT EXISTS checklist_task_events_run_idx ON checklist_task_events (run_id, occurred_at);

CREATE OR REPLACE FUNCTION reject_checklist_task_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'checklist task events are append-only';
END;
$$;

DROP TRIGGER IF EXISTS checklist_task_events_immutable ON checklist_task_events;
CREATE TRIGGER checklist_task_events_immutable
  BEFORE UPDATE OR DELETE ON checklist_task_events
  FOR EACH ROW EXECUTE FUNCTION reject_checklist_task_event_mutation();
-- TRUNCATE skips row-level triggers, so it is refused separately (as employment history, 0056).
DROP TRIGGER IF EXISTS checklist_task_events_no_truncate ON checklist_task_events;
CREATE TRIGGER checklist_task_events_no_truncate
  BEFORE TRUNCATE ON checklist_task_events
  FOR EACH STATEMENT EXECUTE FUNCTION reject_checklist_task_event_mutation();

-- A-06: one row per reminder; it is also the marker that the reminder was made. WhatsApp goes
-- through Kirim SQ like CAL-001 (claim with a lease, call outside the transaction, same key on retry).
CREATE TABLE IF NOT EXISTS checklist_reminders (
  id uuid PRIMARY KEY,
  run_task_id uuid NOT NULL REFERENCES checklist_run_tasks(id) ON DELETE RESTRICT,
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  event text NOT NULL CHECK (event IN ('DUE_TODAY', 'OVERDUE', 'OWNER_OVERDUE')),
  -- DUE_TODAY: the date; OVERDUE: the overdue week (w0, w1, …); OWNER_OVERDUE: once.
  period_key text NOT NULL CHECK (length(period_key) BETWEEN 1 AND 20),
  idempotency_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'HANDED_OVER', 'DRY_RUN', 'SKIPPED', 'FAILED')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  kirim_message_id text NULL,
  error_code text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_task_id, employee_id, event, period_key)
);
CREATE INDEX IF NOT EXISTS checklist_reminders_due_idx ON checklist_reminders (next_attempt_at) WHERE status = 'QUEUED';

-- Only actions recorded after this migration start a checklist: no backfill of history.
CREATE TABLE IF NOT EXISTS checklist_runner_state (
  id smallint PRIMARY KEY CHECK (id = 1),
  actions_since timestamptz NOT NULL
);
INSERT INTO checklist_runner_state (id, actions_since) VALUES (1, now()) ON CONFLICT (id) DO NOTHING;

-- ── DRAFT templates (EMP-014 §6, A-02) ─────────────────────────────────────────────
-- Not decided by the owner. Chosen for a foundation running schools: what HC, the new person's
-- superior and the person themself usually do. Assignment uses roles only (no seat of
-- production is named here), so the templates hold in any structure.

INSERT INTO checklist_library_tasks (code, title, description, estimated_minutes, link_url, automation) VALUES
  ('berkas_kepegawaian', 'Lengkapi berkas kepegawaian',
   'Kumpulkan dan periksa salinan KTP, KK, ijazah terakhir, NPWP, buku rekening, dan pas foto, lalu unggah ke Dokumen Pegawai.', 60, '/admin/employees', NULL),
  ('sk_penempatan', 'Terbitkan SK pengangkatan dan penempatan',
   'Siapkan SK sesuai kategori pegawai dan unit penempatan, lalu serahkan salinannya kepada pegawai.', 45, NULL, NULL),
  ('undangan_akun', 'Kirim undangan Akun SQ untuk HCIS',
   'Pastikan nomor WhatsApp dan email pegawai benar, lalu kirim undangan aktivasi Akun SQ.', 15, '/admin/employees', NULL),
  ('pin_presensi', 'Daftarkan PIN mesin presensi',
   'Petakan PIN pegawai di mesin presensi unit agar kehadiran hari pertama tercatat.', 15, '/admin/attendance', NULL),
  ('sambut_hari_pertama', 'Sambut di hari pertama dan perkenalkan ke tim',
   'Perkenalkan pegawai kepada rekan unit, tunjukkan ruang kerja, dan jelaskan jam kerja serta tata tertib harian.', 60, NULL, NULL),
  ('perangkat_kerja', 'Serahkan perangkat dan kunci kerja',
   'Serahkan perangkat, kunci, dan perlengkapan yang dibutuhkan, lalu catat serah terimanya di Aset SQ bila barang itu aset yayasan.', 30, NULL, NULL),
  ('orientasi_yayasan', 'Ikuti orientasi yayasan',
   'Pelajari visi, misi, adab, dan tata tertib Yayasan Sabilul Qur''an bersama petugas HC.', 120, NULL, NULL),
  ('peraturan_kepegawaian', 'Baca peraturan kepegawaian dan kode etik',
   'Baca peraturan kepegawaian dan kode etik, lalu tanda tangani pernyataan telah membaca.', 60, NULL, NULL),
  ('jadwal_mengajar', 'Tetapkan jadwal mengajar, kelas, dan mata pelajaran',
   'Tetapkan beban mengajar, kelas, dan mata pelajaran, lalu umumkan kepada wali kelas terkait.', 45, NULL, NULL),
  ('perangkat_pembelajaran', 'Serahkan kurikulum dan perangkat pembelajaran',
   'Serahkan kurikulum, program semester, silabus, dan contoh perangkat ajar unit.', 45, NULL, NULL),
  ('tahsin_awal', 'Tes bacaan Al-Qur''an (tahsin) awal',
   'Uji bacaan Al-Qur''an guru baru untuk menentukan pembinaan tahsin yang diperlukan.', 30, NULL, NULL),
  ('observasi_kelas', 'Observasi kelas pertama dan beri umpan balik',
   'Amati satu pertemuan mengajar, lalu beri umpan balik tertulis kepada guru baru.', 90, NULL, NULL),
  ('uraian_tugas', 'Jelaskan uraian tugas dan target tiga bulan pertama',
   'Bahas uraian tugas, alur kerja unit, dan target yang diharapkan selama tiga bulan pertama.', 60, NULL, NULL),
  ('evaluasi_orientasi', 'Evaluasi akhir masa orientasi',
   'Tinjau kemajuan pegawai selama 30 hari pertama dan catat tindak lanjutnya.', 45, NULL, NULL),
  ('serahkan_pekerjaan', 'Serah terimakan pekerjaan dan berkas yang sedang berjalan',
   'Tulis daftar pekerjaan berjalan, berkas, kata sandi bersama yang harus diganti, dan kontak penting, lalu serahkan kepada atasan atau pengganti.', 120, NULL, NULL),
  ('terima_serah_terima', 'Terima serah terima dan tunjuk pengganti sementara',
   'Periksa daftar serah terima, pastikan tidak ada pekerjaan yang menggantung, dan tunjuk pengganti sementara bila perlu.', 60, NULL, NULL),
  ('wawancara_keluar', 'Lakukan wawancara keluar',
   'Tanyakan alasan keluar dan masukan untuk yayasan, lalu catat ringkasannya.', 30, NULL, NULL),
  ('kembalikan_aset', 'Kembalikan aset yayasan',
   'Seluruh aset yang tercatat atas nama pegawai di Aset SQ harus kembali. HCIS menutup tugas ini sendiri begitu Aset SQ tidak mencatat aset yang belum kembali.', 30, 'https://aset.sabilulquran.or.id', 'ASET_SQ_CLEARANCE'),
  ('kembalikan_kunci', 'Kembalikan kunci, kartu pegawai, dan seragam',
   'Kembalikan kunci ruang, kartu pegawai, dan perlengkapan lain yang tidak tercatat di Aset SQ.', 15, NULL, NULL),
  ('akhiri_akun_sq', 'Akhiri Akun SQ dan akses aplikasi lain',
   'HCIS menonaktifkan akun HCIS saat pemberhentian berlaku. Akun SQ dan akses aplikasi lain diakhiri lewat offboarding di Admin SQ.', 15, 'https://hub.sabilulquran.or.id/admin', NULL),
  ('cabut_pin_presensi', 'Cabut PIN mesin presensi',
   'Akhiri pemetaan PIN pegawai di mesin presensi unit sejak hari setelah hari terakhir bekerja.', 10, '/admin/attendance', NULL),
  ('surat_keterangan_kerja', 'Terbitkan surat keterangan kerja',
   'Terbitkan surat keterangan kerja (paklaring) bila pegawai memintanya atau aturan yayasan mewajibkannya.', 30, NULL, NULL),
  ('perbarui_struktur', 'Perbarui penempatan di struktur organisasi',
   'Pastikan jabatan baru, atasan langsung, dan unit sudah tercatat di struktur organisasi HCIS.', 20, '/admin/organization', NULL),
  ('sesuaikan_akses', 'Sesuaikan akses aplikasi dan ruang kerja',
   'Sesuaikan akses aplikasi di Admin SQ dan keanggotaan ruang Kerja SQ dengan jabatan baru, dan cabut yang tidak lagi diperlukan.', 20, 'https://hub.sabilulquran.or.id/admin', NULL),
  ('orientasi_jabatan_baru', 'Orientasi tugas di jabatan baru',
   'Jelaskan uraian tugas jabatan baru, wewenangnya, dan pekerjaan yang diteruskan dari pemegang sebelumnya.', 60, NULL, NULL)
ON CONFLICT (code) DO NOTHING;

INSERT INTO checklist_templates (code, name, purpose, trigger_action_types, staff_type) VALUES
  ('ONBOARDING_PENDIDIK', 'Pegawai baru — guru', 'ONBOARDING', ARRAY['HIRE'], 'PENDIDIK'),
  ('ONBOARDING_KEPENDIDIKAN', 'Pegawai baru — staf', 'ONBOARDING', ARRAY['HIRE'], 'KEPENDIDIKAN'),
  ('EXIT_CLEARANCE', 'Pegawai keluar', 'EXIT', ARRAY['TERMINATION'], NULL),
  ('HANDOVER', 'Serah terima jabatan', 'HANDOVER', ARRAY['TRANSFER', 'PROMOTION', 'DEMOTION'], NULL)
ON CONFLICT (code) DO NOTHING;

INSERT INTO checklist_template_tasks (template_id, sequence, library_task_id, assignment_kind, offset_days)
SELECT template.id, item.sequence, library.id, item.kind, item.offset_days
  FROM (VALUES
    ('ONBOARDING_PENDIDIK', 1, 'berkas_kepegawaian', NULL, -3),
    ('ONBOARDING_PENDIDIK', 2, 'undangan_akun', NULL, -1),
    ('ONBOARDING_PENDIDIK', 3, 'jadwal_mengajar', 'SUBJECT_MANAGER', -1),
    ('ONBOARDING_PENDIDIK', 4, 'sk_penempatan', NULL, 0),
    ('ONBOARDING_PENDIDIK', 5, 'pin_presensi', NULL, 0),
    ('ONBOARDING_PENDIDIK', 6, 'sambut_hari_pertama', 'SUBJECT_MANAGER', 0),
    ('ONBOARDING_PENDIDIK', 7, 'perangkat_kerja', 'SUBJECT_MANAGER', 0),
    ('ONBOARDING_PENDIDIK', 8, 'perangkat_pembelajaran', 'SUBJECT_MANAGER', 1),
    ('ONBOARDING_PENDIDIK', 9, 'orientasi_yayasan', 'SUBJECT', 3),
    ('ONBOARDING_PENDIDIK', 10, 'peraturan_kepegawaian', 'SUBJECT', 7),
    ('ONBOARDING_PENDIDIK', 11, 'tahsin_awal', 'SUBJECT_MANAGER', 14),
    ('ONBOARDING_PENDIDIK', 12, 'observasi_kelas', 'SUBJECT_MANAGER', 14),
    ('ONBOARDING_PENDIDIK', 13, 'evaluasi_orientasi', 'SUBJECT_MANAGER', 30),
    ('ONBOARDING_KEPENDIDIKAN', 1, 'berkas_kepegawaian', NULL, -3),
    ('ONBOARDING_KEPENDIDIKAN', 2, 'undangan_akun', NULL, -1),
    ('ONBOARDING_KEPENDIDIKAN', 3, 'sk_penempatan', NULL, 0),
    ('ONBOARDING_KEPENDIDIKAN', 4, 'pin_presensi', NULL, 0),
    ('ONBOARDING_KEPENDIDIKAN', 5, 'sambut_hari_pertama', 'SUBJECT_MANAGER', 0),
    ('ONBOARDING_KEPENDIDIKAN', 6, 'perangkat_kerja', 'SUBJECT_MANAGER', 0),
    ('ONBOARDING_KEPENDIDIKAN', 7, 'uraian_tugas', 'SUBJECT_MANAGER', 1),
    ('ONBOARDING_KEPENDIDIKAN', 8, 'orientasi_yayasan', 'SUBJECT', 3),
    ('ONBOARDING_KEPENDIDIKAN', 9, 'peraturan_kepegawaian', 'SUBJECT', 7),
    ('ONBOARDING_KEPENDIDIKAN', 10, 'evaluasi_orientasi', 'SUBJECT_MANAGER', 30),
    ('EXIT_CLEARANCE', 1, 'serahkan_pekerjaan', 'SUBJECT', -7),
    ('EXIT_CLEARANCE', 2, 'terima_serah_terima', 'SUBJECT_MANAGER', -3),
    ('EXIT_CLEARANCE', 3, 'wawancara_keluar', NULL, -2),
    ('EXIT_CLEARANCE', 4, 'kembalikan_aset', NULL, 0),
    ('EXIT_CLEARANCE', 5, 'kembalikan_kunci', 'SUBJECT', 0),
    ('EXIT_CLEARANCE', 6, 'akhiri_akun_sq', NULL, 0),
    ('EXIT_CLEARANCE', 7, 'cabut_pin_presensi', NULL, 1),
    ('EXIT_CLEARANCE', 8, 'surat_keterangan_kerja', NULL, 7),
    ('HANDOVER', 1, 'serahkan_pekerjaan', 'SUBJECT', -3),
    ('HANDOVER', 2, 'terima_serah_terima', 'SUBJECT_MANAGER', 0),
    ('HANDOVER', 3, 'perbarui_struktur', NULL, 0),
    ('HANDOVER', 4, 'sesuaikan_akses', NULL, 1),
    ('HANDOVER', 5, 'orientasi_jabatan_baru', 'SUBJECT_MANAGER', 7)
  ) AS item(template_code, sequence, library_code, kind, offset_days)
  JOIN checklist_templates template ON template.code = item.template_code
  JOIN checklist_library_tasks library ON library.code = item.library_code
ON CONFLICT (template_id, sequence) DO NOTHING;
