-- LEAVE-012: the Cuti Tahunan term rule as policy data instead of code and an environment variable.
-- Spec: docs/domain/leave-annual-quota-rules.md.
--
-- One row per version: from `effective_from` on, a leave date is read under `scheme` (four
-- three-month terms or two semesters) with `period_limit_days` usable in each term. Until now the
-- limits were constants (3 and 6) and the switch date was ANNUAL_LEAVE_SEMESTER_QUOTA_EFFECTIVE_FROM,
-- set to 2027-01-01 in production on 2026-11-25. The two seeded rows reproduce that: every leave
-- date from 2027 on reads as before, and so does every earlier date unless an HC adjustment or an
-- opening entry pushed one quarter's net usage above 3 days (spec DRAFT Q-7, the only difference):
--   1900-01-01  QUARTER   3  LEAVE-003-B, the original rule
--   2027-01-01  SEMESTER  6  LEAVE-003 R2, confirmed by the owner on 2026-12-10 (6-6 per year)
--
-- Additive and data-free for every other table: nothing is rewritten. Usage stays bucketed per
-- quarter (leave_requests.start_on, leave_balance_entries.quarter_key), so a semester reads the sum
-- of its two quarters whichever rule booked them.
--
-- Down, in this order (spec §7):
--   1. Roll the application back first. The application before LEAVE-012 reads the environment
--      variable again, so put ANNUAL_LEAVE_SEMESTER_QUOTA_EFFECTIVE_FROM back if it was removed.
--      Versions HC added after the seed are then ignored; tell HC.
--   2. Only then: DROP TABLE IF EXISTS leave_annual_quota_rules;
--      Dropping it under the LEAVE-012 application makes every annual-leave route fail. To go back
--      to the environment date while keeping the LEAVE-012 application, run
--      TRUNCATE leave_annual_quota_rules; instead (an empty table falls back to the variable).

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS leave_annual_quota_rules (
  effective_from date PRIMARY KEY,
  scheme text NOT NULL CHECK (scheme IN ('QUARTER', 'SEMESTER')),
  period_limit_days smallint NOT NULL,
  note text NOT NULL CHECK (length(btrim(note)) BETWEEN 1 AND 500),
  created_by_account_id uuid NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- DRAFT Q-6: the terms of one year always add up to the annual right of 12 working days
  -- (LEAVE-003; UU Ketenagakerjaan sets 12 as the floor), so a version changes how the year is
  -- divided, never how much leave it holds.
  CONSTRAINT leave_annual_quota_rules_annual_right CHECK (
    (scheme = 'QUARTER' AND period_limit_days * 4 = 12)
    OR (scheme = 'SEMESTER' AND period_limit_days * 2 = 12)
  ),
  -- DRAFT Q-2: a version starts on 1 January or 1 July, so no semester is split between two
  -- versions. The seeded base row (1900-01-01, "since the beginning") is named on its own for the
  -- reader; it is a 1 January too.
  CONSTRAINT leave_annual_quota_rules_starts_on_half_year CHECK (
    effective_from = DATE '1900-01-01'
    OR (extract(day FROM effective_from) = 1 AND extract(month FROM effective_from) IN (1, 7))
  )
);

COMMENT ON TABLE leave_annual_quota_rules IS
  'LEAVE-012: Cuti Tahunan term rule versions (layout and days per term), by leave date.';

INSERT INTO leave_annual_quota_rules (effective_from, scheme, period_limit_days, note) VALUES
  (DATE '1900-01-01', 'QUARTER', 3,
   'LEAVE-003-B: 3 hari kerja per triwulan (Januari-Maret, April-Juni, Juli-September, Oktober-Desember).'),
  (DATE '2027-01-01', 'SEMESTER', 6,
   'LEAVE-003 R2, keputusan owner 2026-12-10: 6 hari kerja per semester (Januari-Juni, Juli-Desember).')
ON CONFLICT (effective_from) DO NOTHING;
