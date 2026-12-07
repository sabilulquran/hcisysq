#!/system/bin/sh
# Offline test for the singleton block in sq-core-worker.sh (OPS-MI8-SUP-002).
# It extracts only the "BEGIN singleton".."END singleton" block and runs it in a
# throwaway directory: it never touches the real lock, pid file, log or any
# service. Run it with the device shell (/system/bin/sh) from a scratch dir:
#   sh test-worker-singleton.sh [path/to/sq-core-worker.sh]
set -u

WORKER=${1:-$(dirname "$0")/sq-core-worker.sh}
block=$(sed -n '/^# BEGIN singleton/,/^# END singleton/p' "$WORKER")
[ -n "$block" ] || { echo "FAIL singleton block not found in $WORKER"; exit 1; }

TMP=./singleton-test.$$
rm -rf "$TMP"; mkdir -p "$TMP"
TMP=$(cd "$TMP" && pwd)
LOCKDIR="$TMP/lock"
PIDFILE="$TMP/pid"
eval "$block"

# `worker_alive` greps the whole cmdline, so passing the worker path as an
# argument makes this test process look like a worker to its own assertions
# and three cases fail for a reason that has nothing to do with the code.
if worker_alive $$; then
  echo "FAIL this test process looks like a worker; run it from the directory"
  echo "     holding sq-core-worker.sh without naming the file as an argument"
  rm -rf "$TMP"; exit 1
fi

pass=0; fail=0
ok()   { pass=$((pass + 1)); echo "PASS $1"; }
bad()  { fail=$((fail + 1)); echo "FAIL $1"; }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (want '$3', got '$2')"; fi; }
reset() { rm -rf "$LOCKDIR" "$PIDFILE" "$TMP/winners"; }

# A racer is a copy of this block under the name the guard looks for, so its
# /proc/<pid>/cmdline matches what worker_alive greps for. It is the only way to
# test the live-owner branch honestly.
RACER="$TMP/sq-core-worker.sh"
cat >"$RACER" <<EOF
set -u
LOCKDIR="$LOCKDIR"
PIDFILE="$PIDFILE"
$block
if acquire_singleton; then
  echo \$\$ >>"$TMP/winners"
  stamp_pidfile
  sleep "\${1:-3}"
  release_singleton
fi
EOF

# 1. A free lock is taken, and the owner pid is recorded inside it.
reset
if acquire_singleton; then ok "takes a free lock"; else bad "takes a free lock"; fi
check "records the owner pid" "$(cat "$LOCKDIR/pid")" "$$"

# 2. A lock held by a live worker is left alone.
reset
mkdir -p "$LOCKDIR"
/system/bin/sh "$RACER" 30 >/dev/null 2>&1 &
racer=$!
sleep 2
echo "$racer" >"$LOCKDIR/pid"
if acquire_singleton; then bad "refuses a lock held by a live worker"
else ok "refuses a lock held by a live worker"; fi
check "leaves the live owner's pid in place" "$(cat "$LOCKDIR/pid")" "$racer"
kill -KILL "$racer" 2>/dev/null || true
wait "$racer" 2>/dev/null || true

# 3. A lock left behind by a dead owner is broken (this is the KILL and crash case).
reset
mkdir -p "$LOCKDIR"; echo 999999 >"$LOCKDIR/pid"
if acquire_singleton; then ok "breaks a lock whose owner is gone"
else bad "breaks a lock whose owner is gone"; fi
check "takes ownership after breaking it" "$(cat "$LOCKDIR/pid")" "$$"

# 4. A pid that lives again as something else is not a worker, so the lock is stale.
#    The stand-in is a real live process that is plainly not a worker, so the case
#    cannot pass merely because the pid is dead.
reset
sleep 60 &
notworker=$!
mkdir -p "$LOCKDIR"; echo "$notworker" >"$LOCKDIR/pid"
if acquire_singleton; then ok "breaks a lock whose live pid is not a worker"
else bad "breaks a lock whose live pid is not a worker"; fi
check "the lock changed hands to this process" "$(cat "$LOCKDIR/pid")" "$$"
if [ -d "/proc/$notworker" ]; then ok "the stand-in was still alive, so liveness was not the reason"
else bad "the stand-in died, so this case proved nothing"; fi
kill -KILL "$notworker" 2>/dev/null || true
wait "$notworker" 2>/dev/null || true

# 5. A winner that has not written its pid yet is waited for, never broken in on.
reset
mkdir -p "$LOCKDIR"
t0=$(date +%s)
( acquire_singleton ) &
waiter=$!
sleep 4
if [ -d "$LOCKDIR" ] && [ ! -s "$LOCKDIR/pid" ]; then ok "waits instead of breaking into a lock with no pid yet"
else bad "waits instead of breaking into a lock with no pid yet"; fi
echo 999998 >"$LOCKDIR/pid"   # the winner finally writes; it is dead, so the waiter may break it
wait "$waiter" 2>/dev/null || true
t1=$(date +%s)
if [ $((t1 - t0)) -ge 3 ]; then ok "the wait was real ($((t1 - t0))s)"
else bad "the wait was not real (only $((t1 - t0))s)"; fi

