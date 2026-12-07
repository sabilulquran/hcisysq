#!/system/bin/sh
# Additive SQ Core supervisor. It never supervises PostgreSQL or existing apps.
set -u

STATE=/data/local/mi8vps
ROOT=/data/local/ubuntu26
PIDFILE="$STATE/sq-core-worker.pid"
LOG="$STATE/sq-core-worker.log"
LAUNCH="$STATE/sq-core-launch.sh"
ROTATE="$STATE/sq-core-logrotate.sh"
BACKUP="$STATE/sq-core-backup.sh"
RESTORE_CHECK="$STATE/sq-core-restore-check.sh"
# OPS-MI8-BAK-001: 19 UTC = 02:00 WIB, outside working hours.
BACKUP_HOUR_UTC=19
# Sunday 20 UTC = Monday 03:00 WIB, after that night's set exists.
RESTORE_CHECK_DOW_UTC=7
RESTORE_CHECK_HOUR_UTC=20
PIDDIR="$STATE/sq-core-pids"
mkdir -p "$PIDDIR"

LOCKDIR="$STATE/sq-core-worker.lock"

# BEGIN singleton (OPS-MI8-SUP-002)
# Only one worker may run. The guard this replaces read the pid file and then
# wrote it, which is two steps. `release-mi8.sh` and `start-services.sh` both
# start a worker, and in the seconds between a KILL and the new pid file both
# of them passed the read and both wrote. The loser became an orphan that no
# pid file named, kept the release path it had been started with, and went on
# supervising the same services for hours (2026-12-03: pid 23426 beside 23457).
#
# `mkdir` is the one atomic test-and-set this shell has. It is not by itself
# enough -- a lock left by a crash still has to be broken, and breaking is
# where a second winner can appear -- so the guard has two halves: take the
# lock carefully here, and once per loop ask whether it is still ours
# (`hold_or_yield`). The second half is what makes the result converge no
# matter which interleaving wins the first.
worker_alive() {
  [ -n "${1:-}" ] && [ -r "/proc/$1/cmdline" ] &&
    tr '\000' ' ' <"/proc/$1/cmdline" 2>/dev/null | grep -q 'sq-core-worker.sh'
}
# Seconds since the lock directory was created.
lock_age() {
  now=$(date +%s)
  born=$(stat -c %Y "$LOCKDIR" 2>/dev/null || echo "$now")
  echo $((now - born))
}
# Move the lock out of the way -- but only the very lock we judged dead. A bare
# `rm -rf` here is what lets two breakers delete each other's *fresh* lock and
# both walk away owning one, so the moved directory is checked and handed back
# when it turns out to belong to somebody who arrived in the meantime.
break_stale_lock() {
  rm -rf "$LOCKDIR.stale.$$"
  mv "$LOCKDIR" "$LOCKDIR.stale.$$" 2>/dev/null || return 1
  moved=$(cat "$LOCKDIR.stale.$$/pid" 2>/dev/null || true)
  if [ "$moved" = "${1:-}" ]; then
    rm -rf "$LOCKDIR.stale.$$"
    return 0
  fi
  # Hand it back only while nothing has taken its place. `mv` of a directory
  # onto an *empty* directory succeeds, so an unguarded hand-back would delete
  # the lock of a worker that arrived in the gap. If the place is taken, the
  # worker whose lock we moved is no longer the owner and stands down on its
  # next `hold_or_yield`; dropping the moved copy is then the right answer.
  [ -d "$LOCKDIR" ] || mv "$LOCKDIR.stale.$$" "$LOCKDIR" 2>/dev/null || true
  rm -rf "$LOCKDIR.stale.$$"
  return 1
}
# 0 = this process now owns the lock; 1 = another live worker owns it, or the
# lock could not be taken. Never leaves behind a lock that nobody can break.
acquire_singleton() {
  # Only our own leftovers. A glob over every `.stale.*` would delete another
  # breaker's in-flight copy and strand the lock it was holding.
  rm -rf "$LOCKDIR.stale.$$" 2>/dev/null || true
  i=0
  # 30 tries of at most a second each, so the 20 s debris rule below is
  # reachable: a budget equal to the threshold can never cross it.
  while [ "$i" -lt 30 ]; do
    i=$((i + 1))
    if mkdir "$LOCKDIR" 2>/dev/null; then
      if echo $$ >"$LOCKDIR/pid" 2>/dev/null; then
        return 0
      fi
      # /data is full or read-only. Leaving an empty lock here would strand the
      # device with no supervisor, so take it back down and let the next
      # starter try.
      rm -rf "$LOCKDIR"
      return 1
    fi
    owner=$(cat "$LOCKDIR/pid" 2>/dev/null || true)
    if [ -n "$owner" ]; then
      worker_alive "$owner" && return 1
      break_stale_lock "$owner" || true
      continue
    fi
    # No pid inside. A winner writes it in the same breath, so a lock that
    # stays empty is debris from a crash between the mkdir and the write. It
    # has to be breakable: an empty lock nobody breaks is a device with no
    # supervisor and nothing in any log to say why.
    if [ "$(lock_age)" -gt 20 ]; then
      rm -rf "$LOCKDIR"
    else
      sleep 1
    fi
  done
  return 1
}
# Give up the lock, but only while it is still ours. A worker stopped with KILL
# leaves it behind on purpose: the next starter sees a dead owner and breaks it.
release_singleton() {
  [ "$(cat "$LOCKDIR/pid" 2>/dev/null || true)" = "$$" ] && rm -rf "$LOCKDIR"
  return 0
}
# The pid file is a label on the lock, not the lock itself.
stamp_pidfile() {
  [ "$(cat "$PIDFILE" 2>/dev/null || true)" = "$$" ] || echo $$ >"$PIDFILE"
  return 0
}
# Asked at the top of every loop, so that no `continue` can skip it, and again
# before each piece of work that can run long. No lock dance is proof against
# every interleaving; this is what bounds the damage when one gets through: a
# worker that is not the owner stands down at the next check instead of running
# unseen for hours, and a worker whose lock went missing takes it back. The
# checks sit before the backup and the restore check because those are the two
# places where one iteration can last half an hour -- long enough for a second
# worker to run a second backup beside the first one.
hold_or_yield() {
  owner=$(cat "$LOCKDIR/pid" 2>/dev/null || true)
  [ "$owner" = "$$" ] && return 0
  if [ -n "$owner" ] && worker_alive "$owner"; then
    log "worker yield: lock held by pid $owner, stopping pid $$"
    exit 0
  fi
  [ -n "$owner" ] && { break_stale_lock "$owner" || true; }
  if mkdir "$LOCKDIR" 2>/dev/null; then
    # Same reason as in `acquire_singleton`: an empty lock this worker can
    # never re-stamp is debris that costs the device its supervisor.
    echo $$ >"$LOCKDIR/pid" 2>/dev/null || rm -rf "$LOCKDIR"
  fi
  return 0
}
# END singleton

