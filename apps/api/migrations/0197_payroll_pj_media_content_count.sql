-- PAY-003 Pj. Media per content: HCIS multiplies the rate by the count of approved content
-- instead of accepting a rupiah figure somebody multiplied in a spreadsheet.
-- Spec: docs/domain/payroll-calculation-v1.md section 5.6.
--
-- What changes: payroll_period_inputs accepts PJ_MEDIA_CONTENT_COUNT, the approved Pj. Media
-- content of one employment in one period. It is a whole count, never rupiah, and the engine
-- multiplies it by payroll_compensation_profiles.pj_media_rate_per_content, which has existed
-- since 0069 and until now was stored and never read by the calculation.
--
-- The rate on the profile decides which input pays, so no one can be paid twice: with a rate
-- only PJ_MEDIA_CONTENT_COUNT may be typed, without one only PJ_MEDIA (rupiah). The engine
-- refuses the wrong key with PJ_MEDIA_INPUT_CONFLICT or PJ_MEDIA_RATE_MISSING rather than
-- choosing between two numbers.
--
-- No new table, column, route or permission. No data is written or changed: production holds
-- no payroll_periods row at all, so no PJ_MEDIA input and no stored result exists to reinterpret.
--
-- Deployment order (OPS-MI8-REL-001 section 4.5): the old build never writes
-- PJ_MEDIA_CONTENT_COUNT, so the wider check changes nothing for it. Between migrate and cutover
-- the old build would ignore a count that the new screen wrote and pay Rp0 for that line; no
-- period is open in that window, and the new build blocks rather than pays if one were.
--
-- Down, only while no PJ_MEDIA_CONTENT_COUNT input exists
-- (SELECT count(*) FROM payroll_period_inputs WHERE input_key = 'PJ_MEDIA_CONTENT_COUNT' must be 0):
--   ALTER TABLE payroll_period_inputs DROP CONSTRAINT payroll_period_inputs_pj_media_count_whole;
--   restore payroll_period_inputs_input_key_check as in 0167 (without PJ_MEDIA_CONTENT_COUNT).

ALTER TABLE payroll_period_inputs DROP CONSTRAINT IF EXISTS payroll_period_inputs_input_key_check;
ALTER TABLE payroll_period_inputs
  ADD CONSTRAINT payroll_period_inputs_input_key_check CHECK (input_key IN (
    'OVERTIME_HOURS', 'CONTRACT_ATTENDANCE_DAYS', 'CONTRACT_TEACHING_HOURS',
    'CHILD_EDUCATION', 'PJ_MEDIA', 'PJ_MEDIA_CONTENT_COUNT', 'ARREARS', 'ADJUSTMENT',
    'PRORATION_FACTOR', 'FULL_PAY_DESPITE_LEAVING', 'OTHER_INCOME',
    'TEACHING_HOURS_PER_WEEK_OVERRIDE', 'ANNUAL_PERFORMANCE_OVERRIDE',
    'MONTHLY_PERFORMANCE_OVERRIDE',
    'THR_AVERAGE_WAGE'
  ));

-- A count of content, so whole and not negative. Zero is allowed and meaningful: it is how human
-- capital states that no content was approved this period, which the engine needs in order to
-- tell "nothing to pay" from "nobody has said yet".
ALTER TABLE payroll_period_inputs DROP CONSTRAINT IF EXISTS payroll_period_inputs_pj_media_count_whole;
ALTER TABLE payroll_period_inputs
  ADD CONSTRAINT payroll_period_inputs_pj_media_count_whole CHECK (
    input_key <> 'PJ_MEDIA_CONTENT_COUNT' OR (value >= 0 AND value = trunc(value))
  );
