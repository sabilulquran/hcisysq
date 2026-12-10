# Dynamic Organization Structure and Authority Resolution

**Status:** IMPLEMENTED/DEPLOYED CODE+SCHEMA — STRUCTURE RECORDS EXIST; HC ACCEPTANCE/SHADOW/STRUCTURE/PILOT PENDING
**Specification:** ORG-004  
**Related:** ORG-001, ORG-002, AUTH-010, APR-001, LEAVE-003, LEAVE-004  
**Decision date:** 2026-08-22  
**Current-state reconciliation:** 2026-09-18

## Implementation record

ORG-004 originated on `agent/dynamic-organization-foundation` and is present in the current canonical `main` history as an additive successor to ORG-002. Review and phased operational validation follow `docs/development/org004-operational-validation.md`.

The historical implementation checkpoint described ORG-004 as implemented/tested locally but not deployed. That checkpoint remains useful evidence of sequencing, but it is no longer the current deployment state.

Read-only production evidence supplied for the 2026-09-18 source-recovery audit reports:

- production API/Web image SHA `ca38db08e85f064ffe5513f32ae0b75c11a3cf56`;
- ORG-004 schema plus later revision migrations are installed;
- organization structure records and published revisions exist;
- the latest inspected published revision has a valid stored validation report with zero issues;
- `organization_rollout_settings` contains zero rows;
- SHADOW and STRUCTURE counts are zero;
- by contract, absence of rollout configuration resolves workflow behavior to `LEGACY`.

Repository history had lost four migration files that production records as applied; `docs/development/migration-source-of-truth-recovery.md` documents their exact recovery and revision-index semantics.

Therefore the current operational distinction is:

```text
structure records exist
!= Human Capital acceptance complete
!= SHADOW validated
!= STRUCTURE activated
!= production pilot accepted
```

Existing structure records are evidence that configuration data exists, not evidence that Human Capital has accepted the structure or that structure-driven approval is active. Migration recovery does not modify organization data, rollout settings, or submitted Leave approval snapshots.

### Physical persistence model

Published structure is stored as complete, immutable, effective-dated snapshots:

- `organization_change_sets` owns the `DRAFT -> VALIDATED -> PUBLISHED` lifecycle and scheduled `effective_on` date;
- `organization_nodes` stores groups/units and structural parent relationships;
- `organization_job_profiles` keeps job type separate from authority-bearing positions;
- `organization_positions` stores seats, structural parents, vacancy policy, and presentation-only visual offset;
- `organization_memberships` associates many employees with a group without repeated manager assignment;
- `organization_incumbencies` stores explicit `PRIMARY` and `ACTING` assignments;
- `organization_authority_bindings` stores supervisory, leader, Unit Approver, governance, and oversight semantics;
- `organization_reporting_overrides` stores reasoned employee-specific exceptions;
- `organization_rollout_settings` controls `LEGACY`, `SHADOW`, and `STRUCTURE` by workflow and optional node scope;
- `organization_audit_events` records privileged configuration changes without copying unnecessary employee-sensitive data. Every privileged mutation and its audit event share one database transaction and roll back together.

The migration is additive. No synthetic employee, inferred authority, rollout row, or organization snapshot is seeded. Absence of a rollout setting resolves to `LEGACY`.

### Deployed schema compatibility

The canonical source is compatible with the production-evolved ORG-004 persistence fields recovered in migrations 0020-0023:

- positions preserve `holder_source = EMPLOYEE | ACCOUNT`;
- incumbencies preserve exactly one employee/account principal and `is_primary_structural`;
- multiple employee-held structural positions require one explicit effective primary structural reporting anchor instead of database row order;
- `removed_at` excludes an employee from new structural/workflow authority eligibility without deleting the employee or historical snapshots;
- Leave approval snapshots may preserve either `approver_employee_id` or `approver_account_id` according to the database exactly-one-principal constraint.

Schema availability is **not rollout activation**. Account-held organization incumbencies are preserved for round-trip, validation, and historical readability, but current structural authority resolution fails closed if such an incumbent would become a routing authority. A separate accepted mapping/activation decision is required before account-held structure may drive new workflow routing.

An account-held position or incumbency never grants Application Access, role, permission, capability, or account state. Existing explicit authorization remains authoritative.

### Resolver behavior

The reusable backend resolver applies this precedence:

1. effective employee reporting override;
2. applicable governance binding for an incumbent requester;
3. effective membership/position and structural leader or supervisory authority;
4. explicit acting incumbent before vacancy fallback;
5. configured vacancy behavior (`CLIMB_TO_PARENT`, `REQUIRE_ACTING_OR_BLOCK`, or `BLOCK`), which applies to a seat nobody holds and not to a seat whose incumbent is present but not yet eligible (D-R5);
6. active employee, active account, and required capability validation;
7. self-removal, deduplication, bounded traversal, and cycle failure.

Dates use the Asia/Jakarta business date when the caller does not supply an explicit date. Visual rank is excluded from every authority-resolution input.

Structural incumbency validity is intentionally narrower than workflow eligibility. A position may be occupied by an active employee who has no active HCIS account yet, so account preparation does not block structure publication. When that position is selected as a workflow authority, the resolver separately requires the active employee account and any requested capability and fails closed with an actionable eligibility error until those prerequisites exist — whatever the vacancy policy says, because the seat is held and therefore not vacant (D-R5). ORG-004 never creates or activates an account automatically.

### Rollout and Leave integration

- `LEGACY`: the verified ORG-002 result remains authoritative and ORG-004 produces no routing or oversight side effect.
- `SHADOW`: ORG-002 remains authoritative while the structural result and mismatch reason are recorded for diagnostics; ORG-004 does not enqueue structural oversight.
- `STRUCTURE`: the structural resolver and post-final-approval oversight behavior are authoritative and fail closed; they do not silently return to ORG-002.

Leave is the first consumer. Annual and Planned Leave preserve Direct Manager then Unit Approver semantics; Unpaid Leave preserves line/governance authority followed by actual HC approval; Special Leave retains its existing notification/administrative-validation rules. Concrete people and structural explanation metadata are snapshotted at submission.

For a request submitted in `STRUCTURE`, final approval creates an idempotent informational intent for the configured oversight authority above the snapshotted final line/governance approver. The submission-time rollout mode is stored with the request and remains authoritative if rollout configuration changes while the request is in flight. `LEGACY`, `SHADOW`, and older requests without mode metadata never enqueue this structural side effect. The resolver is not based on a later HC validator/approver. Oversight resolution and outbox insertion are isolated so failure cannot roll back or repeat the approval decision.

### Kunci workflow rollout (D-R1 `DRAFT`, 2026-11-20)

`organization_rollout_settings.workflow_key` is a closed set, not free text. One list — `apps/api/src/modules/organization/workflow-keys.ts` — is read by the admin route (`z.enum`), by every runtime module (as a type annotation, so a typo fails typecheck), and by the database (`organization_rollout_settings_workflow_key_known`, migration `0182`). Adding a workflow means adding one entry there **and** one migration that updates the constraint; a test compares the two.

The keys are the ones the runtime actually looks up: `leave.annual`, `leave.employee_marriage`, `leave.child_marriage`, `leave.child_circumcision`, `leave.hajj`, `leave.unpaid`, `LOAN`, `OVERTIME`, `PERF`, `REIMBURSEMENT`, `TRAINING`, `TRIP`, `WORK_ARRANGEMENT`.

