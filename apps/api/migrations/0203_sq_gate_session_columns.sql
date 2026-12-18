-- SQ-GATE (SQ Hub HUB-IMPL-025, ADR-0019 rev 3) and the SQ Suite app-shell rule.
-- Spec: SQ-Hub docs/specs/HUB-IMPL-025-satu-peramban-satu-akun.md, docs/design/sq-core-app-shell.md.
--
-- The problem: on 18 December 2026 one browser held two live accounts — the Akun SQ session of one
-- person and an application session of another. The refusal screens never said which account was
-- being refused, so the owner read a correct refusal as a bug. The app-shell rule now requires
-- every application to name the account in use by display name and Akun SQ username.
--
-- What changes: auth_sessions remembers the `preferred_username` of the Akun SQ session it came
-- from, so GET /auth/sesi can answer { displayName, username } from the session cookie alone.
-- It is a username, not an identifier of a person's record: no NIP, no NIK, no e-mail.
--
-- Deployment order (OPS-MI8-REL-001 section 4.5): nullable, no default, no back-fill, so the
-- running build keeps working between migrate and cutover. Sessions that already exist, local
-- password sessions and device sessions stay NULL, and the refusal screen then shows the display
-- name alone. Rolling back needs no down migration; the column can stay unused.

-- Fail fast instead of queueing every authentication query behind ACCESS EXCLUSIVE.
SET LOCAL lock_timeout = '3s';

ALTER TABLE auth_sessions
  ADD COLUMN IF NOT EXISTS oidc_username text NULL;

COMMENT ON COLUMN auth_sessions.oidc_username IS
  'SQ-GATE: preferred_username of the Akun SQ session this sign-in came from, shown beside the display name on a refusal screen. NULL for local sign-ins and for sessions older than the column.';

-- SQ-GATE section 4.1: a start marked `periksa=1` asks Akun SQ with prompt=none, and its
-- transaction is marked here so the callback knows that `error=login_required` means "nobody is
-- signed in any more", not "the sign-in failed". Transactions live ten minutes, so an existing row
-- with FALSE is simply an ordinary interactive sign-in, which is what it was.

ALTER TABLE auth_oidc_transactions
  ADD COLUMN IF NOT EXISTS silent boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN auth_oidc_transactions.silent IS
  'SQ-GATE: TRUE when this authorization request was sent with prompt=none as a silent gate check.';