acquire_singleton || exit 0
stamp_pidfile
exec >>"$LOG" 2>&1
echo "SQ Core worker started $(date), pid=$$"

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"; }
# OPS-MI8-SUP-001: when this shell is a process-group leader (it is, after
# setsid) and dies from an untrapped SIGTERM or SIGINT, Android mksh runs
# kill(0, sig) and takes down every service still in its group. Trapping the
# signal makes it a plain exit.
trap 'log "worker stop on TERM/INT, pid=$$"; release_singleton; exit 0' TERM INT
http_code() { chroot "$ROOT" /usr/bin/curl -sS -o /dev/null -w '%{http_code}' --connect-timeout 3 --max-time 8 "$1" 2>/dev/null || true; }
https_code_insecure() { chroot "$ROOT" /usr/bin/curl -ksS -o /dev/null -w '%{http_code}' --connect-timeout 3 --max-time 8 "$1" 2>/dev/null || true; }
pg_ready() {
  tuid=$(stat -c %u /data/data/com.termux)
  tgid=$(stat -c %g /data/data/com.termux)
  su -g "$tgid" -G 3003 "$tuid" -c 'HOME=/data/data/com.termux/files/home PREFIX=/data/data/com.termux/files/usr TMPDIR=/data/data/com.termux/files/usr/tmp PATH=/data/data/com.termux/files/usr/bin:/system/bin:/system/xbin /data/data/com.termux/files/usr/bin/pg_isready -h 127.0.0.1 -p 5432' >/dev/null 2>&1
}

