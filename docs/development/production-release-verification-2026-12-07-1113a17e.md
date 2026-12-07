# Verifikasi rilis production — `hcis-1113a17e-20261207`

**Spec ID:** OPS-MI8-REL-001 (catatan pelaksanaan)
**Tanggal:** 2026-12-07
**Operator:** agen, atas otorisasi Kepala HCM 2026-12-07 (rilis per fitur: Fitur 1 Data Kepegawaian) dan keputusan owner 2026-10-27
**Hasil:** **berhasil**; `verify OK` pada percobaan pertama, tanpa rollback, lock dilepas oleh skrip.

| | |
|---|---|
| SHA | `1113a17e408fcbd19693c9644d06aadf2b22f5e3` (merge PR #434; head `f7206df1`) |
| Rilis sebelumnya / sasaran rollback | `hcis-ba81c7d8-20261207` |
| Build | run 47769528762, bundle `hcis-1113a17e-20261207.tar.gz`, sha256 `9b4e0aac4b5bdd0350caf2fe621236e0bb18eaa989130998de6b47f26405183d`, 159 migrasi |
| Terpasang di | `/srv/hcis/releases/hcis-1113a17e-20261207` |
| Migrasi diterapkan | **`0187_decision_document_publication.sql`** (aditif: `published_at`, `published_by_account_id` nullable + satu CHECK) |
| Backup pra-rilis | `/srv/hcis/backups/pre-release/hcis-1113a17e-20261207-20261207T071325Z.dump` (49.777.512 byte, sha256 `edd33f7ab37a0a2d…`) |
| Cutover | 7 Des 2026 **14:16 WIB** (07:16 UTC), di luar jam backup 19 UTC |
| Launcher / worker | `8aaa273b625eb98f` → `aadadf4ea811b887`; `ce515fa0fafd0354` → `1537bb8dc55d7d54` |
| Worker pid | 29716 → 13481 (pid file) |
| Sehat kembali | ~40 detik |
| Lock | diambil dan dilepas; `release_lock=released` |

## Isi rilis

PR #434 — Fitur 1 Data Kepegawaian:

- **EMP-013** (`docs/domain/employee-profile.md`): Profil Saya berisi profil kepegawaian lengkap
  (`GET /employees/me/profile`, hanya diri sendiri; nomor identitas tersamar dari dokumen VERIFIED);
  menu akun memisahkan "Profil kepegawaian" dari "Pengaturan Akun SQ".
- **EMP-011 D-17..D-19** (`docs/domain/employee-documents.md`): dokumen per jenis; jenis tunggal
  wajib mengganti dokumen terverifikasi (409 `EMPLOYEE_DOCUMENT_REPLACE_REQUIRED`).
- **EMP-010 §4.5.5** (`docs/domain/employment-administration-package1.md`): HC menerbitkan PK/SK
  berberkas (`employment.manage`); pegawai terkait melihat dan mengunduh miliknya; audit
  `employment.document.published` (dengan `subjectEmployeeIds`) dan `file_read` `via: SELF`.

Ikut di `main` sebelum #434: #447 (`read_cmdline` berbatas di `release-mi8.sh`, skrip operator saja).
Rilis ini adalah rilis pertama yang memakainya: `exactly one worker` lulus tanpa macet dan log
tidak lagi berisi baris `can't open /proc/<pid>/cmdline`.

## Prasyarat yang diperiksa sebelum apply

- Rebase ke `main` pasca `ba81c7d8`/#446/#447; dua konflik (hitungan AUTH-011 → 536, L2/L3
  OPS-CLOSE-001) diselesaikan.
- Review independen keamanan/izin/audit/migrasi (agen terpisah, read-only): **tanpa blocker**;
  should-fix (pemberitahuan truncation profil, kontak darurat terpisah) dan tiga nit ditindaklanjuti
  di `98b98c2a`, diperiksa ulang tanpa blocker. Rincian di komentar PR #434.
- Lokal (PostgreSQL 16, migrasi 0001–0187): typecheck, lint (0 error), build, web 887, API 3466
  (termasuk suite AUTH-011, ORG-010, ORG-013, ADR-0008). CI "Pull Request Validation" **success**
  pada head `f7206df1` (run 47768885156).
- Preflight: lock bebas, biometric OFF, database `sqcore_hcis`, migrasi tertunda hanya `0187`.

## Verifikasi setelah cutover

Skrip: `PASS` api release, web release, api /health, api /ready, web / no-store, current symlink,
worker alive, **exactly one worker**, public /api/health, public /login, public missing asset 404 →
`verify OK`.

Dibuktikan terpisah (read-only):

- API `cwd` `/srv/hcis/releases/hcis-1113a17e-20261207/apps/api`, web `cwd` `…/apps/web/dist`;
  `current` → `releases/hcis-1113a17e-20261207`; `:3301/health` 200, `/ready` 200;
- satu worker (13481, ppid 1) = pid file; direktori lock tidak ada;
- `schema_migrations` tertinggi `0187_decision_document_publication.sql`; kedua kolom ada;
- publik: `/api/employees/me/profile` dan `/api/employees/me/decision-documents` tanpa sesi → 401;
- aset entry publik `assets/index-D3Pn0Vjx.js` memuat "Profil kepegawaian", "Pengaturan Akun SQ",
  "Menampilkan 50 baris pertama" (Fitur 1) dan "Kesiapan akun" (Fitur 2, `ba81c7d8`).

**Mode dan akun tidak berubah:** `employment_rollout_settings` 0 baris (`OFF`),
`organization_rollout_settings` 0 baris (`LEGACY`), akun 5 `active` / 74 `invited` / 2 `inactive`,
0 dokumen terbit.

## Batasan selama mode kepegawaian `OFF`

- Penerbitan PK/SK, register, dan daftar PK/SK pegawai menjawab 409 `EMPLOYMENT_HISTORY_DISABLED`;
  layar menampilkan "belum diaktifkan".
- Profil Saya (EMP-013) dan dokumen per jenis (EMP-011 D-17..D-19) **tidak** bergantung pada mode:
  aturan satu dokumen D-17 sudah berlaku.
- Asumsi `DRAFT` yang tetap: SIM jenis tunggal, penerbitan tidak dapat dibatalkan, SK kolektif
  terlihat utuh oleh setiap pegawai terkait, batas 50 baris per daftar profil dengan pemberitahuan.

## Rollback

`release-mi8.sh rollback` ke `hcis-ba81c7d8-20261207`. Bila kolom `0187` dibiarkan, build lama
menganggap PK terbit yang belum ditautkan tidak terkunci (HC dapat mengubahnya tanpa koreksi);
rollback penuh men-drop constraint lalu kedua kolom sesuai header migrasi, dengan backup di atas.
