# HCIS release flow on the SQ Suite server (OPS-SRV-REL-001)

**Status:** ACTIVE — the only release flow for HCIS production since 2027-01-02, the day SQ Suite
production moved from Mi8VPS (an Android phone) to the VPS `sqsuite` on the PC server `sq-server`.
The script is dry-run by default.
**Prepared:** 2027-01-02
**Replaces for production:** `mi8vps-hcis-release.md` (OPS-MI8-REL-001). `release-mi8.sh` can no
longer release: on the phone every SQ Suite service is stopped and a switch file makes its
launcher refuse. That is deliberate; do not remove the switch.
**Owner rule (2026-10-27, unchanged):** `--apply` runs without asking the owner first. The
technical gates stay mandatory — a clean dry run first, a database backup before migrations, the
candidate gate, rollback when verification fails, never during the 19 UTC hour — and every run is
reported afterwards in a dated verification note.

This file describes what is different on the server. Where a rule is the same as on Mi8 it points
at the section of `mi8vps-hcis-release.md` that explains it, instead of repeating it.

## 1. Context

| Item | Value |
|---|---|
| Machine | VPS `sqsuite` (Ubuntu 26.04, amd64, systemd) inside the PC `sq-server`; layout and the other applications: `runbooks/server-sqsuite.md` in `sq-core-ops` |
| Release root | `/srv/hcis/releases/hcis-<sha8>-<yyyymmdd>`, `root:sqhcis`, `0750` directories and `0640` files: the service user reads its code and cannot change it |
| Current release | `/srv/hcis/current` → `releases/<name>`. Both units run from it, so **a cutover is a symlink swap and a restart** |
| API | unit `sq-hcis`, user `sqhcis`, `node dist/server.js` in `current/apps/api`, `127.0.0.1:3301` |
| Web | unit `sq-hcis-web`, user `sqhcis`, `spa_static_server.py` in `current/apps/web/dist`, `127.0.0.1:3201` |
| Secrets | `/srv/hcis/shared/final.env` (`root:sqhcis 0640`); never copied, printed or shipped |
| Database | PostgreSQL 18 on the VPS, database `sqcore_hcis`; `pg_dump`/`psql` run as the `postgres` user |
| Runtime | `/usr/bin/node` v22.22.1, `/usr/bin/python3` |
| Edge | directory-proxy on 3180 → Cloudflare Tunnel (`sq-tunnel`); unchanged by releases |
| Access | ssh to `sqsuite` as a login with passwordless sudo, from a workstation on the server's network. GitHub-hosted runners cannot reach it |
| Backup hour | 19 UTC (02:00 WIB): the daily SQ Suite backup set and the copy of the whole VPS |

What this removes compared with Mi8: no launcher or worker to edit, no worker restart, no Termux,
no chroot. The traps of §5 in the Mi8 document do not apply.

## 2. Build (off-server)

The bundle must be `linux/amd64`; `release-server.sh` refuses any other, as `release-mi8.sh`
refuses an amd64 one.

- **GitHub Actions:** run `build-mi8-release.yml` (manual dispatch) with `target_sha` = current
  `origin/main` and `platform` = `linux/amd64` (the default). Download with
  `gh run download <run-id> -n hcis-server-<sha8>`.
- **On an Intel Linux host without Docker** (the `staging` VPS of `sq-server` has a clone for this):
  `MI8_PLATFORM=linux/amd64 MI8_DEPS_MODE=native bash scripts/mi8/build-release.sh <sha> <out-dir>`.

Either way the result is `hcis-<sha8>-<yyyymmdd>.tar.gz` plus `.sha256`, with a `RELEASE.json` that
names the SHA, the platform and the migration files.

## 3. Preconditions

- Target is the exact current `origin/main` SHA and PR validation is green for it.
- `ssh sqsuite` works from the workstation and the login has passwordless sudo. If the alias
  lives in a separate ssh config, pass it as `SERVER_SSH_CONFIG`.
