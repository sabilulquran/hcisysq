# Dokumentasi HCIS YSQ

Dokumentasi ini adalah spesifikasi kerja, bukan arsip pasif. Perubahan perilaku harus mengubah dokumen dan test yang terkait.

## Istilah dan struktur SQ Suite

HCIS adalah satu aplikasi di SQ Suite, ekosistem aplikasi Yayasan Sabilul Qur'an. Istilah SQ Suite, SQ Hub, Portal, Aplikasi, dan Modul ditetapkan di [SQ-Hub ADR-0014](https://github.com/sabilulquran/SQ-Hub/blob/main/docs/architecture/adr/0014-sq-suite-ecosystem-structure.md); daftar aplikasi, portal, dan statusnya hanya ada di [`docs/product/struktur-sq-suite.md`](https://github.com/sabilulquran/SQ-Hub/blob/main/docs/product/struktur-sq-suite.md) (STRUKTUR-001) pada repository `SQ-Hub`. Ringkasannya untuk repository ini ada di `AGENTS.md` §10 dan `domain/glossary.md`. Dokumen lama yang menulis "SQ Core" bermaksud SQ Suite.

## Urutan membaca

Untuk pekerjaan setelah MVP freeze, mulai dari checkpoint agar tidak mengulang audit yang sudah selesai:

1. `product/mvp-release-checkpoint.md`
2. `product/mvp.md`
3. `product/scope.md`
4. `product/roadmap.md`
5. `product/feature-parity.yaml`
6. `product/vision.md`
7. `domain/glossary.md`
8. `domain/access-model.md`
9. `domain/roles-permissions.md`
10. specification/workflow modul yang akan dikerjakan, termasuk `domain/employee-import.md` untuk EMP-004
   - untuk Organization Directory publishing, baca `domain/organization-directory-publishing.md` (ORG-006) setelah ORG-002/ORG-004.
   - untuk simplifikasi operasi attendance, baca `domain/attendance-operational-simplification.md` (ATT-011).
   - untuk finalisasi Manajemen ADMS, baca `domain/attendance-adms-operational-management.md` (ATT-012).
   - untuk administrasi kepegawaian klasik, baca `domain/employment-administration.md` (EMP-005 s.d. EMP-010), lalu Package 1 di `domain/employment-administration-package1.md` dan rencana implementasinya.
   - untuk payroll calculation engine discovery, baca `domain/payroll-engine-discovery.md` (PAY-003); PAY-001/PAY-002 tetap current operational boundary.
   - untuk payroll v1, baca `domain/payroll-legacy-flow-audit.md` (audit alur spreadsheet + keputusan owner), `domain/payroll-calculation-v1.md` (ACCEPTED; parameter bertanda `DRAFT` menunggu konfirmasi), dan `architecture/adr/0003-payroll-calculation-in-hcis.md` (ACCEPTED 2026-10-27).
   - untuk pemeriksaan kesiapan data pegawai sebelum periode payroll bulanan dibuka, baca `domain/payroll-readiness.md` (PAY-005) setelah `domain/payroll-calculation-v1.md` §5.4 dan §6.
   - untuk penjagaan atas honorarium yang dibayar dari kehadiran (honorer/lepas), baca `domain/honorarium-attendance-guard.md` (PAY-004, `DRAFT`, belum boleh diimplementasikan) setelah `domain/payroll-calculation-v1.md` §5.2.
   - untuk reimbursement pengadaan atas nama yayasan, baca `domain/procurement-reimbursement.md` (REIMB-002, `DRAFT`, belum boleh diimplementasikan) setelah `domain/reimbursement.md` dan `domain/employee-assets.md`.
   - untuk multi-company/legal entity, baca `domain/multi-company-organization.md` (ORG-007).
   - untuk akses Panel Organ Yayasan bagi Employee dan governance summary HCIS (wajah Laporan) yang dibaca Portal Organ (SQ-Hub ADR-0012; sebelumnya "Ringkasan Yayasan" di SQ-Hub ADR-0009), baca `domain/foundation-board-governance-summary.md` (ORG-010, ACCEPTED) setelah `domain/foundation-board-dashboard.md` (ORG-003).
   - untuk daftar pegawai yang dilihat Organ Yayasan di portal, baca `domain/organ-employee-list.md` (ORG-014, ACCEPTED).
   - untuk akun Organ Yayasan sebagai approver struktural, baca `domain/organ-account-approver.md` (ORG-013, ACCEPTED); Portal Organ ditetapkan di SQ-Hub ADR-0012 dan ORGAN-IMPL-001; `product/organ-portal-concept.md` (GOV-001) kini hanya catatan diskusi.
   - untuk evidence benchmarking SemartHRIS dan guardrail yang tidak boleh dicopy, baca `product/semarthris-benchmark-2026-09-22.md`.
