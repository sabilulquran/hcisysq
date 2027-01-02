# Mi8VPS HCIS release flow (OPS-MI8-REL-001)

> **2027-01-02: production no longer runs on Mi8VPS.** SQ Suite moved to the VPS `sqsuite` on the PC
> server, and HCIS is released with `scripts/server/release-server.sh`
> ([`server-hcis-release.md`](server-hcis-release.md), OPS-SRV-REL-001). On the phone the SQ Suite
> services are stopped and a switch file makes the launcher refuse, so `release-mi8.sh` stops at its
> cutover; do not remove the switch. This document stays as the reference for the gates both tools
> share (§4.2.1, §4.5, §4.5a) and as the record of how releases ran until then.

**Status:** SUPERSEDED for production on 2027-01-02 (see above). Until then: ACTIVE — the scripts are dry-run by default. The first `--apply` release
(`hcis-3b670849-20261016`, main `3b67084`) was cut on 2026-10-16 with owner approval; evidence is in
`production-release-verification-2026-10-16.md`. Since the owner decision of 2026-10-27, `--apply`
runs **without asking the owner first**; the technical gates stay mandatory (dry-run first, database
backup before migrations, candidate gate, immediate rollback when verification fails, never during
the 19 UTC hour) and every run is reported afterwards in a dated verification note.
**Prepared:** 2026-10-15
**Updated:** 2026-12-10 — `migrate-dryrun` (§4.5a): pending migrations are rehearsed on a restored
copy of the pre-release backup before `migrate` touches the live database. Until then this was a
one-off script run by hand (`hcis-e747957c-20261210`).
**Supersedes for production:** `vps-deployment.md`, `github-vps-production-deployment.md`,
the old `deploy-production.yml` workflow (all old-VPS Docker/GHCR; retired, and removed from the
repository on 2026-11-04).
**Operational runbook of record:** Google Doc "Mi8VPS Platform Runbook". This file is the repository
specification for the HCIS part of it.

## 1. Context

The old paid VPS (Docker Compose, GHCR images, the former `scripts/deploy-vps.sh`) is terminated. HCIS
production runs on Mi8VPS: an Android phone with an Ubuntu chroot at `/data/local/ubuntu26`, no
Docker and no systemd. Observed read-only on 2026-10-15:

| Item | Value |
|---|---|
| Release root | `/srv/hcis/releases/hcis-<sha8>-<yyyymmdd>` (inside the chroot), owned by `sqhcis` (uid 989), read-only modes (`0550` dirs, `0440` files) |
| Current release | `hcis-1f482549-20261004` (main `1f48254`); `/srv/hcis/current` symlink points at it but nothing reads the symlink |
| Release layout | `package.json`, `package-lock.json`, `node_modules/` (production deps only), `apps/api/{package.json,dist,migrations}`, `apps/web/dist` |
| Runtime | `/usr/bin/node` v22.22.1, `/usr/bin/python3` 3.14, chroot arch `aarch64` |
| Secrets | `/srv/hcis/shared/final.env` (`root:sqhcis 0640`); never copied, printed or shipped |
| API | `hcis` service, `node dist/server.js`, `127.0.0.1:3301`, health `GET /health` |
| Web | `hcis-web` service, `/srv/hcis/shared/spa_static_server.py` on `127.0.0.1:3201` (see `mi8vps-hcis-web-spa-fallback.md`) |
| Edge | `/srv/sq-hub/shared/directory-proxy.mjs` on 3180 → Cloudflare Tunnel; unchanged by releases |
| Database | Termux PostgreSQL on `127.0.0.1:5432`, database `sqcore_hcis` (from `DATABASE_URL`, ~330 MB); `pg_dump`/`psql` run as the Termux user over the local socket |
| Launcher | `/data/local/mi8vps/sq-core-launch.sh` — the `hcis` and `hcis-web` entries hardcode the release path in `workdir` and `command` (4 lines) |
| Supervisor | `/data/local/mi8vps/sq-core-worker.sh` — a long-running loop; `service_pid` hardcodes the release path for `hcis` and `hcis-web` (2 lines) and finds a process by `cwd` prefix |
| Control | `/data/local/mi8vps/sq-corectl.sh restart <svc>` sends TERM to the PID in `sq-core-pids/<svc>.pid`; the worker relaunches through the launcher within its 15 s loop |
| Migrations | Not run at API start on Mi8 (the Docker image ran `migrate.js` first; the launcher does not) |
| Access | `ssh mi8vps` (Ubuntu, non-root, Tailscale) and `ssh mi8vps-root` (Android root). GitHub-hosted runners cannot reach the device |

Two consequences drive the design:

1. **GitHub Actions cannot deploy.** The device is reachable only from the operator's machine. CI
   builds the release bundle; an operator runs the release from a workstation.
2. **The worker keeps the old `service_pid` patterns in memory.** Editing `sq-core-worker.sh` does
   not change the running loop. Unless the worker is restarted, it cannot find the new process when
   it becomes unhealthy and would launch a second copy that fails to bind. The worker must be
   restarted after its file changes. Stop it with **KILL**, not TERM: see §4.7 step 4.

## 2. Actors and permissions

| Actor | May do |
|---|---|
| Owner | Receives the report after each production release (SHA, window, migrations, verification). Since 2026-10-27 releases do not wait for owner approval |
| Operator (workstation with `ssh mi8vps`/`mi8vps-root`) | Runs `scripts/mi8/release-mi8.sh`; dry-run first, then `--apply` once every gate in §3 holds, then reports |
| GitHub Actions | Builds and checksums the bundle (`build-mi8-release.yml`). No SSH, no secrets, no production access |
| `sqhcis` (uid 989) | Owns release files; runs API, web, candidates and migrations |
| root on Mi8 | Installs releases, edits launcher/worker, restarts services, takes database backups |