`PATCH /admin/organization/rollout` no longer defaults `workflowKey` to `"LEAVE"`. No runtime ever looked that key up, so a row carrying it was stored without complaint while mode resolution fell silently back to `LEGACY`: the operator believed a unit had been moved to `STRUCTURE` when it had not. A silent failure on an authority switch is the worst shape this defect can take, so the database refuses such a row too, and every other write path — psql, scripts, data corrections — is refused with it. For the same reason `GET /admin/organization/rollout` now answers `workflowKey: null` when no row exists at all, instead of naming a key that means nothing.

### Rollout scope climbs (D-R2 `DRAFT`, 2026-11-20, revised 2026-11-23)

A rollout row is matched against the requester's primary membership node **and its ancestors**, nearest first, with a global row (`node_key IS NULL`) as the last resort — the same climb `findNodeBinding` performs for authority bindings. No match still yields `LEGACY`.

People rarely sit on a unit node itself; they sit in its children. Exact matching therefore demanded one row per node where people actually are, multiplied by every workflow key, entered one at a time through the API with no screen — and any row that was forgotten failed silently to `LEGACY`. Climbing closes that: one row on a unit covers the unit.

**A row on any ancestor covers that ancestor's whole subtree, at any depth.** A row on the root node therefore moves the entire foundation at once, in one write. That is the point of climbing, and it is also the risk it carries: whoever sets a row must know which node they picked. Scope is chosen by picking the node, nothing narrows it afterwards.

Nearest wins, so climbing only adds reach. A child can still be pinned to `LEGACY` while its parent is `STRUCTURE`, by giving that child its own explicit `LEGACY` row.

A node that is not effective or not active on the date is **not part of the scope at all**, and the climb stops there — so a row on a retired node does not apply, and nothing above that node is reached either. The climb also stops on a cycle and at the resolver's depth limit, and never throws: resolving a rollout mode must not fail a submission. Every one of these stops leaves the requester with no node scope, where only a global row can still match and the result is otherwise `LEGACY`. A requester with no effective primary membership is the same case. On an authority switch, every difference falls to `LEGACY`, which is what production runs.

Determinism of the mode rests on the overlap guard `enforce_organization_rollout_overlap` (migration `0019`), which refuses a second row whose period overlaps an existing one for the same workflow key and scope. Without it two rows could be in force on one date for the same pair and the mode would depend on row order. The guard is therefore part of this decision, not an unrelated constraint: it is why "nearest wins" picks exactly one row.

The row that decided the mode travels with the result (`rolloutScope`: matched node, requester node, row id), so diagnostics can name which row applied instead of leaving the operator to guess. This travels with **every** mode, `LEGACY` included, and is persisted in the request's stored resolution context and submit event: for a `LEGACY` submission it says there was no row, or which row said `LEGACY`. Routing is unchanged by it; the stored context gains three diagnostic fields. Nothing reads them yet, and that is deliberate — the question an operator asks first is "why is this still `LEGACY`", and before this there was no stored answer.

### Turning the switch back off (D-R4 `DRAFT`, 2026-11-23)

`PATCH /admin/organization/rollout` only ever inserts, and the overlap guard refuses a second row for the same workflow key and scope. Without a way to close an open row the switch could only be turned on, which is not a rollback path — and the owner's rule requires a clear one for any change to production routing.

- `POST /admin/organization/rollout/:id/end` (`approvals.policy.manage`, reason required, audited as `organization.rollout.ended`) sets `effective_to`. A setting is ended, never edited or deleted.
- The earliest end is **today**, not yesterday: a setting in force today has already explained every chain resolved today, so ending it in the past would make the record deny a day it demonstrably governed. A setting that has not started yet is ended the day before it starts, which leaves its period empty.
- A rejected overlap is now `409 ORGANIZATION_ROLLOUT_PERIOD_OVERLAP` naming the way out, not a bare `23P01` surfacing as `500`.

### The switch is operated from a screen (D-R7 `DRAFT`, 2026-11-25)

D-R4 gave the switch a way back as a route. It had no caller: nothing in the app invoked `PATCH /admin/organization/rollout` or `POST /admin/organization/rollout/:id/end`, and `GET /admin/organization/rollout` did not return each row's `id`, so not even a new client could address the end route. Moving one unit onto the chart, and the rollback the pilot plan names as its way back (OPS-OPEN-001 §7.8), could therefore only be done by writing SQL against production — with no record of who turned it on and no button for the person who owns the rollback.

- `GET /admin/organization/rollout` now carries `id` and `reason` on each effective row. The top-level fields and the existing `settings` fields are unchanged.
- **Admin → Struktur Organisasi → "Mode persetujuan per unit"** lists the effective rows by unit name, request type, mode and period, offers **Pindahkan unit** (`PATCH`) and **Akhiri** per row (`POST .../end`), and is shown only to `approvals.policy.manage`. Both routes authorize again regardless of what the screen offers.
- The form states where the choice is made that **a row on a node reaches that node's whole subtree**, so picking no unit moves the entire foundation — the scope is the node, and nothing narrows it afterwards (D-R2).
- The screen's list of workflow keys is the third place the closed set lives, after the canonical constant and the database constraint. `org004-workflow-keys.test.ts` compares it with the constant, so a workflow added in one place cannot go missing in another.

### Kursi yang pejabatnya belum layak bukan kursi yang kosong (D-R5 `DRAFT`, 2026-11-23)

`vacancy_policy` menjawab satu pertanyaan: apa yang dilakukan ketika sebuah kursi **tidak ada yang menduduki**. `CLIMB_TO_PARENT` menjawab "naik ke kursi induknya", dan untuk kursi yang memang kosong itu benar.

Resolver sebelumnya memakai jawaban yang sama untuk keadaan yang berbeda. Kursi yang pejabatnya tertulis di bagan, orangnya ada dan bekerja, tetapi akun HCIS-nya belum aktif, dinilai sebagai incumbent yang tidak layak (`ACCOUNT_NOT_ACTIVE`), lalu diperlakukan persis seperti kursi kosong: dilewati, dan rantainya naik satu tingkat. Tidak ada galat, tidak ada catatan, tidak ada apa pun di layar.

Ini bukan konfigurasi sudut yang jarang; ia bentuk seluruh bagan. Pengukuran owner, baca saja terhadap bagan terbit production **2026-11-23: seluruh 63 ikatan wewenang dan seluruh 29 jabatan memakai `CLIMB_TO_PARENT`, tanpa satu pun pengecualian**, sementara 74 akun pegawai masih `invited` dan hanya 4 yang `active`. Menyalakan `STRUCTURE` pada unit pilot karena itu berarti langkah kepala unit **hilang diam-diam** dan — untuk bentuk unit itu — dua langkah menyusut menjadi satu orang. Cutinya tetap disetujui. Kepala unitnya tidak pernah melihatnya. Tidak ada satu pun kursi pada bagan yang kebijakannya akan menahan keadaan itu, jadi perbaikannya tidak dapat ditunda sampai pilot berjalan dan "dilihat dulu".

Itu bukan yang yayasan konfigurasikan. Jadi garisnya ditarik ulang:

- **kursi yang tidak ada yang menduduki** tetap mengikuti `vacancy_policy`, termasuk memanjat — tidak ada yang berubah;
- **kursi yang pejabatnya ada tetapi belum layak karena keadaan akunnya** menolak resolusinya, apa pun `vacancy_policy`-nya.

