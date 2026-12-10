# EMP-015 — Tindakan kepegawaian gagal bila datanya berubah sebelum dikonfirmasi

Status: implemented 2026-12-11. Behaviour marked `DRAFT` below was chosen by the implementer under the owner's standing rule (unwritten business rules take the most sensible default and are reported afterwards); the owner may change any of them.

Related: EMP-005 / EMP-006 / EMP-010 (`employment-administration-package1.md`), API `docs/api/employment.openapi.yaml` 0.12.0.

## 1. Purpose

The request (parent session, 2026-12-11): employment actions that wait for approval — hire, transfer, exit, compensation change — are marked failed when the data they refer to changed before approval (the position was filled, the unit changed, the employee already left), and HC can reactivate them with the latest data. This is the "Failed / Reactivate" behaviour of personnel actions in Microsoft Dynamics 365 Human Resources.

## 2. What HCIS already had

- Employment actions are never pending. Package 1 records decisions already taken outside HCIS, with the Perjanjian Kerja or Surat Keputusan as the approval evidence (D-07 option A, §11). State is `RECORDED` or `REVERSED`; there is no saved draft and no `SUBMITTED` state (§6). In-app approval for employment actions (APR-001) is planned "Setelah pilot" (§1).
- The only wait is the dialog itself: HC fills the form, previews "Dari → Menjadi", and saves. That can be minutes or days (the dialog stays open while the SK is fetched or signed).
- The save re-planned the action from whatever the database held at that moment. `expectedVersion` was taken from the save's own read, so it only guarded the few milliseconds of the transaction, not the gap since the preview. An action previewed against yesterday's data could be recorded against today's without HC seeing the difference, or fail with an unrelated refusal (`EMPLOYMENT_NOT_ACTIVE`, `EMPLOYMENT_REFERENCE_INVALID`) that does not say what changed.

## 3. Behaviour

1. **Preview hands out its basis.** `POST …/employment-actions/preview` returns `basis`: what this preview was read against (§4).
2. **The save brings it back.** The dialog sends `basis` unchanged with `POST …/employment-actions`.
3. **Compare before planning.** After authentication, the rollout mode, the employee and OUTSIDE_HCIS checks and the self-action check, and before the action is planned, the API rebuilds the basis from the current data. If anything differs, the save is refused with `409 EMPLOYMENT_ACTION_STALE`, message "Gagal dicatat: data yang dirujuk tindakan ini berubah sejak pratinjau. Aktifkan ulang untuk memakai data terbaru.", and `changes`: one line per change in HC's words (§5). Nothing is written except the audit event (§7). The Idempotency-Key stays unused, so the retry may reuse it.
4. **The dialog shows "Gagal dicatat".** The check step scrolls to the top, keeps the old summary under the heading "Pratinjau lama", lists what changed, hides the old warnings, and replaces "Simpan" with **"Aktifkan ulang"**. "Ubah data" still returns to the form. A save refused by the write itself with `EMPLOYMENT_VERSION_CONFLICT` (a change in the moment after the comparison) lands in the same state.
5. **Aktifkan ulang** previews the same form input again against the latest data. The new summary, warnings and basis replace the old ones; warnings must be acknowledged again, and HC saves again. If the action is no longer possible (for example the employee has left, so a transfer is refused), the preview's own refusal is shown and HC changes the data or closes the dialog.
6. A caller that sends no `basis` (an API client that never previews) keeps the earlier behaviour. The transaction's version check and the exclusion constraints still guard the save itself.

## 4. The basis

| Field | What it holds | Why |
|---|---|---|
| `employeeStatus` | `employees.status` | The employee left or became inactive. |
| `employments` | each employment id and its optimistic version | Any action recorded or reversed on the employment bumps the version. |
| `latestActionId` | the employee's latest recorded action, reversals included | Names what was recorded in between. |
| `unit` | the destination unit the action names, with its current name (`null` once gone) | The unit was renamed or removed. Case and spacing do not count: an import that re-types a name the same way is not a change. |
| `position` | the destination position, with its current name (`null` once gone) | The position was renamed or removed. |
| `documents` | each basis document with a fingerprint of the fields the planner reads (kind, PK/SK type, employee, contract period, category) | The PK/SK was corrected. |

The basis is built and compared in `apps/api/src/modules/employment/domain/action-basis.ts` (pure). The client treats it as opaque.

## 5. Change codes

| Code | Message (example) |
|---|---|
| `EMPLOYEE_STATUS_CHANGED` | Status pegawai berubah dari aktif menjadi keluar. |
| `EMPLOYMENT_CHANGED` | Riwayat kepegawaian berubah sejak pratinjau: Mutasi per 1 Maret 2027. |
| `UNIT_CHANGED` / `UNIT_REMOVED` | Unit tujuan berubah nama dari … menjadi … / Unit tujuan … sudah tidak ada. |
| `POSITION_CHANGED` / `POSITION_REMOVED` | Jabatan tujuan berubah nama dari … menjadi … / Jabatan tujuan … sudah tidak ada. |
| `DOCUMENT_CHANGED` | Dokumen dasar (PK/SK) dikoreksi sejak pratinjau; periksa ulang jenis, periode, atau status yang tercantum. |