- `sq-hcis` and `sq-hcis-web` are active, run the same release, and `/srv/hcis/current` points at
  it. Anything else means an earlier cutover or rollback stopped half way: stop and look.
- `BIOMETRIC_COLLECTION_ENABLED` in `final.env` is absent or `0`.
- Ports 3391 and 3291 are free; at least 1 GiB free under `/srv/hcis`.
- Nobody else is releasing an SQ Suite application: the release lock (§5) enforces it for every
  tool that takes it.
- Pending migrations are additive/backward compatible with the running release, for the reason
  given in `mi8vps-hcis-release.md` §3: the old release runs on the new schema between `migrate`
  and `cutover`, and again after a rollback.

## 4. Flow

```text
build (linux/amd64) → preflight → upload → backup → migrate-dryrun → migrate → candidate → cutover → verify
                                                                                   └─ not healthy: back to the previous release
```

```sh
scripts/server/release-server.sh <phase> --bundle <tar.gz> --sha <40-hex> [--apply --confirm RELEASE_<sha8>]
```

Without `--apply` every phase is a dry run: read-only checks still run against the server and each
mutating command is printed, not executed. `all` runs the phases in order and stops at the first
failure. Run `all` as a dry run first, read the pending migrations, then run it with `--apply`.

| Phase | What it does on the server | Same as Mi8 |
|---|---|---|
| preflight | read-only: lock, running release, symlink, units, free space (under `/srv/hcis`, `/var/lib/sq-suite` and the PostgreSQL data directory), candidate ports, biometric switch, database name, the backup hour (19 UTC, and the 20 minutes before it), pending migrations, TRIP-002 gate before migrate | §4.2, §4.2.1 |
| upload | copies the bundle to the ssh login's home, checks its sha256 against the local one, extracts with Python `tarfile` (`data` filter) into `.incoming-<name>`, sets ownership and modes, moves it into place and writes down the bundle's sha256. A release already in place is kept only when that record says it came from this very bundle; otherwise the phase stops | §4.3 |
| backup | `pg_dump -Fc` to `/srv/hcis/backups/pre-release/<name>-<stamp>.dump` (root `0600`), verified with `pg_restore --list`, with a marker that `migrate` requires to be younger than 6 hours | §4.4 |
| migrate-dryrun | restores that backup into `<db>_dryrun_<stamp>`, runs the pending migrations there as `sqhcis`, checks the count, drops the copy, records the pass against that backup | §4.5a |
| migrate | runs `node dist/db/migrate.js` from the new release as `sqhcis`; refuses without a fresh backup and a dry-run pass on it, and during the 19 UTC hour | §4.5 |
| candidate | TRIP-002 gate after migrate, then the new release as two transient systemd units on 3391/3291 with `MEETING_RUNNER_ENABLED=0` (they end by themselves after 10 minutes if the phase is killed); health, readiness and the web cache headers; both units stopped | §4.6 |
| cutover | writes down the running release, swaps `/srv/hcis/current` by rename, restarts both units, waits about 180 s by the clock for the new release to answer (less when the API keeps exiting: three automatic restarts end the wait). Runs cut loose from the ssh session | §4.7 |
| verify | release of both main processes (from their `cwd`), health, readiness, cache header, symlink, both units active and neither restarting, then the public URL from the workstation (three tries each) | §4.8 |
| rollback | points `/srv/hcis/current` back at the release written down at cutover and restarts; the database is not rolled back. Runs cut loose from the ssh session | §4.9 |
| unlock | gives the release lock back | §4.10 |

### 4.1 Rollback is automatic in two places

- **In `cutover`, on the server.** If the new release does not come up healthy within 180 s, or
  its API restarts three times while waiting, the same script points the symlink back, restarts,
  waits for the previous release and stops with `cutover … rolled back`.
- **In `all`, after `verify`.** If a check ran and failed, including the public ones, `all` runs
  the `rollback` phase, releases the lock and stops with `verify failed; … was rolled back`.

