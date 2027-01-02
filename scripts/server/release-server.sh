#!/usr/bin/env bash
# OPS-SRV-REL-001: release an HCIS bundle to the SQ Suite server (VPS sqsuite) from an operator
# workstation. Spec/runbook: docs/development/server-hcis-release.md
#
#   scripts/server/release-server.sh <phase> --bundle <hcis-SHA8-DATE.tar.gz> --sha <40-hex>
#                                    [--apply --confirm RELEASE_<sha8>]
#
# Phases: preflight upload backup migrate-dryrun migrate candidate cutover verify rollback all unlock
#
# One release at a time: --apply takes the server-wide lock /var/lib/sq-suite/sq-core-release.lock
# (atomic mkdir, the same lock the other SQ Suite release tools take) with a token unique to this
# checkout; preflight stops while someone else holds it. verify/rollback release it.
#
# Dry run is the default: read-only checks run against the server, every mutating step is
# printed instead of executed.
#
# This is the server counterpart of scripts/mi8/release-mi8.sh. The phases and gates are the
# same; what differs is the machine: systemd units that run from /srv/hcis/current instead of a
# worker and launcher that name the release, and PostgreSQL reached as the postgres user
# instead of through Termux.
#
# Env:
#   SERVER_SSH            ssh host alias of the server (default sqsuite); the login must have
#                         passwordless sudo there
#   SERVER_SSH_CONFIG     ssh config file to use (ssh -F); default: the operator's own config
#   SERVER_EXPECT_HOST    hostname the server must report (default sqsuite); stops a run that
#                         was pointed at the wrong machine
#   SERVER_HCIS_DB        default sqcore_hcis
#   SERVER_PUBLIC_URL     default https://hcis.sabilulquran.or.id
#   SERVER_PUBLIC_CACERT  CA file for SERVER_PUBLIC_URL (a staging server with a private CA)
#   SERVER_OPERATOR       name written into the release lock (default user@host)
set -euo pipefail

usage() {
  sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

PHASE=${1:-}
[[ -n "$PHASE" ]] || usage
shift
BUNDLE=
SHA=
APPLY=0
CONFIRM=
while [[ $# -gt 0 ]]; do
  case "$1" in
    --bundle) BUNDLE=${2:-}; shift 2 ;;
    --sha) SHA=${2:-}; shift 2 ;;
    --apply) APPLY=1; shift ;;
    --confirm) CONFIRM=${2:-}; shift 2 ;;
    *) usage ;;
  esac
done

