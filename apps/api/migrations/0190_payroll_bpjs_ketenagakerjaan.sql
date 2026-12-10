-- PAY-006: BPJS Ketenagakerjaan (JHT, JKK, JKM, JP) in the PAY-003 calculation.
-- Specification: docs/domain/payroll-bpjs-ketenagakerjaan.md
--
-- Additive only, and nothing here turns BPJS Ketenagakerjaan on:
--   1. payroll_policy_versions accepts the key BPJS_KETENAGAKERJAAN. No row is written: until the
--      process owner opens a version, the calculation writes no BPJS Ketenagakerjaan line and
--      every period calculates exactly as before (B1).
--   2. Six catalog components: the employee's JHT and JP (DEDUCTION) and the yayasan's JHT, JKK,
--      JKM and JP (EMPLOYER_COST). None is a fixed allowance or in the PPh21 base column, which no
--      code reads (payroll-calculation-v1.md section 7.6.2).
--   3. Two profile columns: the date someone takes part in BPJS Ketenagakerjaan from (NULL: not a
--      participant, no line) and whether JP is levied (false past pension age or when not enrolled).
--      Existing profiles read as not participating, so no result moves.
--
-- Down (only while no result carries the components; otherwise export the lines first):
--   ALTER TABLE payroll_compensation_profiles
--     DROP COLUMN IF EXISTS bpjs_tk_active_from, DROP COLUMN IF EXISTS bpjs_tk_pension_active;
--   DELETE FROM payroll_components
--     WHERE code IN ('BPJS_TK_JHT_EE', 'BPJS_TK_JP_EE', 'BPJS_TK_JHT_ER', 'BPJS_TK_JKK', 'BPJS_TK_JKM', 'BPJS_TK_JP_ER')
--       AND NOT EXISTS (SELECT 1 FROM payroll_result_lines l WHERE l.component_code = payroll_components.code);
--   DELETE FROM payroll_policy_versions WHERE policy_key = 'BPJS_KETENAGAKERJAAN';  -- record the rows first
--   ALTER TABLE payroll_policy_versions DROP CONSTRAINT IF EXISTS payroll_policy_versions_policy_key_check;
--   ALTER TABLE payroll_policy_versions ADD CONSTRAINT payroll_policy_versions_policy_key_check
--     CHECK (policy_key IN ('SALARY_SCALE', 'BASIC_MULTIPLIER', 'TEACHING_HOURS', 'PERFORMANCE', 'FAMILY',
--       'FUNCTIONAL_ALLOWANCE', 'POSITIONAL_ALLOWANCE', 'OVERTIME', 'BPJS_KESEHATAN',
--       'CONTRACT_RATES', 'EARLY_SERVICE', 'VARIANCE_THRESHOLD', 'PPH21_TER', 'PERFORMANCE_PERCENT',
--       'PPH21_ANNUAL', 'PPH21_SETTINGS', 'THR', 'PAYSLIP_LAYOUT'));
-- A faster rollback that keeps the schema: open a BPJS_KETENAGAKERJAAN version { "enabled": false }
-- and recalculate the periods still being worked on.

-- The runner wraps the file in one transaction; the tables are small and lock_timeout bounds the wait.
SET LOCAL lock_timeout = '5s';

ALTER TABLE payroll_policy_versions DROP CONSTRAINT IF EXISTS payroll_policy_versions_policy_key_check;
ALTER TABLE payroll_policy_versions
  ADD CONSTRAINT payroll_policy_versions_policy_key_check CHECK (policy_key IN (
    'SALARY_SCALE', 'BASIC_MULTIPLIER', 'TEACHING_HOURS', 'PERFORMANCE', 'FAMILY',
    'FUNCTIONAL_ALLOWANCE', 'POSITIONAL_ALLOWANCE', 'OVERTIME', 'BPJS_KESEHATAN',
    'CONTRACT_RATES', 'EARLY_SERVICE', 'VARIANCE_THRESHOLD', 'PPH21_TER', 'PERFORMANCE_PERCENT',
    'PPH21_ANNUAL', 'PPH21_SETTINGS', 'THR', 'PAYSLIP_LAYOUT', 'BPJS_KETENAGAKERJAAN'
  ));

INSERT INTO payroll_components
  (code, display_name, category, is_fixed_allowance, in_pph21_base, display_order) VALUES
  ('BPJS_TK_JHT_EE', 'Iuran JHT',                          'DEDUCTION',     false, false, 212),
  ('BPJS_TK_JP_EE',  'Iuran Jaminan Pensiun',              'DEDUCTION',     false, false, 214),
  ('BPJS_TK_JHT_ER', 'JHT ditanggung yayasan',             'EMPLOYER_COST', false, false, 310),
  ('BPJS_TK_JKK',    'Jaminan Kecelakaan Kerja',           'EMPLOYER_COST', false, false, 320),
  ('BPJS_TK_JKM',    'Jaminan Kematian',                   'EMPLOYER_COST', false, false, 330),
  ('BPJS_TK_JP_ER',  'Jaminan Pensiun ditanggung yayasan', 'EMPLOYER_COST', false, false, 340)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE payroll_compensation_profiles
  ADD COLUMN IF NOT EXISTS bpjs_tk_active_from date NULL,
  ADD COLUMN IF NOT EXISTS bpjs_tk_pension_active boolean NOT NULL DEFAULT true;