ready() {
  case "$1" in
    directory-proxy) [ "$(https_code_insecure https://127.0.0.1/health)" = 200 ] ;;
    keycloak) [ "$(http_code http://127.0.0.1:9000/health/ready)" = 200 ] ;;
    hcis) [ "$(http_code http://127.0.0.1:3301/health)" = 200 ] ;;
    hcis-web) [ "$(http_code http://127.0.0.1:3201/)" = 200 ] ;;
    hub) [ "$(http_code http://127.0.0.1:3302/health)" = 200 ] ;;
    hub-web) [ "$(http_code http://127.0.0.1:3202/)" = 200 ] ;;
    aset) [ "$(http_code http://127.0.0.1:3303/healthz)" = 200 ] ;;
    aset-web) [ "$(http_code http://127.0.0.1:3203/)" = 200 ] ;;
    *) return 2 ;;
  esac
}

service_pid() {
  svc=$1
  case "$svc" in
    directory-proxy) pattern="$ROOT/srv/sq-hub/shared"; bins='node' ;;
    keycloak) pattern="$ROOT/srv/keycloak/releases/keycloak-26.7.2-3a2238fc-20261004"; bins='java' ;;
    hcis) pattern="$ROOT/srv/hcis/releases/hcis-1f482549-20261004/apps/api"; bins='node' ;;
    hcis-web) pattern="$ROOT/srv/hcis/releases/hcis-1f482549-20261004/apps/web/dist"; bins='python3 python' ;;
    hub) pattern="$ROOT/srv/sq-hub/releases/hub-6c894188-phase3-bind-20261004/apps/api"; bins='node' ;;
    hub-web) pattern="$ROOT/srv/sq-hub/releases/hub-6c894188-phase3-bind-20261004/apps/web/dist"; bins='python3 python' ;;
    aset) pattern="$ROOT/srv/aset-sq/releases/aset-56416810-f8547fa-20261004/apps/api"; bins='node' ;;
    aset-web) pattern="$ROOT/srv/aset-sq/releases/aset-56416810-f8547fa-20261004/apps/web/dist"; bins='python3 python' ;;
  esac
  for bin in $bins; do
    for p in $(pidof "$bin" 2>/dev/null || true); do
      cwd=$(readlink "/proc/$p/cwd" 2>/dev/null || true)
      case "$cwd" in "$pattern"*) echo "$p"; return 0;; esac
    done
  done
  return 1
}

stop_service() {
  svc=$1
  p=$(service_pid "$svc" || true)
  [ -n "$p" ] || return 0
  log "stop service=$svc pid=$p"
  kill -TERM "$p" 2>/dev/null || true
  i=0
  while [ "$i" -lt 20 ] && [ -d "/proc/$p" ]; do sleep 1; i=$((i+1)); done
  if [ -d "/proc/$p" ]; then
    log "TERM timeout service=$svc pid=$p; sending KILL"
    kill -KILL "$p" 2>/dev/null || true
  fi
}

# BEGIN ensure (OPS-MI8-KC-001 part B)
# Health is judged by consecutive failed probes, not by wall-clock process age.
# The loop sleeps on the monotonic clock, which stops while the phone is
# suspended, so N probes are N loop iterations of awake time and a resume
# (wall clock jumps) never counts as failure time.
attempts=0
next_start=0
# Consecutive failed probes before a running process is stopped (~15 s each).
fail_limit() { case "$1" in keycloak) echo 8 ;; *) echo 6 ;; esac; }
# Failed probes allowed after this worker launches a process that has not yet
# been ready once.
start_grace() { case "$1" in keycloak) echo 12 ;; *) echo 6 ;; esac; }
svc_count() { eval "echo \${$1_$(echo "$2" | tr '-' '_'):-0}"; }
svc_set() { eval "$1_$(echo "$2" | tr '-' '_')=$3"; }

