-- LEAVE-011: Cuti Tahunan balance as an append-only ledger.
-- Spec: docs/domain/leave-balance-ledger.md.
--
-- Additive: one table, two triggers, one permission. The balance of a quota period is the sum of
-- its entries. Usage entries are written by a trigger on leave_requests, so every path that moves
-- an annual request into or out of a counted status (submit, cancel, reject, postpone, decline,
-- ATT-004 conversion, and any later one) books the same entry without code of its own.
--
-- Old balances move in as OPENING entries: HCIS never stored a balance, only the requests that
-- used it, so each annual request counted today (in_review or approved, with a period key) gets
-- one OPENING entry for its working days. Period rights (ACCRUAL) and expiry (EXPIRY) are posted
-- by the application on first read, which reproduces the old remaining days exactly.
--
-- leave_requests is locked for the length of this file so no request moves between the backfill
-- and the trigger that takes over from it.
--
-- Down (loses the ledger; the request rows are untouched and the old reader can be restored by
-- reverting the application first):
--   DROP TRIGGER IF EXISTS leave_requests_balance_ledger ON leave_requests;
--   DROP FUNCTION IF EXISTS leave_balance_track_request();
--   DROP TABLE IF EXISTS leave_balance_entries;   -- drops its guard trigger with it
--   DROP FUNCTION IF EXISTS leave_balance_entries_guard();
--   DELETE FROM role_permissions WHERE permission_key = 'leave.balance.adjust';
--   DELETE FROM permissions WHERE permission_key = 'leave.balance.adjust';

SET LOCAL lock_timeout = '5s';

LOCK TABLE leave_requests IN SHARE ROW EXCLUSIVE MODE;

INSERT INTO permissions (permission_key, description) VALUES
  ('leave.balance.adjust', 'LEAVE-011: adjust an employee''s Cuti Tahunan balance with a reason')
