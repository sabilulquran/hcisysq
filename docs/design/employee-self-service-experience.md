# Employee Self-Service Experience

**Status:** ACCEPTED  
**Specification:** UX-001  
**Related feature IDs:** EMP-003, ATT-001, ATT-002, ATT-003, ATT-006, ATT-007, ATT-008, APR-001, LEAVE-001, LEAVE-002, PAY-002, REIMB-001, LOAN-001, PERF-001, TRAIN-001, DOC-001, DOC-002, TRIP-001, ASSET-001, NOTIF-001, NOTIF-002, NOTIF-003  
**Decision date:** 2026-09-18

## Purpose

HCIS employee self-service should behave like a task-oriented employee application, not a desktop dashboard merely compressed onto a phone.

The first screen should answer, in order:

1. what is relevant today;
2. what can the employee do quickly;
3. what needs the employee's action;
4. what happened recently;
5. which services are planned but not yet available.

This specification changes presentation and navigation only. It does not expand domain authority, invent attendance conclusions, enable payroll calculation, activate deferred modules, or weaken backend authorization.

## Source of truth for service availability

`docs/product/feature-parity.yaml` remains authoritative for whether a feature is verified, implementing, discovery, deferred, or otherwise planned. The accepted longer-term product boundary is recorded in `docs/product/hcis-capability-map.md`.

Employee navigation may expose a planned service before implementation only when the service already exists in that roadmap. The UI must clearly distinguish:

- **available now** — the route and underlying workflow already exist;
- **planned** — roadmap item exists but the user-facing workflow is not available;
- **after MVP** — explicitly deferred from the completed MVP.

A visible planned menu is product discoverability, not evidence that the feature is implemented or scheduled for a particular release date.

## Employee dashboard hierarchy

### 1. Greeting and date

Keep the greeting personal and compact. On mobile, do not repeat long product naming when the global shell already establishes HCIS identity.

### 2. Today

Show factual attendance data for the current Asia/Jakarta date when available:

- check-in time;
- check-out time;
- clear no-record state;
- link to attendance history.

Do not infer lateness, absence, overtime, worked hours, or payroll consequences until the relevant attendance policy is implemented.

### 3. Quick access

Prioritize the verified employee workflows:

- Kehadiran — ATT-001;
- Cuti & Izin — LEAVE-001 / LEAVE-002;
- Slip Gaji — PAY-002;
- Persetujuan — APR-001 where relevant.

These are launcher-style actions, not explanatory marketing cards.

### 4. Needs action

Consolidate actionable employee tasks into one compact area rather than several equal-weight dashboard cards.

Current actionable sources include:

- attendance resolution awaiting employee action;
- special-leave document correction;
- approval tasks waiting for the employee as approver.

If there is nothing actionable, render a concise completed/clear state.

### 5. Summary and recent activity

Keep useful current-state information such as annual-leave availability and recent requests, but place it below today's task-oriented controls.

## Employee service catalog

The employee catalog groups services by user intent rather than by backend package.

### Waktu & Kehadiran

- Kehadiran — ATT-001 — available.
- Clock In/Out — ATT-006 — planned; may later use approved GPS, geotagging/geofence, photo evidence, and face recognition.
- Jadwal & Shift — ATT-003 — discovery.
- Tukar Shift — ATT-008 — planned.
- Klarifikasi Kehadiran — ATT-002 — discovery.
- Keterlambatan — ATT-007 — planned.
- Lembur — ATT-007 — planned.

### Cuti

- Cuti & Izin — LEAVE-001 — available.
- Saldo Cuti — LEAVE-002 — available through the current leave experience.

### Tugas & Persetujuan

- Persetujuan — APR-001 — available when the authenticated employee has an approval task.

### Keuangan Saya

- Slip Gaji — PAY-002 — available.
- Reimbursement — REIMB-001 — available (Package 1, `/app/reimbursements`).
- Pinjaman — LOAN-001 — available (Package 1).