11. `architecture/system-context.md`
12. ADR yang relevan
13. `api/openapi.yaml`
14. security dan testing guidance

`product/mvp-release-checkpoint.md` adalah durable evidence anchor untuk MVP yang diverifikasi pada 2026-08-22. Jangan menganggap docs-only commit setelah verified application SHA sebagai aplikasi baru yang sudah diuji/deploy. Jika runtime code berubah setelah checkpoint, lakukan targeted verification untuk area yang terdampak dan buat checkpoint baru bila perlu.

Untuk frontend, baca juga:

- `design/brand-guideline.md`
- `design/ui-guidelines.md`
- `design/ui-foundation.md`
- `domain/attendance-adms-operational-management.md` untuk arsitektur operasional Manajemen ADMS (ATT-012)
- `domain/attendance-adms-capability-matrix.md` untuk master capability matrix ADMS yang disepakati
- `domain/attendance-adms-user-experience.md` untuk baseline GUI/UX ADMS dan kamus bahasa user
- `domain/attendance-device-admin-information-architecture.md` hanya sebagai historical IA yang disupersede ATT-012
- `domain/attendance-device-admin-verification.md` untuk bukti implementasi/deployment ATT-006 dan physical safe-name canary yang sudah terverifikasi

Untuk ATT-005 fingerprint/WDMS, baca juga:

- `domain/attendance-wdms-implementation-plan.md` untuk delivery wave ATT-005;
- `domain/attendance-wdms-package1-non-biometric-completion.md` untuk non-biometric operations package;
- `domain/attendance-wdms-package2-biometric-control-plane.md` untuk encrypted-vault readiness, lifecycle review, key rotation procedure, dan fixed biometric hardware boundary;
- `domain/attendance-wdms-package3-operations-closure.md` untuk Work Code/message planning, export, offline ATTLOG import, saved filters, safe queue maintenance, capability matrix, dan final Package 3 closure semantics;
- `api/attendance-adms-biometric-control-plane.openapi.yaml` untuk kontrak API metadata-only Package 2;
- `api/attendance-adms-wave3.openapi.yaml` untuk kontrak API operasi Package 3 yang tetap fail-closed terhadap hardware yang belum terverifikasi.

## Engineering standards

- `development/list-pagination-standard.md` — ENG-LIST-001 (BERLAKU untuk HCIS sejak 2026-10-26): aturan pagination, kontrak `page`/`pageSize`/kursor, pengecualian, dan penegakan untuk setiap daftar di aplikasi SQ Suite.
- `development/list-pagination-audit-2026-10-24.md` — audit daftar panjang di HCIS, platform SQ Hub, Aset SQ, Karir SQ, SPMB SQ, dan Keluarga SQ beserta paket perbaikan berprioritas.

## Deployment dan repository operations

