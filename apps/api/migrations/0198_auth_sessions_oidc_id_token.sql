-- MOBILE-002 amendment (M-08): logout from the native app ends the Akun SQ session too.
-- Spec: docs/product/mobile-app-design.md section 5.
--
-- The problem: RP-initiated logout needs the ID token of the session being ended. A browser keeps
-- it in the hcis_oidc_id_token cookie and sends it back at logout. An app has no cookie, so the
-- hint was always null and the Akun SQ session outlived the HCIS one. On a shared device "keluar"
-- then "masuk" succeeded with no credentials -- logout looked like it worked and did not.
--
-- What changes: auth_sessions may carry the ID token of the sign-in that created it, encrypted
-- with AUTH_ENCRYPTION_KEY exactly as the MFA secret is (ciphertext, iv and tag, AES-256-GCM).
-- Logout reads it in the same statement that revokes the session and uses it as the hint.
--
-- Why server-side: an ID token carries identity claims, and the app has no reason to hold them
-- for the eight hours between sign-in and sign-out. What this buys is exactly that and no more --
-- the token is not stored on the device in between. It still reaches the app at sign-out, inside
-- the logout URL, exactly as it reaches a browser; and a native client controls its own headers,
-- so it can present an hcis_oidc_id_token cookie of its own in place of what is stored here.
--
-- Only app sessions fill these columns today. A browser session leaves them NULL and keeps using
-- its cookie, so nothing about the browser path changes.
--
-- Deployment order (OPS-MI8-REL-001 section 4.5): all three columns are nullable with no default,
-- so the running build keeps working between migrate and cutover -- it simply never writes them,
-- and the new build treats NULL as "no hint", which is exactly today's behaviour. No data is
-- written or changed. Rolling back needs no down migration: the columns can stay unused.

-- The CHECK below validates the whole table while holding ACCESS EXCLUSIVE, and every
-- authentication query would queue behind it. Failing fast is better than freezing login: with a
-- timeout the migration aborts and can simply be run again at a quieter moment.
SET LOCAL lock_timeout = '3s';

ALTER TABLE auth_sessions
  ADD COLUMN IF NOT EXISTS oidc_id_token_ciphertext text NULL,
  ADD COLUMN IF NOT EXISTS oidc_id_token_iv text NULL,
  ADD COLUMN IF NOT EXISTS oidc_id_token_tag text NULL;

-- Either the whole triple is there or none of it is: a half-written hint cannot be decrypted,
-- and a row that claims to have one would send logout down a path that always fails.
ALTER TABLE auth_sessions
  DROP CONSTRAINT IF EXISTS auth_sessions_oidc_id_token_complete;

ALTER TABLE auth_sessions
  ADD CONSTRAINT auth_sessions_oidc_id_token_complete CHECK (
    (oidc_id_token_ciphertext IS NULL AND oidc_id_token_iv IS NULL AND oidc_id_token_tag IS NULL)
    OR (oidc_id_token_ciphertext IS NOT NULL AND oidc_id_token_iv IS NOT NULL AND oidc_id_token_tag IS NOT NULL)
  );

COMMENT ON COLUMN auth_sessions.oidc_id_token_ciphertext IS
  'MOBILE-002 M-08: ID token of a session with no browser cookie, for RP-initiated logout. NULL for browser sessions, and cleared when the session is revoked.';
COMMENT ON COLUMN auth_sessions.oidc_id_token_iv IS
  'MOBILE-002 M-08: AES-256-GCM nonce for oidc_id_token_ciphertext.';
COMMENT ON COLUMN auth_sessions.oidc_id_token_tag IS
  'MOBILE-002 M-08: AES-256-GCM authentication tag for oidc_id_token_ciphertext.';
