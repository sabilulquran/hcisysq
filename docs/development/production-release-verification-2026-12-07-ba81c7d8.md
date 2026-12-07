# Verifikasi rilis production — `hcis-ba81c7d8-20261207`

**Spec ID:** OPS-MI8-REL-001 (catatan pelaksanaan)
**Tanggal:** 2026-12-07
**Operator:** agen, atas perintah owner 2026-12-07 ("B — treat Feature 2 as the full Struktur Organisasi scope … authorization to merge and perform the documented release/deploy") dan keputusan owner 2026-10-27
**Hasil:** **berhasil**, tanpa rollback. Fase `verify` dari skrip macet di `count_workers` (lihat §Temuan); pemeriksaannya diulang read-only dengan hasil lulus semua, lalu lock dilepas dengan `unlock`.

| | |
|---|---|
| SHA | `ba81c7d8e6b25eca8810ba942e49b41ae9146036` (merge PR #439) |
| Rilis sebelumnya / sasaran rollback | `hcis-3e3dace1-20261203` |
| Build | run 47750587156, bundle `hcis-ba81c7d8-20261207.tar.gz`, sha256 `9ddf35087b2c6e26eddddb3a9625fa75b0de9296bac712c4ebb860ec1ecfb8a8`, 158 migrasi |
| Terpasang di | `/srv/hcis/releases/hcis-ba81c7d8-20261207` |
| Migrasi diterapkan | **tidak ada** — `preflight`: "pending migrations: none", `migrate` no-op |
| Backup pra-rilis | `/srv/hcis/backups/pre-release/hcis-ba81c7d8-20261207-20261207T045630Z.dump` (49.710.706 byte, sha256 `fdadb91d2c066b20…`) |
| Cutover | 7 Des 2026 **11:58 WIB** (04:58 UTC), di luar jam backup 19 UTC |
| Launcher / worker | `90282ddf72dd00a7` → `8aaa273b625eb98f`; `a6c4303931f2e059` → `ce515fa0fafd0354` |
| Worker pid | 27859 → 29716 (pid file) |
| Sehat kembali | ~18 detik |
| Lock | diambil oleh `all`, dilepas dengan `unlock` 12:13 WIB; `release_lock=released`, direktori lock tidak ada lagi |

## Isi rilis

Lingkup Feature 2 Struktur Organisasi, sesuai keputusan owner 2026-12-07:

| PR | Merge | Isi |
|---|---|---|
| #437 | `e39089ea` | ORG-004 D-R8: diagnosis kesiapan approval per workflow (`GET /admin/organization/approval-readiness`, `organization.manage`); pemisahan `unresolvedManager` / `managerCandidateNotReady`; LEGACY `APPROVER_NOT_ACTIVE` dan `assignedByHc` |
| #443 | `00c88824` | ORG-008-2: `unresolvedManagerBreakdown` tiga ember, tab kesiapan dua kelompok, banner sumber approval (LEGACY/MIXED) |
| #438 | `0ccfe8ec` | ORG-004 D-R9–D-R11: `LINE_ONLY` untuk OVERTIME/PERF/TRAINING, pembaca tanpa kunci rollout mengikuti kunci yang ada, penjagaan kolom atasan lama (409 hanya bila semua pembaca `STRUCTURE`) |
| #439 | `ba81c7d8` | ORG-013-1a: kursi organ berpejabat yang belum siap menahan, Plt layak dicoba lebih dulu; layar kursi kasbon memakai resolver runtime |

Review independen satu putaran per PR tercatat sebagai komentar di masing-masing PR. Tidak ada
migrasi. `main` juga memuat #444 (OPS-MI8-SUP-002, skrip operator dan dokumen, tanpa kode aplikasi)
dan #445 (dokumen) yang di-merge sesi lain sebelum #437; isi aplikasi rilis ini terhadap
`3e3dace1` hanya keempat PR di atas.

**Tidak ada perubahan kebijakan:** `organization_rollout_settings` tetap **0 baris** (semua `LEGACY`)
dan status akun tetap 5 `active`, 74 `invited`, 2 `inactive` — dibaca ulang sesudah rilis. Jalur yang
diubah #438/#439 baru berlaku setelah ada baris `STRUCTURE`.

## Prasyarat yang diperiksa sebelum apply

- CI "Pull Request Validation" hijau untuk setiap PR pada basis finalnya sebelum merge; suite
  terintegrasi lokal (API 3.453 + break-glass 8 terpisah, web 877, typecheck, build) lulus.
- `release-mi8.sh` dari `origin/main` (memuat `restart_worker` OPS-MI8-SUP-002). Blok singleton
  worker **belum dipasang** di perangkat (§5 dokumen itu); `restart_worker` versi baru tetap
  kompatibel dengan worker lama karena worker menulis pid file sendiri.
- Tidak ada lock; biometric OFF; database `sqcore_hcis`; tidak ada sesi operator lain.
- 04:55 UTC — di luar jam backup.

## Dry-run, gerbang kandidat, cutover

```
target is current origin/main
bundle ok: hcis-ba81c7d8-20261207 sha256=9ddf3508… migrations=158
release_lock=free  current_release=hcis-3e3dace1-20261203  biometric_collection=OFF
pending migrations: none
preflight OK
trip-002 gate: uang saku dinas is OFF on the device and no advance is left stranded
candidate_gate=PASS (7/7)
worker_stop pid=27859 … worker_start pid=29716 after 1s
running_release=hcis-ba81c7d8-20261207 after ~18s
```

## Verifikasi setelah cutover

Dari skrip: `PASS api release`, `web release`, `api /health`, `api /ready`, `web / no-store`,
`current symlink`, `worker alive`. Sisanya diulang read-only (lihat §Temuan):

- API `cwd` `/srv/hcis/releases/hcis-ba81c7d8-20261207/apps/api`, web `cwd` `…/apps/web/dist`;
  `current` → `releases/hcis-ba81c7d8-20261207`;
- `:3301/health` 200, `:3301/ready` 200, `:3201/` `Cache-Control: no-store`;
- tepat satu worker (pid 29716, ppid 1) menurut `ps`, dihitung dua kali berjarak 5 detik; pid file 29716;
- publik `/api/health` 200, `/login` 200, `/assets/does-not-exist.js` 404;
- aset entry publik `assets/index-CrXcksTo.js` sama dengan aset di rilis dan memuat
  "Kesiapan akun & izin"; `apps/api/dist/modules/organization/read-model.js` memuat
  `unresolvedManagerBreakdown`.

## Temuan

**`count_workers` di fase `verify` dapat macet.** Fungsi itu membaca `/proc/*/cmdline` setiap proses
dengan `tr`; satu pembacaan tidak pernah kembali (`tr` pid 3945, 100% CPU sekitar 10 menit, di bawah
`sh -s` pid 3003/2940 sesi SSH verify). Owner menghentikan tunggu; hanya ketiga proses itu yang
di-KILL sesudah baris perintahnya diperiksa — aplikasi dan worker 29716 tidak tersentuh, tidak ada
rollback. Akibatnya skrip berhenti sebelum `lock_release`, sehingga lock dilepas dengan
`release-mi8.sh unlock --apply`. `worker_pids()` (dipakai `restart_worker`) memakai pola yang sama
dan kebetulan lolos pada rilis ini. Perbaikan yang disarankan (belum dikerjakan, OPS-MI8-SUP-002):
batasi pembacaan per proses (`timeout`, atau baca hanya pid dari `ps -A -o pid,args`, yang pada
rilis ini kembali seketika).

Log lokal skrip: `mi8-release-hcis-ba81c7d8-20261207-20261207T045548Z-all.log` dan
`…-20261207T051305Z-unlock.log` di workstation operator (tidak di-commit).