SERVER_SSH=${SERVER_SSH:-sqsuite}
EXPECT_HOST=${SERVER_EXPECT_HOST:-sqsuite}
HCIS_DB=${SERVER_HCIS_DB:-sqcore_hcis}
PUBLIC_URL=${SERVER_PUBLIC_URL:-https://hcis.sabilulquran.or.id}
PUBLIC_CACERT=${SERVER_PUBLIC_CACERT:-}
CAND_API_PORT=3391
CAND_WEB_PORT=3291
LOCK_STALE_SECONDS=${SERVER_LOCK_STALE_SECONDS:-21600}
LOCK_TAKEN=0

die() { echo "STOP: $*" >&2; exit 1; }
say() { echo "[$(date '+%H:%M:%S')] $*"; }

[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || die "--sha must be a full 40-character lowercase SHA"
# These three travel into the script that runs as root on the server, and the database name also
# names the scratch copy that migrate-dryrun drops, so each must be one plain word.
[[ "$HCIS_DB" =~ ^[a-z0-9_]+$ ]] || die "SERVER_HCIS_DB must be a plain database name"
[[ "$SERVER_SSH" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "SERVER_SSH must be a plain ssh host alias"
[[ "$EXPECT_HOST" =~ ^[A-Za-z0-9][A-Za-z0-9.-]*$ ]] || die "SERVER_EXPECT_HOST must be a plain hostname"
[[ "$LOCK_STALE_SECONDS" =~ ^[0-9]+$ ]] || die "SERVER_LOCK_STALE_SECONDS must be a number"
[[ -n "$BUNDLE" && -f "$BUNDLE" ]] || die "--bundle must point at an existing hcis-<sha8>-<date>.tar.gz"
SHA8=${SHA:0:8}
NAME=$(basename "$BUNDLE" .tar.gz)
[[ "$NAME" =~ ^hcis-[0-9a-f]{8}-[0-9]{8}$ ]] || die "bundle name must be hcis-<sha8>-<yyyymmdd>.tar.gz"
[[ "$NAME" == "hcis-$SHA8-"* ]] || die "bundle $NAME does not match --sha $SHA"

SSH=(ssh -o BatchMode=yes)
SCP=(scp -q -o BatchMode=yes)
if [[ -n "${SERVER_SSH_CONFIG:-}" ]]; then
  [[ -f "$SERVER_SSH_CONFIG" ]] || die "SERVER_SSH_CONFIG does not name a file"
  # Absolute, because the upload runs scp from the bundle's directory.
  SERVER_SSH_CONFIG=$(cd "$(dirname "$SERVER_SSH_CONFIG")" && pwd)/$(basename "$SERVER_SSH_CONFIG")
  SSH+=(-F "$SERVER_SSH_CONFIG")
  SCP+=(-F "$SERVER_SSH_CONFIG")
fi
[[ -z "$PUBLIC_CACERT" || -f "$PUBLIC_CACERT" ]] || die "SERVER_PUBLIC_CACERT does not name a file"

# Per-checkout operator token: two sessions on one workstation use different worktrees, so
# they get different tokens and cannot both hold the release lock.
token_file="$(git rev-parse --git-dir)/server-release-operator"
if [[ ! -s "$token_file" ]]; then
  od -An -N12 -tx1 /dev/urandom | tr -d ' \n' >"$token_file"
fi
LOCK_TOKEN=$(tr -cd '0-9a-f' <"$token_file")
[[ ${#LOCK_TOKEN} -ge 16 ]] || die "could not create an operator token in $token_file"

if [[ "$APPLY" == 1 ]]; then
  [[ "$CONFIRM" == "RELEASE_$SHA8" ]] || die "--apply requires --confirm RELEASE_$SHA8"
  LOG="server-release-$NAME-$(date -u +%Y%m%dT%H%M%SZ)-$PHASE.log"
  exec > >(tee -a "$LOG") 2>&1
  say "apply mode; local log $LOG"
  # A phase that stops leaves the lock held on purpose: a half-done release needs a look before
  # the next one starts. Say so, because the message that stopped the run does not.
  lock_reminder() {
    local rc=$?
    if [[ "$rc" != 0 && "$LOCK_TAKEN" == 1 ]]; then
      say "the release lock is still held by this checkout. Fix the cause and re-run the phase that stopped (after a cutover that is verify, not all), or give the lock back with: $0 unlock --bundle $BUNDLE --sha $SHA --apply --confirm RELEASE_$SHA8"
    fi
  }
  trap lock_reminder EXIT
else
  say "DRY RUN (no production change). Add --apply --confirm RELEASE_$SHA8 to release."
fi

# ---------------------------------------------------------------- remote helpers

# Shared prelude for every remote script (runs as root under /bin/bash on the server).
prelude() {
  cat <<EOF
set -eu
PATH=/usr/sbin:/usr/bin:/sbin:/bin
REL=/srv/hcis/releases
NAME='$NAME'
SHA='$SHA'
DB='$HCIS_DB'
EXPECT_HOST='$EXPECT_HOST'
CAND_API_PORT=$CAND_API_PORT
CAND_WEB_PORT=$CAND_WEB_PORT
LOCK_TOKEN='$LOCK_TOKEN'
LOCK_STALE_SECONDS=$LOCK_STALE_SECONDS
EOF
  cat <<'EOF'
fail() { echo "STOP: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || fail "the remote script must run as root (passwordless sudo for the ssh login)"
[ "$(hostname)" = "$EXPECT_HOST" ] || fail "this machine is $(hostname), not $EXPECT_HOST (SERVER_EXPECT_HOST)"
# BEGIN release-lock
LOCK=/var/lib/sq-suite/sq-core-release.lock
lock_field() { sed -n "s/^$1=//p" "$LOCK/owner" 2>/dev/null | head -n 1; }
# Fails unless the release lock is free or held by this operator.
lock_check() {
  [ -d "$LOCK" ] || return 0
  [ "$(lock_field token)" = "$LOCK_TOKEN" ] && return 0
  started=$(lock_field started); [ -n "$started" ] || started=0
  age=$(( $(date +%s) - started ))
  info="app=$(lock_field app) release=$(lock_field release) operator=$(lock_field operator) age=${age}s"
  [ "$age" -lt "$LOCK_STALE_SECONDS" ] || fail "stale release lock ($info); confirm nobody is releasing, then remove $LOCK by hand"
  fail "another operator holds the release lock ($info); wait for it to finish"
}
# END release-lock
STATE=/var/lib/sq-suite/hcis-release
PGTMP=/var/lib/sq-suite/pg-tmp
state_dir() { mkdir -p "$STATE"; chown root:root "$STATE"; chmod 0700 "$STATE"; }
as_pg() { runuser -u postgres -- "$@"; }
as_sqhcis() { runuser -u sqhcis -- /bin/sh -c "$1"; }
http_code() { curl -sS -o /dev/null -w '%{http_code}' --connect-timeout 3 --max-time 8 "$1" 2>/dev/null || true; }
http_headers() { curl -sS -D - -o /dev/null --connect-timeout 3 --max-time 8 "$1" 2>/dev/null | tr -d '\r' || true; }
# Release the main process of <unit> really runs from. The units name /srv/hcis/current, but the
# kernel resolved that symlink when the process started, so its cwd is the release it loaded,
# whatever the symlink says now.
unit_release() { # unit, subdirectory the unit runs in
  pid=$(systemctl show -p MainPID --value "$1" 2>/dev/null || true)
  case "$pid" in ''|0|*[!0-9]*) return 1 ;; esac
  cwd=$(readlink "/proc/$pid/cwd" 2>/dev/null || true)
  case "$cwd" in "$REL/"*"/$2") r=${cwd#"$REL/"}; echo "${r%%/*}"; return 0 ;; esac
  return 1
}
current_link() { readlink /srv/hcis/current 2>/dev/null || true; }
# Swap the symlink by rename, so there is no moment without one.
point_current() {
  rm -f "/srv/hcis/current.new-$NAME"
  ln -s "releases/$1" "/srv/hcis/current.new-$NAME"
  mv -T "/srv/hcis/current.new-$NAME" /srv/hcis/current
}
restarts() { n=$(systemctl show -p NRestarts --value "$1" 2>/dev/null || true); case "$n" in ''|*[!0-9]*) n=0 ;; esac; echo "$n"; }
# Waits up to 180 s, by the clock, for both units to run <release> and answer. A release that
# cannot start is not given the whole 180 s: three automatic restarts of the API while waiting
# is a crash loop, and every further second of it is a second of outage.
wait_release() {
  want=$1; a=; w=; n0=$(restarts sq-hcis); t0=$(date +%s); spent=0
  while [ "$spent" -lt 180 ]; do
    a=$(unit_release sq-hcis apps/api || true); w=$(unit_release sq-hcis-web apps/web/dist || true)
    if [ "$a" = "$want" ] && [ "$w" = "$want" ] \
      && [ "$(http_code http://127.0.0.1:3301/health)" = 200 ] && [ "$(http_code http://127.0.0.1:3201/)" = 200 ]; then
      echo "running_release=$want after ~$(( $(date +%s) - t0 ))s"; return 0
    fi
    if [ $(( $(restarts sq-hcis) - n0 )) -ge 3 ]; then
      echo "sq-hcis restarted 3 times while waiting: it does not start" >&2
      break
    fi
    sleep 2; spent=$(( $(date +%s) - t0 ))
  done
  echo "api_release=${a:-none} web_release=${w:-none} after ~$(( $(date +%s) - t0 ))s" >&2
  return 1
}
# A failed restart command is not the verdict; wait_release is.
restart_units() { systemctl restart sq-hcis sq-hcis-web || echo "systemctl restart returned $?" >&2; }
# Runs <function> cut loose from the ssh session: output goes to a root-only log, and the signals
# a dropped or interrupted session sends are ignored, so a cutover or a rollback that has begun
# runs to its end (including the step back to the previous release) whatever happens to the
# workstation. The log is printed afterwards, if anyone is still listening.
run_detached() { # function
  state_dir
  # One at a time: after a dropped session the earlier run is still going, and the release lock
  # does not keep out a second command from the same checkout.
  G="$STATE/running"
  if ! mkdir "$G" 2>/dev/null; then
    p=$(cat "$G/pid" 2>/dev/null || true)
    case "$p" in ''|*[!0-9]*) p= ;; esac
    if [ -n "$p" ] && kill -0 "$p" 2>/dev/null; then
      fail "a cutover or rollback begun earlier is still running on the server (pid $p); wait for it to end, then run preflight"
    fi
    [ -n "$p" ] || [ -n "$(find "$G" -maxdepth 0 -mmin +1)" ] || fail "a cutover or rollback is just starting on the server; run preflight in a minute"
    rm -rf "$G"; mkdir "$G"
  fi
  echo $$ >"$G/pid"
  log="$STATE/$NAME.$1.$(date -u +%Y%m%dT%H%M%SZ).log"
  trap '' PIPE HUP INT TERM
  set +e
  ( set -e; "$1" ) >"$log" 2>&1 </dev/null
  rc=$?
  set -e
  rm -rf "$G"
  chmod 0600 "$log" 2>/dev/null || true
  cat "$log" 2>/dev/null || true
  echo "server_log=$log" 2>/dev/null || true
  exit "$rc"
}
EOF
}

# The script is written to a root-only file on the server and run from there with an empty
# stdin. Fed to a shell on stdin instead, the first command that reads stdin (psql, runuser)
# would swallow the rest of the script. Carriage returns are dropped for a checkout that has them.
# The last line is a marker: a script cut short on the way (a dropped connection, a full /tmp) is
# not run at all, instead of running whatever part of it arrived.
REMOTE_END='#END-OF-HCIS-RELEASE-SCRIPT'
REMOTE_RUN='f=$(mktemp /tmp/hcis-release.XXXXXXXX) || exit 1; trap "rm -f $f" EXIT; cat >"$f"; [ "$(tail -n 1 "$f")" = "'"$REMOTE_END"'" ] || { echo "STOP: the release script did not reach the server whole; nothing was run" >&2; exit 1; }; /bin/bash "$f" </dev/null'
remote_exec() { { cat; printf '\n%s\n' "$REMOTE_END"; } | tr -d '\r' | "${SSH[@]}" "$SERVER_SSH" "sudo -n /bin/bash -c '$REMOTE_RUN'"; }

# Read-only: always executed, also in dry run.
remote_ro() { { prelude; cat; } | remote_exec; }

# Mutating: executed only with --apply; otherwise printed.
remote_rw() {
  local what=$1
  local body
  body=$(cat)
  if [[ "$APPLY" == 1 ]]; then
    say "apply: $what"
    { prelude; printf '%s\n' "$body"; } | remote_exec
  else
    say "dry-run: would run on $SERVER_SSH: $what"
    printf '%s\n' "$body" | sed 's/^/    | /'
  fi
}

local_rw() {
  if [[ "$APPLY" == 1 ]]; then say "apply: $*"; "$@"; else say "dry-run: would run: $*"; fi
}

# ---------------------------------------------------------------- local facts

bundle_checks() {
  local sumfile="$BUNDLE.sha256"
  [[ -f "$sumfile" ]] || die "missing $sumfile"
  (cd "$(dirname "$BUNDLE")" && sha256sum -c "$(basename "$sumfile")" >/dev/null) || die "bundle checksum mismatch"
  BUNDLE_SHA256=$(cut -d' ' -f1 <"$sumfile")
  [[ "$BUNDLE_SHA256" =~ ^[0-9a-f]{64}$ ]] || die "$sumfile does not start with a sha256"
  local manifest
  # tar runs on the basename: GNU tar treats "C:/..." as a remote host on Windows.
  manifest=$(cd "$(dirname "$BUNDLE")" && tar -xzOf "$NAME.tar.gz" "$NAME/RELEASE.json") || die "bundle has no $NAME/RELEASE.json"
  grep -q "\"sha\": \"$SHA\"" <<<"$manifest" || die "RELEASE.json sha does not match $SHA"
  grep -q "\"release\": \"$NAME\"" <<<"$manifest" || die "RELEASE.json release does not match $NAME"
  grep -q '"platform": "linux/amd64"' <<<"$manifest" \
    || die "bundle is not linux/amd64; build it with MI8_PLATFORM=linux/amd64 (the server is not the arm64 phone)"
  BUNDLE_MIGRATIONS=$(cd "$(dirname "$BUNDLE")" && tar -tzf "$NAME.tar.gz" | sed -n "s#^$NAME/apps/api/migrations/\([^/]*\.sql\)\$#\1#p" | sort)
  say "bundle ok: $NAME sha256=$BUNDLE_SHA256 migrations=$(wc -l <<<"$BUNDLE_MIGRATIONS")"
}

check_main() {
  git fetch -q origin main
  local main
  main=$(git rev-parse origin/main)
  [[ "$main" == "$SHA" ]] || die "target $SHA is not current origin/main ($main)"
  say "target is current origin/main"
}

applied_migrations() {
  remote_ro <<'EOF' | tr -d '\r' | sort
as_pg psql -X -d "$DB" -Atc 'select name from schema_migrations order by 1'
EOF
}

pending_migrations() {
  local applied
  applied=$(applied_migrations)
  [[ -n "$applied" ]] || die "could not read schema_migrations from $HCIS_DB"
  local unknown
  unknown=$(comm -13 <(printf '%s\n' "$BUNDLE_MIGRATIONS") <(printf '%s\n' "$applied") | grep -v '^$' || true)
  [[ -z "$unknown" ]] || die "database has migrations this bundle does not contain (bundle older than DB?): $unknown"
  PENDING=$(comm -23 <(printf '%s\n' "$BUNDLE_MIGRATIONS") <(printf '%s\n' "$applied") | grep -v '^$' || true)
}

# ------------------------------------------------- TRIP-002 uang saku gate (D-20)
#
# The gate is the one release-mi8.sh runs, word for word: the block between the markers below
# is a copy of the same block there, kept identical by scripts/server/test-release-server.sh,
# and the queries are the same files in scripts/mi8/sql/. What it guards and why is written up
# next to the original and in docs/development/mi8vps-hcis-release.md §4.2.1.
TRIP_002_MIGRATION=0172_trip_per_diem_decree.sql
GATE_SQL_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/../mi8/sql" 2>/dev/null && pwd) || GATE_SQL_DIR=

# BEGIN trip-002-gate
# Everything between these markers is free of ssh and of this release's own state, so that
# scripts/mi8/test-trip-002-gate.sh can extract the block verbatim and run it against a real
# PostgreSQL. It reads $GATE_SQL_DIR, reports through say() and stops through die().

# Read one gate query and flatten it to a single line, so it can travel inside the nested double
# quotes of as_termux "psql ... \"...\"" on the device. Comments go first: once flattened, one
# of them would swallow the rest of the query.
gate_sql() {
  local file=$GATE_SQL_DIR/$1
  [[ -n "$GATE_SQL_DIR" && -f "$file" ]] || die "missing gate query scripts/mi8/sql/$1"
  local flat
  flat=$(sed -e 's/--.*$//' "$file" | tr '\n\r' '  ' | tr -s ' ')
  [[ -n "${flat// /}" ]] || die "gate query scripts/mi8/sql/$1 is empty after stripping comments"
  case "$flat" in
    *'"'*|*'\'*|*'$'*|*'`'*)
      die "scripts/mi8/sql/$1 must not contain a double quote, backslash, dollar sign or backtick: it travels inside nested double quotes" ;;
  esac
  printf '%s' "$flat"
}

# $1 = output of sql/trip-002-pre-migrate-gate.sql (one number).
#
# 0172 refuses to run while DRAFT-zone rates exist (they have no golongan and no one may guess
# one). Stop here instead of failing halfway through the release.
trip_002_pre_migrate_verdict() {
  local rates=${1//[[:space:]]/}
  [[ "$rates" =~ ^[0-9]+$ ]] || die "could not count trip_per_diem_rates (got: $1)"
  [[ "$rates" == 0 ]] \
    || die "trip_per_diem_rates holds $rates DRAFT-zone rate rows; migration $TRIP_002_MIGRATION will abort. Export them and empty the table first (TRIP-002 D-02)."
  say "trip-002 gate: trip_per_diem_rates is empty, $TRIP_002_MIGRATION may run"
}

# $1 = output of sql/trip-002-golongan-gate.sql, one SEVERITY|KIND|DETAIL row per line.
trip_002_mapped_verdict() {
  local fails warns junk
  # The sentinel first. psql writes its errors to stderr and prints NOTHING to stdout, which is
  # also exactly what a world with nothing to report looks like; without a row that is always
  # emitted, a query that never ran would be read as "everyone resolves" and the release would
  # cut over on no evidence at all. This is the same shape of defect the gate itself exists to
  # close, one layer up.
  printf '%s\n' "$1" | grep -qx 'OK|GATE|.*' \
    || die "trip-002 gate: the golongan query did not answer (no sentinel row). Treat this as a failed check, not a clean one; read the error above."
  fails=$(printf '%s\n' "$1" | grep '^FAIL|' || true)
  warns=$(printf '%s\n' "$1" | grep '^WARN|' || true)
  junk=$(printf '%s\n' "$1" | grep -v '^FAIL|' | grep -v '^WARN|' | grep -v '^OK|' \
    | grep -v '^[[:space:]]*$' || true)
  # An output shape this function no longer understands must stop the release too.
  [[ -z "$junk" ]] || die "trip-002 gate: unreadable answer from the golongan query: $junk"
  if [[ -n "$warns" ]]; then
    say "trip-002 gate: klasifikasi jabatan berjadwal yang belum dipetakan (belum menghentikan rilis):"
    printf '%s\n' "$warns" | sed 's/^WARN|/    /; s/|/ /'
  fi
  if [[ -z "$fails" ]]; then
    say "trip-002 gate: every eligible employee, every live advance and every classification in force today resolves to a golongan"
    return 0
  fi
  say "TRIP-002 GOLONGAN MAP INCOMPLETE - uang saku dinas is ON and answers 409 for these:"
  printf '%s\n' "$fails" | sed 's/^FAIL|/    /; s/|/ /'
  say "Fix: HC fills Admin -> Uang Muka Dinas -> \"Golongan uang saku per klasifikasi jabatan\", and the ORG-011 placement of anyone listed as EMPLOYEE_UNRESOLVED (TRIP-002 D-20)."
  die "golongan map incomplete while uang saku is ON; cutting over would leave it unusable. Fill it in, re-run this phase, and only then cut over. There is no override flag."
}

# $1 = output of sql/trip-002-tables-present.sql. Echoes "<map>|<switch>" on stdout, each
# ABSENT or PRESENT, and dies on anything it does not recognise.
trip_002_tables_present() {
  local answer=${1//[[:space:]]/}
  case "$answer" in
    'OK|TABLES|ABSENT|ABSENT') printf 'ABSENT|ABSENT' ;;
    'OK|TABLES|ABSENT|PRESENT') printf 'ABSENT|PRESENT' ;;
    'OK|TABLES|PRESENT|ABSENT') printf 'PRESENT|ABSENT' ;;
    'OK|TABLES|PRESENT|PRESENT') printf 'PRESENT|PRESENT' ;;
    *) die "trip-002 gate: could not tell which uang saku tables exist (got: $1). Treat this as a failed check, not a clean one." ;;
  esac
}

# $1 = the switch half of trip_002_tables_present, $2 = output of
# sql/trip-002-activation-state.sql (empty when the switch table is absent).
# Echoes ACTIVE or INACTIVE on stdout.
#
# D-22 (owner, 2026-11-24): the catalogue check belongs to the feature's own switch, not to the
# release. A release that does not turn uang saku on is not held up by an empty golongan map,
# because while the feature is off its two doors - the per diem estimate and a new advance -
# are shut, and the API refuses every attempt to open it whose readiness check fails, the first
# time and every time after.
trip_002_activation_state() {
  case "$1" in
    ABSENT)
      # 0183 has not run here yet, so there is no switch to read. On such a device the feature
      # was never lockable, so treat it as ON and ask the full question: that is exactly what
      # this gate did before the switch existed.
      printf 'ACTIVE' ;;
    PRESENT)
      local state=${2//[[:space:]]/}
      case "$state" in
        'OK|STATE|ACTIVE') printf 'ACTIVE' ;;
        'OK|STATE|INACTIVE') printf 'INACTIVE' ;;
        *) die "trip-002 gate: could not read the uang saku switch (got: $2). Treat this as a failed check, not a clean one." ;;
      esac ;;
    *) die "trip-002 gate: unreadable switch-table answer: $1" ;;
  esac
}

# $1 = ACTIVE or INACTIVE, $2 = output of sql/trip-002-golongan-gate.sql.
#
# The decision itself, kept free of ssh so the test can drive every branch.
#
# ON  - the whole question. Everyone who can ask for an advance must resolve to a golongan, and
#       so must every advance still in flight.
# OFF - only the advances still in flight. This is not symmetry for its own sake: switching the
#       feature off deliberately leaves approval, disbursement and settlement open, so money
#       that is already out can still be closed. POST /admin/trip-advances/:id/settle prices the
#       per diem from the map as it stands at settlement time, so an advance that stops
#       resolving is stranded with the money out whether the switch is on or off. Everything
#       else - an empty catalogue, an unmapped classification, an employee with no golongan -
#       breaks nobody while the doors are shut, and is exactly what HC fills in before opening
#       them.
trip_002_gate_verdict() {
  if [[ "$1" == ACTIVE ]]; then
    trip_002_mapped_verdict "$2"
    return
  fi
  # The sentinel still has to be there: an answer that never arrived must not read as "no
  # stranded advances", which is the same defect shape one layer up.
  printf '%s\n' "$2" | grep -qx 'OK|GATE|.*' \
    || die "trip-002 gate: the golongan query did not answer (no sentinel row). Treat this as a failed check, not a clean one; read the error above."
  local stranded
  stranded=$(printf '%s\n' "$2" | grep '^FAIL|ADVANCE_UNRESOLVED|' || true)
  if [[ -n "$stranded" ]]; then
    say "TRIP-002: uang saku is OFF, but these advances are already out and no longer resolve to a golongan:"
    printf '%s\n' "$stranded" | sed 's/^FAIL|/    /; s/|/ /'
    say "Settlement prices the per diem from the golongan map at settlement time, so each of these would answer 409 with the money already disbursed."
    die "live advances no longer resolve; fix the golongan map or the ORG-011 placement behind them, re-run this phase, and only then cut over. There is no override flag."
  fi
  say "trip-002 gate: uang saku dinas is OFF on the device and no advance is left stranded; the golongan map is checked in full when someone turns it on (TRIP-002 D-22)"
}
# END trip-002-gate

trip_002_in_bundle() {
  grep -qx "$TRIP_002_MIGRATION" <<<"$BUNDLE_MIGRATIONS"
}

# Run one gate query on the server. Read-only, so it runs in dry run too.
gate_query() {
  local sql
  # gate_sql dies on a missing or unusable query file, but a die() inside a command
  # substitution only ends that subshell, and this function is always called on the left of a
  # `|| die`, where errexit does not apply either. So its status is looked at right here.
  sql=$(gate_sql "$1") || return 1
  # gate_sql refuses a query with a double quote, backslash, dollar sign or backtick, so the
  # flattened text is safe inside the double quotes of the remote command.
  remote_ro <<<"as_pg psql -X -d \"\$DB\" -Atc \"$sql\"" | tr -d '\r'
}

# Before migrate.
trip_002_gate_pre_migrate() {
  trip_002_in_bundle || return 0
  grep -qx "$TRIP_002_MIGRATION" <<<"$PENDING" || return 0
  local rates
  rates=$(gate_query trip-002-pre-migrate-gate.sql) \
    || die "trip-002 gate: could not read trip_per_diem_rates from the server; read the error above"
  trip_002_pre_migrate_verdict "$rates"
}

# After migrate, before the candidate gate and the cutover.
trip_002_gate_mapped() {
  local answer tables map switch state verdict report
  answer=$(gate_query trip-002-tables-present.sql) \
    || die "trip-002 gate: could not ask the server which uang saku tables exist; read the error above"
  tables=$(trip_002_tables_present "$answer") || exit 1
  map=${tables%%|*}
  switch=${tables##*|}
  if [[ "$map" != PRESENT ]]; then
    say "trip-002 gate: trip_per_diem_golongan_map does not exist on the server yet ($TRIP_002_MIGRATION has not run), so there is nothing to check"
    return 0
  fi
  state=
  if [[ "$switch" == PRESENT ]]; then
    state=$(gate_query trip-002-activation-state.sql) \
      || die "trip-002 gate: could not read the uang saku switch from the server; read the error above"
  fi
  verdict=$(trip_002_activation_state "$switch" "$state") || exit 1
  report=$(gate_query trip-002-golongan-gate.sql) \
    || die "trip-002 gate: the golongan query failed on the server; read the error above. That is a failed check, not a clean one."
  trip_002_gate_verdict "$verdict" "$report"
}

# ---------------------------------------------------------------- release lock

lock_acquire() {
  [[ "$APPLY" == 1 ]] || return 0
  local operator
  operator=$(printf '%s' "${SERVER_OPERATOR:-$(whoami)@$(hostname)}" | tr -cd 'A-Za-z0-9@._-')
  # The owner file is written whole and renamed into place, as the other SQ Suite release tools
  # do: a reader sees no owner file or a complete one.
  { prelude; cat <<EOF; } | remote_exec
if mkdir "\$LOCK" 2>/dev/null; then
  printf 'app=hcis\nrelease=%s\ntoken=%s\noperator=%s\nstarted=%s\nmode=apply\n' "\$NAME" "\$LOCK_TOKEN" '$operator' "\$(date +%s)" >"\$LOCK/owner.new"
  mv "\$LOCK/owner.new" "\$LOCK/owner"
fi
lock_check
[ "\$(lock_field token)" = "\$LOCK_TOKEN" ] || fail "release lock exists without a readable owner file; inspect \$LOCK"
echo "release_lock=held release=\$(lock_field release)"
EOF
  LOCK_TAKEN=1
}

lock_release() {
  [[ "$APPLY" == 1 ]] || { say "dry-run: would release the release lock"; return 0; }
  remote_ro <<'EOF'
if [ -d "$LOCK" ]; then
  [ "$(lock_field token)" = "$LOCK_TOKEN" ] || fail "release lock is held by another operator; not releasing it"
  rm -f "$LOCK/owner" "$LOCK/owner.new"; rmdir "$LOCK"
fi
echo "release_lock=released"
EOF
  LOCK_TAKEN=0
}

# ---------------------------------------------------------------- phases

phase_preflight() {
  check_main
  bundle_checks
  { printf "WANT_SHA256='%s'\n" "$BUNDLE_SHA256"; cat <<'EOF'; } | remote_ro
lock_check
if [ -d "$LOCK" ]; then echo "release_lock=held_by_this_operator"; else echo "release_lock=free"; fi
for u in sq-hcis sq-hcis-web; do
  [ "$(systemctl is-active "$u" 2>/dev/null || true)" = active ] || fail "$u is not active"
done
cur=$(unit_release sq-hcis apps/api) || fail "running HCIS API process not found under $REL"
web=$(unit_release sq-hcis-web apps/web/dist) || fail "running HCIS web process not found under $REL"
[ "$cur" = "$web" ] || fail "API runs $cur but web runs $web"
echo "current_release=$cur"
[ "$(current_link)" = "releases/$cur" ] || fail "/srv/hcis/current points at '$(current_link)' but $cur is running; an earlier cutover or rollback stopped half way"
# The cutover only swaps /srv/hcis/current, so the units must run from it.
for u in sq-hcis:/srv/hcis/current/apps/api sq-hcis-web:/srv/hcis/current/apps/web/dist; do
  wd=$(systemctl show -p WorkingDirectory --value "${u%%:*}")
  [ "$wd" = "${u#*:}" ] || fail "${u%%:*} runs from '$wd', not ${u#*:}"
done
[ "$cur" != "$NAME" ] || fail "$NAME is already running"
if [ -e "$REL/$NAME" ]; then
  grep -q "\"sha\": \"$SHA\"" "$REL/$NAME/RELEASE.json" || fail "$REL/$NAME exists with a different SHA"
  # What the upload phase will ask, asked here, so a dry run does not pass where --apply stops.
  [ "$(cat "$STATE/$NAME.bundle-sha256" 2>/dev/null || true)" = "$WANT_SHA256" ] \
    || fail "$REL/$NAME exists and was not installed from this bundle; upload would refuse it"
  echo "target_release=already_uploaded"
else
  echo "target_release=absent"
fi
# The release goes under /srv/hcis, the dumps pass through /var/lib/sq-suite, and the scratch copy
# of migrate-dryrun is a whole database inside the PostgreSQL data directory.
pgdata=$(as_pg psql -X -d postgres -Atc 'show data_directory')
[ -d "$pgdata" ] || fail "could not read the PostgreSQL data directory"
for d in /srv/hcis /var/lib/sq-suite "$pgdata"; do
  free_kb=$(df -Pk "$d" | tail -n 1 | tr -s ' ' | cut -d' ' -f4)
  [ "$free_kb" -ge 1048576 ] || fail "less than 1 GiB free under $d"
  echo "free_mb=$((free_kb / 1024)) $d"
done
for port in $CAND_API_PORT $CAND_WEB_PORT; do
  [ "$(http_code "http://127.0.0.1:$port/")" = 000 ] || fail "candidate port $port is in use"
done
env=/srv/hcis/shared/final.env
[ -f "$env" ] || fail "$env is missing"
if grep -q '^BIOMETRIC_COLLECTION_ENABLED=' "$env" && ! grep -q '^BIOMETRIC_COLLECTION_ENABLED=0[[:space:]]*$' "$env"; then
  fail "BIOMETRIC_COLLECTION_ENABLED is not 0"
fi
echo "biometric_collection=OFF"
[ "$(grep -Ec "^DATABASE_URL=.*/$DB([?'\"].*)?\$" "$env")" = 1 ] || fail "DATABASE_URL does not name $DB"
echo "database=$DB"
[ -f /srv/hcis/shared/spa_static_server.py ] || fail "spa_static_server.py missing"
h=$(date -u +%H); [ "$h" != 19 ] || fail "19 UTC (02:00 WIB) is the SQ Suite backup hour; release outside it"
# A release started now would still be dumping, rehearsing or migrating when the backup starts.
[ "$h" != 18 ] || [ "$(date -u +%M)" -lt 40 ] || fail "less than 20 minutes to the 19 UTC backup hour; release after it"
EOF
  pending_migrations
  if [[ -n "$PENDING" ]]; then
    say "PENDING MIGRATIONS (must be backward compatible with the running release):"
    printf '    %s\n' $PENDING
  else
    say "pending migrations: none"
  fi
  trip_002_gate_pre_migrate
  say "preflight OK"
}

upload_bundle() {
  # From the bundle's directory, by basename: scp reads "C:/..." as host "C".
  (cd "$(dirname "$BUNDLE")" && "${SCP[@]}" "$NAME.tar.gz" "$NAME.tar.gz.sha256" "$SERVER_SSH:")
}

phase_upload() {
  bundle_checks
  local_rw upload_bundle
  { printf "WANT_SHA256='%s'\n" "$BUNDLE_SHA256"; cat <<'EOF'; } | remote_rw "install $NAME into /srv/hcis/releases (root-owned, readable by sqhcis only)"
UP=$(getent passwd "${SUDO_USER:-root}" | cut -d: -f6)
[ -n "$UP" ] && [ -f "$UP/$NAME.tar.gz" ] || fail "uploaded bundle not found in the ssh login's home"
got=$(sha256sum "$UP/$NAME.tar.gz" | cut -d' ' -f1)
[ "$got" = "$WANT_SHA256" ] || fail "uploaded bundle checksum mismatch"
B="$STATE/$NAME.bundle-sha256"
if [ -e "$REL/$NAME" ]; then
  # Kept only when an earlier run of this phase installed it from this very bundle (a release is
  # moved into place once complete, and its bundle's sha256 is written down then). Two bundles
  # of one commit and date need not be the same files.
  [ "$(cat "$B" 2>/dev/null || true)" = "$WANT_SHA256" ] \
    || fail "$REL/$NAME exists and was not installed from this bundle; not overwriting"
  rm -f "$UP/$NAME.tar.gz" "$UP/$NAME.tar.gz.sha256"
  echo "installed=$REL/$NAME (already there, from this bundle)"
  exit 0
fi
IN="$REL/.incoming-$NAME"
rm -rf "$IN"; mkdir -p "$IN"
trap 'rm -rf "$IN"' EXIT
python3 -c "import sys, tarfile; tarfile.open(sys.argv[1]).extractall(sys.argv[2], filter='data')" "$UP/$NAME.tar.gz" "$IN"
grep -q "\"sha\": \"$SHA\"" "$IN/$NAME/RELEASE.json" || { rm -rf "$IN"; fail "RELEASE.json mismatch after extract"; }
# The service user reads its code and cannot change it.
chown -R -h root:sqhcis "$IN/$NAME"
find "$IN/$NAME" -type d -exec chmod 0750 {} +
find "$IN/$NAME" -type f -exec chmod 0640 {} +
state_dir
printf '%s\n' "$WANT_SHA256" >"$B"; chmod 0600 "$B"
mv "$IN/$NAME" "$REL/$NAME"
rmdir "$IN"
rm -f "$UP/$NAME.tar.gz" "$UP/$NAME.tar.gz.sha256"
echo "installed=$REL/$NAME"
du -sh "$REL/$NAME"
EOF
}

phase_backup() {
  remote_rw "pg_dump -Fc $HCIS_DB to /srv/hcis/backups/pre-release before migrations" <<'EOF'
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
D=/srv/hcis/backups/pre-release
mkdir -p "$D"; chown root:root "$D"; chmod 0700 "$D"
mkdir -p "$PGTMP"; chown postgres:postgres "$PGTMP"; chmod 0700 "$PGTMP"
TMP="$PGTMP/hcis-pre-$NAME-$STAMP.dump"
trap 'rm -f "$TMP"' EXIT
as_pg pg_dump -Fc -f "$TMP" "$DB"
as_pg pg_restore --list "$TMP" >/dev/null || fail "dump is not readable by pg_restore"
F="$NAME-$STAMP.dump"
cp "$TMP" "$D/$F"; rm -f "$TMP"
chown root:root "$D/$F"; chmod 0600 "$D/$F"
(cd "$D" && sha256sum "$F" >"$F.sha256" && chmod 0600 "$F.sha256")
echo "$(date +%s) $F" >"$D/$NAME.marker"; chmod 0600 "$D/$NAME.marker"
echo "backup=$D/$F"
cat "$D/$F.sha256"
ls -la "$D/$F"
EOF
}

# Rehearse the pending migrations on a scratch copy restored from the pre-release backup. The
# copy is what gets migrated; the live database is only read (for its owner and a row count).
# A pass is recorded against that exact backup, and the migrate phase refuses to run without it.
phase_migrate_dryrun() {
  bundle_checks
  pending_migrations
  if [[ -z "$PENDING" ]]; then
    say "no pending migrations; migrate-dryrun is a no-op"
    return 0
  fi
  local count
  count=$(grep -c . <<<"$PENDING")
  { printf 'PENDING_COUNT=%s\n' "$count"; cat <<'EOF'; } | remote_rw "restore the $NAME pre-release backup into a scratch copy of $HCIS_DB and run the $count pending migration(s) there as sqhcis (the live database is not touched)"
D=/srv/hcis/backups/pre-release
M="$D/$NAME.marker"
[ -f "$M" ] || fail "no pre-release backup marker for $NAME; run the backup phase first"
age=$(( $(date +%s) - $(cut -d' ' -f1 "$M") ))
[ "$age" -lt 21600 ] || fail "pre-release backup is older than 6 hours; take a new one"
F=$(cut -d' ' -f2 "$M")
[ -n "$F" ] && [ -f "$D/$F" ] || fail "backup named by $NAME.marker is missing"
# The pass recorded at the end is for this marker, read now. A backup phase that runs while the
# rehearsal is going replaces the marker; writing the new one as the pass would clear a backup
# that was never rehearsed.
MK=$(cat "$M")
# A pass recorded for an earlier backup must not survive a rehearsal that is about to run again.
rm -f "$D/$NAME.dryrun"
(cd "$D" && sha256sum -c "$F.sha256" >/dev/null) || fail "backup $F does not match its sha256"
[ -d "$REL/$NAME" ] || fail "$NAME is not uploaded"
WANT=$(ls "$REL/$NAME/apps/api/migrations" | grep -c '[.]sql$' || true)
OWNER=$(as_pg psql -X -d postgres -Atc "select pg_get_userbyid(datdba) from pg_database where datname = '$DB'")
case "$OWNER" in ''|*[!a-z0-9_]*) fail "owner of $DB not found or not a plain role name" ;; esac
COPY=${DB}_dryrun_$(date -u +%Y%m%d%H%M%S)
# The copy is dropped at the end. Only ever drop a name of exactly this shape: never the live one.
copy_ok() { case "$1" in "${DB}"_dryrun_[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]) return 0 ;; esac; return 1; }
copy_ok "$COPY" || fail "scratch database name $COPY is malformed"
mkdir -p "$PGTMP"; chown postgres:postgres "$PGTMP"; chmod 0700 "$PGTMP"
TMP="$PGTMP/hcis-dryrun-$NAME.dump"
cleanup_copy() {
  trap '' PIPE
  if copy_ok "$COPY"; then as_pg dropdb --if-exists --force "$COPY" || true; fi
  rm -f "$TMP"
}
trap cleanup_copy EXIT
# A dropped ssh session must not leave the copy behind: it is a full copy of the live data.
trap 'exit 1' INT TERM HUP PIPE
LEFT=$(as_pg psql -X -d postgres -Atc "select datname from pg_database where datname ~ '^${DB}_dryrun_[0-9]{14}\$'" || true)
[ -z "$LEFT" ] || echo "WARN scratch databases left by an interrupted run (drop by hand once nothing uses them): $(echo $LEFT)"
cp "$D/$F" "$TMP"; chown postgres:postgres "$TMP"; chmod 0600 "$TMP"
as_pg createdb -O "$OWNER" "$COPY"
# pg_restore exits non-zero on warnings it survives (an extension comment, for one). What
# decides is the check below: the copy must hold exactly the migrations the live database does.
as_pg pg_restore -d "$COPY" --no-privileges "$TMP" || true
count() { as_pg psql -X -d "$1" -Atc 'select count(*) from schema_migrations' 2>/dev/null || echo 0; }
LIVE=$(count "$DB"); BEFORE=$(count "$COPY")
[ "$BEFORE" != 0 ] && [ "$BEFORE" = "$LIVE" ] || fail "restore incomplete (live=$LIVE copy=$BEFORE migrations)"
echo "dryrun_copy=$COPY from=$F migrations=$BEFORE owner=$OWNER"
# BEGIN dryrun-env
# The release's own final.env with DATABASE_URL pointed at the copy. The rewrite happens inside
# the sqhcis shell, so the URL (it carries the password) never reaches a command line, and that
# shell stops before migrate.js when the URL does not end in the copy's name: migrate.js can
# never reach the live database from here.
dryrun_env() { # $1 = live database, $2 = copy, $3 = env file (chroot path)
  printf '%s' "PATH=/usr/bin:/bin; export PATH; set -a; . $3; set +a; DATABASE_URL=\$(printf %s \"\$DATABASE_URL\" | sed 's#/$1\([?]\|\$\)#/$2\1#'); export DATABASE_URL; case \"\$DATABASE_URL\" in */$2|*/$2[?]*) ;; *) echo 'DATABASE_URL rewrite failed' >&2; exit 1 ;; esac"
}
# END dryrun-env
as_sqhcis "$(dryrun_env "$DB" "$COPY" /srv/hcis/shared/final.env); cd $REL/$NAME/apps/api; exec /usr/bin/node dist/db/migrate.js" \
  || fail "migration dry-run failed on $COPY; the live database was not touched"
AFTER=$(count "$COPY")
echo "dryrun_migrations=$BEFORE->$AFTER bundle=$WANT pending=$PENDING_COUNT"
[ "$AFTER" -eq $((BEFORE + PENDING_COUNT)) ] || fail "copy went from $BEFORE to $AFTER migrations, expected $PENDING_COUNT more"
[ "$AFTER" = "$WANT" ] || fail "copy has $AFTER migrations after migrate, bundle has $WANT"
cleanup_copy
trap - EXIT INT TERM HUP PIPE
[ "$(cat "$M")" = "$MK" ] || fail "the pre-release backup of $NAME changed during the rehearsal; run migrate-dryrun again"
printf '%s\n' "$MK" >"$D/$NAME.dryrun"; chmod 0600 "$D/$NAME.dryrun"
echo "migrate_dryrun=PASS (copy dropped)"
EOF
}

phase_migrate() {
  bundle_checks
  pending_migrations
  if [[ -z "$PENDING" ]]; then
    say "no pending migrations; migrate is a no-op"
    return 0
  fi
  say "pending: $(tr '\n' ' ' <<<"$PENDING")"
  remote_rw "apply pending migrations from $NAME as sqhcis (requires a fresh pre-release backup and a migrate-dryrun pass on it)" <<'EOF'
[ "$(date -u +%H)" != 19 ] || fail "19 UTC (02:00 WIB) is the SQ Suite backup hour"
M=/srv/hcis/backups/pre-release/$NAME.marker
[ -f "$M" ] || fail "no pre-release backup marker for $NAME; run the backup phase first"
age=$(( $(date +%s) - $(cut -d' ' -f1 "$M") ))
[ "$age" -lt 21600 ] || fail "pre-release backup is older than 6 hours; take a new one"
# A pass is recorded against one backup. A newer backup means a different snapshot: rehearse again.
cmp -s "$M" "/srv/hcis/backups/pre-release/$NAME.dryrun" || fail "no migrate-dryrun pass on the current pre-release backup of $NAME; run the migrate-dryrun phase first"
[ -d "$REL/$NAME" ] || fail "$NAME is not uploaded"
as_sqhcis "set -a; . /srv/hcis/shared/final.env; set +a; cd $REL/$NAME/apps/api; exec /usr/bin/node dist/db/migrate.js"
echo "migrate=done"
EOF
  if [[ "$APPLY" == 1 ]]; then
    pending_migrations
    [[ -z "$PENDING" ]] || die "still pending after migrate: $PENDING"
    say "all bundle migrations applied"
  fi
}

# The candidate runs the new release beside production, on its own ports, as two transient
# systemd units: stopping the units is what ends it, so no candidate process can outlive the gate.
phase_candidate() {
  bundle_checks
  trip_002_gate_mapped
  remote_rw "candidate gate: $NAME API on :$CAND_API_PORT and web on :$CAND_WEB_PORT, then stop both" <<'EOF'
[ -d "$REL/$NAME" ] || fail "$NAME is not uploaded"
[ "$(unit_release sq-hcis apps/api || true)" != "$NAME" ] || fail "$NAME already serves production"
UA=hcis-candidate-api-$NAME; UW=hcis-candidate-web-$NAME
stop_candidates() {
  systemctl stop "$UA" "$UW" 2>/dev/null || true
  systemctl reset-failed "$UA" "$UW" 2>/dev/null || true
  for port in $CAND_API_PORT $CAND_WEB_PORT; do
    [ "$(http_code "http://127.0.0.1:$port/")" = 000 ] || echo "WARN: candidate port $port still open" >&2
  done
}
stop_candidates
trap stop_candidates EXIT
trap 'exit 1' INT TERM HUP PIPE
run_candidate() { # unit, working directory, command...
  u=$1; wd=$2; shift 2
  systemd-run --quiet --collect --unit="$u" --uid=sqhcis --gid=sqhcis --working-directory="$wd" \
    -p NoNewPrivileges=yes -p PrivateTmp=yes -p ProtectSystem=full -p ProtectHome=yes \
    -p RuntimeMaxSec=600 "$@"
}
run_candidate "$UA" "$REL/$NAME/apps/api" /bin/sh -c \
  "set -a; . /srv/hcis/shared/final.env; set +a; export HOST=127.0.0.1 PORT=$CAND_API_PORT MEETING_RUNNER_ENABLED=0; exec /usr/bin/node dist/server.js"
run_candidate "$UW" "$REL/$NAME/apps/web/dist" \
  /usr/bin/python3 /srv/hcis/shared/spa_static_server.py --bind 127.0.0.1 --port "$CAND_WEB_PORT"
# Up to 90 s for the candidate API to answer; no longer once its unit has gone (it exited).
i=0
while [ "$i" -lt 45 ] && [ "$(http_code "http://127.0.0.1:$CAND_API_PORT/health")" != 200 ]; do
  [ "$(systemctl is-active "$UA" 2>/dev/null || true)" = active ] || { echo "candidate API unit is not running" >&2; break; }
  sleep 2; i=$((i+1))
done
ok=1
check() { if [ "$2" = "$3" ]; then echo "PASS $1"; else echo "FAIL $1 (got $2, want $3)"; ok=0; fi; }
check "api /health" "$(http_code "http://127.0.0.1:$CAND_API_PORT/health")" 200
check "api /ready" "$(http_code "http://127.0.0.1:$CAND_API_PORT/ready")" 200
root=$(http_headers "http://127.0.0.1:$CAND_WEB_PORT/")
check "web / status" "$(echo "$root" | head -n 1 | cut -d' ' -f2)" 200
check "web / no-store" "$(echo "$root" | grep -ci '^cache-control:.*no-store')" 1
check "web /login" "$(http_code "http://127.0.0.1:$CAND_WEB_PORT/login")" 200
asset=$(grep -o '/assets/[^"]*\.js' "$REL/$NAME/apps/web/dist/index.html" | head -1)
check "web entry asset immutable" "$(http_headers "http://127.0.0.1:$CAND_WEB_PORT$asset" | grep -ci '^cache-control:.*immutable')" 1
check "web missing asset 404" "$(http_code "http://127.0.0.1:$CAND_WEB_PORT/assets/does-not-exist.js")" 404
if [ "$ok" != 1 ]; then
  # systemd's own lines only; what the application wrote is read on the server:
  #   journalctl -u hcis-candidate-api-<release> -n 80
  journalctl -u "$UA" -t systemd -n 8 --no-pager -o cat >&2 || true
  fail "candidate gate failed"
fi
echo "candidate_gate=PASS"
EOF
}

# The release that was running is written down before the symlink moves, so the rollback phase
# knows where to go back to. A release that does not come up healthy is rolled back by this same
# script, on the server. The script runs cut loose from the ssh session (run_detached): once it
# has begun it runs to its end even if the workstation goes away, and that end is the new
# release healthy, the previous one healthy, or a stop that says neither came up; what it did
# is in the log it names.
phase_cutover() {
  bundle_checks
  remote_rw "cut over sq-hcis + sq-hcis-web to $NAME (swap /srv/hcis/current, restart both units; back to the previous release by itself if the new one is not healthy)" <<'EOF'
do_cutover() {
  [ "$(date -u +%H)" != 19 ] || fail "19 UTC (02:00 WIB) is the SQ Suite backup hour"
  [ -f "$REL/$NAME/RELEASE.json" ] || fail "$NAME is not uploaded"
  grep -q "\"sha\": \"$SHA\"" "$REL/$NAME/RELEASE.json" || fail "$NAME RELEASE.json SHA mismatch"
  PREV=$(unit_release sq-hcis apps/api) || fail "running HCIS API not found"
  [ "$PREV" != "$NAME" ] || fail "$NAME already running"
  [ "$(unit_release sq-hcis-web apps/web/dist || true)" = "$PREV" ] || fail "API and web do not run the same release"
  [ "$(current_link)" = "releases/$PREV" ] || fail "/srv/hcis/current does not point at the running release $PREV"
  # What $NAME replaces is what runs now. An earlier attempt at $NAME that was rolled back may
  # have recorded another release; the checks above have just shown the server is whole on
  # $PREV, so the record follows it.
  P="$STATE/$NAME.previous"
  old=$(cat "$P" 2>/dev/null || true)
  [ -z "$old" ] || [ "$old" = "$PREV" ] || echo "note: an earlier cutover to $NAME replaced $old; this one replaces $PREV"
  printf '%s\n' "$PREV" >"$P.new"; chmod 0600 "$P.new"; mv "$P.new" "$P"
  echo "previous_release=$PREV"
  point_current "$NAME"
  echo "current -> $(current_link)"
  restart_units
  echo "restarted sq-hcis sq-hcis-web at $(date '+%F %T')"
  if ! wait_release "$NAME"; then
    echo "new release is not healthy; going back to $PREV" >&2
    # systemd's own lines only (exit status, restarts). The application's lines can carry
    # request data and stay on the server: journalctl -u sq-hcis -n 80
    journalctl -u sq-hcis -t systemd -n 8 --no-pager -o cat >&2 || true
    point_current "$PREV"
    restart_units
    wait_release "$PREV" || fail "rolled back to $PREV but it is not healthy either; escalate (runbook)"
    fail "cutover to $NAME rolled back to $PREV (database not rolled back); $NAME left in place for analysis"
  fi
}
run_detached do_cutover
EOF
}

# Exit status 75 means "could not tell": the server could not be reached, so nothing is known
# about the release. Only a check that ran and failed is a failed verification.
VERIFY_UNKNOWN=75
phase_verify() {
  local body rc=0 try
  body=$(cat <<'EOF'
ok=1
check() { if [ "$2" = "$3" ]; then echo "PASS $1"; else echo "FAIL $1 (got $2, want $3)"; ok=0; fi; }
check "api release" "$(unit_release sq-hcis apps/api || echo none)" "$NAME"
check "web release" "$(unit_release sq-hcis-web apps/web/dist || echo none)" "$NAME"
check "api /health" "$(http_code http://127.0.0.1:3301/health)" 200
check "api /ready" "$(http_code http://127.0.0.1:3301/ready)" 200
check "web / no-store" "$(http_headers http://127.0.0.1:3201/ | grep -ci '^cache-control:.*no-store')" 1
check "current symlink" "$(current_link)" "releases/$NAME"
check "sq-hcis active" "$(systemctl is-active sq-hcis 2>/dev/null || true)" active
check "sq-hcis-web active" "$(systemctl is-active sq-hcis-web 2>/dev/null || true)" active
# Restart=always hides a crash loop behind "active"; two samples of the restart counters do not.
r1="$(restarts sq-hcis)/$(restarts sq-hcis-web)"; sleep 12; r2="$(restarts sq-hcis)/$(restarts sq-hcis-web)"
check "units not restarting" "$r2" "$r1"
[ "$ok" = 1 ] || fail "verification failed"
EOF
)
  # ssh answers 255 when it could not connect or lost the connection. That says nothing about
  # the release, so it is tried again before it is reported as "could not tell".
  for try in 1 2 3; do
    rc=0
    remote_ro <<<"$body" || rc=$?
    [[ "$rc" == 255 ]] || break
    say "could not reach $SERVER_SSH (attempt $try of 3)"
    sleep 5
  done
  if [[ "$rc" == 255 ]]; then
    say "verify could not reach the server, so the state of $NAME is not known"
    exit "$VERIFY_UNKNOWN"
  fi
  [[ "$rc" == 0 ]] || die "server-side verification failed"
  local fail=0
  local -a cacert=()
  [[ -z "$PUBLIC_CACERT" ]] || cacert=(--cacert "$PUBLIC_CACERT")
  # Three tries each: one lost request at the edge right after a restart is not a failed release.
  pub() {
    local got= n
    for n in 1 2 3; do
      got=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 15 ${cacert[@]+"${cacert[@]}"} "$PUBLIC_URL$1" 2>/dev/null || true)
      [[ "$got" == "$2" ]] && break
      sleep 5
    done
    if [[ "$got" == "$2" ]]; then echo "PASS public $1"; else echo "FAIL public $1 (got $got, want $2)"; fail=1; fi
  }
  pub /api/health 200
  pub /login 200
  pub /assets/does-not-exist.js 404
  [[ "$fail" == 0 ]] || die "public verification failed"
  say "verify OK. Next: browser login + deep-link refresh, and watch 'sudo sq-suite-cek' on the server for 10 minutes."
}

phase_rollback() {
  remote_rw "roll back sq-hcis + sq-hcis-web from $NAME to the release recorded at its cutover (database untouched)" <<'EOF'
do_rollback() {
  P="$STATE/$NAME.previous"
  [ -f "$P" ] || fail "no $P: $NAME was never cut over with this tool, so there is nothing to roll back to"
  PREV=$(cat "$P")
  echo "$PREV" | grep -Eq '^hcis-[0-9a-f]{8}-[0-9]{8}$' || fail "unreadable previous release in $P"
  [ -f "$REL/$PREV/RELEASE.json" ] || fail "previous release $PREV is no longer on the server"
  # Going back from $NAME, or finishing a rollback that stopped half way. Anything else means a
  # later release is live, and $PREV is no longer the release before it.
  case "$(current_link)" in "releases/$NAME"|"releases/$PREV") ;; *) fail "/srv/hcis/current points at '$(current_link)', not at $NAME; a later release is live" ;; esac
  echo "rollback_to=$PREV"
  point_current "$PREV"
  restart_units
  wait_release "$PREV" || fail "previous release not healthy; escalate (runbook)"
  echo "rollback=done; database NOT rolled back; $NAME left in place for analysis"
}
run_detached do_rollback
EOF
}

case "$PHASE" in
  preflight) phase_preflight ;;
  upload) lock_acquire; phase_upload ;;
  backup) lock_acquire; phase_backup ;;
  migrate-dryrun) lock_acquire; phase_migrate_dryrun ;;
  migrate) lock_acquire; phase_migrate ;;
  candidate) lock_acquire; phase_candidate ;;
  cutover) lock_acquire; phase_cutover ;;
  verify) LOCK_TAKEN=$APPLY; phase_verify; lock_release ;;
  rollback) lock_acquire; phase_rollback; lock_release ;;
  unlock) lock_release ;;
  all)
    phase_preflight
    lock_acquire
    phase_upload
    phase_backup
    phase_migrate_dryrun
    phase_migrate
    phase_candidate
    phase_cutover
    if [[ "$APPLY" == 1 ]]; then
      # Not `if phase_verify`: errexit is off inside a condition, and a failed server-side check
      # would then be stepped over. The subshell keeps errexit on and hands back a status.
      set +e
      ( set -e; phase_verify )
      verified=$?
      set -e
      if [[ "$verified" == 0 ]]; then
        lock_release
      elif [[ "$verified" == "$VERIFY_UNKNOWN" ]]; then
        # Nothing was learned about the release, so nothing is undone on a guess.
        die "verify could not run; $NAME stays live and the lock stays held. Run the verify phase once the server is reachable, and the rollback phase if it fails."
      else
        say "verify failed after the cutover; rolling back"
        set +e
        ( set -e; phase_rollback )
        rolled=$?
        set -e
        [[ "$rolled" == 0 ]] || die "verify failed and the rollback failed too; $NAME may still be live. Escalate (runbook)."
        lock_release
        die "verify failed; $NAME was rolled back (database not rolled back)"
      fi
    else
      say "dry-run: verify runs after cutover"
    fi
    ;;
  *) usage ;;
esac