# 5b. An empty lock that stays empty is debris, and debris must be breakable --
#     otherwise the device is left with no supervisor and nothing in any log.
reset
mkdir -p "$LOCKDIR"
# Age the lock past the 20 s threshold without waiting 20 s for it.
touch -d "@$(( $(date +%s) - 120 ))" "$LOCKDIR" 2>/dev/null ||
  touch -t "$(date -d @$(( $(date +%s) - 120 )) +%Y%m%d%H%M.%S 2>/dev/null)" "$LOCKDIR" 2>/dev/null || true
if [ "$(lock_age)" -gt 20 ]; then
  if acquire_singleton; then ok "breaks an empty lock that is older than the write window"
  else bad "breaks an empty lock that is older than the write window"; fi
  check "takes the broken empty lock" "$(cat "$LOCKDIR/pid")" "$$"
else
  echo "SKIP empty-lock ageing (this shell cannot backdate a directory)"
fi

# 5bb. The retry budget has to outlast the debris threshold. With a budget
#      equal to it, a starter that meets a brand-new empty lock sleeps its way
#      to one second short of the threshold and gives up without ever breaking
#      it -- the device then has no supervisor until the next 120 s runner.
reset
mkdir -p "$LOCKDIR"
t0=$(date +%s)
if acquire_singleton; then ok "outlasts a brand-new empty lock"
else bad "outlasts a brand-new empty lock (gave up before the 20 s threshold)"; fi
t1=$(date +%s)
if [ $((t1 - t0)) -ge 20 ]; then ok "and waited out the threshold first ($((t1 - t0))s)"
else bad "and waited out the threshold first (only $((t1 - t0))s)"; fi

# 5c. The break is verified. A breaker that finds a different owner inside the
#     lock it moved has grabbed somebody else's newer lock: it must hand it back
#     and take nothing. This is the interleaving that produced two winners.
reset
mkdir -p "$LOCKDIR"; echo 555555 >"$LOCKDIR/pid"
if break_stale_lock 999999; then bad "refuses to break a lock that changed hands"
else ok "refuses to break a lock that changed hands"; fi
check "hands the lock back untouched" "$(cat "$LOCKDIR/pid" 2>/dev/null || echo gone)" "555555"

# 5d. The hand-back never overwrites a lock that appeared while the break was
#     in flight. The in-flight copy is staged by hand so the case is a decision,
#     not a race: a stale copy is waiting, and the place it came from is taken.
reset
mkdir -p "$LOCKDIR.stale.$$"; echo 777777 >"$LOCKDIR.stale.$$/pid"
mkdir -p "$LOCKDIR"; echo 888888 >"$LOCKDIR/pid"
break_stale_lock 999999 || true
check "an occupied place keeps its own lock" "$(cat "$LOCKDIR/pid" 2>/dev/null || echo gone)" "888888"
if [ -d "$LOCKDIR.stale.$$" ]; then bad "the moved copy is dropped, not left as debris"
else ok "the moved copy is dropped, not left as debris"; fi

# 5e. Starting up must not delete another breaker's in-flight copy: that copy
#     is the only remaining record of the lock it moved.
reset
mkdir -p "$LOCKDIR.stale.999999"; echo 111111 >"$LOCKDIR.stale.999999/pid"
acquire_singleton
check "leaves another breaker's in-flight copy alone"   "$(cat "$LOCKDIR.stale.999999/pid" 2>/dev/null || echo gone)" "111111"
rm -rf "$LOCKDIR.stale.999999"

# 6. The lock is given up only by its own owner.
reset
acquire_singleton
release_singleton
if [ -d "$LOCKDIR" ]; then bad "owner gives up its own lock"; else ok "owner gives up its own lock"; fi
mkdir -p "$LOCKDIR"; echo 12345 >"$LOCKDIR/pid"
release_singleton
if [ -d "$LOCKDIR" ]; then ok "does not give up someone else's lock"
else bad "does not give up someone else's lock"; fi

# 7. The pid file is re-stamped after start-services.sh deletes it.
reset
acquire_singleton
stamp_pidfile
check "stamps the pid file" "$(cat "$PIDFILE")" "$$"
rm -f "$PIDFILE"
stamp_pidfile
check "re-stamps a deleted pid file" "$(cat "$PIDFILE")" "$$"

# 8. Eight workers started at once: exactly one runs. This is the race itself,
#    not a model of it.
reset
i=0
while [ "$i" -lt 8 ]; do /system/bin/sh "$RACER" 4 >/dev/null 2>&1 & i=$((i + 1)); done
wait
check "eight simultaneous starts leave one worker" "$(wc -l <"$TMP/winners" | tr -d ' ')" "1"
check "the pid file names that worker" "$(cat "$PIDFILE")" "$(cat "$TMP/winners")"

