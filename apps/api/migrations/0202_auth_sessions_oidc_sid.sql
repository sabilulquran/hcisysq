-- AUTH-016: signing out of Akun SQ also ends the HCIS session of that same sign-in.
-- Spec: docs/domain/auth-session-experience.md, section AUTH-016.
--
-- The problem: an HCIS session lives on its own for up to AUTH_SESSION_TTL_HOURS. Signing out of
-- SQ Hub ended the Akun SQ session but nobody told HCIS, so on a shared browser the next person to
-- open HCIS landed in the previous person's session.
--
-- What changes: auth_sessions remembers the Akun SQ session it came from (`sid` of the ID token).
-- Akun SQ names that same `sid` in its back-channel logout call, and HCIS ends exactly those rows.
--
-- Deployment order (OPS-MI8-REL-001 section 4.5): nullable with no default and no back-fill, so
-- the running build keeps working between migrate and cutover. Sessions that already exist, and
-- local password sessions, stay NULL: a logout call never matches them and they expire as before.
-- Rolling back needs no down migration; the column can stay unused.

-- Fail fast instead of queueing every authentication query behind ACCESS EXCLUSIVE.
SET LOCAL lock_timeout = '3s';

ALTER TABLE auth_sessions
  ADD COLUMN IF NOT EXISTS oidc_sid text NULL;

CREATE INDEX IF NOT EXISTS auth_sessions_oidc_sid_idx
  ON auth_sessions (oidc_sid)
  WHERE oidc_sid IS NOT NULL AND revoked_at IS NULL;

COMMENT ON COLUMN auth_sessions.oidc_sid IS
  'AUTH-016: sid of the Akun SQ session this sign-in came from, matched by back-channel logout. NULL for local sign-ins and for sessions older than the column.';
