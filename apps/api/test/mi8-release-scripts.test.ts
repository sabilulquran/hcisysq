import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../../..");
const releasePath = join(root, "scripts/mi8/release-mi8.sh");
const buildPath = join(root, "scripts/mi8/build-release.sh");
const workflowPath = join(root, ".github/workflows/build-mi8-release.yml");

describe("OPS-MI8-REL-001 Mi8VPS release tooling", () => {
  it.skipIf(process.platform === "win32")("has valid Bash syntax", () => {
    expect(() => execFileSync("bash", ["-n", releasePath], { stdio: "pipe" })).not.toThrow();
    expect(() => execFileSync("bash", ["-n", buildPath], { stdio: "pipe" })).not.toThrow();
  });

  it("is dry-run by default and needs a per-release confirmation to mutate production", () => {
    const source = readFileSync(releasePath, "utf8");
    expect(source).toContain("APPLY=0");
    expect(source).toContain('[[ "$CONFIRM" == "RELEASE_$SHA8" ]]');
    // Every mutating remote step goes through remote_rw, which only prints in dry run.
    for (const phase of ["phase_upload", "phase_backup", "phase_migrate_dryrun", "phase_migrate", "phase_candidate", "phase_cutover", "phase_rollback"]) {
      const body = source.slice(source.indexOf(`${phase}() {`), source.indexOf("\n}\n", source.indexOf(`${phase}() {`)));
      expect(body).toContain("remote_rw");
    }
    expect(source.slice(source.indexOf("phase_verify() {"), source.indexOf("phase_rollback() {"))).not.toContain("remote_rw");
  });

  it("keeps the release safety boundaries", () => {
    const source = readFileSync(releasePath, "utf8");
    expect(source).toContain("pg_dump -U postgres -Fc");
    expect(source).toContain("pg_restore --list");
    expect(source).toContain("no pre-release backup marker");
    expect(source).toContain("BIOMETRIC_COLLECTION_ENABLED=0");
    expect(source).toContain("is not current origin/main");
    expect(source).toContain('refs "$S/sq-core-launch.sh" "$cur")" = 4');
    expect(source).toContain('refs "$S/sq-core-worker.sh" "$cur")" = 2');
    expect(source).toContain("restart_worker");
    // OPS-MI8-SUP-001: TERM to the worker stops every service in its process group.
    const restartWorker = source.slice(source.indexOf("restart_worker() {"), source.indexOf("wait_release() {"));
    expect(restartWorker).toContain('kill -KILL "$wp"');
    expect(restartWorker).not.toContain("-TERM");
    expect(source).toContain("database NOT rolled back");
    expect(source).not.toMatch(/rm -rf[^\n]*\$REL\/\$PREV/);
    expect(source).not.toContain("final.env >");
    expect(source).not.toMatch(/cat [^\n]*final\.env/);
  });

  it("rehearses pending migrations on a scratch copy before migrate touches the live database", () => {
    const source = readFileSync(releasePath, "utf8").replace(/\r\n/g, "\n");
    const allAt = source.indexOf("\n  all)\n");
    const all = source.slice(allAt, source.indexOf("\n  *) usage ;;", allAt));
    const order = ["phase_backup", "phase_migrate_dryrun", "phase_migrate\n", "phase_candidate"].map((name) => all.indexOf(name));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(source).toContain("migrate-dryrun) lock_acquire; phase_migrate_dryrun ;;");

    const dryrun = source.slice(source.indexOf("phase_migrate_dryrun() {"), source.indexOf("phase_migrate() {"));
    // The copy is the pre-release backup itself, checked against its sha256, owned by the database owner.
    expect(dryrun).toContain('cut -d\' \' -f2 "$M"');
    expect(dryrun).toContain('sha256sum -c "$F.sha256"');
    expect(dryrun).toContain("pg_get_userbyid(datdba)");
    expect(dryrun).toContain('createdb -U postgres -O $OWNER $COPY');
    // migrate.js runs only through dryrun_env, whose URL guard test-migrate-dryrun.sh exercises.
    expect(dryrun).toContain('as_sqhcis "$(dryrun_env "$DB" "$COPY" /srv/hcis/shared/final.env); cd $REL/$NAME/apps/api; exec /usr/bin/node dist/db/migrate.js"');
    expect(dryrun.match(/dist\/db\/migrate\.js/g)).toHaveLength(1);
    expect(dryrun).toContain("trap cleanup_copy EXIT");
    expect(dryrun).toContain("dropdb -U postgres --if-exists --force $COPY");
    expect(dryrun).toContain('[ "$AFTER" -eq $((BEFORE + PENDING_COUNT)) ]');

    // The pass marker is cleared before the rehearsal and written only after every check passed and
    // the copy is gone, from the marker the rehearsal started with.
    const cleared = dryrun.indexOf('rm -f "$D/$NAME.dryrun"');
    const written = dryrun.indexOf('printf \'%s\\n\' "$MK" >"$D/$NAME.dryrun"');
    expect(cleared).toBeGreaterThan(-1);
    expect(cleared).toBeLessThan(dryrun.indexOf("createdb -U postgres"));
    expect(written).toBeGreaterThan(dryrun.indexOf('[ "$AFTER" = "$WANT" ] || fail'));
    expect(written).toBeGreaterThan(dryrun.indexOf('[ "$(cat "$M")" = "$MK" ] || fail'));
    expect(written).toBeGreaterThan(dryrun.lastIndexOf("cleanup_copy\n"));
    // Only a well-formed scratch name is ever dropped.
    expect(dryrun).toContain('if copy_ok "$COPY"; then as_termux "dropdb');
    expect(source).toContain('[[ "$HCIS_DB" =~ ^[a-z0-9_]+$ ]] || die');

    // migrate refuses without a pass on the current backup.
    const migrate = source.slice(source.indexOf("phase_migrate() {"), source.indexOf("phase_candidate() {"));
    expect(migrate).toContain('cmp -s "$M" "$R/srv/hcis/backups/pre-release/$NAME.dryrun" || fail');
    expect(migrate.indexOf("$NAME.dryrun")).toBeLessThan(migrate.indexOf("dist/db/migrate.js"));
  });

  it("builds arm64 from an exact clean SHA and rejects native addons", () => {
    const source = readFileSync(buildPath, "utf8");
    expect(source).toContain("PLATFORM=${MI8_PLATFORM:-linux/arm64}");
    expect(source).toContain('--platform "$PLATFORM"');
    expect(source).toContain('"$(git rev-parse HEAD)" != "$EXPECTED_SHA"');
    expect(source).toContain("npm ci --omit=dev");
    expect(source).toContain("-name '*.node'");
    expect(source).toContain('"platform": "$PLATFORM"');
  });

  it("can build for the Intel server, which the Mi8 release still refuses", () => {
    const source = readFileSync(buildPath, "utf8");
    expect(source).toContain("linux/arm64) NATIVE_HOST=Linux/aarch64 ;;");
    expect(source).toContain("linux/amd64) NATIVE_HOST=Linux/x86_64 ;;");
    expect(source).toContain('"$(uname -s)/$(uname -m)" != "$NATIVE_HOST"');
    expect(readFileSync(releasePath, "utf8")).toContain("bundle is not linux/arm64");
  });

  it("builds in CI without any production access", () => {
    const source = readFileSync(workflowPath, "utf8");
    expect(source).toContain("workflow_dispatch:");
    expect(source).toContain("scripts/mi8/build-release.sh");
    expect(source).not.toContain("secrets.");
    expect(source).not.toContain("ssh ");
    expect(source).not.toContain("push:");
  });
});