Penolakannya baru terjadi setelah kedua jenis pejabat dicoba, jadi pelaksana harian (`ACTING`) yang akunnya aktif tetap menyelamatkan kursi yang pejabat tetapnya belum siap — jalan keluar yang memang disediakan bagan tidak ikut tertutup.

**Setiap alasan ketidaklayakan diputuskan satu per satu**, bukan disamaratakan. Garis ini berlaku untuk kelayakan seorang **pegawai** (`AuthorityEligibilityResult.reason`, `apps/api/src/modules/organization/repository.ts`):

| Alasan | Artinya | Sisi garis | Mengapa |
|---|---|---|---|
| `ACCOUNT_NOT_ACTIVE` | pegawainya aktif dan dikelola HCIS, tetapi akun HCIS-nya belum `active` | **menolak** | orangnya ada dan memang pejabatnya; keadaan ini selesai dengan mengaktifkan akun, dan diam-diam menghapus langkahnya menghilangkan persetujuan yang dikonfigurasikan. Inilah keadaan 74 akun `invited` hari ini |
| `CAPABILITY_MISSING` | pegawainya aktif dan akunnya aktif, tetapi belum memegang izin yang diminta pemanggil | **menolak** | sama: orangnya ada, jalan keluarnya memberikan izin lewat peran akun. Memanjat diam-diam justru menyembunyikan satu-satunya petunjuk bahwa izin itu kurang. Hari ini **belum ada pemanggil yang mengirim `requiredCapability`** (D-R3 menghapusnya dari pratinjau), jadi arah ini belum pernah terpakai; ia diputuskan sekarang supaya tidak menjadi lubang pada hari pertama seseorang memakainya |
| `EMPLOYEE_NOT_ACTIVE` | orangnya sudah tidak menjadi pegawai (keluar, `removed_at`), atau berada di luar pengelolaan HCIS (`management_scope <> 'MANAGED'`) | **memanjat**, tidak berubah | kursinya memang tidak lagi berpenghuni dalam arti yang sebenarnya, dan menunggu orang itu tidak akan pernah selesai. Ini juga keputusan EMP-005 S2B §8.7 yang sudah diterima, dan tidak dibuka kembali di sini |

> **Amandemen 2026-12-04 (ORG-013-1a, keputusan Kepala HCM).** Batas cakupan di bawah ini ditutup: kursi akun organ yang berpejabat tetapi akunnya `ACCOUNT_NOT_ACTIVE` atau `CAPABILITY_MISSING` kini juga **menolak**, apa pun kebijakan kekosongannya, setelah Plt pada kursi yang sama dicoba. Kursi yang berpejabat tetapi belum siap juga tidak lagi dijawab `ACTING_AUTHORITY_REQUIRED` pada `REQUIRE_ACTING_OR_BLOCK`; ia dijawab `AUTHORITY_INELIGIBLE`. Setiap penolakan per kursi membawa `details.seatState` (`HELD_NOT_READY`, `HELD_NOT_ELIGIBLE`, atau `VACANT`). Rincian: [`organ-account-approver.md`](organ-account-approver.md) ORG-013-1a. Tiga paragraf berikut dibiarkan sebagai catatan sejarah.

**Kursi akun organ (ORG-013) tidak ikut berubah — sebagai batas cakupan, bukan sebagai prinsip.** `INELIGIBLE` dari `validateAccount` — `ACCOUNT_NOT_ACTIVE` maupun `CAPABILITY_MISSING` — tetap mengikuti kebijakan kekosongan, seperti yang ORG-013-1 tetapkan dan ujinya kunci. Alasannya satu dan hanya satu: keputusan itu sudah diterima, dan membukanya kembali adalah perubahan tersendiri dengan keputusan dan reviewnya sendiri, bukan efek samping perbaikan ini. Yang berubah untuk kursi organ hanyalah kalimat penolakannya ketika kebijakannya `BLOCK`.

Alasan kedua yang sempat ditulis di sini — bahwa akun organ yang bukan `active` lebih dekat ke anggota organ yang sudah tidak menjabat — **tidak bertahan saat diperiksa**, dan dicabut: akun organ `invited` adalah keadaan hari pertama yang sama persis dengan akun pegawai `invited`, dan `validateAccount` tidak lebih mampu membedakan "belum diaktifkan" dari "sudah tidak menjabat" daripada `validate`.

**Risiko yang tersisa, dan terjangkau.** Pelewatan diam-diam yang sama masih hidup untuk kursi yang dipegang akun organ. Pengukuran owner, baca saja terhadap production 2026-11-23: **2 kursi dipegang akun, 2 pendudukan akun, 1 binding `GOVERNANCE_APPROVER`**. Jadi ini bukan keadaan teoretis. Sampai ORG-013-1 dibuka kembali, kursi organ dalam cakupan diperiksa dengan membaca status akunnya, bukan dengan menunggu penolakan.

`INVALID` dan `CONFLICT` dari `validateAccount` tidak lewat garis ini sama sekali: keduanya sudah gagal tertutup sebelum `vacancy_policy` sempat dibaca, dan tetap begitu.

**Penolakannya kini terbaca.** `AUTHORITY_INELIGIBLE` apa adanya berbunyi "The configured incumbent is not eligible for this authority" dan tidak menyebut siapa pun; alasannya ada di `details`, yang `mapKnownError` tidak teruskan. Yang membaca penolakan itu adalah petugas Human Capital selama pilot, dan pembedaan yang ia butuhkan adalah "bagannya salah" versus "akunnya belum siap". Jadi:

- `ACCOUNT_NOT_ACTIVE` dan `CAPABILITY_MISSING` dijawab dengan kode yang **sudah ada**, `APPROVER_ACCOUNT_NOT_READY` — kode yang `LEGACY` jawab pada keadaan yang sama, yang sudah dipakai setiap modul lain, dan yang sudah tercatat di `docs/api/leave.openapi.yaml`. Tidak ada kode baru: kode baru akan berarti dua kode untuk satu keadaan, satu untuk `LEGACY` dan satu untuk `STRUCTURE`, padahal yang dicari petugas justru kesamaannya. Kalimatnya berbahasa Indonesia dan menyebut kursinya, orangnya, dan apa yang harus terjadi; kedua alasan itu memakai kalimat yang berbeda karena jalan keluarnya berbeda;
- `EMPLOYEE_NOT_ACTIVE` tetap `AUTHORITY_INELIGIBLE`, karena itu memang "bagan atau data kepegawaiannya yang harus diperbaiki", dan kode yang berbeda menjaga pembedaan itu tetap terlihat. Hanya kalimatnya yang kini berbahasa Indonesia dan menyebut kursi serta orangnya.

Nama orangnya dicari oleh lapisan yang memegang basis data (`resolveLeaveAuthorities`), bukan oleh resolver; principal akun organ tidak disebut nama maupun surelnya, mengikuti `hydrateApprovalChain` yang menyebutnya "Penyetuju Pengurus Yayasan".

**Hanya kursi yang benar-benar menolak yang boleh disebut.** Penolakan membawa kursi dan orang dari kursi yang sedang dibaca saat resolusi berhenti, bukan dari kursi mana pun yang sudah dilewati. Kalau sebuah kursi tidak layak karena alasan yang memang memanjat (`EMPLOYEE_NOT_ACTIVE`) dan penolakannya baru terjadi di kursi di atasnya, kalimatnya tidak menyebut siapa pun — karena menyebut yang di bawah berarti mengirim petugas membereskan kursi yang bukan penyebab berhentinya rantai, dengan kalimat yang percaya diri dan keliru. Begitu juga ketika pendakiannya sampai ke puncak bagan tanpa satu kursi pun yang menolak. Pada kedua keadaan itu kodenya dan kalimat bahasa Inggrisnya tetap seperti sebelum D-R5, yaitu kabur tetapi tidak menyesatkan.