ON CONFLICT (permission_key) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_key)
SELECT role.id, 'leave.balance.adjust'
FROM roles role
WHERE role.role_key = 'human_capital_admin'
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS leave_balance_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  policy_key text NOT NULL DEFAULT 'annual' CHECK (policy_key = 'annual'),
  -- No range: the trigger copies the year of whatever start date a request carries, and a
  -- request the old code accepted must not start failing here (review #460).
  leave_year integer NOT NULL,
  period_key text NOT NULL
    CHECK (period_key IN ('JAN_MAR', 'APR_JUN', 'JUL_SEP', 'OCT_DEC', 'JAN_JUN', 'JUL_DEC')),
  quarter_key text NOT NULL CHECK (quarter_key IN ('JAN_MAR', 'APR_JUN', 'JUL_SEP', 'OCT_DEC')),
  entry_type text NOT NULL
    CHECK (entry_type IN ('OPENING', 'ACCRUAL', 'USAGE', 'USAGE_REVERSAL', 'ADJUSTMENT', 'EXPIRY')),
  days integer NOT NULL CHECK (days <> 0),
  effective_on date NOT NULL,
  -- No foreign key: a request row may be removed (test clean-up, a future purge) while the entry
  -- that recorded it stays, which is the point of an append-only ledger.
  leave_request_id uuid NULL,
  reason text NULL CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 5 AND 500),
  created_by_account_id uuid NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  -- An adjustment sent twice (a retry, a double click) is posted once.
  idempotency_key uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT leave_balance_entries_quarter_in_period CHECK (
    period_key = quarter_key
    OR (period_key = 'JAN_JUN' AND quarter_key IN ('JAN_MAR', 'APR_JUN'))
    OR (period_key = 'JUL_DEC' AND quarter_key IN ('JUL_SEP', 'OCT_DEC'))
  ),
  CONSTRAINT leave_balance_entries_request_link CHECK (
    (entry_type IN ('OPENING', 'USAGE', 'USAGE_REVERSAL')) = (leave_request_id IS NOT NULL)
  ),
  CONSTRAINT leave_balance_entries_sign CHECK (
    (entry_type IN ('OPENING', 'USAGE') AND days < 0)
    OR (entry_type = 'USAGE_REVERSAL' AND days > 0)
    OR entry_type IN ('ACCRUAL', 'ADJUSTMENT', 'EXPIRY')
  ),
  CONSTRAINT leave_balance_entries_adjustment_reasoned CHECK (
    entry_type <> 'ADJUSTMENT'
    OR (reason IS NOT NULL AND created_by_account_id IS NOT NULL AND idempotency_key IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS leave_balance_entries_employee_year_idx
  ON leave_balance_entries (employee_id, leave_year, period_key);
CREATE INDEX IF NOT EXISTS leave_balance_entries_request_idx
  ON leave_balance_entries (leave_request_id) WHERE leave_request_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS leave_balance_entries_one_opening_per_request
  ON leave_balance_entries (leave_request_id) WHERE entry_type = 'OPENING';
CREATE UNIQUE INDEX IF NOT EXISTS leave_balance_entries_idempotency_idx
  ON leave_balance_entries (idempotency_key) WHERE idempotency_key IS NOT NULL;

COMMENT ON TABLE leave_balance_entries IS
  'LEAVE-011: append-only Cuti Tahunan ledger; the balance of a period is the sum of its entries.';

-- Append-only. The one delete allowed is the cascade that follows the employee row away.
CREATE OR REPLACE FUNCTION leave_balance_entries_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM employees WHERE id = OLD.employee_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'leave_balance_entries is append-only; post a correcting entry instead';
END;
$$;

DROP TRIGGER IF EXISTS leave_balance_entries_append_only ON leave_balance_entries;
CREATE TRIGGER leave_balance_entries_append_only
  BEFORE UPDATE OR DELETE ON leave_balance_entries
  FOR EACH ROW EXECUTE FUNCTION leave_balance_entries_guard();

-- Old balances: one OPENING entry per annual request that counts today.
INSERT INTO leave_balance_entries (
  employee_id, leave_year, period_key, quarter_key, entry_type, days, effective_on,
  leave_request_id, reason
)
SELECT
  r.employee_id,
  extract(year FROM r.start_on)::int,
  r.annual_period_key,
  CASE
    WHEN extract(month FROM r.start_on) <= 3 THEN 'JAN_MAR'
    WHEN extract(month FROM r.start_on) <= 6 THEN 'APR_JUN'
    WHEN extract(month FROM r.start_on) <= 9 THEN 'JUL_SEP'
    ELSE 'OCT_DEC'
  END,
  'OPENING',
  -r.working_days,
  r.start_on,
  r.id,
  'Saldo lama: pemakaian yang tercatat sebelum ledger (LEAVE-011)'
FROM leave_requests r
WHERE r.policy_key = 'annual'
  AND r.status IN ('in_review', 'approved')
  AND r.annual_period_key IS NOT NULL
ON CONFLICT DO NOTHING;

-- From here on every move of an annual request into or out of a counted status books an entry.
CREATE OR REPLACE FUNCTION leave_balance_track_request()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  old_counted boolean := false;
  new_counted boolean := false;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    old_counted := OLD.policy_key = 'annual'
      AND OLD.status IN ('in_review', 'approved')
      AND OLD.annual_period_key IS NOT NULL;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    new_counted := NEW.policy_key = 'annual'
      AND NEW.status IN ('in_review', 'approved')
      AND NEW.annual_period_key IS NOT NULL;
  END IF;

  IF old_counted AND new_counted
     AND NEW.employee_id = OLD.employee_id
     AND NEW.start_on = OLD.start_on
     AND NEW.working_days = OLD.working_days
     AND NEW.annual_period_key = OLD.annual_period_key THEN
    RETURN NULL;
  END IF;

  -- A request removed together with its employee leaves nothing to balance.
  IF old_counted AND EXISTS (SELECT 1 FROM employees WHERE id = OLD.employee_id) THEN
    INSERT INTO leave_balance_entries (
      employee_id, leave_year, period_key, quarter_key, entry_type, days, effective_on, leave_request_id
    ) VALUES (
      OLD.employee_id,
      extract(year FROM OLD.start_on)::int,
      OLD.annual_period_key,
      CASE
        WHEN extract(month FROM OLD.start_on) <= 3 THEN 'JAN_MAR'
        WHEN extract(month FROM OLD.start_on) <= 6 THEN 'APR_JUN'
        WHEN extract(month FROM OLD.start_on) <= 9 THEN 'JUL_SEP'
        ELSE 'OCT_DEC'
      END,
      'USAGE_REVERSAL',
      OLD.working_days,
      OLD.start_on,
      OLD.id
    );
  END IF;

  IF new_counted THEN
    INSERT INTO leave_balance_entries (
      employee_id, leave_year, period_key, quarter_key, entry_type, days, effective_on, leave_request_id
    ) VALUES (
      NEW.employee_id,
      extract(year FROM NEW.start_on)::int,
      NEW.annual_period_key,
      CASE
        WHEN extract(month FROM NEW.start_on) <= 3 THEN 'JAN_MAR'
        WHEN extract(month FROM NEW.start_on) <= 6 THEN 'APR_JUN'
        WHEN extract(month FROM NEW.start_on) <= 9 THEN 'JUL_SEP'
        ELSE 'OCT_DEC'
      END,
      'USAGE',
      -NEW.working_days,
      NEW.start_on,
      NEW.id
    );
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS leave_requests_balance_ledger ON leave_requests;
CREATE TRIGGER leave_requests_balance_ledger
  AFTER INSERT OR UPDATE OR DELETE ON leave_requests
  FOR EACH ROW EXECUTE FUNCTION leave_balance_track_request();
