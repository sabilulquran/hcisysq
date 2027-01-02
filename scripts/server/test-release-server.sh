#!/usr/bin/env bash
# Offline test for scripts/server/release-server.sh (OPS-SRV-REL-001). It never contacts a
# server: ssh and scp are replaced by stand-ins that fail the test if anything calls them.
#
#   bash scripts/server/test-release-server.sh
#
# The release lock, the migration dry-run guard and the TRIP-002 gate are tested by the Mi8
# tests, which take the script to test as an argument:
#   sh   scripts/mi8/test-release-lock.sh   scripts/server/release-server.sh
#   sh   scripts/mi8/test-migrate-dryrun.sh scripts/server/release-server.sh
#   bash scripts/mi8/test-trip-002-gate.sh  scripts/server/release-server.sh
set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
SERVER=$HERE/release-server.sh
MI8=$HERE/../mi8/release-mi8.sh
passed=0; failed=0
ok() { passed=$((passed + 1)); }
bad() { failed=$((failed + 1)); echo "FAIL $*"; }

# 1. The blocks both tools must share are the same text. A fix to the gate or to the guard that
#    keeps migrate.js off the live database has to land in both, or this stops the PR.
for marker in trip-002-gate dryrun-env; do
  a=$(sed -n "/^# BEGIN $marker/,/^# END $marker/p" "$MI8" | tr -d '\r')
  b=$(sed -n "/^# BEGIN $marker/,/^# END $marker/p" "$SERVER" | tr -d '\r')
  if [[ -n "$a" && "$a" == "$b" ]]; then ok; else bad "block $marker differs between release-mi8.sh and release-server.sh"; fi
done

# 2. Whatever is wrong with the arguments or the bundle stops the run before the server is
#    contacted, and a dry run of upload, backup, cutover or rollback never contacts it either.
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin"
for tool in ssh scp; do
  printf '#!/bin/sh\necho "%s was called: $*" >>"%s/called"\nexit 97\n' "$tool" "$TMP" >"$TMP/bin/$tool"
  chmod +x "$TMP/bin/$tool"
done
SHA=0123456789abcdef0123456789abcdef01234567
NAME=hcis-01234567-20270102
make_bundle() { # directory, platform
  mkdir -p "$1/$NAME/apps/api/migrations"
  printf '{\n  "sha": "%s",\n  "release": "%s",\n  "platform": "%s"\n}\n' "$SHA" "$NAME" "$2" >"$1/$NAME/RELEASE.json"
  : >"$1/$NAME/apps/api/migrations/0001_first.sql"
  (cd "$1" && tar -czf "$NAME.tar.gz" "$NAME" && sha256sum "$NAME.tar.gz" >"$NAME.tar.gz.sha256")
}
make_bundle "$TMP/amd64" linux/amd64
make_bundle "$TMP/arm64" linux/arm64

run() { (cd "$HERE" && PATH="$TMP/bin:$PATH" bash "$SERVER" "$@" 2>&1); }
expect_stop() { # name, text the message must contain, arguments...
  local name=$1 want=$2 out status
  shift 2
  out=$(run "$@"); status=$?
  if [[ "$status" != 0 && "$out" == *"$want"* ]]; then ok; else bad "$name: status $status, output: $out"; fi
}

GOOD=$TMP/amd64/$NAME.tar.gz
expect_stop "short sha" "--sha must be a full" upload --bundle "$GOOD" --sha 0123456
expect_stop "bundle of another sha" "does not match --sha" upload --bundle "$GOOD" --sha "${SHA/0123/ffff}"
expect_stop "missing bundle" "--bundle must point" upload --bundle "$TMP/none.tar.gz" --sha "$SHA"
expect_stop "apply without confirm" "--apply requires --confirm RELEASE_01234567" upload --bundle "$GOOD" --sha "$SHA" --apply
expect_stop "apply with the wrong confirm" "--apply requires --confirm RELEASE_01234567" upload --bundle "$GOOD" --sha "$SHA" --apply --confirm RELEASE_deadbeef
expect_stop "arm64 bundle" "bundle is not linux/amd64" upload --bundle "$TMP/arm64/$NAME.tar.gz" --sha "$SHA"
out=$(export SERVER_HCIS_DB="x';drop"; run upload --bundle "$GOOD" --sha "$SHA"); status=$?
if [[ "$status" != 0 && "$out" == *"SERVER_HCIS_DB must be a plain database name"* ]]; then ok; else bad "database name with a quote: status $status, output: $out"; fi
printf 'x' >>"$TMP/arm64/$NAME.tar.gz"
expect_stop "bundle that does not match its checksum" "bundle checksum mismatch" upload --bundle "$TMP/arm64/$NAME.tar.gz" --sha "$SHA"