`AUTHORITY_VACANT` — kursi yang benar-benar kosong dengan kebijakan `BLOCK` — sengaja tidak ikut diubah di sini; pesannya masih berbahasa Inggris dan belum menyebut kursinya.

**Dua akibat yang perlu diketahui sebelum `STRUCTURE` dinyalakan,** keduanya memang yang diminta D-R5, tetapi keduanya terlihat sebagai perubahan besar pada hari pertama:

1. **Pemberitahuan pengawasan akan banyak berhenti.** `resolveOversightAbove` memakai resolver yang sama, jadi penerima pengawasan yang akunnya belum aktif kini menolak alih-alih memanjat ke atasnya. Dengan 74 akun `invited`, sebagian besar pemberitahuan pengawasan tidak akan terkirim begitu `STRUCTURE` menyala. Itu tidak menggagalkan satu keputusan pun — jalur itu terisolasi oleh savepoint dan kegagalannya tercatat sebagai `leave.oversight.unresolved` dengan kodenya — tetapi diamnya pemberitahuan itu akan terlihat, dan harus dibaca sebagai akibat dari akun yang belum aktif, bukan sebagai jalur notifikasi yang rusak.
2. **Layar pratinjau Human Capital akan berubah tampilannya.** Pratinjau ORG-008-2 memanggil resolver yang sama, jadi rantai yang dulu tampil "teresolusi" karena diam-diam memanjat kini tampil gagal. Pada bagan 63/63 `CLIMB_TO_PARENT` dengan 74 akun `invited`, itu berarti layar yang sebagian besar merah. Yang ditampilkannya adalah kode mentah resolver, `AUTHORITY_INELIGIBLE`, bukan kalimat yang ditulis ulang di jalur cuti — **jadi justru layar itu masih menyimpan ambiguitas yang D-R5 tutup di tempat lain**. Menyelaraskannya adalah pekerjaan tersendiri yang belum dikerjakan.

**`LEGACY` tidak tersentuh.** Seluruh perubahan ini berada di jalur resolver, yang `LEGACY` tidak panggil sama sekali; production menjalankan `LEGACY` di mana-mana (`organization_rollout_settings` kosong) dan tetap menjawab persis seperti sebelumnya. Dalam mode `SHADOW` perubahan ini hanya mengubah diagnostik: keadaan yang dulu menghasilkan ketidakcocokan rantai kini menghasilkan `shadow.error` dengan kodenya, yang justru lebih dekat ke keadaan sebenarnya.

### Kursi penyetuju unit yang dipegang pemohon sendiri (D-R6 `DRAFT`, 2026-11-24)

Ditemukan audit kesiapan pembukaan 2026-11-24 (skenario B29), dan **menghalangi pembukaan**: seorang penyetuju unit tidak dapat mengajukan cutinya sendiri sama sekali. Di produksi ini bukan kasus sudut — **delapan dari sembilan pegawai yang menjadi penyetuju unit adalah penyetuju bagi unitnya sendiri** (pengukuran baca-saja 2026-11-24).

Yang terjadi sebelumnya. Rung `UNIT_APPROVER` yang jatuh kepada pemohon memang dibuang; itu yang diminta APR-001 ("No self-approval", dengan fallback terdokumentasi) dan LEAVE-004-G ("self-unit-approval is not added"), dan kedua mode sudah melakukannya — `LEGACY` di `rollout.ts`, `STRUCTURE` di `resolveUnitApproverInContext`. Tetapi keduanya membuangnya **tanpa jejak**, dan pemeriksaan di hilir (`snapshotLeaveRolloutAuthorities`) hanya melihat rantai tanpa rung `UNIT_APPROVER`. Ia tidak dapat membedakan dua keadaan yang menuntut jawaban berlawanan:

| Keadaan | Jawaban yang benar |
|---|---|
| Kursi penyetuju unit memang belum dikonfigurasi | `409 UNIT_APPROVER_MISSING` — HC harus mengisinya |
| Kursi itu ada, terisi, dan yang duduk di sana adalah pemohon | Rantai berjalan dengan atasan langsung saja — tidak ada yang perlu diperbaiki |

Keduanya dijawab `UNIT_APPROVER_MISSING`, sehingga pesannya menyalahkan konfigurasi yang justru benar dan tidak ada satu pun tindakan HC yang dapat melepaskannya.

**Keputusannya.** Kenyataan "penyetuju unit adalah pemohon" ikut dibawa keluar dari resolver, sebagai `unitApproverIsRequester` pada `ResolvedLineAuthorities` dan `RolloutAuthorityResult`, dibaca dari kolom lama pada `LEGACY`/`SHADOW` dan dari bagan pada `STRUCTURE`. Dengan itu:

- **`LINE_AND_UNIT`** (Cuti Tahunan dan cuti terencana): rungnya dibuang dan rantainya berjalan dengan atasan langsung saja. Itulah fallback terdokumentasi yang APR-001 maksud; pemohon tidak pernah menyetujui dirinya sendiri, dan pengajuannya tidak berhenti.
- **`UNIT_ONLY`** (Cuti Tanpa Gaji): tidak ada rung lain yang dapat memikulnya, jadi keadaan ini tetap ditolak — kini sebagai `UNIT_APPROVER_SELF` pada **kedua** mode, bukan `UNIT_APPROVER_MISSING` pada salah satunya, sehingga sebabnya terbaca dari kodenya saja.
- **`UNIT_AND_APPROVAL_SEATS`** (kasbon) tidak berubah arah: `STRUCTURE` tetap gagal tertutup lebih awal (`selfIsError`, LOAN-002 M1), dan pada `LEGACY` kodenya ikut menjadi `UNIT_APPROVER_SELF` supaya kalimatnya menyebut sebab yang sebenarnya.

**Yang tidak berubah.** Kursi yang benar-benar kosong, kursi yang pejabatnya belum layak (D-R5), dan rung atasan langsung yang jatuh kepada pemohon (`AUTHORITY_SELF_RESOLUTION`) tetap seperti sebelumnya: ketiganya memang keadaan yang harus diperbaiki seseorang.

**Indikator kesiapan ikut dibetulkan.** Layar Konfigurasi Cuti menghitung kolom atasan lama untuk setiap pegawai aktif tanpa kecuali, termasuk mereka yang unitnya sudah berjalan di atas bagan dan karena itu tidak membaca kolom itu sama sekali — sehingga layar menyuruh HC mengisi kolom yang tidak akan dibaca siapa pun, yaitu pengisian ganda yang justru ingin dihindari. `GET /admin/leave/configuration` kini menyertakan `approvalSource` per pegawai dan `summary.structureRouted`, dihitung dengan urutan pemenang yang sama persis dengan `resolveRolloutSetting`.