Payroll calculation is an HC/admin workspace capability, not an employee launcher action.

### Kinerja & Pengembangan

- Kinerja / KPI — PERF-001 — discovery.
- Pelatihan — TRAIN-001 — available (Package 1: jadwal, riwayat, sertifikat, jam pelatihan; LMS daring masih discovery).
- Kepanitiaan — ORG-012 — available as the last section of Jabatan Saya since 2027-01-02 (D-21; no card and no page of its own): kepanitiaan berjalan dan riwayat, susunan panitia, cetak SK.

### Layanan Pegawai

- Data Saya — EMP-003 — discovery for change requests; current identity/master data remains authoritative.
- Dokumen — DOC-001 / DOC-002 — discovery.
- Perjalanan Dinas — TRIP-001 — available (Package 1).
- Asset Saya — ASSET-001 — read-only view of assets held, sourced live from Aset SQ; actions stay in Aset SQ (`docs/domain/employee-assets.md`).

### Informasi

- Pengumuman — NOTIF-002 — discovery.
- Notifikasi & Pengingat — NOTIF-001 / NOTIF-003 — discovery.
- Pusat Bantuan — HELP-001 — available (Package 1); also a "Bantuan" entry in the employee navigation.
- Kartu Pegawai — EMP-012 — available (Package 1): digital card, large QR, report lost; also a "Kartu Pegawai" entry in the employee navigation.

Fingerprint/device administration, payroll processing, recruitment, and multi-site/branch configuration belong to HC/admin workspaces and therefore are not shown as ordinary employee actions.

## Coming-soon contract

A planned-service destination must:

- state that the feature is not active yet;
- name the underlying roadmap/specification ID;
- show the roadmap stage in plain language;
- avoid synthetic transactions, balances, status counts, or fake employee data;
- avoid promising a launch date unless an approved release decision exists;
- provide a clear path back to employee services;
- retain employee authentication and route isolation.

The page must not call unimplemented feature APIs.

## Navigation

### Mobile

Primary mobile navigation is limited to five stable destinations:

- Beranda;
- Hadir;
- Cuti;
- Approval;
- Lainnya.

`Lainnya` opens the employee service catalog, which includes available and planned services. This avoids continuously changing the bottom navigation as HCIS grows.

Frame rule for both spaces (sidebar on desktop, bottom bar on phones, at most five slots):
[`docs/design/navigasi-hcis.md`](navigasi-hcis.md) (UX-NAV-001, owner decision 22 December 2026).

### Desktop

Desktop retains the employee sidebar. Verified services remain primary, and **Semua Layanan** is the single entrypoint for the planned-service roadmap. Do not repeat roadmap categories in the sidebar; the catalog provides the category hierarchy and routes planned capabilities to the coming-soon contract rather than a dead `#` link.

Role/capability-specific Human Capital navigation remains capability-gated and is not mixed with planned self-service items.

## Item detail as a pop-up

SQ Core app-shell rule "Detail views open as a pop-up" (owner decision 2026-11-13; SQ Hub
`docs/design/sq-core-app-shell.md`). Opening one item, or a form to create or change one item, never
changes the page layout: lists keep the full width and the item opens in `DetailDialog`
(`apps/web/src/components/DetailDialog.tsx`), a centred dialog of at most 720 px (960 px for wide content)
from 768 px and a full-screen sheet below. Escape, the close button and the backdrop close it, focus
returns to the opener, and the page behind does not scroll. The open item is in the URL, so a link opens
the same pop-up and Back closes it. Parameter names that notification links already used are kept.