out=$(run upload --bundle "$GOOD" --sha "$SHA"); status=$?
if [[ "$status" == 0 && "$out" == *"dry-run: would run on sqsuite"* ]]; then ok; else bad "dry run of upload: status $status, output: $out"; fi
for phase in backup cutover rollback; do
  out=$(run "$phase" --bundle "$GOOD" --sha "$SHA"); status=$?
  if [[ "$status" == 0 && "$out" == *"dry-run: would run on sqsuite"* ]]; then ok; else bad "dry run of $phase: status $status, output: $out"; fi
done
if [[ -e "$TMP/called" ]]; then bad "the server was contacted: $(cat "$TMP/called")"; else ok; fi

# 3. A read-only phase does go to the server, through sudo, and stops when that fails.
out=$(run verify --bundle "$GOOD" --sha "$SHA"); status=$?
if [[ "$status" != 0 ]] && grep -q 'ssh was called: .*sqsuite sudo -n /bin/bash -c' "$TMP/called" 2>/dev/null; then ok; else bad "verify did not go through ssh + sudo: status $status, output: $out"; fi

# 4. Every script sent ends with the marker the server requires, and a script that arrives cut
#    short is not run: here ssh and sudo are stand-ins that run the remote command on this
#    machine, with only the first lines of the script.
mkdir -p "$TMP/cut"
cat >"$TMP/cut/ssh" <<EOF
#!/bin/sh
for a; do last=\$a; done
tee "$TMP/sent" | head -n 5 | PATH="$TMP/cut:\$PATH" sh -c "\$last"
EOF
printf '#!/bin/sh\n[ "$1" = -n ] && shift\nexec "$@"\n' >"$TMP/cut/sudo"
chmod +x "$TMP/cut/ssh" "$TMP/cut/sudo"
out=$(cd "$HERE" && PATH="$TMP/cut:$PATH" bash "$SERVER" verify --bundle "$GOOD" --sha "$SHA" 2>&1); status=$?
if [[ "$status" != 0 && "$out" == *"did not reach the server whole; nothing was run"* && "$out" != *"PASS"* && "$out" != *"FAIL"* ]]; then ok; else bad "a script cut short was run: status $status, output: $out"; fi
if [[ "$(tail -n 1 "$TMP/sent" 2>/dev/null)" == "#END-OF-HCIS-RELEASE-SCRIPT" ]] && grep -q 'units not restarting' "$TMP/sent"; then ok; else bad "the script sent does not end with the marker"; fi

# 5. A server that cannot be reached is "could not tell" (exit 75), not a failed verification:
#    that difference is what keeps 'all' from rolling back a release it knows nothing about.
mkdir -p "$TMP/down"
printf '#!/bin/sh\ncat >/dev/null\nexit 255\n' >"$TMP/down/ssh"
printf '#!/bin/sh\nexit 0\n' >"$TMP/down/sleep"
chmod +x "$TMP/down/ssh" "$TMP/down/sleep"
out=$(cd "$HERE" && PATH="$TMP/down:$PATH" bash "$SERVER" verify --bundle "$GOOD" --sha "$SHA" 2>&1); status=$?
if [[ "$status" == 75 && "$out" == *"attempt 3 of 3"* && "$out" == *"is not known"* ]]; then ok; else bad "unreachable server: status $status, output: $out"; fi

echo "release-server tests: $passed passed, $failed failed"
[[ "$failed" == 0 ]]