**Kalimat penolakan resolver kini berbahasa Indonesia.** Penolakan yang sampai ke layar pegawai (`AUTHORITY_SELF_RESOLUTION`, `AUTHORITY_VACANT`, `ACTING_AUTHORITY_REQUIRED`, `MEMBERSHIP_NOT_CONFIGURED`, `AMBIGUOUS_MEMBERSHIP`, `AUTHORITY_NOT_CONFIGURED`, `INVALID_AUTHORITY_PRINCIPAL`, `STRUCTURE_NOT_CONFIGURED`, `AUTHORITY_CYCLE`, `AUTHORITY_TRAVERSAL_LIMIT`) diterjemahkan di `legibleAuthorityError`, masing-masing menyebut apa yang berhenti dan siapa yang dapat menyelesaikannya. Kodenya tidak berubah, dan hanya `AUTHORITY_INELIGIBLE` yang menyebut nama orang — karena hanya di sanalah resolver tahu kursi dan pejabat mana yang menghentikan rantai.

### "Atasan belum bisa ditentukan" dipecah menurut penyebabnya (D-R8 `DRAFT`, 2026-12-03)

Tab Kesiapan menampilkan satu angka "atasan belum bisa ditentukan" (97 pegawai aktif pada 2026-12-03) yang mencampur tiga keadaan berlawanan: bagan belum menunjuk siapa pun, bagan sudah menunjuk orang yang akunnya sengaja belum diaktifkan (95 pegawai), dan pegawai tanpa unit (1). Angka itu membuat bagan yang sudah terisi terbaca seperti kosong, dan mendorong HC mengisi kolom atasan manual sebagai jalan keluar.

**Keputusannya.** Diagnosis memisahkan empat hal yang tidak boleh dijumlahkan menjadi satu: calon dari bagan, status akun calon, izin calon, dan mode sumber approval alur itu. `unresolvedManager` kini hanya menghitung pegawai yang atasannya belum ditunjuk bagan; yang ditunjuk tetapi belum bisa menyetujui dihitung di `managerCandidateNotReady`. Diagnosis per alur dan per pegawai disajikan oleh `GET /admin/organization/approval-readiness`, memakai resolver dan requirement yang sama dengan runtime (D-R3) sehingga tidak ada aturan kedua. Kategori, cara hitung yang disjoint dan yang tumpang tindih, peta 13 kunci alur beserta pembaca kolom lama tanpa kunci, serta urutan transisi ada di [`approval-source-transition.md`](approval-source-transition.md).

Endpoint ini baca saja; ia tidak mengaktifkan akun, tidak mengubah mode rollout, dan tidak menulis kolom atasan lama. Ini juga menutup sebagian catatan D-R5 butir 2: tab Kesiapan kini menulis penyebab dengan kalimat, walaupun layar pratinjau ORG-008-2 masih menampilkan kode mentah.

### Alur yang hanya memakai atasan meminta atasan saja (D-R9 `DRAFT`, 2026-12-04)

`OVERTIME`, `PERF`, dan `TRAINING` hanya membaca rung atasan langsung (atau penyetuju tata kelola) dari hasil resolver, tetapi diresolusi dengan `LINE_AND_UNIT`, sehingga pada `STRUCTURE` pengajuan ditolak bila kursi penyetuju unit kosong atau belum layak walaupun rung itu tidak pernah dipakai, dan `SHADOW` mencatat selisih jumlah otoritas. Requirement `LINE_ONLY` menyelesaikan rung atasan langsung saja, dengan pintas tata kelola dan aturan swa-resolusi yang sama; kolom penyetuju unit lama juga tidak dibandingkan. Tabel `ORGANIZATION_WORKFLOW_AUTHORITY_REQUIREMENTS` dan profil diagnosis D-R8 ikut berubah; pemanggil membaca requirement dari tabel itu (diuji), bukan literal. Tidak ada tahap persetujuan yang bertambah atau berkurang.

### Pembaca atasan tanpa kunci rollout mengikuti kunci yang sudah ada (D-R10 `DRAFT`, 2026-12-04)

Daftar bawahan dan perintah lembur dipasangkan pada `OVERTIME`; notifikasi atasan cuti khusus dan metrik atasan Portal Organ pada `leave.annual`. Pegawai `STRUCTURE` pada kunci itu dibaca dari bagan (`organization/structure-line.ts`, resolver dan validator runtime, `LINE_ONLY`); `LEGACY`/`SHADOW` tetap dari kolom lama. Bagan yang tidak menunjuk siapa pun tidak jatuh kembali ke kolom lama. Pengajuan yang sudah dirutekan tetap pada penyetuju tersimpannya (APR-001). Penundaan cuti tidak memerlukan perubahan karena penggantiannya sudah memakai resolusi cuti yang sadar rollout. Rincian: [`approval-source-transition.md`](approval-source-transition.md) §1.

### Kolom atasan lama berhenti menjadi input kedua (D-R11 `DRAFT`, 2026-12-04)

Penulisan `employees.direct_manager_employee_id` (satuan dan berkas) ditolak `LEGACY_MANAGER_SUPERSEDED` hanya ketika **setiap** alur yang membaca kolom itu untuk pegawai tersebut sudah `STRUCTURE`; penulisan `organizational_units.leave_approver_employee_id` ditolak `LEGACY_UNIT_APPROVER_SUPERSEDED` hanya ketika tidak satu pun pegawai aktif yang dikelola HCIS di unit itu masih membacanya. Selama satu alur saja masih `LEGACY` atau `SHADOW`, penulisan tetap terbuka. Kolom tidak dihapus atau dikosongkan, jadi mengakhiri baris rollout (D-R4) membuka kembali penulisan tanpa pengisian ulang. Audit penulisan yang diizinkan tidak berubah. Detail pegawai menyajikan `managerSource` dan Konfigurasi Cuti menyajikan `legacyManagerReadBy`/`approverReadBy`/`approverSuperseded`, sehingga layar menyebut atasan dari bagan dan menyembunyikan input lama sebelum admin mencobanya. Perilaku kursi akun organ (G4) tidak diubah.

### The preview asks what the runtime asks (D-R3 `DRAFT`, 2026-11-20, extended 2026-11-23)

The ORG-008-2 approval preview and the change-set resolution preview both resolve with exactly the inputs the runtime resolves with, and nothing more.

- No `requiredCapability`. The Leave runtime never sends one — not when building the chain, and not when deciding, where the check is that the actor is the principal stored on the step. Since no employee holds `leave.approve`, the old preview would have called a chain that genuinely works broken as soon as accounts are activated, and Human Capital would have chased a problem that does not exist. `accountCapability` stays, because the runtime does send it for organ account principals.
- The real runtime keys, `leave.annual` and `leave.unpaid`, not `"LEAVE"`.
- The runtime's own `AuthorityRequirement` per workflow, from one table beside the key list (`ORGANIZATION_WORKFLOW_AUTHORITY_REQUIREMENTS`), complete over the key set so a new key cannot be added without naming its chain. The resolver defaults that argument to `LINE_AND_UNIT`, so a caller that omits it does not fail — it quietly builds a different chain. This caught Unpaid Leave, which runs `UNIT_ONLY` at runtime and was being previewed as `LINE_AND_UNIT`: two steps where the runtime has one.
- The change-set preview refuses `UNIT_AND_APPROVAL_SEATS` workflows (`LOAN`) with `400 ORGANIZATION_PREVIEW_WORKFLOW_UNSUPPORTED`. That chain depends on the live approval-seat registry and on the loan amount, neither of which that endpoint has; resolving without the seats would answer a short chain that looks valid, which is the same lie in a different place.

Overtime remains marked as a preview: its approver capability belongs to ATT-011-6b and is not decided (§4.6, gap X-5).

### Synthetic implementation evidence

Focused synthetic ORG-004 browser UAT established these implementation invariants:

- PostgreSQL `DATE` values are returned as Asia/Jakarta calendar dates and must not move to the previous UTC day when a snapshot is loaded and rewritten;
- **Tambah di bawah** keeps the selected node available and preselected as the structural parent, while edit mode alone excludes the edited node from its own parent choices;
- impact comparison is based on stable structural/authority content rather than per-snapshot physical row IDs, so a visual-rank-only future draft is reported as **no approval-routing impact**.

Automated regression coverage accompanies each invariant. The browser UAT used only a disposable loopback PostgreSQL cluster and synthetic personas; it did not validate or alter production employee configuration.

The five questions asked of the rollout switch before any unit is considered for `STRUCTURE` are answered by tests, against the real schema where the SQL and the migration are what is being asked about (`apps/api/test/org004-rollout-switch.postgres.test.ts`, `apps/api/test/org004-workflow-keys.test.ts`, and the ORG-004 rollout block of `apps/api/test/organization-resolver.test.ts`): an officer replaced in one place in the chart moves new requests and nothing else; a request already submitted keeps the approvers recorded on it; a unit outside the covered scope does not switch, while a child of a covered unit is covered by its parent's single row and a child with its own `LEGACY` row stays `LEGACY`; one person holding two roles produces one step carrying both sources; and a requester whose `employees.direct_manager_employee_id` is NULL resolves a complete chain under `STRUCTURE` while the same requester is refused under `LEGACY`. `LEGACY` routing for everyone outside that scope is asserted unchanged, with and without a rollout row present elsewhere.

These five state what ORG-004 does; most of them are not regression tests for D-R1 to D-R4 and should not be cited as such. Only the scope cases — a child covered by its parent's row, a row at the root reaching two levels down, an inactive ancestor, a requester with no primary membership — depend on the climb; the rest place the row on the requester's own node and resolve identically under the exact matching that preceded it. The decisions themselves are covered separately: refusal of an unknown workflow key by the API and by the database, the canonical list against the migration constraint, the two previews against the chain the runtime actually builds, and the overlap refusal and the end route that make the switch reversible.

All of it is synthetic data in a rolled-back transaction; no production row, mode or account is read or written, and none of this activates anything.

### Deployment and deferred operational work

ORG-004 code/schema and organization structure records exist at the inspected production baseline. The latest inspected published revision is schema-valid, but Human Capital acceptance is not established and structure-driven routing is not activated.

Before real activation, authorized YSQ owners must:

- select the real pilot unit and participants from authoritative data;
- configure and review nodes, positions, memberships, incumbencies and authority bindings;
- map workflow authorities to active employee accounts/capabilities;
- validate the DRAFT without cycles/invalid overlaps;
- run selected-scope `SHADOW` comparison;
- resolve every unexplained mismatch and eligibility gap;
- explicitly approve `STRUCTURE` activation for the selected workflow/node/date;
- complete targeted access/security/pilot review.

Production notification delivery adapters remain outside ORG-004.

## Purpose

YSQ is a private foundation whose organization can change frequently. HCIS must therefore treat organization structure, reporting relationships, authority, vacancies, and acting assignments as **effective-dated configuration data**, not source-code assumptions.

Target outcome:

> YSQ must be able to restructure the organization through an administrative UI without requiring application source-code changes.

A new directorate, division, head position, supervisory layer, temporary acting appointment, changed approval relationship, or future restructure should be represented by data/configuration. Existing submitted transactions must retain their historical approval snapshots.

## Design principles

1. **Structure is data, not code.**
   - Do not encode title checks such as `if title == Director`.
   - Do not encode workflow logic from numeric organization levels.
   - Do not infer authority from free-text job titles.

2. **Structure, authority, and workflow policy are separate layers.**
   - Structure: *how is YSQ arranged?*
   - Authority: *who is responsible for whom?*
   - Workflow policy: *which authority is required for this process?*

3. **Position, job profile, and employee are different concepts.**
   - Job profile: type of work, e.g. `Teacher`.
   - Organizational position/seat: authority-bearing place in the structure, e.g. `Head of SDIT`.
   - Employee: person who may occupy a position for an effective period.
   - A position remains in the structure while vacant.

4. **Structure provides defaults; explicit override handles exceptions.**
   - Do not configure the same manager individually for dozens of employees when one team/position relationship can define it once.
   - Allow effective-dated employee reporting override for a real exception.

5. **Vacancy behavior is explicit.**
   - Supervisory resolution may climb past vacant positions.
   - Sensitive authorities may require acting authority or block.
   - Never choose an arbitrary fallback person.

6. **Effective dating is mandatory.**
   - Historical, current, and scheduled future structure must be distinguishable.

7. **Approval snapshots remain immutable.**
   - Dynamic structure changes resolver inputs for new transactions only.
   - Concrete approvers already stored on submitted requests do not change automatically.

## Three-layer model

### Organization structure

Example only; the model must not assume this shape is permanent:

```text
YSQ
|
+-- Foundation Governance
|   +-- Chair
|   +-- Secretary
|   +-- Director
|
+-- SDIT
|   +-- Head of SDIT
|   +-- Curriculum
|   |   +-- Curriculum Vice Principal
|   |   +-- Teachers
|   +-- Student Affairs
|       +-- Student Affairs Vice Principal
|       +-- Teachers / Staff
|
+-- Social Division
|   +-- Head of Social Division
|   +-- Social Staff
|
+-- Human Capital
    +-- Head of Human Capital
    +-- Human Capital Staff
```

### Authority relationships

Initial semantic vocabulary:

- `supervisory_parent`
- `leader_of`
- `member_of`
- `unit_approver`
- `governance_approver`
- `oversight_parent`
- documented employee reporting override

Relationships should point to structural entities or positions whenever possible, not permanently hardcode the current person.

### Workflow policy

Workflow templates refer to semantic authority, not names.

Example annual leave policy:

```text
Step 1: resolve DIRECT_MANAGER
Step 2: resolve UNIT_APPROVER
After overall final approval: notify ONE_LEVEL_ABOVE_FINAL_LINE_APPROVER
```

The organization resolver converts semantic requirements into concrete employees for the relevant effective date.

## Core domain concepts

### Organizational Node

A grouping such as foundation/governance group, directorate, school/unit, division, department, or team.

Minimum concept:

- stable UUID;
- name;
- type/classification;
- parent relationship;
- active state;
- effective-from / effective-to;
- optional integration code;
- audit metadata.

Node type/depth may help presentation, but workflow logic must not depend on a hardcoded numeric level.

### Job Profile

Describes the type of work, e.g. Teacher or Finance Staff.

A job profile is not an authority-bearing seat and does not automatically define approval routing.

### Organizational Position / Seat

Examples:

- Director;
- Secretary of the Foundation;
- Head of SDIT;
- Curriculum Vice Principal;
- Head of Social Division.

A seat belongs to the structure and may have a structural parent. It may exist without an incumbent.

### Membership

Connects an employee to a team/node for an effective period.

Example:

```text
Employee: Ahmad
Job profile: Teacher
Member of: SDIT / Curriculum
```

All ordinary members of one team may derive the same structural leader without repeated employee-by-employee manager setup.

### Position Assignment / Incumbency

Connects an employee to an organizational position for an effective period.

Support at least:

- primary/permanent incumbent;
- acting/temporary authority assignment.

Acting authority must be explicit, effective-dated, and audited.

### Employee Reporting Override

Exceptional effective-dated reporting relationship for one employee when reality differs from the structural default.

Record at minimum employee, override authority, effective dates, reason, actor, and audit event.

### Authority Binding