All changes are reported at once.

## 6. Permissions

No new permission. Preview and save keep `employment.manage` and mode `AUTHORITATIVE`. The OUTSIDE_HCIS guard and the self-action guard run before the comparison, so an HC officer saving an action on their own record gets `EMPLOYMENT_SELF_ACTION_FORBIDDEN` even with a stale basis.

## 7. Audit

`employment.action.stale_refused` in `employment_audit_events`: actor account, employee id, payload `{ actionType, changes: [codes] }`. No names, no reason notes. Written outside a transaction, because the refusal writes nothing else. If that write fails, the 409 is still sent and the failure is logged.

## 8. Decisions taken as DRAFT

| ID | Decision | Default taken | Why |
|---|---|---|---|
| E-1 | Where "waiting for approval" is in HCIS. | The span between the preview and the save. No pending state is added. | Package 1 D-07 (option A) and §1 put in-app approval of employment actions after the pilot; adding a queue would overturn a recorded owner decision. If maker-checker arrives, a `SUBMITTED` action stores its basis and runs the same check on approval. |
| E-2 | Is a failed action kept? | No. It lives in the open dialog; the refusal is audited. Closing the dialog drops it. | There is no saved draft in Package 1 (§6). **For the owner:** the Dynamics 365 pattern keeps failed actions in a list others can see and reactivate later. That needs a saved, pending action (E-1), which is the in-app approval Package 1 put after the pilot. |
| E-3 | What counts as "the data it refers to". | §4: the employee's status, employment history, destination unit and position, and the basis documents. | These are what the planner reads. A change to anything else (name, contact, education) does not change the action. |
| E-4 | "Position already filled". | Not checked. | Package 1 records legacy positions, which are labels without occupancy (ORG-004 position keys are refused). The occupancy check belongs with ORG-004 placement, later. |
| E-5 | Compensation change. | Out of scope here. | Compensation lives in the payroll profile (PAY), not in employment actions, and is not waiting for approval either. |
| E-6 | Callers without a basis. | Allowed, earlier behaviour. | Keeps scripts and older clients working; the dialog always sends it. |
| E-7 | Preview with a stale basis in the body. | Ignored; a preview never fails as stale. | The preview is how the action is reactivated. |

## 9. Failure behaviour

| Situation | Result |
|---|---|
| Basis malformed | 400 `INVALID_EMPLOYMENT_REQUEST`, nothing written. |
| Basis differs | 409 `EMPLOYMENT_ACTION_STALE` with `changes`, only the audit event written. |
| Data changes between the comparison and the write | A change to the employment itself ends as 409 `EMPLOYMENT_VERSION_CONFLICT` or `EMPLOYMENT_OVERLAP`, as before, and the dialog treats the first like a stale save. A rename of the unit, position or document in that instant is not caught; the action is recorded against the ids it names. |
| Aktifkan ulang refused by the new data | The preview's own refusal; the form input is kept. |

## 10. Rollback

No migration. Reverting the API removes `basis` from the preview; the action body is not strict, so an older API simply drops a `basis` sent by a newer client. API and web can be reverted independently.

## 11. Tests

- `apps/api/test/employment-action-basis.test.ts` — basis contents and every change code.
- `apps/api/test/employment-action-routes.test.ts`, "EMP-015 …" — the preview hands out the basis; an unchanged basis records; an employee who left, a renamed unit or position, and an employment changed on the server each fail the save with only the audit written; a name re-typed in another case still records; the self-action refusal wins over a stale basis; reactivation records; a preview never fails; no basis still records; a malformed basis is refused.
- `apps/web/src/lib/employment-actions.test.ts` — the save carries the basis; the stale refusal becomes `EmploymentActionStaleError` with its changes.
- `apps/web/src/components/employment/EmploymentActionDialog.test.tsx` — the check step shows "Gagal dicatat", the changes and "Aktifkan ulang" in place of "Simpan", without the old warnings.
- Not covered by an automated test: the dialog's `reactivate()` itself (the web suite renders statically and has no interaction library); it is the same preview call the first step makes.

## 12. Known gaps (follow-up)

- The baseline reclassify step (`baseline-service.ts`) changes a term's category without bumping the employment version, so neither this check nor the version lock sees it. Older than EMP-015.
- A preview made before midnight and saved after it can meet a new `BACKDATED` warning and the ordinary `EMPLOYMENT_WARNINGS_NOT_ACKNOWLEDGED` refusal; the date is not part of the basis.
