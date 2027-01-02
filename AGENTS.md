# HCIS YSQ Engineering Rules

## Permanent production-VPS staging retirement

Staging of HCIS and of the SQ Hub platform on the production VPS was permanently retired by owner decision on 2 October 2026. Production-only is the intended topology. Do not recreate, deploy, enable, or infer a requirement for staging from historical files, backups, Docker resources, workflows, or documentation. Reintroduction requires a new explicit owner decision and a new deployment plan.

Operational source of truth: `docs/operations/permanent-staging-retirement-2026-10-02.md`.

Dokumen ini berlaku untuk manusia, ChatGPT, Codex, dan automation lain yang mengubah repository.

## 1. Source of truth

Urutan otoritas:

1. Keputusan produk dan domain di `docs/product/` dan `docs/domain/`.
2. Kontrak HTTP di `docs/api/openapi.yaml`.
3. ADR berstatus Accepted di `docs/architecture/adr/`.
4. Automated test.
5. Implementasi kode.
6. Legacy HCIS sebagai referensi discovery.

Bila sumber-sumber tersebut bertentangan, jangan menebak. Perbarui specification/ADR atau eskalasi keputusan produk.

## 2. Canonical repository

`sabilulquran/hcisysq` adalah repository development canonical setelah transfer GitHub. Repository lama `imadjinasi/hcisysq` mengalihkan ke repository organisasi tersebut.

- Frontend canonical: `apps/web`.
- Target API: `apps/api`.
- Domain rules: `packages/domain` ketika mulai diimplementasikan.
- Shared contracts: `packages/contracts` ketika dibutuhkan.

`imadjinasi/hcis-ysq-foundation` adalah design/reference archive. Jangan membuat fitur baru di sana dan jangan merge history repository tersebut ke canonical repo.

Production runtime sejak 2027-01-02: **VPS `sqsuite` di PC server `sq-server`** (Ubuntu, systemd, PostgreSQL 18; runbook `runbooks/server-sqsuite.md` di repo `sq-core-ops`). Release HCIS adalah direktori `/srv/hcis/releases/hcis-<sha8>-<yyyymmdd>`; unit `sq-hcis` dan `sq-hcis-web` berjalan dari symlink `/srv/hcis/current`. Mi8VPS (ponsel) tidak lagi menjalankan SQ Suite: layanannya dihentikan dan datanya dibekukan sebagai jalur kembali; jangan menyalakannya lagi. VPS berbayar lama (Docker Compose + GHCR) sudah dihentikan.

- Release flow: `docs/development/server-hcis-release.md` (OPS-SRV-REL-001). Sejak 2027-01-02 production berjalan di VPS `sqsuite` (PC server), bukan lagi di Mi8VPS. CI hanya membangun bundle (`build-mi8-release.yml`, `platform` bawaan linux/amd64); operator merilis dengan `scripts/server/release-server.sh` (dry-run default). `scripts/mi8/release-mi8.sh` dan `docs/development/mi8vps-hcis-release.md` (OPS-MI8-REL-001) tinggal sebagai rujukan: gate dan alasannya tetap berlaku, tetapi alatnya tidak lagi bisa merilis. Sejak keputusan owner 2026-10-27, `--apply` berjalan tanpa menunggu persetujuan owner, dengan gate teknis yang tetap wajib: dry-run bersih dulu, backup database sebelum migration, gate kandidat lolos, rollback segera bila verifikasi gagal, tidak pernah pada jam 19 UTC (jam backup), dan hasilnya dilaporkan sesudahnya.
- Jalur deploy VPS lama (`deploy-production.yml`, `publish-staging-images.yml`, `activate-mobile-attendance.yml`, `uat-account-hygiene.yml`, `integration-validation.yml`, `scripts/deploy-vps.sh`, `scripts/verify-vps.sh`, Dockerfile aplikasi, `infra/docker-compose.vps.yml`, stub staging, dan konfigurasi Caddy) sudah **dihapus** dari repository pada 2026-11-04. Image GHCR `hcisysq-api`/`hcisysq-web` tidak dipakai production. Jangan membuat ulang jalur tersebut; satu-satunya jalur production adalah OPS-MI8-REL-001. Docker hanya dipakai untuk database lokal (`infra/docker-compose.local.yml`) dan di dalam `scripts/mi8/build-release.sh`.
- Kesiapan HCIS untuk dibuka ke seluruh pegawai dicatat di `docs/development/hcis-closure-list.md` (OPS-CLOSE-001), melengkapi gate `docs/operations/hcis-readiness-gates-2026-10-16.md` (OPS-READY-001). Jangan menyatakan sebuah butir siap tanpa bukti bertanggal; "sudah di-merge" bukan "sudah dirilis", dan "sudah dirilis" bukan "sudah pernah dipakai". Perbarui daftar itu dalam perubahan yang sama ketika salah satu butirnya berubah status.
- Perubahan production (unit, release, database, env di VPS `sqsuite`) mengikuti gate teknis di atas dan dilaporkan ke owner sesudahnya (keputusan owner 2026-10-27); perubahan data production wajib dry-run bersih dan jalur rollback yang jelas. Inspeksi read-only via ssh ke `sqsuite` selalu diperbolehkan.
- Runbook operasional of record: `runbooks/server-sqsuite.md` di repo `sq-core-ops`. Google Doc "Mi8VPS Platform Runbook" adalah catatan masa server ponsel.

