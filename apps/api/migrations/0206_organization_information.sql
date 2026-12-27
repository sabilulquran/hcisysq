-- ORG-017 Paket 3: "Informasi organisasi" — arah yayasan, arah unit, dan uraian jabatan.
-- Spesifikasi: docs/domain/organization-information.md.
--
-- Keputusan owner 26 Des 2026: "bagian input data informasinya belum dirancang dari mana. Harus
-- ada antar mukanya, jangan via code lgsg." Karena itu seluruh isi tabel ini ditulis orang lewat
-- layar HCIS. Migrasi ini sengaja **tidak memuat satu baris isi pun**: tidak ada seed visi, misi,
-- nilai, atau uraian jabatan. Yang dibuat hanya tempatnya.
--
-- Polanya mengikuti HELP-001 (migrasi 0130): DRAFT/PUBLISHED/ARCHIVED, satu baris riwayat per
-- versi, dan jejak audit yang berdiri sendiri. Yang berbeda: isinya `jsonb` karena tiga jenis
-- subjek punya bidang yang berbeda, dan bentuknya dijaga pemeriksa bidang di API
-- (`organization-information.ts`, `normalizeContent`) serta CHECK bentuk kasar di sini.
--
-- Pengikatan ke bagan memakai `stable_key` ORG-004, bukan id baris: kunci itu bertahan ketika
-- bagan diterbitkan ulang, sehingga uraian jabatan tidak lepas dari jabatannya.
--
-- Down:
--   DROP TABLE IF EXISTS organization_information_audit_events;
--   DROP TABLE IF EXISTS organization_information_revisions;
--   DROP TABLE IF EXISTS organization_information;
--   DELETE FROM role_permissions WHERE permission_key = 'organization_information.manage';
--   DELETE FROM permissions WHERE permission_key = 'organization_information.manage';
-- Membatalkan SQL saja tidak cukup: `HC_ADMIN_PERMISSIONS` di
-- `apps/api/src/modules/auth/permissions.ts` dan `HCIS_PERMISSIONS` di
-- `apps/api/src/modules/auth/role-assignment.ts` harus ikut dikembalikan pada langkah yang sama,
-- karena `auth011-postgres.integration.test.ts` membandingkan keduanya dengan database.

CREATE TABLE IF NOT EXISTS organization_information (
  id uuid PRIMARY KEY,
  -- FOUNDATION: satu baris untuk seluruh yayasan. UNIT dan POSITION: satu baris per kunci bagan.
  scope text NOT NULL CHECK (scope IN ('FOUNDATION', 'UNIT', 'POSITION')),
  -- organization_nodes.stable_key atau organization_positions.stable_key; NULL untuk FOUNDATION.
  subject_key uuid NULL,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
  -- Naskah kerja: yang dibuka dan diubah di layar pengisian. Bentuk per scope ada di
  -- docs/domain/organization-information.md §4; zod yang menjaganya.
  content jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- Naskah yang dibaca pegawai. Dipisah dari naskah kerja dengan sengaja (spec §6 D-06): menyimpan
  -- draf, termasuk draf hasil impor, tidak boleh mengubah kalimat yang sudah dibaca orang. Hanya
  -- "Terbitkan" yang menyalin naskah kerja ke sini.
  published_content jsonb NULL,
  -- Optimistic concurrency; sama dengan versi terakhir pada tabel riwayat.
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by_account_id uuid NOT NULL REFERENCES accounts(id),
  updated_by_account_id uuid NOT NULL REFERENCES accounts(id),
  published_at timestamptz NULL,
  archived_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organization_information_subject_check
    CHECK ((scope = 'FOUNDATION') = (subject_key IS NULL)),
  CONSTRAINT organization_information_content_object_check
    CHECK (jsonb_typeof(content) = 'object'),
  -- Penjaga kasar terhadap isi yang kelewat besar; batas per bidang ada di API, dan API menolak
  -- lebih dulu pada 60.000 karakter supaya jawabannya 400, bukan pelanggaran CHECK yang jadi 500.
  -- Satu jabatan terisi penuh sampai batas per bidangnya berukuran sekitar 37.000 karakter, jadi
  -- angka di bawah ini harus tetap di atasnya.
  CONSTRAINT organization_information_content_size_check
    CHECK (char_length(content::text) <= 120000),
  CONSTRAINT organization_information_published_content_check
    CHECK (published_content IS NULL OR jsonb_typeof(published_content) = 'object'),
  -- Berstatus terbit berarti ada naskah terbit, dan sebaliknya naskah terbit tidak hilang saat
  -- isinya diarsipkan — yang berubah hanya statusnya, sehingga pegawai berhenti melihatnya.
  CONSTRAINT organization_information_published_status_check
    CHECK (status <> 'PUBLISHED' OR published_content IS NOT NULL)
);

-- Satu baris per subjek. FOUNDATION punya kunci NULL, jadi keunikannya ditulis terpisah.
CREATE UNIQUE INDEX IF NOT EXISTS organization_information_subject_unique
  ON organization_information (scope, subject_key)
  WHERE subject_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS organization_information_foundation_unique
  ON organization_information ((true))
  WHERE scope = 'FOUNDATION';

CREATE INDEX IF NOT EXISTS organization_information_scope_status_idx
  ON organization_information (scope, status);

CREATE TABLE IF NOT EXISTS organization_information_revisions (
  id uuid PRIMARY KEY,
  information_id uuid NOT NULL REFERENCES organization_information(id),
  version integer NOT NULL CHECK (version >= 1),
  scope text NOT NULL,
  subject_key uuid NULL,
  status text NOT NULL,
  content jsonb NOT NULL,
  -- Benar bila versi ini yang diterbitkan, bukan sekadar draf tersimpan.
  published boolean NOT NULL DEFAULT false,
  change_note text NULL CHECK (change_note IS NULL OR char_length(change_note) <= 300),
  -- Dari mana versi ini datang: diketik di layar, atau hasil impor berkas.
  origin text NOT NULL DEFAULT 'SCREEN' CHECK (origin IN ('SCREEN', 'IMPORT')),
  actor_account_id uuid NOT NULL REFERENCES accounts(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (information_id, version)
);

CREATE TABLE IF NOT EXISTS organization_information_audit_events (
  id uuid PRIMARY KEY,
  event_type text NOT NULL,
  information_id uuid NULL,
  scope text NULL,
  subject_key uuid NULL,
  actor_account_id uuid NULL REFERENCES accounts(id),
  reason text NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS organization_information_audit_occurred_idx
  ON organization_information_audit_events (occurred_at DESC);

-- Satu kunci sempit. Membaca isi yang sudah TERBIT tidak perlu izin apa pun: itu ditempuh pegawai
-- lewat "Jabatan Saya" (ORG-017 Paket 1), yang memang tanpa izin. Kunci ini hanya untuk layar
-- pengisian. Asumsi DRAFT (spec §9): dipegang Administrator HC; kepala unit belum diberi apa pun.
INSERT INTO permissions (permission_key, description) VALUES
  ('organization_information.manage',
   'ORG-017: isi dan terbitkan arah yayasan, arah unit, dan uraian jabatan')
ON CONFLICT (permission_key) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_key)
SELECT role.id, 'organization_information.manage'
FROM roles role
WHERE role.role_key = 'human_capital_admin'
ON CONFLICT DO NOTHING;