- `development/hcis-closure-list.md` — OPS-CLOSE-001: daftar penutupan sebelum HCIS dibuka ke seluruh pegawai. Satu daftar yang menyatakan posisi tiap butir dengan bukti bertanggal, memakai lima status (Belum selesai, Selesai belum dirilis, Dirilis belum aktif, Aktif belum diuji, Sudah diuji) dan memisahkan cakupan wajib pra-pembukaan dari pengembangan lanjutan. Melengkapi gate `operations/hcis-readiness-gates-2026-10-16.md` (OPS-READY-001), tidak menggantikannya.
- `operations/hcis-opening-criteria-and-pilot-plan-2026-11-23.md` — OPS-OPEN-001: kriteria go/no-go pembukaan HCIS (gerbang pintu G1–G13 dan lapisan per modul, masing-masing sebagai pertanyaan ya/tidak dengan pemeriksa dan caranya), urutan prasyarat yang tidak dapat dibalik, serta rencana pilot terbatas satu unit beserta ukuran keberhasilan, syarat berhenti, dan jalan mundurnya. Melengkapi `development/hcis-closure-list.md` (OPS-CLOSE-001, posisi tiap butir) dan `operations/hcis-readiness-gates-2026-10-16.md` (OPS-READY-001, penilaian gate); keputusannya sendiri ditandatangani di `operations/go-live-decision-record-template.md` (OPS-GOLIVE-001).
- `development/server-hcis-release.md` — OPS-SRV-REL-001: satu-satunya release flow production sejak 2027-01-02 (VPS `sqsuite` di PC server, bundle linux/amd64, `scripts/server/release-server.sh`).
- `development/mi8vps-hcis-release.md` — OPS-MI8-REL-001: release flow Mi8VPS (bundle linux/arm64, `scripts/mi8/release-mi8.sh`). Tidak lagi dipakai merilis sejak production pindah; tetap rujukan untuk gate yang sama di alat server. Sejak keputusan owner 2026-10-27 release berjalan tanpa menunggu persetujuan owner, dengan dry-run, backup sebelum migration, gate kandidat, rollback bila verifikasi gagal, tanpa jam 19 UTC, dan laporan sesudahnya.
- `development/production-release-verification-*.md` — bukti tiap release production.
- `operations/permanent-staging-retirement-2026-10-02.md` — staging dihentikan permanen; production-only.
- Historis (VPS Docker/GHCR lama, sudah dihentikan; workflow dan script-nya dihapus 2026-11-04): `development/vps-deployment.md`, `development/github-vps-production-deployment.md`, `development/github-org-transfer-readiness.md`, `development/vps-dev-deployment.md`. Jangan dipakai sebagai prosedur release.

## Status dokumen

- `DRAFT` — isi awal, belum disetujui.
- `DISCOVERY` — sedang diekstrak dan dibandingkan dengan implementasi sebelumnya.
- `PROPOSED` — keputusan diajukan, belum menjadi aturan wajib.
- `ACCEPTED` — menjadi acuan implementasi.
- `ACTIVE` — foundation/direction yang sedang berlaku.
- `VERIFIED` — implementation/operational evidence untuk scope dokumen sudah dicatat tanpa menyatakan scope induk lain selesai.
- `VERIFIED MVP BASELINE` — perilaku/slice MVP sudah memiliki implementation + verification evidence yang dirujuk checkpoint; bukan pernyataan Pilot/Production Ready.
- `VERIFIED COMPLETE` — completion criteria dokumen tersebut sudah dipenuhi pada checkpoint yang disebutkan.
- `SUPERSEDED` — digantikan dokumen/ADR lain.

## Konvensi specification ID

```text
AUTH-###
EMP-###
ORG-###
ATT-###
LEAVE-###
APR-###
PAY-###
LOAN-###
PERF-###
TRAIN-###
DOC-###
REIMB-###
NOTIF-###
MIG-###
SEC-###
```

ID tidak boleh digunakan ulang untuk perilaku berbeda.

## Definition of ready

Sebuah item siap diimplementasikan ketika minimal memiliki:

- actor;
- tujuan pengguna;
- precondition;
- input dan validasi;
- happy path;
- failure/forbidden behavior;
- permission;
- audit event;
- notification behavior bila ada;
- acceptance criteria;
- dependency dan migration impact.

## Pemeliharaan

Dokumentasi tidak boleh dibiarkan tertinggal dari implementasi. Pull request yang mengubah perilaku tanpa memperbarui spesifikasi dianggap belum selesai.

Setelah MVP freeze, perubahan post-MVP tidak boleh diam-diam mengubah frozen domain boundary. Jika requirement baru bertentangan dengan checkpoint/specification yang sudah verified, ubah specification secara eksplisit dan catat migration/authorization/regression impact-nya.
