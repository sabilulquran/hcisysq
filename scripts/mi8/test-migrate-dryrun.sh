#!/bin/sh
# Offline test for the migrate-dryrun phase of release-mi8.sh (OPS-MI8-REL-001 §4.5a).
# It extracts only the "BEGIN dryrun-env".."END dryrun-env" block, the piece that points
# migrate.js at the scratch copy instead of the live database, and runs the shell command it
# builds against throwaway env files. It never contacts Mi8VPS or a database. Any POSIX shell:
#   sh scripts/mi8/test-migrate-dryrun.sh [path/to/release-mi8.sh]
set -u

SCRIPT=${1:-$(dirname "$0")/release-mi8.sh}
block=$(sed -n '/^# BEGIN dryrun-env/,/^# END dryrun-env/p' "$SCRIPT" | tr -d '\r')
[ -n "$block" ] || { echo "FAIL dryrun-env block not found in $SCRIPT"; exit 1; }
eval "$block"

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
LIVE=sqcore_hcis
COPY=sqcore_hcis_dryrun_20261210090101
passed=0; failed=0

# run_env ENV_LINE -> prints the DATABASE_URL the migrate step would see, or "REFUSED" when the
# command stops before reaching it (the stand-in for `exec node dist/db/migrate.js`).
run_env() {
  printf '%s\n' "$1" >"$TMP/final.env"
  sh -c "$(dryrun_env "$LIVE" "$COPY" "$TMP/final.env"); printf 'MIGRATE %s' \"\$DATABASE_URL\"" 2>/dev/null \
    | sed -n 's/^MIGRATE //p' | grep . || echo REFUSED
}
expect() { # expect NAME ENV_LINE WANT
  got=$(run_env "$2")
  if [ "$got" = "$3" ]; then passed=$((passed + 1)); else failed=$((failed + 1)); echo "FAIL $1: got '$got', want '$3'"; fi
}

expect "plain URL" \
  "DATABASE_URL=postgres://sqcore_hcis_owner:pw@127.0.0.1:5432/sqcore_hcis" \
  "postgres://sqcore_hcis_owner:pw@127.0.0.1:5432/$COPY"
expect "URL with query" \
  "DATABASE_URL=postgres://sqcore_hcis_owner:pw@127.0.0.1:5432/sqcore_hcis?sslmode=disable" \
  "postgres://sqcore_hcis_owner:pw@127.0.0.1:5432/$COPY?sslmode=disable"
expect "single-quoted value" \
  "DATABASE_URL='postgres://sqcore_hcis_owner:pw@127.0.0.1:5432/sqcore_hcis'" \
  "postgres://sqcore_hcis_owner:pw@127.0.0.1:5432/$COPY"
expect "database name inside the password is left alone" \
  "DATABASE_URL='postgres://sqcore_hcis_owner:a/sqcore_hcis@127.0.0.1:5432/sqcore_hcis'" \
  "postgres://sqcore_hcis_owner:a/sqcore_hcis@127.0.0.1:5432/$COPY"
expect "another database is refused" \
  "DATABASE_URL=postgres://u:pw@127.0.0.1:5432/sqcore_hub" \
  REFUSED
expect "a longer name that starts with the live one is refused" \
  "DATABASE_URL=postgres://u:pw@127.0.0.1:5432/sqcore_hcis_archive" \
  REFUSED
expect "missing DATABASE_URL is refused" \
  "OTHER=1" \
  REFUSED
expect "a URL already naming the copy's prefix but not the copy is refused" \
  "DATABASE_URL=postgres://u:pw@127.0.0.1:5432/${COPY}x" \
  REFUSED

echo "migrate-dryrun tests: $passed passed, $failed failed"
[ "$failed" = 0 ]