# 9. The release restart: the holder is KILLed, then the release script and
#    start-services.sh race to start a replacement. One replacement, not two.
reset
/system/bin/sh "$RACER" 30 >/dev/null 2>&1 &
holder=$!
sleep 2
kill -KILL "$holder" 2>/dev/null || true
wait "$holder" 2>/dev/null || true
rm -f "$PIDFILE"            # start-services.sh deletes it before starting
: >"$TMP/winners"
/system/bin/sh "$RACER" 6 >/dev/null 2>&1 &
/system/bin/sh "$RACER" 6 >/dev/null 2>&1 &
sleep 3
# Read the lock while the replacement is still running: it gives the lock up
# when it exits, so after `wait` there would be nothing left to look at.
held_by=$(cat "$LOCKDIR/pid" 2>/dev/null || echo none)
winner=$(cat "$TMP/winners")
wait
check "a KILLed holder is replaced by exactly one worker" "$(wc -l <"$TMP/winners" | tr -d ' ')" "1"
check "the replacement owns the lock while it runs" "$held_by" "$winner"
if [ -d "$LOCKDIR" ]; then bad "the lock is free once the replacement exits"
else ok "the lock is free once the replacement exits"; fi

# 10. hold_or_yield is the half that makes the outcome converge, so each of its
#     three answers is checked. It ends the process when it yields, so it runs
#     in a subshell and the absence of LANJUT is the yield.
log() { :; }
reset
acquire_singleton
out=$( (hold_or_yield; echo LANJUT) )
check "the owner keeps running" "$out" "LANJUT"

/system/bin/sh "$RACER" 20 >/dev/null 2>&1 &
other=$!
sleep 2
echo "$other" >"$LOCKDIR/pid"
out=$( (hold_or_yield; echo LANJUT) 2>/dev/null ); rc=$?
if [ "$out" = "LANJUT" ]; then bad "a worker that is not the owner stands down"
else ok "a worker that is not the owner stands down"; fi
# Absence of LANJUT alone would also be satisfied by a crash, so check that it
# stood down cleanly and left the owner's lock exactly as it found it.
check "stands down with a clean exit" "$rc" "0"
check "and leaves the owner's lock alone" "$(cat "$LOCKDIR/pid" 2>/dev/null || echo gone)" "$other"
kill -KILL "$other" 2>/dev/null || true
wait "$other" 2>/dev/null || true

reset
acquire_singleton
rm -rf "$LOCKDIR"
out=$( (hold_or_yield; echo LANJUT) )
check "a worker whose lock went missing keeps running" "$out" "LANJUT"
check "and takes the lock back" "$(cat "$LOCKDIR/pid" 2>/dev/null || echo gone)" "$$"

# 11. release-mi8.sh calls worker_pids in a plain assignment under `set -eu`.
#     Without an explicit `return 0` the function's status is that of the last
#     /proc entry it looked at, so the assignment ends the release script in the
#     middle of a cutover, silently. This case is why that `return 0` is there.
REL="$(dirname "$0")/release-mi8.sh"
if [ -r "$REL" ]; then
  wp_block=$(sed -n '/^# BEGIN worker_pids/,/^# END worker_pids/p' "$REL")
  if [ -n "$wp_block" ]; then
    # Every construct release-mi8.sh uses, plus the plain assignment that has
    # no live call site today and is the one that needs the `return 0`.
    for form in 'v=$(worker_pids)' 'for v in $(worker_pids); do :; done'       'v=$(worker_pids | wc -l | tr -d " ")' 'v=$(worker_pids | sed -n 1p)'; do
      out=$(/system/bin/sh -c "set -eu
$wp_block
$form
echo SELAMAT" 2>/dev/null || true)
      check "worker_pids survives \`$form\` under set -eu" "$out" "SELAMAT"
    done
  else
    bad "worker_pids block not found in release-mi8.sh"
  fi
else
  echo "SKIP release-mi8.sh not next to this script"
fi

# 12. read_cmdline never hangs the scan (2026-12-07: the verify of release
#     ba81c7d8 hung ten minutes on one /proc cmdline read). A FIFO with no writer
#     stands in for a read that blocks, /dev/zero for one that never reaches EOF.
if [ -n "${wp_block:-}" ]; then
  mkfifo "$TMP/blocking"
  t0=$(date +%s)
  out=$(/system/bin/sh -c "set -eu
$wp_block
read_cmdline \"$TMP/blocking\" | wc -c | tr -d ' '
echo SELAMAT" 2>/dev/null || true)
  t1=$(date +%s)
  check "read_cmdline returns from a blocking read" "$(echo "$out" | tail -n 1)" "SELAMAT"
  check "and within the 2 s bound (+1 s slack)" "$([ $((t1 - t0)) -le 3 ] && echo yes || echo "no, $((t1 - t0)) s")" "yes"
  out=$(/system/bin/sh -c "set -eu
$wp_block
read_cmdline /dev/zero | wc -c | tr -d ' '" 2>/dev/null || true)
  check "read_cmdline reads at most 4096 bytes of an endless source" "$out" "4096"
fi

rm -rf "$TMP"
echo "---"
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
