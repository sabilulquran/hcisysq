-- EMP-010 Package 1 §4.5.5 (decision of the Kepala HCM, 2026-12-03): HC publishes a Perjanjian
-- Kerja or Surat Keputusan to its employees after attaching the scan. A published document is
-- locked like a linked one, and its employees can read and download it.
-- Additive: two nullable columns and one check. The previous release never reads or writes them,
-- so it runs unchanged on this schema.
-- Rollback (after the previous build runs again):
--   ALTER TABLE employment_decision_documents
--     DROP CONSTRAINT IF EXISTS employment_decision_documents_published_pair_check,
--     DROP COLUMN IF EXISTS published_by_account_id,
--     DROP COLUMN IF EXISTS published_at;
--   DELETE FROM schema_migrations WHERE name = '0187_decision_document_publication.sql';
-- Dropping the columns ends every publication; employees lose access until HC publishes again.
ALTER TABLE employment_decision_documents
  ADD COLUMN IF NOT EXISTS published_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS published_by_account_id uuid NULL REFERENCES accounts(id) ON DELETE SET NULL;

ALTER TABLE employment_decision_documents
  DROP CONSTRAINT IF EXISTS employment_decision_documents_published_pair_check;
ALTER TABLE employment_decision_documents
  ADD CONSTRAINT employment_decision_documents_published_pair_check
    CHECK (published_by_account_id IS NULL OR published_at IS NOT NULL);
