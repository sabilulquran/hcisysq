-- EMP-005 §8.2: a contract action recorded while the required Perjanjian Kerja or SK does not yet
-- exist. Decision D-08 requires the document, and the API and the screens still enforce it without
-- exception; only the one-employee CLI `employment:category-change` may set this flag, and only in
-- rollout mode OFF or SHADOW, with an explicit flag and a written reason.
--
-- The column exists so the exception is findable in one query rather than only in a note:
--
--   SELECT employee_id, action_type, effective_on, reason_note
--   FROM employment_actions
--   WHERE required_document_waived AND state = 'ACTIVE';
--
-- Every such row is unfinished business: HC registers the real document and links it, and the
-- AUTHORITATIVE cutover checks that none is left (spec §8.2, "Tindakan tanpa dokumen wajib").
--
-- Down: ALTER TABLE employment_actions DROP COLUMN required_document_waived;

ALTER TABLE employment_actions
  ADD COLUMN IF NOT EXISTS required_document_waived boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN employment_actions.required_document_waived IS
  'EMP-005 D-08 exception: recorded without the required decision document. Owner-approved, CLI-only, must be regularised.';

-- Partial: these rows are meant to be few, and the index is for finding them, not for the hot path.
CREATE INDEX IF NOT EXISTS employment_actions_required_document_waived_idx
  ON employment_actions (employee_id, effective_on)
  WHERE required_document_waived;