## 3. Preconditions

- Target is the exact current `origin/main` SHA and PR validation is green for it.
- The bundle came from `build-mi8-release.yml` for that SHA (or `scripts/mi8/build-release.sh` on
  an arm64/Docker host) and its `RELEASE.json` names the same SHA.
- A clean dry-run (`preflight`) whose migration list has been reviewed by the operator. No owner
  approval is required (owner decision 2026-10-27); the migration list goes into the report.
- `sq-core-launch.sh` and `sq-core-worker.sh` reference exactly one HCIS release — the one the
  running `hcis` process uses — on exactly 4 and 2 lines. Anything else is drift: stop.
- `BIOMETRIC_COLLECTION_ENABLED` in `final.env` is absent or `0`.
- Ports 3391 (candidate API) and 3291 (candidate web) are free; at least 1 GiB free on `/data`.
- **One release operator per window.** No other operator is changing Mi8 (any SQ Suite application, the
  launcher, the worker, or `start-services.sh`). Before `--apply`, announce the release (app,
  SHA, window, session) in the shared operator notes. The script enforces this with the
  device-wide release lock (§4.10), which the SQ Hub, Aset SQ, Karir SQ, SPMB SQ and Keluarga SQ
  release scripts take as well; the announcement still covers the tools that do not take it yet
  (`keycloak-release.sh`, `jalurpesan-release.sh`, the `*-install.sh` scripts).
- Pending migrations are additive/backward compatible with the running release (the old release
  runs on the new schema between `migrate` and `cutover`, and again after a rollback). A
  non-additive migration needs its own reviewed recovery plan before this flow is used.

## 4. Flow

```text
build (CI, linux/arm64) → preflight → upload → backup → migrate-dryrun → migrate → candidate → cutover → verify
                                                                                         └─ on failure: rollback
```

`scripts/mi8/release-mi8.sh <phase> --bundle <tar.gz> --sha <40-hex> [--apply --confirm RELEASE_<sha8>]`.
Without `--apply` every phase is a dry run: read-only checks still run against the device and
each mutating command is printed, not executed. `all` runs the phases in order and stops at the
first failure. A migration that genuinely cannot wait for the next release runs the same phases
one at a time, with `cutover` deferred (§4.12); there is no hand-run migration path.

### 4.1 build (off-device)

`.github/workflows/build-mi8-release.yml` (manual dispatch, `target_sha` must equal `origin/main`):

1. checks out the exact SHA; runs `npm ci`, `npm run build:api`, `npm run build:web` on the amd64
   runner (TypeScript/Vite output is architecture-independent);
2. installs production `node_modules` inside `node:22.22.1-bookworm` with `--platform linux/arm64`
   (QEMU), matching the device's Node 22 and aarch64;
3. refuses the bundle if any native `*.node` addon is present (the current dependency set is pure
   JavaScript; a native addon needs an explicit review of its ABI against the chroot);
4. writes `RELEASE.json` (sha, release name, build time, node/npm versions, platform, migration
   files) and packs `hcis-<sha8>-<yyyymmdd>.tar.gz` plus `.sha256`;
5. uploads both as a workflow artifact (30-day retention). It never contacts production, so a green
   run means only "bundle built".

`MI8_PLATFORM=linux/amd64` builds the same bundle for the Intel server `sq-server` (the workflow does
not use it). On an Intel Linux host, `MI8_DEPS_MODE=native` skips Docker. `release-mi8.sh` refuses
that bundle, so it cannot reach Mi8VPS. Tried on 2027-01-02 on the `staging` VM of `sq-server` with
main `6628e0c1`: every migration ran on an empty database and `/health` answered 200.

The release date is the UTC build date. The operator downloads the artifact with
`gh run download <run-id> -n hcis-mi8-<sha8>`.

### 4.2 preflight (read-only)

Local: SHA format, `origin/main` equality, bundle checksum, `RELEASE.json` sha and name.
Remote: the running `hcis` process's release (from its `cwd`), that the launcher and worker
reference only that release on 4 and 2 lines, the target release directory does not exist yet,
free space, candidate ports free, biometric gate, the database name in `DATABASE_URL` equals the
configured one, and the list of **pending migrations** (bundle files not in `schema_migrations`).
It stops first if another operator holds the release lock (§4.10).

#### 4.2.1 Release gate: TRIP-002 uang saku (migration `0172`, SK 01.111/YSQ/VII/2026)

**Where this check lives, since 24 November 2026.** The owner decided (TRIP-002 D-22) that the
catalogue check belongs to the launch of uang saku dinas, not to every release. Migration `0183`
gives the feature a switch of its own that ships **off**; while it is off nobody can reach the
per diem path at all, and the API refuses every attempt to switch it on whose readiness check
fails — the first attempt and every one after, a switch-on that follows a switch-off included.
So an empty golongan map no longer holds back a release that has nothing to do with uang saku:
the leave fix of this week goes out with uang saku still locked.

What is left here are two **release-stopping** checks, and both are about this release:

* the first runs only when the bundle carries `0172_trip_per_diem_decree.sql`;
* the second runs on every release. With uang saku **on** it asks the whole question. With uang
  saku **off** it asks only one part of it: whether an advance that is already out has stopped
  resolving. That is not symmetry for its own sake — switching the feature off deliberately
  leaves approval, disbursement and settlement open so money already out can still be closed,
  and settlement prices the per diem from the golongan map **at settlement time**. Everything
  else (an empty catalogue, an unmapped classification, an employee with no golongan) breaks
  nobody while the two doors are shut, and is exactly what HC fills in before opening them.

