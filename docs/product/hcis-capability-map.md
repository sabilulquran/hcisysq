# HCIS Capability Map

**Status:** ACCEPTED PRODUCT DIRECTION
**Decision date:** 2026-09-18
**Updated:** 2027-01-02 (HELP-001 content aligned with the remaining menus; publish script) · 2027-01-02 (EMP-014 checklists removed from HCIS on the owner's instruction; the "pegawai baru" task package belongs to Kerja SQ, SQ-Hub ADR-0016) · 2027-01-02 (DOC-003 letter book removed from HCIS; it belongs to Sekretariat SQ, SEK-001) · 2027-01-02 (CAL-001 removed from HCIS on the owner's instruction; the calendar belongs to Kerja SQ, SQ-Hub ADR-0015) · 2026-12-17 (RPT-001 recorded as implemented; it shipped on 2026-11-03 and the entry still read DISCOVERY) · 2026-12-04 (CAL-001 ownership scheduled to move to Kerja SQ, SQ-Hub ADR-0015) · 2026-11-16 (terms aligned to SQ-Hub ADR-0014; recruitment, DOC-003 and CAL-001 notes)
**Related:** UX-001 and `docs/product/feature-parity.yaml`
**Reference benchmark:** `docs/product/semarthris-benchmark-2026-09-22.md`
**Legacy parity audit:** `docs/product/legacy-parity-audit-2026-11-02.md` (legacy features not recorded before are listed below as DISCOVERY)

## Product boundary

HCIS YSQ is the application for the employee lifecycle, workforce administration, organization, attendance, compensation, development, and employee services.