| Screen | Pop-up | URL parameter |
| --- | --- | --- |
| Pinjaman `/app/loans` | Loan detail | `?loan=<id>` |
| Reimbursement `/app/reimbursements` | Claim detail; new-claim and edit-draft form in the same pop-up | `?claim=<id>`, `?claim=baru` (with `?page=`) |
| Perjalanan Dinas `/app/trips` | Trip detail with the printable surat tugas (wide) | `?trip=<id>` |
| Pelatihan `/app/training` | Program sessions and my attendance | `?program=<id>` |
| Tugas Luar & WFH `/app/attendance/arrangements` | Request detail | `?arrangement=<id>` |
| Penilaian Kinerja `/app/performance` | Review detail and score form (wide) | `?review=<id>`, `?tab=team` for raters |
| Jabatan Saya `/app/my-position`, bagian Kepanitiaan (ORG-012 D-21; `/app/committees` redirects here) | Committee line-up and SK (wide) | `?committee=<id>` |
| Dokumen Kepegawaian `/app/documents` | Issued letter with Cetak / Simpan PDF (wide) | `?surat=<id>` |
| Pengumuman `/app/announcements` | Announcement text and confirmation | `?pengumuman=<id>` |
| Persetujuan `/app/approvals` | Reimbursement claim with receipts, Tolak / Setujui | `?klaim=<stepId>` |
| Persetujuan `/app/approvals` (and the board approvals queue) | Usulkan tanggal lain | `?usul-tanggal=<stepId>` |
| Kehadiran `/app/attendance` | Clarification form for one day | `?klarifikasi=<YYYY-MM-DD>` |
| Data Saya `/app/my-data` | Address or contact change request; document upload | `?usulan=alamat`, `?usulan=kontak`, `?dokumen=unggah` |
| Lembur Tim `/app/attendance/team-overtime` | Order overtime | `?perintah=baru` |

Printing from a pop-up prints only the letter: the surat tugas and SK panitia keep their own print rules,
and `styles.css` prints the dialog as normal flow without the backdrop.

Not pop-ups: the Validasi Cuti work queue, the help FAQ accordion, single-field and confirmation prompts,
the payslip viewer, the leave application pages, and the dialogs that already existed.

## Visual direction

Follow the existing YSQ brand guideline.

For employee self-service:

- use fewer, more purposeful cards;
- prefer launcher tiles for navigation;
- use compact single-column service rows on narrow mobile screens so names, descriptions, and stage labels remain readable;
- keep turquoise as the primary action color;
- reserve yellow/orange for attention and status support;
- reduce excessive elevation and oversized radius when hierarchy can be expressed by spacing and typography;
- keep touch targets accessible;
- preserve explicit loading, empty, error, and forbidden states.

## Authorization and privacy invariants

- Frontend visibility never grants permission.
- Backend authorization remains authoritative.
- Planned menu items do not create capabilities.
- A user typing a coming-soon URL must still be authenticated as an employee.
- Global Human Capital tools remain hidden without organization-scoped effective capability.
- No production employee, payroll, attendance, or document data is added to fixtures or screenshots.

## Acceptance criteria

- UX-001-A: employee dashboard prioritizes factual today information, quick actions, actionable tasks, and recent activity in that order.
- UX-001-B: current attendance times, when shown on the dashboard, are factual ATT-001 records only.
- UX-001-C: planned employee services from the roadmap are discoverable without dead links.
- UX-001-D: every unimplemented service route clearly says it is not yet available and identifies its roadmap feature ID/stage.
- UX-001-E: mobile primary navigation remains bounded to five items and exposes the broader catalog through **Lainnya**.
- UX-001-F: desktop planned navigation is visually separated from available services.
- UX-001-G: capability-gated Human Capital navigation behavior is preserved.
- UX-001-H: no planned feature is represented with fake operational data or an invented delivery date.
- UX-001-I: the employee service catalog groups accepted capabilities by user intent and includes the expanded HCIS capability map without presenting admin-only operations as employee actions.
- UX-001-J: GPS, geotagging/geofence, photo, and face recognition are presented only as planned attendance-evidence capabilities until their policies and implementation are separately accepted.
- UX-001-K: HC/admin users can discover future operational modules through a separate roadmap catalog; that catalog remains informational and does not grant permissions or execute unimplemented workflows.