All of them read their SQL from `scripts/mi8/sql/`, which is also what the test described at the
end of this section runs, so the gate and its test can never drift into two different queries.

1. **`trip_per_diem_rates` must be empty** — in `preflight`, while `0172` is still pending. A
   DRAFT-zone rate row has no golongan and no one may guess one, so the migration itself aborts;
   the gate stops the release before it gets that far. The check is `trip_002_gate_pre_migrate`,
   over `sql/trip-002-pre-migrate-gate.sql`.

2. **If uang saku is switched on, everyone who can ask for an advance must resolve to a
   golongan** — in `candidate`, after `migrate` and before `cutover`, beside the HTTP checks.
   The check is `trip_002_gate_mapped`. It first asks which tables exist, over
   `sql/trip-002-tables-present.sql`. No `trip_per_diem_golongan_map` means `0172` has not run
   here yet, there is nothing to ask about, and the gate says so and returns — that is where a
   **dry run taken before `migrate`** lands, and it is why this gate no longer has an awkward
   corner there. With the map present it reads the switch over
   `sql/trip-002-activation-state.sql`; a device that has the map but **no** switch table (one
   that has not had `0183` yet) is treated as **ON**, because on such a device the feature was
   never lockable — exactly what this gate did before the switch existed. Then it runs
   `sql/trip-002-golongan-gate.sql` and judges the findings according to the switch. That query
   asks the question **from the people**, the way
   `resolveGolongan` is asked it at runtime, and not from the catalogue; a catalogue-only check
   is satisfied by an empty catalogue and never sees someone who holds no classification at all.
   It stops the release (`FAIL`) on any of:

   | Finding | What it means |
   |---|---|
   | `CATALOGUE_EMPTY` | No ORG-011 job classification is in force today, so nobody can resolve to a golongan at all. |
   | `CLASSIFICATION_UNMAPPED <code>` | A classification in force today has no row in `trip_per_diem_golongan_map`. The first person placed in it answers 409. This is the same list the Admin screen shows as "Belum dipetakan". |
   | `EMPLOYEE_UNRESOLVED <nomor pegawai>` | An **eligible employee** resolves to no golongan today — no classification bound, or none of the bound codes is mapped. Their estimate and their new advance answer 409. |
   | `ADVANCE_UNRESOLVED <id> berangkat <tanggal>` | A **live advance** (`status NOT IN ('SETTLED', 'REJECTED', 'CANCELLED')`) resolves to no golongan **on its own `start_on`**. `resolveGolongan` settles on the departure date, which may be in the past and may name a classification that has since been closed. |

   **Eligible employee** (`DRAFT`, 2026-11-23): every employee whose `status` is `active` and
   whose `removed_at` is null — the population `loadEmployeeContext` lets through. Nothing
   further is filtered, on purpose: **the gate must be a superset of the route, never narrower.**
   In particular `management_scope` is *not* tested, because the uang muka route does not test it
   either, so an `OUTSIDE_HCIS` person with an active account really is refused 409 and really
   must appear here. An active account is likewise not required: an employee whose account is
   activated tomorrow must already have a golongan today.

   (Whether people outside HCIS management should be able to file a trip at all is a separate
   question — the business-trip route checks `MANAGED` for approvers but not for the requester.
   That is recorded as a follow-up, not decided here.)

   **Today, not the future.** The blocking questions are asked about today and about each live
   advance's own departure date. A classification that is published but takes effect later is
   reported as `WARN CLASSIFICATION_UNMAPPED_FUTURE <code> berlaku <tanggal>` and does **not**
   stop the release: it breaks nothing at cutover, and HC can map it any time before its date.
   Record the warnings in the release evidence so they are not forgotten.

   Long lists are cut at 20 rows per finding, with a `dan N lagi` line.

   **An answer that does not arrive is a failure, not a pass.** `psql` writes its errors to
   stderr and prints nothing at all to stdout — byte for byte what a world with nothing to report
   looks like. The query therefore always emits a sentinel row (`OK|GATE|…`), the gate stops if
   that row is absent, and the query's exit status is captured before it is judged. The switch
   queries carry sentinels of their own (`OK|TABLES|…`, `OK|STATE|…`) for the same reason: an
   answer that never arrived must not read as "the feature is off", which would be a silent
   pass. The same holds inside the off branch, which checks for the sentinel before concluding
   that no advance is stranded.

While uang saku is **on** and something does not resolve, per diem estimates, new advances and
settlements answer 409 `TRIP_PER_DIEM_GOLONGAN_UNMAPPED`; with an empty map that is every
employee. That is what this gate exists to prevent a release from leaving behind. While uang
saku is **off** those gaps are harmless for everyone who has not yet asked for an
advance, because the two doors into the feature are shut and answer 409
`TRIP_PER_DIEM_NOT_ACTIVE` instead — they are exactly what HC fills in before switching it on.
They are **not** harmless for an advance already out, which is why `ADVANCE_UNRESOLVED` keeps
stopping the release either way.

**There is no override.** The `--allow-unmapped-golongan` flag was withdrawn by the owner on
2026-11-20 and removed from the script; passing it now stops the run with the usage text. The
fixes are data, not code, and none of them needs a release: the golongan map in Admin → Uang Muka
Dinas → "Golongan uang saku per klasifikasi jabatan", and the ORG-011 placement of anyone listed
as `EMPLOYEE_UNRESOLVED`. How long that takes depends on what is missing — a mapping row is a
form entry, but an employee with no employment record at all needs an EMP-005 action first, which
is not a two-minute job. Fix it, re-run `candidate`, and only then cut over.

