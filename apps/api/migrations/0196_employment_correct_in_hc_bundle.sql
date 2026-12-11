-- EMP-005 / EMP-006: employment.correct joins the human_capital_admin bundle.
--
-- This reverses the grant half of D-16. Migration 0058 created the permission but
-- deliberately left it unbundled, reserving it for "a senior HC officer through a
-- separate, explicit role assignment". That assignment was never made, so as of
-- 2026-12-11 no role and no account in production held employment.correct at all,
-- and nothing that needs it could be done by anyone.
--
-- What needs it: reversing an action, correcting a PK/SK already linked to one, and
-- recording an action whose effective date is further back than
-- backdatingWindowDays (31). That last one is not an exotic case. A Perjanjian Kerja
-- signed in July and handed to HC in December is an ordinary late entry, and the
-- register cannot record the contract's real dates without it: PK_TERM_MISMATCH ties
-- the term to the document's own period, so the date cannot be rounded to today.
--
-- Owner decision, 11 December 2026: bundle it into human_capital_admin rather than
-- create a separate senior role. The recommendation on the table was the separate
-- role, with the reasoning that recording a contract already running deserves a
-- narrower grant than recording an ordinary one; the owner chose to merge, and this
-- migration carries out that decision. It is a deliberate choice, not an oversight.
--
-- Today human_capital_admin is held by exactly one account, the owner's own, so this
-- widens one person's authority and no one else's. That will stop being true as soon
-- as the role is given to a second person: the permission then arrives with the
-- everyday HC bundle, unannounced. Two things stand in for the narrower grant that
-- was not created. Every action records usedCorrectionAuthority in its
-- employment.action.recorded audit payload, so late entries that leaned on this
-- permission can be listed apart from ordinary ones; and the self-action guard still
-- refuses an officer recording against their own employment.
--
-- Scope: human_capital_admin only. No other role is touched, and ADMIN_PERMISSIONS in
-- permissions.ts still carries no employment.* at all, so Super Admin gains nothing.
--
-- Down: DELETE FROM role_permissions
--       WHERE permission_key = 'employment.correct'
--         AND role_id = (SELECT id FROM roles WHERE role_key = 'human_capital_admin');
--       Also drop 'employment.correct' from HC_ADMIN_PERMISSIONS in
--       apps/api/src/modules/auth/permissions.ts; the auth011 suite compares the two and will
--       fail if only one side is reverted.
INSERT INTO role_permissions (role_id, permission_key)
SELECT role.id, 'employment.correct'
FROM roles role
WHERE role.role_key = 'human_capital_admin'
ON CONFLICT DO NOTHING;
