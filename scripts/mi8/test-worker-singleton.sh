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
#    This test process is that something else: its cmdline is this script, not the worker.
reset
mkdir -p "$LOCKDIR"; echo "$$" >"$LOCKDIR/pid"
owner_before=$$
if acquire_singleton; then ok "breaks a lock whose pid is not a worker"
else bad "breaks a lock whose pid is not a worker"; fi
check "owner is still this process afterwards" "$(cat "$LOCKDIR/pid")" "$owner_before"

# 5. A winner that has not written its pid yet is waited for, never broken in on.
reset
mkdir -p "$LOCKDIR"
t0=$(date +%s)
if acquire_singleton; then bad "waits out a lock with no pid yet"
else ok "waits out a lock with no pid yet"; fi
t1=$(date +%s)
if [ $((t1 - t0)) -ge 5 ]; then ok "waited instead of breaking in ($((t1 - t0))s)"
else bad "waited instead of breaking in (only $((t1 - t0))s)"; fi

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

rm -rf "$TMP"
echo "---"
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