**Test.** `scripts/mi8/test-trip-002-gate.sh` runs these gates against a real PostgreSQL: it
migrates `apps/api/migrations` into a disposable schema, builds fixtures for each failing and
passing case, and drives the script's own `BEGIN trip-002-gate` block, the same way
`test-release-lock.sh` drives the release-lock block. It never contacts the device. Among its
cases is the decision itself: one and the same empty golongan map stops the release while uang
saku is on and lets it through while uang saku is off. The other half — what holds a switch-on,
and what the lock shuts — is `apps/api/test/trip-per-diem-activation.postgres.test.ts`. CI runs
both on every pull request; locally the gate test needs an empty loopback database it may create
schemas in:

```sh
HCIS_GATE_TEST_DATABASE_URL=postgres://hcis@127.0.0.1:5432/hcis_mi8_gate_test \
  bash scripts/mi8/test-trip-002-gate.sh
```

Informational, and **pre-migrate only** (after `0172` the column is `wilayah`, not `zone`):

```sql
-- How many advances are mid-flight; their zone is mapped to a wilayah deterministically.
SELECT status, zone, count(*) FROM trip_advances
 WHERE status NOT IN ('SETTLED', 'REJECTED', 'CANCELLED') GROUP BY 1, 2;
```

Record its result in the release evidence either way.

### 4.3 upload

`scp` the bundle to `mi8vps:/tmp/`, then as root: verify sha256, extract into
`releases/<name>.partial`, check `RELEASE.json`, `chown -R 989:989`, set read-only modes, rename to
`releases/<name>`. Refuses to overwrite an existing release directory. Upload does not affect the
running services.

### 4.4 backup (always, before migrate)

`pg_dump -Fc` of the HCIS database as the Termux user, copied to
`/srv/hcis/backups/pre-release/<name>-<stamp>.dump` (`root:root 0600`) with a `.sha256` file, then
`pg_restore --list` to prove the archive is readable. A marker records the dump for the release;
`migrate` refuses to run without a marker younger than 6 hours. The daily production set from
OPS-MI8-BAK-001 (19 UTC, 14 sets plus an encrypted off-host copy) is not relied on for a release:
the release backup must be taken right before migrations and kept outside the daily rotation.
`migrate-dryrun` (§4.5a) restores this same dump, so a release with pending migrations also proves
that its backup restores.

### 4.5 migrate

If `preflight` found pending migrations, runs `node dist/db/migrate.js` from the **new** release
as `sqhcis` with `final.env`, then re-lists `schema_migrations`. Each migration file runs in its own
transaction (`apps/api/src/db/migrate.ts`); a failure stops the flow with the earlier files
committed. With nothing pending the phase is a no-op. It refuses to run unless `migrate-dryrun`
passed on the **current** pre-release backup (its marker `<name>.dryrun` must equal
`<name>.marker`), so a new backup taken after the rehearsal needs a new rehearsal.

**Permission migrations open a window.** `migrate` runs before `cutover`, so between the two the
*old* build is still serving while the database already carries the new rows. A migration that adds
a permission key to an existing role is visible to that old build as a role holding a permission its
`HCIS_PERMISSIONS` allowlist does not contain, and `canDelegateRole` then refuses to grant or revoke
that role until cutover finishes. Observed on the `hcis-fcec4e6a-20261027` release for
`human_capital_admin` (DOC-001/DOC-002 §3 D-17); it lasted only as long as the gate plus cutover.

Nothing is lost and no authorization widens, but a permission migration should either be released on
its own, or split so that the build which knows the key ships one release before the grant. Adding a
*new* permission key without attaching it to a role does not open this window.

### 4.5a migrate-dryrun (rehearse the migrations on a copy)

Runs only when `preflight` found pending migrations; otherwise it is a no-op, like `migrate`. As
root on the device, touching nothing live:

1. Requires the pre-release backup of this release (§4.4): marker younger than 6 hours, dump present
   and matching its `.sha256`, release uploaded. Deletes any earlier `<name>.dryrun`, so only this
   rehearsal can produce a pass, and warns about scratch copies an interrupted run left behind.
2. Copies that dump to the Termux home (`root:root 0600` files in the chroot are not readable by
   the Termux user), creates `sqcore_hcis_dryrun_<UTC stamp>` **owned by the owner of the live
   database** (`pg_database.datdba`, today `sqcore_hcis_owner`) and restores into it with
   `pg_restore --no-privileges` (its harmless warnings are tolerated; the next check is the real
   one). The copy must hold as many `schema_migrations` rows as the live database.
3. Runs `migrate.js` of the **new** release as `sqhcis` with `final.env`, `DATABASE_URL` rewritten
   to the copy inside the `sqhcis` shell (so the URL and its password never reach a command line).
   That shell stops before `migrate.js` unless the URL now ends in the copy's name (block
   `BEGIN dryrun-env`, tested offline by `sh scripts/mi8/test-migrate-dryrun.sh`).
4. Passes when the copy gained exactly the pending count and now holds exactly the bundle's
   migrations; prints `dryrun_migrations=<before>-><after>`.