`cutover` and `rollback` do not depend on the workstation once they have begun: the script on
the server ignores the signals a dropped or interrupted ssh session sends and writes to a
root-only log (`/var/lib/sq-suite/hcis-release/<name>.do_cutover.<stamp>.log`), so it runs to its
end: the new release healthy, the previous one healthy, or a stop saying the previous one did
not come up either (escalate). If the connection is lost during a cutover, wait for it (a failed
cutover can take 6 to 7 minutes: two waits), then read that log or run `preflight`. A second
`cutover` or `rollback` sent meanwhile is refused while the first still runs. Only systemd's own lines about the unit
are printed; the application's lines can carry request data and are read on the server
(`journalctl -u sq-hcis`).

`verify` that could not reach the server (three tries) is not a failed verification: nothing is
known about the release, so `all` undoes nothing, keeps the lock and says so. Run `verify` once
the server is reachable, and `rollback` if it fails.

A cutover run as a single phase is verified by running `verify`; if that fails, run `rollback`.

### 4.2 How the running release is known

The units name `/srv/hcis/current`, but the kernel resolves the symlink when a process starts, so
the `cwd` of a unit's main process is the release it actually loaded. Every check reads that, not
the symlink, and `preflight` stops when the two disagree.

### 4.3 One-off data CLIs from a release

As `mi8vps-hcis-release.md` §4.11, without the chroot:

```sh
sudo runuser -u sqhcis -- /bin/sh -c \
  'set -a; . /srv/hcis/shared/final.env; set +a; cd /srv/hcis/current/apps/api && \
   node dist/modules/<module>/cli/<name>.js <arguments>'    # dry-run first; --apply after it is clean
```

The rules there stand: input files with personal data go to `/srv/hcis/shared/import/` as
`root:sqhcis 0640` and are deleted right after, a `pg_dump` precedes any `--apply`, and nothing
runs during the 19 UTC hour.

### 4.4 Applying a migration outside a cutover

As `mi8vps-hcis-release.md` §4.12: run `preflight`, `upload`, `backup`, `migrate-dryrun` and
`migrate` as single phases and defer `cutover`. There is no hand-run migration path.

## 5. Release lock

`/var/lib/sq-suite/sq-core-release.lock` is a directory made with an atomic `mkdir`, holding an
`owner` file (`app=`, `release=`, `token=`, `operator=`, `started=`, `mode=`). It is the lock the
other SQ Suite release tools on the server take (`sq-release-lib.sh` in `sq-core-ops`), so an HCIS
release and a SQ Hub release cannot overlap.

The token belongs to the checkout (`<git dir>/server-release-operator`), so two sessions in two
worktrees cannot both hold the lock. `--apply` takes it; `verify` and `rollback` release it; a
phase that stops keeps it and says so, because a half-done release needs a look before the next
one starts. After fixing the cause, re-run the phase or run `unlock`. A lock older than 6 hours is
reported as stale and is removed by hand, after confirming nobody is releasing.

## 6. Retention

Keep the current release and at least the previous one. Older release directories (~135 MB each)
may be deleted by hand once the new release has run for 7 days without rollback. Keep `pre-release`
dumps for 30 days. `/var/lib/sq-suite/hcis-release/` holds, per release, what its cutover replaced (`.previous`), the
sha256 of the bundle it was installed from and the cutover and rollback logs; a few kilobytes,
kept.

## 7. Failure behaviour

| Phase | On failure | Production impact |
|---|---|---|
| preflight | stop | none |
| upload | remove `.incoming-<name>`; stop | none |
| any | a script that did not reach the server whole is not run at all | none |
| backup | stop; no migration | none |
| migrate-dryrun | drop the copy and the temporary dump; stop before `migrate` | none |
| migrate | stop; the old release keeps running on the partly migrated schema; decide restore vs fix-forward | depends on the migration |
| candidate | stop both candidate units; stop | none |
| cutover | back to the previous release by itself | HCIS answers from the new or the previous release; down only while the units restart |
| verify | a failed check: `all` rolls back by itself; report afterwards. Server unreachable: nothing is undone, lock kept | as observed |