Associates authority with a structural position/node.

Examples:

```text
SDIT
unit_approver -> Head of SDIT
```

```text
Director position
governance_approver -> Secretary position
```

The binding resolves the effective incumbent; it does not permanently bind the workflow to today's employee.

### Vacancy Policy

Initial vocabulary:

- `CLIMB_TO_PARENT`
- `REQUIRE_ACTING_OR_BLOCK`
- `BLOCK`

Direct-manager resolution should normally support structural climbing. Higher-risk authorities may use stricter behavior.

Every one of these answers one question only: what to do with a seat **nobody holds**. A seat whose incumbent is named and present but not yet eligible — the account is not active, or the required capability has not been granted — is not a vacant seat, and no vacancy policy lets the resolver pass over it (D-R5).

## Structural direct-manager resolution

For an ordinary employee:

1. use an effective employee-specific override if one exists;
2. otherwise locate the employee's effective team/node leader or supervisory position;
3. resolve the effective authority-bearing incumbent;
4. if vacant and climbing is allowed, move upward through supervisory parents;
5. stop at the first valid active employee;
6. fail closed if the root is reached without a valid manager.

For a position incumbent, begin from the position's supervisory parent instead of the member team's leader.

Required safeguards:

- self-resolution rejection;
- cycle detection;
- bounded traversal;
- effective-date validation;
- active employee/account validation;
- no arbitrary fallback;
- actionable configuration failure when unresolved.

## Vacancy example: Social Division

```text
Director
  |
Head of Social Division   [VACANT]
  |
Social Staff
```

Resolution:

```text
Social Staff
-> Head of Social Division [vacant]
-> climb
-> Director [occupied]
```

Result:

```text
Social Staff -> Director
```

The vacant position stays visible in the chart.

Multiple consecutive vacancies may be traversed until a valid authority is found or the configured root/fail-closed condition is reached.

## Acting authority

Vacancy climbing must not ignore a valid acting authority.

Example:

```text
Head of Social Division
Primary incumbent: vacant
Acting incumbent: Yusuf
Effective: 2026-09-01 through 2026-12-31
```

During the acting period:

```text
Social Staff -> Yusuf
```

After the acting period ends, normal vacancy policy resumes if the seat is still vacant.

A temporary authority transfer must be explicit; it must not be inferred merely because a primary incumbent is absent.

## Unit approver resolution

A unit should bind approval authority to a **position**, not repeatedly to individual employees.

```text
SDIT
unit_approver -> Head of SDIT
```

Changing the incumbent automatically changes the resolver result for future requests. The concrete employee is still snapshotted at request submission.

Vacancy behavior is configurable. Leave may permit climbing where explicitly enabled; financial/high-risk workflows may require acting authority or block.

## Director governance rule

Accepted YSQ rule:

```text
Director requester
-> Secretary of the Foundation APPROVES
-> request reaches final APPROVED
-> Chair of the Foundation is NOTIFIED
```

Pembina/Foundation Supervisor is not notified by this rule.

Model this as data:

```text
Director position
governance_approver -> Secretary position

Secretary position
oversight_parent -> Chair position
```

Do not implement title-specific source-code branches.

If the governance rule changes next year, change the authority binding. Existing submitted approval snapshots remain unchanged.

This behavior is implemented in software; real governance bindings and production activation remain operational configuration and validation work.

## One-level-above post-approval notification

Accepted and implemented ORG-004 rule for `STRUCTURE` requests:

> Every leave workflow that contains a line/governance approval stage should, after the **overall request reaches final `approved`**, notify one structural layer above the **final line/governance approver**.

This wording intentionally separates line/governance authority from Human Capital validation or approval.

Examples:

### Annual leave

```text
Teacher
-> Curriculum Vice Principal APPROVES
-> Head of SDIT APPROVES        [final line approver]
-> overall request APPROVED
-> Director NOTIFIED
```

### Planned leave with later HC validation

```text
Employee
-> Direct Manager
-> Unit Approver                [final line approver]
-> HC validates administration
-> overall request APPROVED
-> one layer above Unit Approver NOTIFIED
```

HC validation does not change the structural oversight target.

### Unpaid leave

```text
Employee
-> Unit Approver                [final line approver]
-> HC actual approval
-> overall request APPROVED
-> one layer above Unit Approver NOTIFIED
```

HC's own supervisor is not automatically the oversight recipient merely because HC is the final workflow approver.

### Director

```text
Director
-> Secretary APPROVES           [final governance approver]
-> overall request APPROVED
-> Chair NOTIFIED
```

The notification:

- is emitted only after final approval;
- is informational only;
- does not create another approval step;
- does not block the completed workflow if delivery fails;
- is stored as a notification intent/auditable event;
- applies to line/governance-approved leave when the request's snapshotted rollout mode is `STRUCTURE`.

The structural recipient may be resolved against the effective organization when final approval commits, then persisted on the notification intent. Concrete approval authority remains snapshotted at submission.

Existing HC-role notification requirements remain separate and additive where the leave policy already requires them.

## Approval resolution and snapshot

At submission:

1. load effective organization/authority configuration;
2. resolve semantic workflow steps to concrete employees;
3. apply effective acting, vacancy, and override rules;
4. reject self-approval;
5. deduplicate repeated concrete approvers;
6. validate account/capability;
7. persist concrete ordered approval steps;
8. persist enough structural resolution context for audit/explanation.

Example:

```text
Requester: Teacher Ahmad
Curriculum leader incumbent: Yusuf
SDIT unit approver incumbent: Hasan

Snapshot:
Step 1 -> Yusuf
Step 2 -> Hasan
```

A later restructure does not rewrite this request. New requests use the new effective structure.

## Deduplication after vacancy fallback

Example:

```text
Requester: Social Staff
DIRECT_MANAGER -> Director
UNIT_APPROVER  -> Director
```

Stored chain:

```text
Director
```

not:

```text
Director -> Director
```

APR-001 self-approval and duplicate rules remain mandatory.

## Effective dating

Structural relationships and assignments that can change over time must be effective-dated.

Example:

```text
Curriculum Vice Principal
Ahmad: 2026-01-01 through 2026-12-31
Yusuf: 2027-01-01 onward
```

Admin UX supports the model for past, current, and scheduled future structure. Historical structure must not be overwritten when current structure changes.

## Draft, validate, preview, publish

Future restructure can be prepared before activation.

```text
Draft restructure
Effective: 2027-01-01

+ Add Head of Education Affairs
+ Move Head of SDIT under Head of Education Affairs
+ Assign incumbent
```

Lifecycle:

```text
DRAFT
-> VALIDATE
-> PREVIEW IMPACT
-> PUBLISH
-> becomes effective on configured date
```

Publishing validates at least:

- no structural cycles;
- valid parent references;
- valid effective-date ranges/no illegal overlaps;
- valid employee state;
- no duplicate active primary incumbent where single occupancy is required;
- resolvable or intentionally vacant required authority;
- no unbounded authority loop.

Publishing structure data does not itself authorize `STRUCTURE` rollout.

## Organization Designer UX

The Organization Designer is a visual organization/authority configuration surface, not merely maintenance tables.

Illustrative chart:

```text
                    Chair
                      |
                  Secretary
                      |
                   Director
                      |
          +-----------+-----------+
          |                       |
      Head of SDIT          Head of SMPIT
          |
   Curriculum Team
          |
Curriculum Vice Principal
          |
    Teachers [32]
```

Vacancy remains visible:

```text
Director
  |
Head of Social Division
[VACANT - fallback: climb]
  |
Social Staff [5]
```

Implemented/accepted actions include:

- add organizational node/team;
- add authority-bearing position;
- move node/position to another parent;
- assign/replace primary incumbent;
- assign acting incumbent with effective dates;
- bulk-manage team membership;
- configure team leader;
- configure unit/governance authority bindings;
- configure allowed vacancy policy;
- set effective dates;
- deactivate without deleting history;
- create employee reporting override with reason;
- preview resolved approval chain for an employee;
- preview draft-restructure impact;
- inspect structure by effective date;
- publish validated future changes.

Real production use of these actions remains subject to access control and operational approval.

**UX review 2026-10-16 (ORG-008, ACCEPTED PRODUCT DIRECTION; owner decisions O-1..O-10 accepted, O-11 pilot unit open):** the owner reported that the designer is still uncomfortable for HC operators. `organization-designer-ux-gap-analysis.md` records the operator-facing gaps found in code (including a publish risk where a draft built on an older base can silently replace another published snapshot), and `organization-designer-ux-spec.md` proposes a simplified, screen-by-screen experience and separately mergeable packages. ORG-008 does not change the resolver, effective dating, snapshot or rollout rules in this document.

## Visual ranking is not authority

The UI may display a level/depth or visual offset for readability. Workflow logic follows semantic relationships, not `level N -> level N-1` arithmetic.

This allows a restructure such as:

```text
2026:
Director -> Head of SDIT

2027:
Director -> Head of Education Affairs -> Head of SDIT
```

without workflow source-code changes.

Detailed visual-ranking semantics are in `docs/domain/organization-designer-visual-ranking.md`.

## Multiple hierarchy types

Initial ORG-004 supports only what current YSQ workflows require:

1. supervisory/operational structure;
2. governance approval/oversight relationships;
3. documented employee reporting override;
4. academic supervisor line — ORG-016 (`docs/domain/academic-supervisor-line.md`): an `ACADEMIC_SUPERVISOR` binding on a unit or a seat adds one leave approval step after the direct manager, with the same effective dating, vacancy policy, publish, and audit as every other binding.

A generic matrix/dotted-line engine is still deferred: ORG-016 is one named second line for leave, not a general mechanism.

## Access and security boundary

Organization structure does not replace RBAC.

Requirements:

- backend authorization remains authoritative;
- position/responsibility grants capability only through explicit documented binding;
- structure edits, publish, incumbency, acting assignment, authority binding, and override changes are audited;
- structure never silently grants `SUPER_ADMIN`;
- free-text title or numeric level never grants permission;
- Foundation Board account type remains distinct from operational employee authority unless an explicit mapping specification is approved.

## Compatibility with the verified MVP

At the verified MVP checkpoint, explicit current Direct Manager and Unit Approver relationships were authoritative and ORG-004 was a planned successor. Preserve that checkpoint as historical evidence.

Current production software now contains ORG-004 code/schema, but because no rollout setting is present the operational result remains `LEGACY`: the verified ORG-002 mapping continues to route approvals. This is a controlled compatibility state, not evidence that ORG-004 failed to deploy.

The rollout sequence remains:

### Phase 1 — model + read-only visualization

Software capability exists. Operationally, model the reviewed real structure without changing approval authority; identify ambiguous/missing mappings.

### Phase 2 — configuration + preview

Software capability exists. Operationally, validate DRAFT structure, acting/vacancy behavior and approval-chain preview while `LEGACY` remains authoritative.

### Phase 3 — shadow resolver

- enable only the reviewed selected scope;
- resolve using current explicit model and ORG-004 in parallel;
- compare results without changing transactions;
- investigate mismatches using authoritative YSQ structure;
- require zero unexplained mismatches before advancement.

### Phase 4 — controlled activation

- explicitly approve `STRUCTURE` only for selected units/workflows/date;
- preserve employee override for exceptions;
- record resolver/version used for each chain;
- preserve snapshot invariants;
- monitor and retain future-effective `LEGACY` rollback route.

### Phase 5 — structure authoritative

Only after operational proof may structural resolution become normal administration for broader scope. Legacy per-employee manager setup can then become compatibility/exception behavior according to an approved rollout decision.

Existing submitted snapshots are never recomputed during migration or rollout.

## Required planning scenarios

- Many employees share one team leader without repeated manager setup.
- Individual employee reporting exception.
- One or multiple vacant supervisory positions.
- Effective acting appointment.
- Future-dated restructure with inserted/removed hierarchy layers.
- Director leave: Secretary approves, Chair notified, Pembina not notified.
- Duplicate approver created by vacancy fallback is deduplicated.
- Higher-risk authority can block rather than climb.

## Acceptance criteria

- ORG-004-A: ordinary restructuring is configuration/data, not application source-code change.
- ORG-004-B: job profile, node, position, employee membership, and incumbency are distinct concepts.
- ORG-004-C: vacant positions remain visible and historical.
- ORG-004-D: team members derive default direct manager from structure without repetitive per-employee setup.
- ORG-004-E: employee reporting overrides are effective-dated, exceptional, and audited.
- ORG-004-F: direct-manager resolution can climb through multiple vacant supervisory positions.
- ORG-004-G: effective acting authority is honored before applicable vacancy fallback.
- ORG-004-H: sensitive authority may require acting or block instead of always climbing.
- ORG-004-I: traversal rejects cycles, invalid incumbents, and unresolved roots.
- ORG-004-J: structure/incumbency is effective-dated with historical/current/future view.
- ORG-004-K: future restructure can be drafted, validated, impact-previewed, and published before its effective date.
- ORG-004-L: semantic authority resolves to concrete employees and approval steps are snapshotted at submission.
- ORG-004-M: vacancy fallback cannot bypass self-approval/duplicate/capability validation.
- ORG-004-N: after overall final approval, leave with line/governance approval notifies one layer above the final line/governance approver under `STRUCTURE`; HC validation/approval does not redefine that target by default.
- ORG-004-O: Director leave resolves Secretary as approver and Chair as post-approval recipient; Pembina is not included by this rule.
- ORG-004-P: Organization Designer exposes nodes, positions, vacancies, incumbents, memberships, authority relationships, effective dates, and draft/publish state visually.
- ORG-004-Q: structure does not bypass RBAC or imply Super Admin authority.
- ORG-004-R: existing submitted approval snapshots are never rewritten by restructure or ORG-004 migration.

These criteria are implemented targets with automated/synthetic evidence where recorded. They are not a substitute for the pending real-configuration, SHADOW, activation, access-review and pilot evidence.

## Explicit non-goals for initial ORG-004

- generic visual workflow/BPMN builder;
- parallel approval/quorum;
- generic delegation engine beyond explicit acting authority needed by organization structure;
- payroll/grading hierarchy;
- succession planning;
- generic matrix organization without a real YSQ requirement;
- inference of authority from job-title text;
- deleting historical structure on restructure.

## Product decision summary

Accepted and implemented design direction:

```text
Structure-driven defaults
+ effective-dated nodes/positions/incumbencies
+ acting authority
+ vacancy fallback
+ explicit exception override
+ semantic authority binding
+ approval snapshot at submission
+ one-level-above final-line-authority notification after overall final approval
+ visual Organization Designer
```

The remaining work is operational, not permission to invent configuration: authoritative real structure entry/review, selected-scope SHADOW evidence, explicit STRUCTURE activation, targeted UAT/security review, monitoring, and rollback validation.