5. Drops the copy (`dropdb --force`) and the temporary dump on every exit, pass or fail (a dropped
   SSH session's SIGPIPE does not stop the cleanup). Only a name of the form
   `<db>_dryrun_<14 digits>` is ever dropped, and `MI8_HCIS_DB` and the owner must be plain
   identifiers. On a pass, and only if `<name>.marker` did not change during the rehearsal, writes
   `/srv/hcis/backups/pre-release/<name>.dryrun` (the marker the rehearsal started from).
   `migrate` requires it.

Without `--apply` the phase prints the device script, like every other mutating phase. The copy
needs about the size of the live database on `/data` for a few minutes (`sqcore_hcis` was 604 MB on
2026-12-10); `preflight`'s 1 GiB floor covers it. A failure here leaves production untouched: fix
the migration in a new release.

### 4.6 candidate gate

Starts the new release next to production, as `sqhcis`:

- API on `127.0.0.1:3391` (`final.env` with `PORT=3391`): `/health` and `/ready` must return 200
  within 90 s. The candidate starts with `MEETING_RUNNER_ENABLED=0`, so neither the CAL-001 reminder and
  WhatsApp runner nor the NOTIF-003 reminder engine (the API's only background timers, both behind that
  switch) runs in it; a candidate serves only gate requests.
- Web on `127.0.0.1:3291` with `spa_static_server.py`: `/` and `/login` 200 with `no-store`, the
  hashed entry script from `index.html` 200 with `immutable`, `/assets/does-not-exist.js` 404.

Both candidates are stopped and the ports must be closed again before the phase passes.
Logs go to `/srv/hcis/logs/candidate-<name>.log`.

### 4.7 cutover (HCIS API + web interruption, typically 15–45 s)

1. Back up `sq-core-launch.sh` and `sq-core-worker.sh` to `*.pre-<name>` (`cp -p`).
2. Generate new files by replacing the previous release name with the new one **only** in lines
   containing `/srv/hcis/releases/`. Check with `diff` that exactly 4 launcher lines and 2 worker
   lines changed, that the new files contain no other HCIS release, `sh -n` both, then install them
   atomically (`mv` of a new file, so the running worker keeps its open copy intact).
3. Point `/srv/hcis/current` at the new release (bookkeeping; the backup set records it).
4. Restart the worker: send **KILL** to the PID in `sq-core-worker.pid`, wait for it to exit, and
   start `setsid nohup /system/bin/sh sq-core-worker.sh`. Services keep running, and the new worker
   finds them healthy.
   **Do not use TERM** (OPS-MI8-SUP-001, `sq-core-ops/runbooks/ops-mi8-sup-001-worker-restart-isolation.md`).
   A worker started with `setsid` leads its own process group. When Android mksh leads a group and
   dies from an untrapped TERM, it runs `kill(0, TERM)`. That stops every service the worker
   launched into its group. On 2026-10-16 this caused 1–2.5 minute outages of HCIS, HCIS web, Hub
   web and Aset web. Keycloak is in that group now too, and it takes about 6 minutes to start. KILL
   runs no shell code, so nothing reaches the group. An earlier version of this step said TERM
   leaves the services running. That was true only while the worker was not a group leader.
5. `sq-corectl.sh restart hcis` and `sq-corectl.sh restart hcis-web`. The worker finds them
   unhealthy, cannot find a process under the new path, and launches the new release.
6. Wait up to 180 s for `:3301/health` and `:3201/` and for both processes' `cwd` to be inside the
   new release.

If step 6 fails, run `rollback`.

### 4.8 verify

Local: `:3301/health`, `:3301/ready`, `:3201/` no-store, process `cwd` inside the new release,
one `launch service=hcis*` per restart in `sq-core-worker.log`. Public
(`https://hcis.sabilulquran.or.id`): `/api/health` → `{"status":"ok"}`, `/login` 200 shell,
`/assets/does-not-exist.js` 404. Then a 10-minute watch of `sq-corectl.sh status` with no repeated
launches, and a browser login + deep-link refresh by the operator. Hub and Aset are not restarted;
confirm `hub.sabilulquran.or.id` and `aset` still answer, since Hub's worker gate depends on HCIS.

### 4.9 rollback (application only, ≤ 2 minutes)

`release-mi8.sh rollback --sha <target> --bundle <tar.gz>` restores `*.pre-<name>` launcher and
worker files, points `current` back, restarts the worker and `hcis`/`hcis-web`, and checks that the
processes run from the previous release. The previous release directory is never modified, so it is
always available. **The database is not rolled back.** Restoring the pre-release dump is a
separate owner decision (it discards data written since the backup) and follows the Mi8VPS
runbook's PostgreSQL restore procedure.

### 4.10 release lock (one operator at a time)

Added after 2026-10-16, when two sessions released `hcis-6066d5b0-20261016` in the same minute
and, earlier that day, a Hub/Aset web release restarted the worker during HCIS work. Neither
caused data loss, but two operators editing the same launcher/worker files is unsafe.

| Item | Behaviour |
|---|---|
| Lock | Directory `/data/local/mi8vps/sq-core-release.lock` with an `owner` file (`app`, `release`, `token`, `operator`, `started`). `mkdir` is atomic, so when two operators race, exactly one gets it. |
| Token | Random, stored per checkout in `$(git rev-parse --git-dir)/mi8-release-operator`. Two sessions on one workstation use different worktrees and therefore different tokens. |
| Acquire | Every `--apply` phase that changes the device (`upload`, `backup`, `migrate-dryrun`, `migrate`, `candidate`, `cutover`, `rollback`, and `all` right after preflight) takes the lock, or continues if it already holds it. |
| Check | `preflight` (also in dry run) stops with the holder's app, release, operator and age when someone else holds the lock. |
| Release | After `verify` passes, and after a successful `rollback`. `unlock` releases a lock this checkout holds (for example after a release abandoned before verify). |
| Stale lock | A lock older than 6 h (`MI8_LOCK_STALE_SECONDS`) is reported as stale but still stops the run. Remove it by hand only after confirming that nobody is releasing: `rm -f /data/local/mi8vps/sq-core-release.lock/owner && rmdir /data/local/mi8vps/sq-core-release.lock`. |
| Test | `sh scripts/mi8/test-release-lock.sh` (offline; never contacts the device). |

**Other tools on the same lock** (since 2026-12-10, `sabilulquran/sq-core-ops` PR #118, runbook
`runbooks/mi8-hub-release-gate.md` §2). `hub-release.sh` and `app-release.sh` (Aset SQ, Karir SQ,
SPMB SQ, Keluarga SQ; also reached through `karir-release.sh`, `sqapp-release.sh` and
`api-release.sh aset`) take this lock for every release and every `--check`, write the same `owner`
fields (plus `mode` and `pid`), and stop when anyone else holds it, so an HCIS release and a release
of those apps can no longer overlap. Like this script, they keep the lock after a failure past their
live migration (with a `kept=` line); `preflight` then reports it like any other holder.

Inside an HCIS window, the operator holding the lock can run a Hub or app release (or `--check`)
without giving the lock up, by passing this checkout's token:

```sh
ssh mi8vps-root "MI8_RELEASE_LOCK_TOKEN=$(tr -cd 0-9a-f <"$(git rev-parse --git-dir)/mi8-release-operator") /data/local/mi8vps/hub-release.sh hub-<sha8>-<yyyymmdd>"
```

That run neither takes nor releases the lock. If it fails after its live migration, it appends
`kept=<UTC> <release> exit <n> after live changes began` to this lock's `owner` file: check that app
before `unlock`. `keycloak-release.sh`, `jalurpesan-release.sh` and the `*-install.sh` scripts do not
take the lock yet; for them the announcement rule in §3 is still the only guard.

### 4.11 one-off data CLIs from a release

Every CLI under `apps/api/src/modules/*/cli/` is compiled into the bundle by `tsc`, so a release
ships it at `apps/api/dist/modules/<module>/cli/<name>.js`; nothing extra is packaged. Examples:
`employment/cli/employment-baseline.js` (EMP-005) and `payroll/cli/payroll-initial-load.js`
(PAY-003-MIG, `docs/domain/payroll-initial-data-load.md`).

Run one from the **running** release (prove it from the `hcis` process `cwd`, §1), as the service
user, with the production environment, and with `PATH` set inside the chroot (§5.3):

```sh
R=/data/local/ubuntu26
REL=/srv/hcis/releases/hcis-<sha8>-<yyyymmdd>
chroot "$R" /usr/bin/env PATH=/usr/bin:/bin runuser -u sqhcis -- /bin/sh -c \
  "set -a; . /srv/hcis/shared/final.env; set +a; cd $REL/apps/api && \
   node dist/modules/payroll/cli/payroll-initial-load.js --file /srv/hcis/shared/import/<file>.json \
   --actor-account <uuid>"            # dry-run; add --apply only after a clean dry-run
```

An input file with personal data (the payroll initial load is one) is copied to
`/srv/hcis/shared/import/` as `root:sqhcis 0640` for the run and deleted right after; it is never
committed, logged or left on the workstation outside the session scratch area. Take a
`pg_dump` of `sqcore_hcis` before any `--apply` (as in §4.4), and never run one during the 19 UTC
backup hour.

### 4.12 applying a migration outside a cutover

Sometimes approved work is blocked by a migration that is in `main` but not yet in production: on
2026-12-11 no role held `employment.correct` at all, so a correction HC was entitled to make could
not be made by anyone (§9, OPS-CLOSE-001 §4). The normal answer is to release: a full release is the
cheapest way to get a migration in, and waiting for the next one is almost always right. This section
is for the case where it is not — the work is approved, it is genuinely blocked by the unapplied
migration, and the next release is not close enough to wait for.

**The path is not `node dist/db/migrate.js` by hand.** It is the phases of `release-mi8.sh` that this
flow already has, run one at a time, with `cutover` left for the next release. Every phase takes the
same lock and keeps the same gates, so nothing new has to be built or trusted:

```sh
./scripts/mi8/release-mi8.sh preflight       --bundle <tar.gz> --sha <40-hex>
./scripts/mi8/release-mi8.sh upload          --bundle <tar.gz> --sha <40-hex> --apply --confirm RELEASE_<sha8>
./scripts/mi8/release-mi8.sh backup          --bundle <tar.gz> --sha <40-hex> --apply --confirm RELEASE_<sha8>
./scripts/mi8/release-mi8.sh migrate-dryrun  --bundle <tar.gz> --sha <40-hex> --apply --confirm RELEASE_<sha8>
./scripts/mi8/release-mi8.sh migrate         --bundle <tar.gz> --sha <40-hex> --apply --confirm RELEASE_<sha8>
./scripts/mi8/release-mi8.sh unlock          --bundle <tar.gz> --sha <40-hex> --apply --confirm RELEASE_<sha8>
```

The bundle is an ordinary CI bundle of `origin/main` (§4.1); `preflight` refuses any other SHA. The
release directory stays uploaded and unused until a cutover carries it, and `candidate`, `cutover`
and `verify` are not run here.

Conditions, all of them already enforced by the script except where said otherwise:

- **The pending list decides whether this path is open at all.** `preflight` prints the bundle
  migrations that are not in `schema_migrations`, and `migrate` applies *that whole list*, not the
  one file you came for. Read it before `upload`. If it holds migrations from other work that has not
  been released, this path is closed: release the bundle normally instead, so those migrations arrive
  with the build that expects them.
- **The release lock** is taken by each `--apply` phase exactly as in a release (§4.10). Because
  `verify` does not run, nothing releases the lock: run `unlock` when `migrate` is done, after
  checking the `owner` file for a `kept=` line left by a Hub or app release (§4.10).
- **A fresh backup of its own**, from the `backup` phase (§4.4): `pg_dump -Fc` to
  `/srv/hcis/backups/pre-release/<name>-<stamp>.dump`, proven readable with `pg_restore --list`, its
  sha256 written beside it. The daily 19 UTC set does not stand in for it. `migrate` refuses a marker
  older than 6 hours.
- **`migrate-dryrun` passes on that backup** (§4.5a): the rehearsal restores this dump into a copy and
  runs the new release's `migrate.js` against it. `migrate` refuses unless `<name>.dryrun` equals
  `<name>.marker`, so a backup taken afterwards needs a new rehearsal.
- **Never in the 19 UTC hour** (02:00 WIB, the backup hour, OPS-MI8-BAK-001). `preflight` refuses it,
  and `cutover` refuses it, but `migrate` itself does not check the clock: run `preflight` in the same
  window and do not start a run that would reach `migrate` at 19 UTC.
- **The schema change must be backward compatible with the running build**, the same rule as §4.2 —
  and here it is load-bearing for longer, because the old build keeps serving until the next cutover,
  which may be days rather than minutes.
- **Write it up like a release**: a dated note under `docs/development/` with the contents listed in
  §8, plus the pending list as `preflight` printed it, the reason the work could not wait, and the
  explicit statement that `cutover` was deferred and to which release it went.

**A permission migration takes effect at once.** Permissions are read from `role_permissions` on every
request (`apps/api/src/modules/auth/permissions.ts`), not from the compiled `HC_ADMIN_PERMISSIONS`
constant, so a migration that grants a permission key to a role widens authority in the running
application the moment `migrate` finishes — there is no cutover to wait for. Such a migration is an
authority change in production, not a schema change: it needs the independent review that
authorization changes always need (AGENTS.md §8) *before* it is applied, and the write-up should name
the roles and keys it moved. The §4.5 window applies here too and lasts longer: between `migrate` and
the next cutover the old build sees a role holding a key its allowlist does not contain, so
`canDelegateRole` refuses to grant or revoke that role until the build that knows the key is running.

**A technical guard in `migrate.ts` was considered and not written.** The obvious one — refuse to run
against the production database without a release-lock marker — would have to exempt `migrate-dryrun`
(which runs the same `migrate.js` against a restored copy), local development, and restore/recovery
work, and the exemption would be an environment variable, which is exactly what anyone taking the
short cut would set. It would add a failure mode to the recovery path to deter a path that this
section now makes unnecessary. The guard that holds is the one above: the backup, the rehearsal and
the lock come free when the phases are used, and skipping them means deliberately not using them.

## 5. Traps in any Android-side script (OPS-MI8-REL-001 §5)

Found on 2026-11-01 and 2026-11-02, in review and first runs of the AUTH-014 ignition scripts.
None is specific to those scripts: any script that runs on the Android side and touches a
chrooted service meets them. Expect this list to grow; the chroot boundary is the common cause,
and each entry below is a different way of getting the wrong side of it.

### 5.1 There is no `/tmp` on the Android side

`/tmp` exists only inside the chroot (`/data/local/ubuntu26/tmp`). On Android, `ls -d /tmp` answers
`No such file or directory`.

This bites in a way that reads as a different problem entirely. A line such as

```sh
chroot "$R" /usr/bin/wc -c < /tmp/secret.file     # WRONG
```

looks like it reads a file inside the chroot, but **the redirection is performed by the calling
shell, before `chroot` runs**, so it opens `/tmp/secret.file` on the *Android* side and fails. The
script then reports whatever its guard says for an empty read — in the case found, "secret could
not be read from Keycloak", which sends the operator to look at Keycloak for a fault that is in the
script.

Rule: keep two names for every shared temporary file, the chroot path and the Android path
(`$R$chroot_path`), and use the Android one for every redirection, `cp`, `chmod` and `ls` that the
Android shell performs. Pass the chroot path only to commands that actually run inside the chroot.

### 5.2 `sq-corectl.sh restart` does not wait, and the old process still answers

`restart` is one line: `kill -TERM` to the pid in `sq-core-pids/<svc>.pid`. It returns immediately.
The worker relaunches the service within its 15 s loop.

So a script that restarts a service and then polls `/health` can be answered **by the process it
just asked to stop**, which is still listening while it shuts down. The poll passes, the script
reports success, and the service has not yet read the configuration the script just wrote. A
configuration change verified this way is not verified at all — and the failure is silent, because
everything it printed was true.

Rule: wait for the **pid to change** in `sq-core-pids/<svc>.pid`, and only then poll `/health`.
Apply the same waiting function to the automatic rollback path, which has exactly the same race.

### 5.3 `chroot ... /bin/sh -c` keeps the Android `PATH`

A shell started inside the chroot inherits the caller's environment, and the Android `PATH` names
only Android directories:

```text
/sbin:/system/sbin:/product/bin:/apex/com.android.runtime/bin:/system/bin:/system/xbin:...
```

None of them exists inside the chroot, so `grep`, `cat`, `sed` and every other GNU tool are not
found. Observed 2026-11-02, when a release-adjacent script stopped with
`/bin/sh: 3: grep: not found` in the middle of rewriting a configuration file.

```sh
chroot "$R" /bin/sh -c 'grep -v "^KEY" file > new'                      # WRONG
chroot "$R" /bin/sh -c 'PATH=/usr/bin:/bin; export PATH; grep -v ...'   # right
```

What makes this one hard to see is that a script usually gets it right *somewhere*. The script in
question already wrapped `kcadm` in `/usr/bin/env PATH=...` — the same fix, two screens higher —
so the author had already met the problem and solved it without noticing it was general. Set
`PATH` in **every** chroot invocation, not only the ones that failed loudly the first time.

This trap is why §5.1 is worth stating separately: the two look alike (both are about which side
of the chroot boundary a thing is resolved on) but fail in opposite directions. §5.1 resolves a
path too early, on the Android side; this one resolves a command too late, with the wrong
environment. Fixing one does nothing for the other.

### 5.4 An environment switch is a configuration change; validate it before restarting

Setting one key is rarely setting one key. `HCIS_ROLE_ADMIN_ENABLED=1` makes four other keys
mandatory (`apps/api/src/config/env.ts`), and the API refuses to start without them. Observed
2026-11-02 05:52 UTC: the switch was flipped alone, HCIS would not come up, and automatic rollback
restored the file — about 2.5 minutes of downtime for something a check would have caught in a
second.

The fix is not a list of which keys go together; that list grows. Before restarting anything,
load the proposed environment through the **running release's own** `loadConfig()`:

```sh
runuser -u <svc-user> -- /bin/sh -c 'set -a; . /path/to/candidate.env; set +a;   cd <release>/apps/api && node -e "require(\"./dist/config/env.js\").loadConfig(process.env)"'
```

It touches no service, costs nothing, and answers exactly the question the restart would have
answered expensively. Treat a configuration edit the way §4.6 treats a new build: gate it before
it reaches production, not by watching production react to it.

### 5.5 Proving a service actually loaded a value

Neither the file nor a healthy `/health` proves the running process read it. `/proc/<pid>/environ`
of the service's own `node` process does, and it can be read without printing any value:

```sh
tr '\0' '\n' < /proc/<node-pid>/environ | grep -cE '^(KEY_A|KEY_B|KEY_C)='
```

Count only. For a secret, the count is the evidence and the value never leaves the device; for a
switch such as `HCIS_ROLE_ADMIN_ENABLED=1`, the whole assignment is safe to print and is the only
proof of the switch obtainable without logging in.

## 6. Retention

Keep the current release and at least the previous one. The `<name>.dryrun` markers next to the
pre-release dumps are a few bytes each and go with their dump. Older release directories (~135 MB each)
may be deleted by hand once the new release has run for 7 days without rollback. Keep
`pre-release` dumps for 30 days. The `.pre-<name>` launcher/worker copies stay as audit evidence.

## 7. Failure behaviour

| Phase | On failure | Production impact |
|---|---|---|
| preflight | stop (including "another operator holds the release lock") | none |
| upload | remove `<name>.partial`; stop | none |
| backup | stop; no migration | none |
| migrate-dryrun | drop the copy and the temporary dump; stop before `migrate` | none |
| migrate | stop; old release keeps running on the partly migrated schema; decide restore vs fix-forward | depends on migration |
| candidate | stop candidates; stop | none |
| cutover | `rollback` | HCIS down until rollback (≤ 2 min) |
| verify | `rollback` immediately, without waiting for the owner; report afterwards | as observed |

## 8. Audit and evidence

Each `--apply` run writes a local log `mi8-release-<name>-<stamp>.log` (in the current directory,
not committed). Record in a dated note under `docs/development/` (as with
`production-release-verification-*.md`): SHA, release name, bundle sha256, workflow run id,
migration names applied, the `migrate-dryrun` line (`dryrun_migrations=<before>-><after>`, copy
name), backup path and sha256, launcher/worker before/after sha256, timestamps,
health results. Never record `final.env` values, tokens, cookies or employee data.

## 9. Known limits and follow-ups

- Resolved 2026-10-15/16 by OPS-MI8-BAK-001 (`mi8vps-sq-core-production-backup-plan.md`):
  `sqcore_hcis` and the other SQ Suite production databases are backed up daily at 19 UTC (02:00 WIB)
  with an encrypted Google Drive copy and a weekly restore check. Releases must not run during the
  19 UTC hour; `preflight` and `cutover` refuse it.
- First `--apply` run findings (fixed in the script): the remote `PATH` lacked the chroot's
  `/usr/bin`, so chroot `tar` could not exec `gzip`; and chroot GNU `tar` fails on the Android kernel
  with "Function not implemented", so extraction now uses Python `tarfile` with the `data` filter.

- A one-time change could make the launcher and worker read `/srv/hcis/current` (launcher `cd`
  through the symlink, worker pattern from `readlink`), so a release would flip a symlink instead of
  editing two root scripts. That is an owner-approved supervisor change of its own; until then this
  flow edits the paths.
- `sq-core-logrotate.sh` moves logs while the process keeps writing to the moved file (see the SPA
  fallback note). Restarting `hcis` during cutover reopens `api.log`, which temporarily hides this.
- `activate-mobile-attendance.yml`, `uat-account-hygiene.yml` and `publish-staging-images.yml`
  (old-VPS SSH and amd64 GHCR publishing) were removed from the repository on 2026-11-04. A Mi8
  replacement for mobile-attendance activation or UAT account hygiene, if needed, is new work.
- `migrate` runs before `cutover`, so a migration that grants a new permission key to an existing
  role briefly blocks role assignment for that role in the old build (§4.5) — and for longer when the
  migration is applied outside a cutover (§4.12). A durable fix would derive the role-assignment
  allowlist from the `permissions` table instead of a compiled constant; that is an AUTH-011 change of
  its own.
- Applying a migration outside a release cutover has a documented path since 2026-12-15: the
  `upload`/`backup`/`migrate-dryrun`/`migrate` phases run on their own, with `cutover` deferred
  (§4.12). It was written after `0196_employment_correct_in_hc_bundle.sql` was applied to production
  by hand on 2026-12-11 at 11:25:42 WIB, outside this flow and without a `migrate-dryrun` rehearsal
  (`production-release-verification-2026-12-11-64cd2e34.md` finding 2, OPS-CLOSE-001 §4). A technical
  guard in `apps/api/src/db/migrate.ts` was weighed against the legitimate callers (the rehearsal
  itself, local development, restore work) and deliberately not written; the reasoning is in §4.12.