## 8. Audit and evidence

Each `--apply` run writes a local log `server-release-<name>-<stamp>-<phase>.log` in the current
directory (ignored by git). Record in a dated note under `docs/development/`
(`production-release-verification-*.md`): SHA, release name, bundle sha256, how it was built,
migration names applied, the `migrate-dryrun` line, backup path and sha256, the release it
replaced, timestamps, health results. Never record `final.env` values, tokens, cookies or employee
data.

## 9. Tests

- `bash scripts/server/test-release-server.sh`: offline. The gate and the dry-run guard are the same
  text as in `release-mi8.sh`; bad arguments and a bundle for the wrong platform stop before the
  server is contacted; a dry run of `upload`, `backup`, `cutover` or `rollback` never contacts it
  (the other phases read from it in a dry run); every script sent ends with the marker the
  server requires before running it. Nothing offline covers what runs on the server; the staging
  table below is the evidence for that.
- The Mi8 tests take the script to test as an argument, and CI runs all three against this tool:
  `test-release-lock.sh`, `test-migrate-dryrun.sh`, `test-trip-002-gate.sh`.
- On the `staging` VPS of `sq-server`, whose HCIS was given the production layout for this
  (2027-01-02, main `091ba454`, sample data only):

  | Case | Result |
  |---|---|
  | `all` as a dry run | every mutating step printed, nothing changed |
  | `all --apply`, main `6628e0c1` → `091ba454`, no pending migration | upload, backup, candidate 7/7, cutover in ~2 s, verify 9/9 + 3 public checks, lock released |
  | `all --apply` with a bundle carrying one extra migration (test only) | backup → `migrate-dryrun` 178→179 on the copy, copy dropped → `migrate` → candidate → cutover → verify |
  | `all --apply` with the public URL unreachable | cutover passed, `verify` failed, `all` rolled back to the previous release and released the lock |
  | a release that starts as a candidate but not in production (test only) | `cutover` gave up after 3 restarts (~18 s), went back to the previous release on the server by itself, stopped with `rolled back`; lock kept until `unlock` |
  | a release whose API exits at start (test only) | candidate gate failed in ~3 s; production untouched |
  | same, with the workstation's ssh killed 5 s into the cutover | the server went back to the previous release by itself all the same; its log has the whole run |
  | `rollback` as a single phase | back to the release recorded at that cutover, healthy in ~2 s |
  | `upload` of a bundle whose release is in place from another bundle | stopped, nothing overwritten; the same bundle again is accepted |
  | `rollback` while an earlier cutover or rollback still runs on the server | refused; with a marker left by a dead process it goes ahead |
  | release lock held by another token | `preflight` and `cutover --apply` stop; `unlock` refuses to release someone else's lock |
  | `preflight` against production (`sqsuite`), read-only | passed: running `hcis-5812c648-20270102`, no pending migration |

  The last runs of these cases were made with the tool as merged (after the review fixes). The
  test-only bundles, their releases and the test migration were removed from staging afterwards.

  A run against another machine sets `SERVER_SSH`, `SERVER_EXPECT_HOST`, `SERVER_HCIS_DB`,
  `SERVER_PUBLIC_URL` and, for a private certificate, `SERVER_PUBLIC_CACERT`.

- First production release with this tool: `hcis-0376ddcd-20270102`, 2027-01-02
  (`production-release-verification-2027-01-02-0376ddcd.md`).

## 10. Known limits and follow-ups

- The server is reachable only from its own network. A workstation elsewhere cannot release.
- Old releases and `pre-release` dumps are removed by hand (§6).
- Two terminals in one checkout share the token, so the lock does not keep them apart; and
  `unlock` releases a lock with this checkout's token whatever release it names. As on Mi8.
- `rollback` goes back one release, the one recorded at that cutover. Going further back is a new
  release of an older SHA, which `check_main` refuses by design; it needs its own decision.
- The Akun SQ (Keycloak) release tool for the server is separate work in `sq-core-ops`.
