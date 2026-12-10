-- ORG-016: garis atasan akademik di samping garis administratif.
--
-- Atasan akademik dicatat seperti setiap kewenangan lain di bagan ORG-004: satu ikatan
-- `organization_authority_bindings` berjenis `ACADEMIC_SUPERVISOR`, dari sebuah unit (NODE,
-- berlaku untuk anggota unit itu dan unit di bawahnya) atau sebuah jabatan (POSITION), ke jabatan
-- yang memegang peran akademik. Ikatan itu tinggal di dalam change set, berlaku menurut
-- `effective_from`/`effective_to`, ikut validasi, publikasi, jurnal, dan penjaga tumpang-tindih
-- yang sudah ada (`enforce_organization_effective_overlap` membedakan per `binding_type`).
--
-- Migration ini hanya memperluas daftar jenis ikatan. Tidak ada baris yang dibuat; tanpa ikatan
-- `ACADEMIC_SUPERVISOR` tidak ada rantai yang berubah. Subjek NODE maupun POSITION sah, jadi
-- `validate_organization_authority_subject` (0019) tidak perlu diubah: fungsi itu hanya membatasi
-- jenis yang disebutnya.
--
-- Down (rollback penuh):
--   DELETE FROM organization_authority_bindings WHERE binding_type = 'ACADEMIC_SUPERVISOR';
--   ALTER TABLE organization_authority_bindings
--     DROP CONSTRAINT organization_authority_bindings_binding_type_check;
--   ALTER TABLE organization_authority_bindings
--     ADD CONSTRAINT organization_authority_bindings_binding_type_check CHECK (binding_type IN (
--       'SUPERVISORY_PARENT', 'LEADER', 'UNIT_APPROVER', 'GOVERNANCE_APPROVER', 'OVERSIGHT_PARENT'
--     ));
-- Menghapus ikatan dari change set yang sudah terbit mengubah sejarah bagan; ambil backup dulu.
-- Pengajuan yang sudah berjalan tidak terpengaruh: rantainya disnapshot saat submit (APR-001).

SET LOCAL lock_timeout = '5s';

-- No IF EXISTS: if the constraint name ever drifted, this must fail loudly rather than leave the
-- old CHECK in place beside a new one.
ALTER TABLE organization_authority_bindings
  DROP CONSTRAINT organization_authority_bindings_binding_type_check;

ALTER TABLE organization_authority_bindings
  ADD CONSTRAINT organization_authority_bindings_binding_type_check CHECK (binding_type IN (
    'SUPERVISORY_PARENT',
    'LEADER',
    'UNIT_APPROVER',
    'GOVERNANCE_APPROVER',
    'OVERSIGHT_PARENT',
    'ACADEMIC_SUPERVISOR'
  ));
