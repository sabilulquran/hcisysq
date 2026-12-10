-- PAY-005 R10: the master data a monthly calculation read, per result.
-- Specification: docs/domain/payroll-readiness.md (R10), payroll-calculation-v1.md section 6.
--
-- One nullable column, no default, no backfill: adding it rewrites nothing. The calculation
-- writes three digests per result (employment, employment term and compensation profile in
-- force on the pay date; master-snapshot.ts). Submitting a monthly period compares them with
-- master data now and refuses with PAYROLL_CALCULATION_STALE when an employment that stayed in
-- the period changed after the last calculation. A result written before this migration has no
-- snapshot and counts as unknown, so a period calculated before the release is calculated once
-- more before it can be submitted (fail closed; no period has been opened in production yet).
--
-- Down:
--   ALTER TABLE payroll_results DROP COLUMN IF EXISTS master_snapshot;
-- and revert the release: without the column the calculation cannot write its results.

SET LOCAL lock_timeout = '5s';

ALTER TABLE payroll_results
  ADD COLUMN IF NOT EXISTS master_snapshot jsonb NULL;

COMMENT ON COLUMN payroll_results.master_snapshot IS
  'PAY-005 R10: md5 digests {employment, term, profile} of the master data the calculation read; NULL for THR and for results calculated before R10.';