Dokumen `docs/development/vps-deployment.md`, `github-vps-production-deployment.md`, dan `github-org-transfer-readiness.md` adalah catatan historis VPS lama (Docker/GHCR).

## 3. Documentation first

- Fitur baru harus mempunyai specification ID sebelum implementasi.
- Perubahan perilaku wajib memperbarui dokumentasi dalam perubahan yang sama.
- Workflow harus menjelaskan actor, precondition, input, state, transition, permission, audit event, dan failure behavior.
- Field dan istilah domain harus konsisten dengan `docs/domain/glossary.md`.
- Asumsi yang belum diverifikasi harus ditandai `DRAFT`, `DISCOVERY`, atau `TBD`.
- MVP mengikuti `docs/product/mvp.md`.

## 4. Architecture boundaries

- Frontend tidak boleh memuat aturan payroll, approval, authorization, saldo cuti, atau keputusan bisnis lain.
- Frontend berkomunikasi melalui kontrak API; jangan mengakses tabel production secara langsung.
- Domain logic tidak boleh bergantung langsung pada HTTP framework, database client, object storage, queue, email, atau vendor SDK.
- Integrasi eksternal berada di adapter/infrastructure layer.
- Jangan memperkenalkan microservice tanpa ADR.
- Portabilitas database dicapai melalui konfigurasi/adapter, bukan dukungan beberapa database sekaligus.

## 5. MVP boundaries

- Reimbursement berada setelah MVP; REIMB-001 Paket 1 dibangun atas instruksi owner 2026-11-11 ("selesaikan dulu semua PRD HCIS"), `docs/domain/reimbursement.md`. Pembayarannya di luar payroll; penyerahan ke payroll hanya di balik saklar `DRAFT` yang mati.
- Reimbursement pengadaan atas nama yayasan adalah REIMB-002, `docs/domain/procurement-reimbursement.md` — **masih `DRAFT`, belum boleh diimplementasikan** sampai owner menjawab §13.
- Penjagaan atas honorarium yang dibayar dari kehadiran adalah PAY-004, `docs/domain/honorarium-attendance-guard.md` — **masih `DRAFT`, belum boleh diimplementasikan** sampai owner menjawab §15.
- MVP payroll scope hanya import/validation data payslip dan employee read-only access.
- Jangan membangun payroll calculation engine untuk memenuhi layar payslip MVP. PAY-001/PAY-002 tidak boleh diam-diam menghitung ulang nilai impor.
- **Pengecualian PAY-003:** payroll calculation engine pasca-MVP diizinkan sebagai modul tersendiri melalui ADR-0003 (ACCEPTED) dan `docs/domain/payroll-calculation-v1.md`. Sampai parallel run lulus, PAY-001/PAY-002 tetap jalur slip resmi.
- Approval chain mengikuti snapshot-on-submit behavior di `docs/domain/workflows/approval-engine.md`. Production masih berjalan pada mode `LEGACY` (`organization_rollout_settings` kosong), sehingga seluruh rantai persetujuan berdiri di atas `employees.direct_manager_employee_id` dan `organizational_units.leave_approver_employee_id`; keduanya gagal tertutup bila kosong. Posisi datanya ada di OPS-CLOSE-001 §5 W1–W2.

## 6. AI-assisted workflow

Implementation owner dapat mengerjakan kode melalui chat/GitHub-assisted editing. Codex Local diprioritaskan untuk execution loop yang membutuhkan environment nyata: install, lint, typecheck, test, migration, build, dan browser smoke test.

Baca `docs/development/ai-assisted-workflow.md` sebelum menyerahkan verification/fix loop ke agent lokal.

## 7. Quality gates

Sebelum merge:

- acceptance criteria terpenuhi;
- typecheck, lint, test, dan build lulus di environment yang benar-benar menjalankannya;
- setiap permission baru memiliki automated test;
- state transition penting menghasilkan audit event;
- migration memiliki rollback/recovery plan;
- kontrak API dan client tetap sinkron;
- error, loading, empty, forbidden, dan mobile state diperiksa;
- setiap alur bertahap mengikuti **satu langkah per layar** (UX-FLOW-001, [`docs/design/sq-step-flow.md`](https://github.com/sabilulquran/SQ-Hub/blob/main/docs/design/sq-step-flow.md) di repository `SQ-Hub`, keputusan owner 2026-11-20): `Lanjutkan` menggantikan layar langkah sebelumnya dan tidak pernah menumpuk ringkasan, form lanjutan, atau tombol kirim di bawahnya; langkah disimpan di `?langkah=` (`useWizardStep`, `WizardSteps`, `WizardDone`); alur lama yang masih bertumpuk dicatat di `docs/development/step-flow-audit-2026-11-20.md` dan diperbaiki saat disentuh;
- setiap daftar, tabel, dan dropdown record baru atau yang diubah mengikuti `docs/development/list-pagination-standard.md` (ENG-LIST-001): data yang bertumbuh memakai pagination server-side (`page`/`pageSize` default 25 maks 100 dengan `total`, atau kursor untuk log bervolume tinggi), tidak ada `LIMIT`/`slice` yang memotong diam-diam, filter dan scope otorisasi dijalankan sebelum `LIMIT`, dropdown di atas 50 opsi atau berisi pegawai memakai pencarian typeahead, dan setiap pengecualian ditulis di specification;
- dokumentasi diperbarui;
- tidak ada secret atau data pribadi pada diff.

Jangan menyatakan quality gate lulus hanya berdasarkan inspeksi statis.

## 8. Security and privacy

- Jangan commit `.env`, token, credential, database dump, dokumen pegawai, foto absensi, slip gaji production, atau data payroll production.
- Jangan log password, token, nomor identitas lengkap, rekening, nominal sensitif, atau isi dokumen.
- Terapkan least privilege pada role aplikasi, database, storage, dan deployment.
- Auth, permission, audit, payslip/payroll, atau migration membutuhkan review tambahan.

## 9. Pull request discipline

- Satu pull request mempunyai tujuan dan scope yang jelas.
- Sertakan specification ID, risiko, perubahan database, bukti test, dan langkah rollback bila relevan.
- Jangan mencampur refactor besar dengan perubahan perilaku tanpa alasan kuat.
- Jangan menonaktifkan test untuk meloloskan perubahan.
- Jangan force push ke `main`.

## 10. Istilah dan struktur

Istilah dan struktur ekosistem ditetapkan di repository `sabilulquran/SQ-Hub`: [ADR-0014](https://github.com/sabilulquran/SQ-Hub/blob/main/docs/architecture/adr/0014-sq-suite-ecosystem-structure.md) (ACCEPTED 2026-11-16) dan peta hidupnya [`docs/product/struktur-sq-suite.md`](https://github.com/sabilulquran/SQ-Hub/blob/main/docs/product/struktur-sq-suite.md) (STRUKTUR-001). Lima istilah, satu arti:

- **SQ Suite** — seluruh ekosistem aplikasi Yayasan Sabilul Qur'an. Istilah "SQ Core" tidak dipakai lagi.
- **SQ Hub** — halaman awal dan peluncur aplikasi di `hub.sabilulquran.or.id`; bukan nama keseluruhan.
- **Portal** — pintu masuk satu kelompok pengguna: Portal Admin, Portal Pegawai, Portal Organ, Portal Keluarga, Portal Pelamar, Situs publik.
- **Aplikasi** — sistem yang mengurus satu bidang dan memegang data serta aturannya: HCIS, Aset SQ, Karir SQ, Kirim SQ, dan lainnya. Aplikasi lain tidak pernah disebut "modul".
- **Modul** — bagian di dalam satu aplikasi, misalnya Cuti dan Payroll di dalam HCIS.

Aturan pakai:

- "Platform SQ Hub" hanya dipakai di dokumen teknis untuk layanan bersama di repository `SQ-Hub`: SQ Hub (halaman awal dan peluncur), Akun SQ, Admin SQ, Direktori Organisasi. Sebut bagiannya dengan namanya bila yang dimaksud hanya salah satunya, dan jangan menulis "SQ Hub" untuk keseluruhan ekosistem.
- Daftar aplikasi SQ Suite dan statusnya hanya ada di STRUKTUR-001. Dokumen HCIS menautkan ke sana dan tidak menyimpan salinan. Modul HCIS dicatat di `docs/product/hcis-capability-map.md`.
- Nama teknis tidak berubah: nama repository, skrip server (`sq-core-launch.sh`, `sq-core-worker.sh`), nama database (`sqcore_*`), client ID, env key, ID spesifikasi, nama berkas, dan identifier kode.
- ADR dan spesifikasi berstatus ACCEPTED, catatan verifikasi release, dan log operasi adalah catatan lama dan tidak ditulis ulang. Saat membacanya, "SQ Core" berarti SQ Suite, dan "Ringkasan Yayasan" berarti wajah Laporan di Portal Organ (ADR-0014 D8).
- Dokumen hidup (README, AGENTS, `docs/product/`, glossary, overview) dan teks yang dilihat pengguna memakai istilah baru.