HCIS is one application inside SQ Suite, the ecosystem of Yayasan Sabilul Qur'an applications. The capabilities below are HCIS **modules**. Other SQ Suite applications (Aset SQ, Karir SQ, Kirim SQ, Sekretariat SQ, Al-Qur'an, and the rest), the portals, and their status are listed only in [STRUKTUR-001](https://github.com/sabilulquran/SQ-Hub/blob/main/docs/product/struktur-sq-suite.md) in the `SQ-Hub` repository (terms: SQ-Hub ADR-0014). In documents written before 2026-11-16, "SQ Core" means SQ Suite.

This scope is broader than the verified MVP. Inclusion in this capability map means the capability belongs in the HCIS product direction; it does **not** mean the backend behavior is implemented, production-ready, or scheduled for a release date.

Until a capability is implemented and verified, the UI may expose it only as a clearly labeled planned/coming-soon service. Coming-soon UI must not fabricate balances, transactions, operational status, delivery dates, or permissions.

General chat, CRM, accounting/general ledger, generic project management, and general cloud storage remain outside HCIS product ownership. HCIS may integrate with those systems later.

## Capability domains

### 1. Time, attendance, and workforce scheduling

- Daily attendance factual records — ATT-001.
- Attendance clarification and permission — ATT-002.
- Work schedules, shifts, holidays, and employee schedule visibility — ATT-003.
- Fingerprint/device operations — ATT-005 (implemented; physical verification per machine tracked in `docs/operations/adms-physical-verification-checklist.md`). ADMS operator workspace — ATT-012 (implemented).
- Mobile clock in/out with controlled attendance evidence — ATT-006.
- Attendance evaluation such as lateness and overtime outcomes — ATT-007.
- Shift exchange / shift-swap workflow — ATT-008.

Implementation packages that support the attendance capability family are ATT-009 (operations/reporting polish) and ATT-010 (canonical attendance convergence). These package IDs do not replace ATT-008; ATT-008 remains uniquely reserved for shift exchange.

- Operational simplification of the admin/employee experience — ATT-011 (implemented: all packages through ATT-011-8; ATT-011-2 superseded by ATT-014). Target operator mental model: **Shift -> Jadwal -> Kehadiran -> Lembur**, while backend versioning/evidence/audit remains intact.

ATT-011 should prefer bulk schedule-range operations, explicit schedule replacement/conflict preview, and one human-readable daily attendance outcome with drill-down evidence. Missing punch remains missing/incomplete; schedule time is not evidence.

ATT-006 may use approved evidence mechanisms such as GPS, geotagging/geofence, photo evidence, and face recognition. Those are capture/evidence mechanisms, not separate authorization domains. Privacy, retention, spoofing resistance, fallback, device trust, and biometric policy must be specified before activation.

ATT-007 must not be inferred from raw punches alone. Schedule, holiday, tolerance, leave/permission, and approved policy inputs are prerequisites for lateness/overtime conclusions.

- Work arrangement requests — ATT-015. Package 1 implemented 2026-11-03, `docs/domain/attendance-remote-and-schedule-requests.md`: *tugas luar*, WFH/WFA and an employee's own schedule change, approved through APR-001; HC applies schedule changes. An approved tugas luar or WFH/WFA explains a day without punches (result status `field_assignment` / `remote_work`) and never creates punches. WFH/WFA policy is DRAFT (per day, always approved, no quota).

### 2. Leave and approval

- Leave and permission submission — LEAVE-001.
- Leave balance and working-day calculation — LEAVE-002.
- Reusable approval engine — APR-001.

Approved leave/permission may feed attendance/payroll as a resolved fact. Submission alone must not silently rewrite attendance truth.

- Leave postponement with proposed alternative dates — LEAVE-008 (IMPLEMENTED 2026-11-11, `docs/domain/leave-postponement.md`). A line approver can answer "not those dates, these instead" with a note; the employee accepts or declines in their leave history. Accepting submits a new replacement request that goes through the whole approval chain again; the original keeps its dates as history. DRAFT defaults: notice counted from the original submission date, HC does not propose.
- Cuti Tahunan term rule as policy data — LEAVE-012 (IMPLEMENTED 2026-12-11, `docs/domain/leave-annual-quota-rules.md`). The term layout (three-month or semester) and days per term are versions in `leave_annual_quota_rules`, read by leave date on every request instead of constants and an environment variable; seeded with 3 per quarter and, from 1 January 2027, 6 per semester (owner decision 2026-12-10). HC adds or removes a future version from Konfigurasi Cuti (`leave.configuration.manage`, audited). DRAFT Q-1–Q-6.
- Cuti Tahunan balance as an append-only ledger — LEAVE-011 (IMPLEMENTED 2026-12-10, `docs/domain/leave-balance-ledger.md`). The balance of a quota period is the sum of its entries: period rights, usage booked by a trigger on every request status change, HC corrections with a reason (`leave.balance.adjust`, never one's own), and expiry at period end. Requests counted before the ledger came in as opening entries, so every balance is unchanged at release; the period limit now reads the ledger. DRAFT L1–L8.
- Approver in-app notification and requester cancellation of pending leave — LEAVE-010 (IMPLEMENTED 2026-11-03, `docs/domain/workflows/leave-request.md`). The active line approver is notified in HCIS when their step opens; the employee can cancel Cuti Tahunan and planned leave until it is decided.
- Critical periods for leave — LEAVE-009 (IMPLEMENTED 2026-11-03, `docs/domain/leave-critical-periods.md`). HC marks periods (for the whole yayasan or one unit) such as exam weeks, PPDB, report cards and year-end; Cuti Tahunan and planned leave in such a period warn the employee and record the match. Owner decision 2026-11-18 (D-12): no HC review step — the unit head approves and carries the responsibility; never blocks.

### 3. Compensation and employee financial services

- Payslip import/validation — PAY-001.
- Employee read-only payslip — PAY-002.
- Payroll calculation, review, reconciliation, finalization, payment handoff, and publication — PAY-003. v1 is implemented (engine, lifecycle, screens, transfer list CSV as payment handoff, PPh21 TER report, annual PPh21 Pasal 17 with bukti potong 1721-A1 and the e-Bupot recap, PPh21 borne by the yayasan and daily TER for non-permanent staff behind switches that are off by default, initial-load CLI). Owner decisions of 2026-11-17 are recorded and built behind dated policy versions that are not yet opened in production (spec §7.6): PPh21 is borne by the yayasan, honorer/lepas stay on monthly TER, the BPJS Kesehatan premium the yayasan pays counts as taxable income, and the PAY-003 payslip shows BPJS Kesehatan and PPh21 borne by the yayasan in a block "Ditanggung yayasan" instead of as income and deduction. THR is a separate period kind, PAY-003-THR (`docs/domain/payroll-thr.md`, DRAFT defaults T1–T14; T5 and T6 decided by the owner 2026-11-17), with the same lifecycle and slips. Honorer and pekerja lepas receive THR on their average wage of the whole months of service before the THR month, read from approved salary periods or typed by HC per employee where the system does not cover the window (migration 0167). Bank transfer integration is outside v1. PAY-001/PAY-002 stay the official slip path until the owner closes the parallel run.
- Reimbursement — REIMB-001. Package 1 (draft claims with encrypted receipts, optional link to a business trip, APR-001 approval, Finance verification per item, payment outside payroll, register, summary and CSV export) is implemented; see `docs/domain/reimbursement.md`. The payroll handoff is built (`reimbursement.md` §9, `payroll-calculation-v1.md` §3.6) behind `REIMBURSEMENT_PAYROLL_HANDOFF_ENABLED=0`; switching it on waits until PAY-003 is the official slip path. Advances and per diem are TRIP-002.
- Procurement reimbursement (buying goods on behalf of the yayasan) — REIMB-002, `docs/domain/procurement-reimbursement.md`. **DRAFT, not implemented**: a new claim type inside REIMB-001 with a prior-authorization object, a Kepala Keuangan approval stage and a handover to asset recording in Aset SQ. Waits on the owner's answers in §13.
- Payroll data readiness — PAY-005, `docs/domain/payroll-readiness.md`. Implemented: before a monthly period is opened, every employee it will pay is checked for the data the PAY-003 calculation reads (profile, terms, bank account, PTKP, BPJS Kesehatan dates, mapping blockers from the engine itself). Blocking findings refuse the opening (`PAYROLL_READINESS_BLOCKED`); HC can run the check for any month on "Kesiapan Data Payroll", with a per-unit summary, per-employee fix links and CSV export. Submitting a monthly period checks again: the readiness findings, the population, and a per-result snapshot of the master data the calculation read (employment, term and profile digests, migration 0191, R10), so a change after the last calculation asks for a recalculation. Decisions R1–R10 are `DRAFT` defaults. No formula changes; BPJS Ketenagakerjaan is out of scope.
- BPJS Ketenagakerjaan contributions in payroll — PAY-006, `docs/domain/payroll-bpjs-ketenagakerjaan.md`. Implemented behind a dated policy version that is off by default (`BPJS_KETENAGAKERJAAN`, migration 0190): JHT, JKK, JKM and JP for salaried staff who are members on their compensation profile, employer and employee shares, the JP wage cap and the JKK risk class as policy values, JKK/JKM in the PPh21 gross and 1721-A1 line 5, the employee JHT/JP as an annual deduction, and the employer share in the payslip block "Ditanggung yayasan". Honorer and pekerja lepas are not covered. Decisions B1–B10 are `DRAFT` defaults.
- Salary-increase simulation — PAY-007, `docs/domain/payroll-salary-simulation.md`. Implemented: "Simulasi Kenaikan Gaji" runs the PAY-003 engine on the month's population twice, with the policy in force and with its salary scale raised by a percentage (all or chosen education levels) or replaced by new rows, and shows current, simulated and difference per employee, per unit and in total, with CSV export. Nothing is stored but the audit of each read and export (no amounts). Only the existing per-person payroll readers may use it. Period inputs and PPh21 are left out. Decisions S-1–S-8 are `DRAFT` defaults.
- Guard on honorarium pay derived from attendance — PAY-004, `docs/domain/honorarium-attendance-guard.md`. **DRAFT, not implemented**: which honorer quantities become money without anybody deciding, how attendance can exist without work behind it, and the guards proposed for it. Waits on the owner's answers in §15.
- Employee loans and installments — LOAN-001. Package 1 (request, APR-001 approval, Finance disbursement, interest-free schedule, repayments, payoff, reversal) is implemented; see `docs/domain/employee-loans.md`. Automatic payroll deduction (Package 2) is built behind `LOAN_PAYROLL_DEDUCTION_ENABLED=0` (`payroll-calculation-v1.md` §3.5); switching it on waits until the owner makes PAY-003 the official slip path (`employee-loans.md` §9.2).

PAY-003 is an accepted roadmap domain expansion and must not reinterpret the verified PAY-001/PAY-002 MVP as a payroll engine.

Current discovery direction requires:

- component catalog;
- recurring/effective-dated compensation;
- period adjustments;
- resolved attendance/overtime/leave inputs;
- composable calculation processors;
- exact monetary arithmetic;
- effective-dated/versioned statutory rules;
- employee earnings/deductions separated from employer contributions/company cost;
- review/reconciliation/finalization;
- controlled reopen/revision;
- payment handoff;
- historical calculation evidence.

See `docs/domain/payroll-engine-discovery.md`.

### 4. Performance and development

- Performance review and KPI — PERF-001. Package 1 (cycles, self-assessment, rating by the structural line manager, HC validation, A–D predicate, history and recap) is implemented; see `docs/domain/performance-review.md`. The PAY-003 link (spec §11, `payroll-calculation-v1.md` §5.5) is built behind the versioned payroll policy `PERFORMANCE_PERCENT`, which is off by default; until HC/owner switches it on, results do not feed tunjangan kinerja.
- Performance review pilot — PERF-002. The owner's decision of 17 December 2026 ("mulai pilot satu semester") runs the first real cycle inside PERF-001 rather than in a new application: one `SEMESTER` cycle for ganjil 2026/2027 scored in January 2027, three rubrics (guru, tenaga kependidikan, pegawai umum), raters assigned by HC while the approval rollout is still `LEGACY`, and employees without an active account rated without a self-assessment. Results are a record and a basis for pembinaan only; `PERFORMANCE_PERCENT` stays off. Build items: the HC screen for rubric versions, and the recap fix for a cycle scored against several rubrics (PERF-001 §15.1 TL-1). See `docs/domain/performance-pilot-semester.md`.
- Training / LMS and learning records — TRAIN-001. Package 1 (training record keeping: programs, sessions with time blocking, participants, attendance, internal and external records, certificates, yearly hours) is implemented; see `docs/domain/training.md`. R3 evaluation (four levels: reaction, learning, application, result; instruments, pre/post tests, supervisor assessment, recap) is implemented; see `docs/domain/training-evaluation.md`. R4 online modules (server-hosted video that cannot be skipped or sped up, readings, quizzes, completion into the training record) are implemented behind a switch that is off until media capacity is provided; see `docs/domain/training-online-modules.md`.

- Employee awards — REWARD-001. Monthly awards whose candidates come only from the tilawah scoreboard of the Al-Qur'an application (SQ-Hub ADR-0013); the Kepala HCM decides, publication sends a notification, an announcement and a certificate. Package 1 is implemented (2026-11-17, `docs/domain/rewards.md` §13); not an input to PERF-001 and not a payroll component. Staff open the Al-Qur'an application itself from the HCIS "Al-Qur'an" menu; reading data stays in that application. Until Al-Qur'an R1 provides the snapshot contract (`rewards.md` §12), the HC screen says the source is not available yet. **Hidden from employees since 2027-01-02** (owner decision, `rewards.md` R-20 and §14): the Penghargaan card and page stay hidden until the scoreboard source is configured or one award is published (DRAFT condition, read by the server on every request through `GET /api/me/services`, so it reappears without a release). The HC screen, the API, the certificate check and the Al-Qur'an menu are unchanged. The monthly CSV import (R-14 DRAFT) was not chosen by the owner as the interim path; it is not removed.

TRAIN-001 stays inside HCIS (Product Owner decision, 2026-10-20). Discovery direction, including training evaluation and server-hosted video, is in `docs/domain/training-lms-discovery.md`.

### 5. Employment administration and employee services

Classic employment administration is an explicit HCIS direction, using effective-dated history rather than overwriting current employee fields:

- Employment relationship and contracts — EMP-005.
- Placement and career movement (promotion, demotion, mutation) — EMP-006.
- Employment actions that fail when their data changed before confirmation — EMP-015 (`docs/domain/employment-action-staleness.md`, 2026-12-11): the save is checked against what its preview was read against (employee status, employment history, destination unit/position, PK/SK) and fails as "Gagal dicatat" with the changes named; "Aktifkan ulang" previews again with the latest data. No pending state: approval of employment actions stays outside HCIS (Package 1 D-07).
- Education and qualification — EMP-007.
- Skills and competencies — EMP-008.
- Family, dependents, and employee relations — EMP-009.
- Employment basis documents: Perjanjian Kerja and Surat Keputusan — EMP-010.

Package 1 (EMP-005, EMP-006, EMP-010) is accepted by the owner (2026-10-16) in `docs/domain/employment-administration-package1.md` and implemented (2026-11-13); production waits in rollout mode OFF for the HC steps of `docs/development/employment-pilot-activation-runbook.md`. Package 2 (EMP-007, EMP-008, EMP-009 and addresses/contacts through the EMP-003 data-change flow) is specified in `docs/domain/employment-administration-package2.md` (2026-10-27); its step P2-2 shipped EMP-007 and EMP-008 (education, skills and certificates, with the worklist of certificates about to expire) and P2-3 shipped EMP-009 with dated addresses and P2-4 the employee's own data-change proposal with HC's decision on it (EMP-003 §7.3, §7.4). Package 2 is complete.

EMP-005/EMP-006 should support explicit Human Capital business actions and supporting decision/SK references. Current state must be explainable from historical/effective records.

Job classification/grade is separate from ORG-004 hierarchy/authority — ORG-011 (implemented, Packages 1-4; ADR-0004 ACCEPTED; open decisions DRAFT in `docs/domain/job-classification-grade.md` §8). A classification is the stable key PAY-003 allowance tables are keyed to; it never grants approval authority and never holds monetary values.

Employee services continue with:

- Employee data change request — EMP-003.
- Employment and HR documents — DOC-001 / DOC-002. Package 1 (work certificate request/issuance and warning letters) is implemented; see `docs/domain/hr-documents.md`. Package 2, the income certificate (surat keterangan penghasilan), is implemented: it states the gross and net figures of the official published payslips of the three full months before issue and their average, frozen at issue (DRAFT D-21..D-24); its content goes only to the employee and to holders of `documents.manage` (D-25).
- Business travel / official travel workflow — TRIP-001. Package 1 (request, APR-001 approval, numbered surat tugas, cancellation, completion) is implemented; see `docs/domain/business-travel.md`. Package 2 (attendance disposition) is implemented: a working day covered by an issued trip reads **Dinas** (`business_trip`) in attendance and counts as present for PAY-003, without any cost component. Trip costs are claimed through REIMB-001 Package 1; advances and per diem are TRIP-002.
- Business-trip advance and per diem — TRIP-002. Versioned per diem rates per zone (HC/Finance), employee advance requests on the trip's own approval chain, Finance disbursement outside payroll, settlement against the trip's REIMB-001 claims with top-up or refunds, overdue queue and reminders, register and CSV export are implemented; see `docs/domain/trip-advance-per-diem.md`.
- Employee asset assignment and return — ASSET-001. Implemented (HCIS consumer and Aset SQ ASQ-004 provider); connected in production: the `hcis-aset-custody` Keycloak client, the Aset SQ flag and private path, and the HCIS `ASET_SQ_*` settings are all in place and the machine read answers correctly (measured 2027-01-02, `docs/domain/employee-assets.md` §8.1). Aset SQ holds no assets yet, so the list is empty for everyone, and the public Aset SQ address is closed at the edge, so HCIS withholds its links to Aset SQ until `ASET_SQ_SELF_SERVICE_LINK_ENABLED=1` (§7.1). Aset SQ remains the asset/custody system of record; HCIS shows a read-only Asset Saya and an outstanding-asset warning in the Termination dialog.
- ~~Desk/workplace booking — WORK-001~~ — removed by the product owner on 2026-11-02; not to be built.
- Employee document file archive — EMP-011. Package 1 is implemented (`docs/domain/employee-documents.md`): scans of KTP, KK, NPWP, BPJS cards, diplomas, transcripts, certificates and licences with an expiry date. HC uploads and verifies; the employee sees and downloads their own documents and proposes uploads from Data Saya; HC's worklist Dokumen Pegawai lists documents about to expire and proposals waiting. EMP-011 owns the employee-document storage boundary (D-01): files encrypted in the HCIS database behind the `EmployeeFileStore` port, so object storage later is an adapter swap. The same boundary carries the scanned Perjanjian Kerja / Surat Keputusan of EMP-010. Only the owner and HC Admin read; every read is audited.
- Employee's own employment profile — EMP-013 (`docs/domain/employee-profile.md`, 2026-12-03): menu Profil opens the full profile in HCIS (main, sensitive, contact on top; employment, education, skills, personal documents per type, published PK/SK, data-change proposals). Akun SQ settings stay a separate link to SQ Hub.
- Onboarding, exit clearance and handover checklists — EMP-014. **Removed from HCIS on 2027-01-02** (owner: "Tugas ceklist pegawai baru sebaiknya pindah ke kerja saja nanti buat semacam set package pegawai baru. Jadi tolong hapus dari hcis"): the Tugas Checklist card and `/app/checklists`, the admin "Checklist Kepegawaian" screen (`/admin/checklists`), every `/me/checklist-tasks*` and `/admin/checklists*` route, the `checklists` API module, its runner on employment actions and its reminders are gone. Production held no checklist, task or reminder (seed rows only), so nothing was lost; the eight `checklist_*` tables of migration `0189` are left in place for a later migration (`docs/domain/onboarding-exit-checklist.md`). The replacement is a "pegawai baru" task package in Kerja SQ (SQ Hub ADR-0016), not built yet. The asset warning in the Pemberhentian dialog (ASSET-001) stays.
- Employee ID card — EMP-012. Package 1 is implemented (`docs/domain/employee-id-card.md`): HC uploads the photo, issues, prints (CR80) and replaces cards with history; the employee sees a digital card and can report it lost; the QR opens a public check page that reads the card's status live.
- Organization-wide letter numbering — DOC-003. **Removed from HCIS on 2027-01-02** (owner: "Kalau mau pindah hapus saja nomor surat"): the Nomor Surat card and `/app/letters`, the admin "Buku Nomor Surat" screen (`/admin/letters`), every `/letters/me/*` and `/admin/letters/*` route and the DOC-003 export script are gone. The book was empty in production (0 numbers), so nothing was exported; the `letter_*` tables are left in place for a later migration. Letters HCIS issues itself keep their DOC-001 numbering. The rest of this entry is the earlier record. Package 1 was implemented (`docs/domain/outgoing-letter-register.md`). **Interim:** the owner decided on 2026-11-12 that the foundation-wide letter-number book moves to the Sekretariat SQ application (SEK-001), which supersedes D-01 ("the book lives in HCIS"); the HCIS implementation runs only until the migration cutover, after which HCIS consumes the Sekretariat SQ book. Sekretariat SQ status is in STRUKTUR-001. Until then, in HCIS: HC keeps letter types (yearly or monthly reset), issuers (yayasan, unit, committee) and per-issuer grants; a granted employee takes a gap-free number `TYPE.SEQ/ISSUER/ROMAN-MONTH/YEAR` from **Nomor Surat**, can change its subject or void it (voided numbers stay visible); HC reads one register that also lists the letters HCIS issued itself (DOC-001 numbering unchanged), searches, pages and exports CSV, and can continue a manual book with a starting number. Reuses `documents.read`/`documents.manage`; no file upload, no legacy import.

### 6. Communication

- Delivery adapters for transactional notifications — NOTIF-001. Closed (`docs/domain/reminders.md` §8): in-app (NOTIF-004) and WhatsApp through Kirim SQ (allowlisted while HCIS is pre-launch); email is not built (DRAFT D-10).
- Recipient-owned in-app notification center — NOTIF-004.
- Announcements — NOTIF-002. Package 1 is implemented; see `docs/domain/announcements-and-reminders.md`. Scheduled auto-publication and external channels are not included.
- Reminders and scheduled notifications — NOTIF-003. Package 1 is implemented (`docs/domain/reminders.md`): an in-process engine with ten DRAFT rules (approval digest, HC queues, contract/probation ending, certificate and EMP-011 document expiry, performance due dates, payroll cutoff and pay date), 04:00–23:00 WIB, in-app plus WhatsApp per rule with a per-employee WhatsApp switch under Notifikasi.
- Meeting invitations with participant time blocking and a personal calendar — CAL-001. **Removed from HCIS on 2027-01-02** (owner: "Kalender & rapat kalau fix pindah ke kerja tolong bersihkan dari hcis"): the Kalender menu, `/app/calendar`, `/me/calendar`, `/me/meetings`, the `meetings` API module, the 30-minute meeting reminder and the committee meeting invitation are gone; the five `0117` tables are left in place and no code reads them (`docs/domain/meeting-calendar.md`). The replacement in Kerja SQ (`KERJA-IMPL-004`) is not built yet, so SQ Suite has no meeting calendar until it is. The rest of this entry is the earlier record. Package 1 was accepted in `docs/domain/meeting-calendar.md` and implemented (menu Kalender, `/me/calendar`, `/me/meetings`): in-app and WhatsApp (Kirim SQ) notifications and a 30-minute reminder; no room booking. WhatsApp runs on the `log` adapter (dry run) until the HCIS number is paired. **Ownership is scheduled to move.** On 2026-12-04 the Product Owner decided that the calendar and the scheduling of activities move in full to Kerja SQ, after Kerja SQ R3 (SQ-Hub ADR-0015; implementation waits for `KERJA-IMPL-004` and is not scheduled). Until that cutover CAL-001 stays accepted and Paket 1 keeps running here. This also settles part of the earlier `TBD` on the Rapat SQ boundary: scheduling belongs to Kerja SQ, and Rapat SQ — if it is built — reads the agenda rather than owning it. What stays in HCIS: leave, business trips, field assignment, training, the working calendar, and committees (ORG-012); Kerja SQ reads them through a contract, never the tables. Paket 2 and 3 do not start without a new decision.

### 7. Recruitment hand-off (recruitment itself is Karir SQ)

Recruitment is not an HCIS module. The recruitment/candidate workflow (REC-001) belongs to **Karir SQ**, a separate SQ Suite application (Product Owner decision, 2026-10-16; see SQ-Hub `docs/product/roadmap-and-decision-register.md` and SQ-Hub ADR-0008, ACCEPTED 2026-10-17; status in STRUKTUR-001). Candidates sign in through an external Akun SQ realm. HCIS keeps the employment side of the hand-off: vacant-position facts going out and the hire -> employment contract coming in.

Target integration direction:

```text
ORG-004 vacant position
-> requisition/vacancy
-> candidate
-> screening/interview/decision
-> hire
-> EMP-005 employment
-> EMP-006 placement
```

Candidate remains distinct from Employee until the accepted hire/activation boundary.

### 8. Organization and work locations

- Current organization/access foundation — ORG-001.
- Dynamic organization structure and authority resolution — ORG-004.
- Organization sites, branches, and work locations — ORG-005 (implemented v1, DRAFT spec `docs/domain/organization-sites-work-locations.md`: units and machines name a work location; mobile clock-in falls back from the shift's location to the unit's).
- Organization Directory publishing to the SQ Hub platform (Direktori Organisasi) as a read-only projection/distribution boundary — ORG-006 (implemented; production export on and pulled by the platform).
- Multi-company / multi-legal-entity boundary above ORG-004 structures — ORG-007 (DEFERRED by owner direction 2026-11-11: not needed now; ADR-0005 stays PROPOSED as reference).
- Organization structure designer UX — ORG-008 (implemented: packages ORG-008-1..12).
- Employee's own place in the chart — ORG-017 "Jabatan Saya" (spec `docs/domain/my-position.md`; owner decision 2026-12-26 that the chart becomes the primary source). Package 1 implemented: `/app/my-position` reads the published chart through `GET /employees/me/position` and shows the chain from the top down to the employee, their direct manager, direct reports and peers, the rubric that measures their job, and who approves their requests. Names and job titles only — no employee number, e-mail or identifier. Package 2 implemented: `/app/organization` shows the whole published chart through `GET /employees/me/organization-chart`, using the same chart component as `/admin/organization` in read-only mode, with search, "Temukan saya", "Jalur saya saja", fit-to-screen and an image download; the chart is a WAI-ARIA tree and the phone list obeys the same folding (ORG-008 §4.3a). Package 3 implemented: `/admin/organization-information` is the Human Capital screen that writes and publishes the foundation's vision, mission and values, each unit's direction, and each position's job description and its own targets (spec `docs/domain/organization-information.md`, permission `organization_information.manage`, migration 0206). Nothing is seeded: every sentence employees read was typed or imported by a person. The screen downloads an Excel template pre-filled from the published chart and imports Excel or CSV with a per-row preview; an import lands as a draft and never changes what employees already read. Only published text reaches "Jabatan Saya", and a section without published text is not shown at all.
- Academic supervisor line beside the administrative line — ORG-016 (implemented; spec `docs/domain/academic-supervisor-line.md`, DRAFT A-1..A-7). A unit or a seat names its academic supervisor in the chart, with effective dates; leave requests then add that person as a step after the direct manager. Effective only where a leave workflow runs `STRUCTURE`; production is `LEGACY` everywhere, so nothing changes until a rollout row exists.
- Foundation organ accounts as structural approvers — ORG-013 (implemented; effective once a workflow rollout is STRUCTURE).
- Job classification and grade catalog, separate from structure and from payroll salary scales — ORG-011 (implemented: catalog, seat and placement binding, resolver, HC screen with CSV export and audited import, change history, employee and designer read views; payroll consumption waits for PAY-003).
- Committees (kepanitiaan) — ORG-012. Package 1 implemented (`docs/domain/committees.md`).

`ORG-012` covers the time-boxed committees a school runs every year (PPDB, exams, graduation, Ramadhan, events). Legacy let an employee propose a committee, a leader approve it, and the committee then had a chair, secretary, treasurer and members with join and leave dates until it was completed or cancelled; an active committee could also issue numbered letters (DOC-003). Legacy modelled each committee as a virtual unit in the organization tree. HCIS should not copy that without an ADR, because ORG-004 units carry approval authority and a committee should not. Package 1 therefore keeps committees outside the structure: HC records the committee and its line-up from active employees, decrees it with an SK numbered in the DOC-001 register (code `SKP`) or records an SK signed outside HCIS, and keeps the history; employees read their committees in the last section of **Jabatan Saya** (ORG-017 P-18; the separate "Kepanitiaan Saya" page and its card were folded into it on 2027-01-02, and the invitation of a whole committee to a CAL-001 meeting was removed with CAL-001 the same day), and HC reads a yearly participation recap for PERF-001. Owner decisions of 2027-01-02: only HC records committees (D-02); a committee completes by itself the day after its end date unless HC extends it first (D-20); and the committee's own work — tasks, deadlines, meetings — runs in Kerja SQ, not in HCIS (D-22; the link from HCIS to a Kerja SQ committee room is not built). The proposal/approval flow and committee fees are not included.

`ORG-005` represents one organization operating across multiple sites/branches/work locations. It is not commercial multi-tenancy. Work location may later participate in schedule assignment, attendance/geofence policy, temporary assignment, and workplace booking.

`ORG-006` keeps HCIS as the workforce-organization authoring/system-of-authority side while Direktori Organisasi on the SQ Hub platform is a read-only projection/distribution layer. The accepted v1 contract uses authenticated full-snapshot pull, stable namespaced HCIS identifiers, content-addressed versions, explicit effective/deactivation semantics, privacy minimization, and a default-OFF production export gate. Contract acceptance does not itself claim deployment or runtime activation.

`ORG-007` adds an optional legal-entity/company boundary above ORG-004 without turning HCIS into SaaS multi-tenancy. Each legal entity owns its own organization structure and sites; a person/account may later have separate employment relationships in more than one entity. Existing YSQ remains compatible as the first/default legal entity if this capability is implemented. The readiness assessment, staged plan E1..E6, and DRAFT defaults for the open ORG-007 decisions are in `docs/domain/multi-entity-readiness.md`.

`ORG-011` introduces effective-dated job classification and optional grade catalogs that live outside ORG-004 change sets. They carry no monetary values and no authority; PAY-003 keeps the salary scale (education x MKG) and the versioned allowance policy tables. PAY-003 has no connection point yet, so payroll results are unchanged; the contract for wiring the resolver behind a default-OFF switch is in spec §4.1.

### 9. Reporting and user support

- HR reports and exports — RPT-001. Package 1 is implemented and in production since the release of 2026-11-03 (`docs/domain/hr-reports.md`): five reports — employee list, leave, overtime, business travel and training — paged on screen and exported as CSV or XLSX, under `reports.read.*` / `reports.export.*` scoped to the organization or to a unit. An export never reaches wider than the account may read, takes structured filters only, and is audited; identity and bank numbers are left out. The payroll summary of the legacy report screen is not part of it: PAY-003 owns payroll exports.
- In-app help center — HELP-001. Package 1 is implemented (`docs/domain/help-center.md`): FAQ and a short guide per service on a fixed topic list, search, HC contacts, and an HC admin screen with revisions and audit history. The initial content ships as drafts for HC to review before publishing; on 2027-01-02 it was aligned with the menus that remain (CALENDAR topic and its articles removed with CAL-001, PROFILE topic added with guides for Profil Saya, Jabatan Saya and Bagan Organisasi, migration `0207`) and the owner decided it is published in production, six topics first, with `scripts/server/help-publish-initial-content.sql` (`docs/domain/help-center.md` §8.5; the dated evidence of the run is in OPS-CLOSE-001 W10). There is no contact form; a form must not grow into general chat, which stays outside HCIS.

## UX presentation

Employee-facing services are grouped by user intent rather than implementation package:

1. **Waktu & Kehadiran** — Kehadiran, Clock In/Out, Jadwal & Shift, Tukar Shift, Klarifikasi, Keterlambatan, Lembur.
2. **Cuti** — Cuti & Izin, Saldo Cuti.
3. **Keuangan Saya** — Slip Gaji, Reimbursement, Uang Muka Dinas, Pinjaman.
4. **Kinerja & Pengembangan** — Kinerja/KPI, Training/LMS.
5. **Layanan Pegawai** — Data Saya, Dokumen, Perjalanan Dinas, Asset Saya.
6. **Informasi** — Pengumuman, Notifikasi, dan Pengingat. Notifikasi in-app may be available before reminder scheduling or external delivery adapters.

Administrative/HC workspaces expose capabilities such as payroll processing, device management, site/branch configuration, attendance policy, and organization operations separately from the employee launcher.

Attendance administration should prefer the operational language **Shift, Jadwal, Kehadiran, Lembur** instead of exposing internal roster/versioning concepts as primary navigation.

Employment administration should prefer explicit actions such as **Penempatan, Promosi, Demosi, Mutasi, Perpanjang kontrak** rather than using generic employee edit for historically meaningful changes.

## Coming-soon rule

A coming-soon surface is allowed when all of the following are true:

- the capability has a product/specification ID in the repository;
- its status is accurately shown;
- the route performs no unimplemented mutations and calls no imaginary API;
- access to employee/admin shells remains authenticated and role-appropriate;
- no release date is invented;
- no fake operational data is shown.

## Current implementation rule

The verified MVP and operational-readiness documentation remain authoritative for what actually works today. This capability map is product direction, not implementation evidence.