ensure() {
  svc=$1
  if ready "$svc"; then
    svc_set fails "$svc" 0
    svc_set starting "$svc" 0
    return 0
  fi
  fails=$(($(svc_count fails "$svc") + 1))
  svc_set fails "$svc" "$fails"
  existing=$(service_pid "$svc" || true)
  if [ -n "$existing" ]; then
    if [ "$(svc_count starting "$svc")" = 1 ]; then
      [ "$fails" -lt "$(start_grace "$svc")" ] && return 1
      log "startup grace exhausted service=$svc pid=$existing probes=$fails"
    else
      log "unready service=$svc pid=$existing fails=$fails"
      [ "$fails" -lt "$(fail_limit "$svc")" ] && return 1
    fi
  fi
  now=$(date +%s)
  [ "$now" -ge "$next_start" ] || return 1
  [ -n "$existing" ] && stop_service "$svc"
  attempts=$((attempts + 1))
  delay=$((attempts * 15))
  [ "$delay" -gt 120 ] && delay=120
  next_start=$((now + delay))
  log "launch service=$svc attempt=$attempts backoff=${delay}s"
  "$LAUNCH" "$svc" || log "launch command failed service=$svc"
  svc_set fails "$svc" 0
  svc_set starting "$svc" 1
  return 1
}
# END ensure

last_rotate=0
last_backup_day=
last_restore_check_day=
offhost_copy() {
  # Encrypted Drive copy of the newest production set; it runs in the chroot,
  # where rclone, flock and the 15 GB quota guard live.
  chroot "$ROOT" /usr/bin/env -i HOME=/root \
    PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    /usr/bin/timeout 1800 /usr/local/sbin/sq-core-offhost-daily \
    >>"$STATE/sq-core-offhost.log" 2>&1
}
while :; do
  hold_or_yield
  stamp_pidfile
  now=$(date +%s)
  if [ $((now - last_rotate)) -ge 900 ]; then
    "$ROTATE" || log 'log rotation failed'
    last_rotate=$now
  fi
  day=$(date -u +%F)
  hour=$(date -u +%H)
  if [ "$hour" = "$BACKUP_HOUR_UTC" ] && [ "$day" != "$last_backup_day" ]; then
    hold_or_yield
    if "$BACKUP"; then
      log "scheduled backup completed"
      if offhost_copy; then
        log "scheduled off-host copy completed"
      else
        log "scheduled off-host copy FAILED exit=$?"
      fi
    else
      log "scheduled backup FAILED exit=$?"
    fi
    last_backup_day=$day
  fi
  if [ "$(date -u +%u)" = "$RESTORE_CHECK_DOW_UTC" ] && [ "$hour" = "$RESTORE_CHECK_HOUR_UTC" ] \
    && [ "$day" != "$last_restore_check_day" ]; then
    hold_or_yield
    if "$RESTORE_CHECK" >>"$STATE/sq-core-restore-check.log" 2>&1; then
      log "weekly restore check passed"
    else
      log "weekly restore check FAILED exit=$?"
    fi
    last_restore_check_day=$day
  fi
  if ! pg_ready; then
    log 'PostgreSQL not ready; SQ Core waits without touching host PostgreSQL'
    sleep 15
    continue
  fi
  ensure keycloak || { sleep 15; continue; }
  ensure hcis || { log 'Hub dependency gate: HCIS unavailable'; sleep 15; continue; }
  ensure hcis-web || { log 'Hub dependency gate: HCIS web unavailable'; sleep 15; continue; }
  ensure directory-proxy || { log 'Hub dependency gate: Directory TLS proxy unavailable'; sleep 15; continue; }
  ensure hub || { sleep 15; continue; }
  ensure hub-web || { sleep 15; continue; }
  if ready hcis && ready hub; then
    ensure aset; ensure aset-web
  else
    log 'Aset dependency gate: HCIS or Hub unavailable'
  fi
  attempts=0
  sleep 15
done
