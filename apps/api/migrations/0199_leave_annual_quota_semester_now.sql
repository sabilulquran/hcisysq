-- LEAVE-012: the 6-6 term rule starts with the semester that is already running, not in 2027.
--
-- Owner decision 17 December 2026 ("dari sekarang aja"): Cuti Tahunan is 6 working days per
-- semester from now on. 2027-01-01, seeded by 0194, was a DRAFT assumption of an earlier session
-- (spec Q-1), never an owner decision. A version must start on 1 January or 1 July so no semester
-- is split between two rules (spec Q-2, CHECK leave_annual_quota_rules_starts_on_half_year), so
-- "from now" is the first day of the running semester: 1 July 2026. Januari-Juni 2026 keeps the
-- three-month rule it was recorded under.
--
-- Spec: docs/domain/leave-annual-quota-rules.md §1, Q-1, Q-5.
--
-- Nobody loses a day. A semester reads the sum of its two quarters, so days already used still
-- count once, and the remaining days of a half year never shrink: 6 - (used Q1 + used Q2) >= 3 -
-- used in the current quarter, because a quarter under the old rule held at most 3. Measured in
-- production on 17 December 2026 before this ran: no Cuti Tahunan request of any status exists,
-- no 2026 usage, no quarter with net usage above 3 (spec Q-7), 2 employees in the entitled group.
--
-- Applied to production by hand on 17 December 2026 after a clean dry-run in a rolled-back
-- transaction (1 rule row, 1 ledger entry). This migration is the same change, idempotent, for
-- every database that has not had it: re-running it changes nothing.
--
-- Down:
--   UPDATE leave_annual_quota_rules
--      SET effective_from = DATE '2027-01-01',
--          note = 'LEAVE-003 R2, keputusan owner 2026-12-10: 6 hari kerja per semester (Januari-Juni, Juli-Desember).'
--    WHERE effective_from = DATE '2026-07-01' AND scheme = 'SEMESTER';
--   INSERT INTO leave_balance_entries (employee_id, leave_year, period_key, quarter_key,
--                                      entry_type, days, effective_on, reason)
--   SELECT employee_id, leave_year, 'JUL_SEP', quarter_key, 'EXPIRY', -days, current_date,
--          'Pembatalan koreksi termin LEAVE-012: Juli-September 2026 kembali menjadi triwulan.'
--     FROM leave_balance_entries
--    WHERE leave_year = 2026 AND entry_type = 'EXPIRY'
--      AND reason = 'Koreksi termin: Juli-Desember 2026 menjadi satu semester 6 hari, belum berakhir (LEAVE-012).';
--   (the ledger is append-only, so the way back is a counter-entry, never a DELETE. It negates the
--   entry this migration posted, found by its reason — the text in the INSERT below. Deriving the
--   amount from the group's sum would restore nothing: this migration left that sum at 0.)

SET LOCAL lock_timeout = '5s';

UPDATE leave_annual_quota_rules
   SET effective_from = DATE '2026-07-01',
       note = 'LEAVE-003 R2, keputusan owner 17 Desember 2026: 6 hari kerja per semester (Januari-Juni, Juli-Desember), berlaku sejak semester yang sedang berjalan. Tanggal 1 Juli 2026 dipakai karena satu versi harus mulai 1 Januari atau 1 Juli (LEAVE-012 Q-2).'
 WHERE effective_from = DATE '2027-01-01'
   AND scheme = 'SEMESTER'
   AND period_limit_days = 6;

-- Juli-Desember 2026 is now one semester that has not ended, so nothing in it has lapsed. The
-- EXPIRY entries posted when the three-month terms inside it closed are cancelled with an
-- opposite entry, the way planAnnualLedgerPosting itself moves an expiry; the ledger is
-- append-only (migration 0192), so nothing is deleted. Without this the balance screen would
-- show 3 days left in the semester while the submission check allows 6, because the limit reads
-- only OPENING/USAGE/USAGE_REVERSAL/ADJUSTMENT and never EXPIRY.
--
-- Only while that half year is still running. Run later — a backup restored in 2027, an
-- environment that lagged behind — Juli-Desember 2026 has genuinely ended and its expiry is
-- right, so there is nothing to cancel and the reason below would not be true either.
INSERT INTO leave_balance_entries (
  employee_id, leave_year, period_key, quarter_key, entry_type, days, effective_on, reason
)
SELECT employee_id, 2026, 'JUL_DEC', 'JUL_SEP', 'EXPIRY', -sum(days), current_date,
       'Koreksi termin: Juli-Desember 2026 menjadi satu semester 6 hari, belum berakhir (LEAVE-012).'
  FROM leave_balance_entries
 WHERE leave_year = 2026
   AND quarter_key IN ('JUL_SEP', 'OCT_DEC')
   AND entry_type = 'EXPIRY'
   AND current_date <= DATE '2026-12-31'
 GROUP BY employee_id
HAVING sum(days) <> 0;
