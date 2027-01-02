// HELP-001 Package 1 acceptance against a real schema.
// Synthetic accounts only; every test runs inside one rolled-back transaction.

import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool, type PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { ApiConfig } from "../src/config/env.js";
import type { AuthPrincipal } from "../src/modules/auth/service.js";
import { HELP_TOPICS } from "../src/modules/help/domain.js";
import { registerHelpRoutes } from "../src/modules/help/routes.js";

const databaseUrl = process.env.DATABASE_URL;
const allowed = (() => {
  if (!databaseUrl || process.env.NODE_ENV !== "test") return false;
  const url = new URL(databaseUrl);
  return ["127.0.0.1", "localhost"].includes(url.hostname) && url.pathname === "/hcis_pr";
})();

/** The routes own their transactions; BEGIN/COMMIT/ROLLBACK become savepoints of the test's. */
function savepointPool(client: PoolClient): Pool {
  let depth = 0;
  const run = async (text: string, values?: unknown[]) => {
    const statement = String(text).trim().toUpperCase();
    if (statement.startsWith("BEGIN")) return client.query(`SAVEPOINT test_sp_${++depth}`);
    if (statement.startsWith("COMMIT")) {
      const name = `test_sp_${depth}`;
      depth -= 1;
      return client.query(`RELEASE SAVEPOINT ${name}`);
    }
    if (statement.startsWith("ROLLBACK")) {
      const name = `test_sp_${depth}`;
      depth -= 1;
      await client.query(`ROLLBACK TO SAVEPOINT ${name}`);
      return client.query(`RELEASE SAVEPOINT ${name}`);
    }
    return client.query(text, values);
  };
  const handle = { query: run, release: () => {} };
  return { query: run, connect: async () => handle } as unknown as Pool;
}

describe.skipIf(!allowed)("HELP-001 help center", () => {
  let pool: Pool;
  let client: PoolClient;
  let app: ReturnType<typeof Fastify>;
  let principal: AuthPrincipal;
  let permissions: string[];
  const accounts = {} as Record<"hc" | "employee", string>;
  const HC = ["help.manage"];
  // A word no seeded article contains, so searches see only this test's rows.
  const marker = `zq${randomUUID().slice(0, 8)}`;

  function actAs(who: keyof typeof accounts, granted: string[] = []) {
    principal = { id: accounts[who], email: `${who}@example.invalid`, principalType: "EMPLOYEE" };
    permissions = granted;
  }

  async function create(overrides: Record<string, unknown> = {}) {
    actAs("hc", HC);
    const response = await app.inject({
      method: "POST",
      url: "/admin/help/articles",
      payload: {
        kind: "FAQ",
        topic: "LEAVE",
        title: `Bagaimana cara mengajukan cuti ${marker}?`,
        body: "Buka menu Cuti & Izin, pilih jenis cuti, isi tanggal, lalu kirim.",
        ...overrides,
      },
    });
    expect(response.statusCode, response.body).toBe(201);
    return response.json() as { id: string; version: number };
  }

  async function publish(id: string, version: number) {
    actAs("hc", HC);
    return app.inject({ method: "POST", url: `/admin/help/articles/${id}/publish`, payload: { version } });
  }

  async function auditTypes(articleId: string) {
    const rows = await client.query<{ event_type: string }>(
      "SELECT event_type FROM help_audit_events WHERE article_id = $1 ORDER BY occurred_at, event_type",
      [articleId],
    );
    return rows.rows.map((row) => row.event_type);
  }

  beforeAll(() => { pool = new Pool({ connectionString: databaseUrl!, max: 1 }); });
  afterAll(async () => { await pool?.end(); });

  beforeEach(async () => {
    client = await pool.connect();
    await client.query("BEGIN");
    for (const key of ["hc", "employee"] as const) {
      const employeeId = randomUUID();
      await client.query(
        `INSERT INTO employees(id, employee_number, full_name, status, started_on)
         VALUES ($1,$2,$3,'active','2020-01-06')`,
        [employeeId, `HELP-${employeeId.slice(0, 8)}`, `Pegawai ${key}`],
      );
      const id = randomUUID();
      await client.query(
        `INSERT INTO accounts(id, employee_id, email, principal_type, status) VALUES ($1,$2,$3,'EMPLOYEE','active')`,
        [id, employeeId, `help-${key}-${id}@example.invalid`],
      );
      accounts[key] = id;
    }
    actAs("employee");
    const config = { NODE_ENV: "test", AUTH_ENCRYPTION_KEY: "11".repeat(32), AUTH_SESSION_TTL_HOURS: 8 } as ApiConfig;
    const auth = {
      getSession: async () => ({ principal, expiresAt: "2099-01-01T00:00:00Z" }),
      getAuthorizationContext: async () => ({ organizationPermissions: permissions }),
    } as never;
    app = Fastify({ logger: false });
    await registerHelpRoutes(app, savepointPool(client), config, auth);
  });

  afterEach(async () => {
    try { await app?.close(); } finally {
      if (client) { await client.query("ROLLBACK"); client.release(); }
    }
  });

  it("HELP-001-F: migration 0130 loads the initial content as unreviewed SEED drafts with revision 1", async () => {
    const seeded = await client.query<{ total: number; drafts: number; revisions: number; audits: number; topics: number; guides: number }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE status = 'DRAFT' AND version = 1)::int AS drafts,
              (SELECT count(*)::int FROM help_article_revisions r
                 JOIN help_articles a ON a.id = r.article_id
                WHERE a.origin = 'SEED' AND r.version = 1 AND r.actor_account_id IS NULL) AS revisions,
              (SELECT count(*)::int FROM help_audit_events e
                 JOIN help_articles a ON a.id = e.article_id
                WHERE a.origin = 'SEED' AND e.event_type = 'help.article.created'
                  AND e.metadata->>'origin' = 'SEED') AS audits,
              count(DISTINCT topic)::int AS topics,
              count(*) FILTER (WHERE kind = 'GUIDE')::int AS guides
         FROM help_articles WHERE origin = 'SEED'`,
    );
    const row = seeded.rows[0]!;
    expect(row.total).toBeGreaterThan(40);
    expect(row.drafts).toBe(row.total);
    expect(row.revisions).toBe(row.total);
    expect(row.audits).toBe(row.total);
    // Every topic covered, with one guide each; PROFILE holds three (Profil Saya, Jabatan Saya,
    // Bagan Organisasi, migration 0207).
    expect(row.topics).toBe(HELP_TOPICS.length);
    expect(row.guides).toBe(HELP_TOPICS.length + 2);

    actAs("hc", HC);
    const admin = await app.inject({ method: "GET", url: "/admin/help/articles?status=DRAFT&pageSize=5" });
    expect(admin.statusCode, admin.body).toBe(200);
    expect(admin.json().counts.unreviewedSeed).toBe(row.total);
    expect(admin.json().items).toHaveLength(5);
    expect(admin.json().pagination.total).toBeGreaterThanOrEqual(row.total);

    // A seeded draft can be edited, published and archived like any other.
    const seed = admin.json().items[0] as { id: string; version: number; kind: string; topic: string; title: string; body: string };
    const edited = await app.inject({
      method: "PUT", url: `/admin/help/articles/${seed.id}`,
      payload: { kind: seed.kind, topic: seed.topic, title: seed.title, body: `${seed.body} Ditinjau HC.`, sortOrder: 10, version: 1 },
    });
    expect(edited.statusCode, edited.body).toBe(200);
    expect((await publish(seed.id, 2)).statusCode).toBe(200);
  });

  it("HELP-001 §8.1: migration 0137 corrects untouched seed drafts in place and keeps them unreviewed", async () => {
    const corrected = await client.query<{ id: string; version: number; status: string; body: string; revisionBody: string; audits: number }>(
      `SELECT a.id, a.version, a.status, a.body, r.body AS "revisionBody",
              (SELECT count(*)::int FROM help_audit_events e
                WHERE e.article_id = a.id AND e.event_type = 'help.article.seed_corrected'
                  AND e.metadata->>'migration' = '0137' AND e.reason IS NOT NULL) AS audits
         FROM help_articles a
         JOIN help_article_revisions r ON r.article_id = a.id AND r.version = 1
        WHERE a.id = ANY($1::uuid[])
        ORDER BY a.id`,
      [[
        // The meeting FAQ (99431555-…) went with CAL-001 in migration 0207.
        "ed9cc0bb-554b-5ea9-8368-7706e32b7984", "35baba2c-65ce-5758-8849-8f6989a58638",
        "928a0c74-0b29-5415-baf3-a60f52b3b086", "54750e5f-aacd-5103-acc2-5986ba954135", "fad4a383-21b6-58e4-9059-35126b44d2dc",
        "039578d1-10b3-5d5e-8414-2ab0ffd0ed1f",
      ]],
    );
    expect(corrected.rows).toHaveLength(6);
    for (const row of corrected.rows) {
      expect(row, row.id).toMatchObject({ version: 1, status: "DRAFT", audits: 1 });
      expect(row.revisionBody, row.id).toBe(row.body);
      // None of them still describes the closed gaps.
      expect(row.body, row.id).not.toMatch(/belum menyediakan tombol|belum ada notifikasi khusus|walaupun pilihannya sudah tampil/);
    }
    const bodies = corrected.rows.map((row) => row.body).join(" ");
    expect(bodies).toContain("Lihat & cetak");
    expect(bodies).toContain("Batalkan pengajuan");
  });

  it("HELP-001 §8.1: migration 0137 edits a published untouched seed and never overrides HC", async () => {
    const sql = (await readFile(new URL("../migrations/0137_help_center_gap_articles.sql", import.meta.url), "utf8"))
      .replace(/\r\n/g, "\n");
    const changes = [...sql.matchAll(/\('([0-9a-f-]{36})',\n {3}\$help\$([\s\S]*?)\$help\$,\n {3}\$help\$([\s\S]*?)\$help\$,/g)]
      .map((match) => ({ id: match[1]!, old: match[2]!, next: match[3]! }));
    expect(changes).toHaveLength(7);
    // The first change is the meeting FAQ, which migration 0207 removed with CAL-001: 0137 now
    // simply finds no such article.
    expect(changes[0]!.id).toBe(CALENDAR_0137);
    const [published, savedThenPublished, edited, archived] = changes.slice(1);
    const hcAccount = accounts.hc!;
    // Back to the 0130 text, then four states HC can leave an article in.
    for (const change of changes) {
      await client.query("UPDATE help_articles SET body = $2 WHERE id = $1", [change.id, change.old]);
    }
    await client.query("UPDATE help_articles SET status = 'PUBLISHED', published_at = now() WHERE id = $1", [published!.id]);
    // HC saved it (title only), then published: HC's article now, whatever the body says.
    await client.query(
      `UPDATE help_articles SET status = 'PUBLISHED', published_at = now(), version = 2, title = title || ' (HC)' WHERE id = $1`,
      [savedThenPublished!.id],
    );
    await client.query(
      `INSERT INTO help_article_revisions(id, article_id, version, kind, topic, title, body, status, actor_account_id)
       SELECT $2, id, 2, kind, topic, title, body, 'DRAFT', $3 FROM help_articles WHERE id = $1`,
      [savedThenPublished!.id, randomUUID(), hcAccount],
    );
    await client.query("UPDATE help_articles SET body = body || ' Disunting HC.', version = 2 WHERE id = $1", [edited!.id]);
    await client.query("UPDATE help_articles SET status = 'ARCHIVED', archived_at = now() WHERE id = $1", [archived!.id]);
    await client.query("DELETE FROM help_audit_events WHERE metadata->>'migration' = '0137'");

    await client.query(sql);
    const rows = await client.query<{ id: string; version: number; body: string }>(
      "SELECT id, version, body FROM help_articles WHERE id = ANY($1::uuid[])",
      [[published!.id, savedThenPublished!.id, edited!.id, archived!.id]],
    );
    const byId = new Map(rows.rows.map((row) => [row.id, row]));
    expect(byId.get(published!.id)).toMatchObject({ version: 2, body: published!.next });
    const revision = await client.query(
      "SELECT change_note FROM help_article_revisions WHERE article_id = $1 AND version = 2 AND actor_account_id IS NULL",
      [published!.id],
    );
    expect(revision.rows[0]?.change_note).toMatch(/LEAVE-010|D-20|K-16/);
    const audits = await client.query<{ article_id: string; event_type: string }>(
      "SELECT article_id, event_type FROM help_audit_events WHERE metadata->>'migration' = '0137' ORDER BY event_type",
    );
    expect(audits.rows.filter((row) => row.event_type === "help.article.edited").map((row) => row.article_id)).toEqual([published!.id]);
    expect(audits.rows.filter((row) => row.event_type === "help.article.seed_corrected")).toHaveLength(2);
    expect(byId.get(savedThenPublished!.id)).toMatchObject({ version: 2, body: savedThenPublished!.old });
    expect(byId.get(edited!.id)!.body).toBe(`${edited!.old} Disunting HC.`);
    expect(byId.get(archived!.id)!.body).toBe(archived!.old);

    // Re-running finds nothing left to change.
    await client.query(sql);
    const again = await client.query("SELECT 1 FROM help_audit_events WHERE metadata->>'migration' = '0137'");
    expect(again.rowCount).toBe(3);
  });

  it("LEAVE-012: migration 0195 names 1 January 2027 in the Cuti Tahunan FAQ and never overrides HC", async () => {
    const sql = (await readFile(new URL("../migrations/0195_help_center_annual_leave_terms.sql", import.meta.url), "utf8"))
      .replace(/\r\n/g, "\n");
    const [change] = [...sql.matchAll(/\('([0-9a-f-]{36})',\n {3}\$help\$([\s\S]*?)\$help\$,\n {3}\$help\$([\s\S]*?)\$help\$,/g)]
      .map((match) => ({ id: match[1]!, old: match[2]!, next: match[3]! }));
    expect(change).toBeDefined();
    expect(change!.next).toContain("sejak 1 Januari 2027");
    expect(change!.next).not.toContain("tanggal yang ditetapkan yayasan");

    await client.query("DELETE FROM help_audit_events WHERE metadata->>'migration' = '0195'");
    // HC edited the 0186 text: it stays HC's.
    await client.query(
      "UPDATE help_articles SET body = $2, status = 'PUBLISHED', published_at = now() WHERE id = $1",
      [change!.id, `${change!.old} Disunting HC.`],
    );
    await client.query(sql);
    const kept = await client.query<{ body: string }>("SELECT body FROM help_articles WHERE id = $1", [change!.id]);
    expect(kept.rows[0]!.body).toBe(`${change!.old} Disunting HC.`);

    // A published seed nobody saved, still on the 0186 text (from a CRLF checkout): edited as a save.
    await client.query("UPDATE help_articles SET body = $2 WHERE id = $1", [change!.id, change!.old.replace(/\n/g, "\r\n")]);
    const before = await client.query<{ version: number }>("SELECT version FROM help_articles WHERE id = $1", [change!.id]);
    await client.query(sql);
    const after = await client.query<{ version: number; body: string }>(
      "SELECT version, body FROM help_articles WHERE id = $1",
      [change!.id],
    );
    expect(after.rows[0]).toEqual({ version: before.rows[0]!.version + 1, body: change!.next });
    const audits = await client.query("SELECT 1 FROM help_audit_events WHERE metadata->>'migration' = '0195'");
    expect(audits.rowCount).toBe(1);
    await client.query(sql);
    expect((await client.query("SELECT 1 FROM help_audit_events WHERE metadata->>'migration' = '0195'")).rowCount).toBe(1);
  });

  const ATTENDANCE_0188 = [
    "a8dbc441-2de2-50f5-b214-251ebdf67dfb", "4c7fa90b-0f67-56c3-ae00-a03fef434ecf",
    "88620efe-5c47-54d8-8043-3d4c57d82f08", "5d0abedd-9ace-5d61-84ee-755ce119fa25",
  ];
  const CALENDAR_0137 = "99431555-85a0-56fd-9546-d9d6bbc390e7";
  const NEW_0188 = ["7c3e1a90-5b2d-4f6e-8a11-0188a7e5c045", "7c3e1a90-5b2d-4f6e-8a11-0188a7e5c055"];

  async function read0188() {
    const sql = (await readFile(new URL("../migrations/0188_help_center_attendance_guide.sql", import.meta.url), "utf8"))
      .replace(/\r\n/g, "\n");
    const changes = [...sql.matchAll(
      /\('([0-9a-f-]{36})',\n {3}\$help\$([\s\S]*?)\$help\$,\n {3}\$help\$([\s\S]*?)\$help\$,\n {3}\$help\$([\s\S]*?)\$help\$,\n {3}\$help\$([\s\S]*?)\$help\$,/g,
    )].map((match) => ({ id: match[1]!, old: match[2]!, next: match[3]!, oldTitle: match[4]!, nextTitle: match[5]! }));
    return { sql, changes };
  }

  /** UI-LANG-001: 0201 runs last and replaces words, so the stored text is the older text in those words. */
  async function read0201() {
    const sql = (await readFile(new URL("../migrations/0201_help_center_plain_language.sql", import.meta.url), "utf8"))
      .replace(/\r\n/g, "\n");
    const phrases = [...sql.matchAll(/^ {2}\(\d+, \$help\$(.*?)\$help\$, \$help\$(.*?)\$help\$\)/gm)].map((match) => [match[1]!, match[2]!] as const);
    return { sql, phrases, plain: (text: string) => phrases.reduce((result, [old, next]) => result.replaceAll(old, next), text) };
  }

  /** HELP-001 §8.5: 0207 replaces one sentence in six articles, so it too is applied on top. */
  async function read0207() {
    const sql = (await readFile(new URL("../migrations/0207_help_center_remaining_menus.sql", import.meta.url), "utf8"))
      .replace(/\r\n/g, "\n");
    const fixes = [...sql.matchAll(
      /\('([0-9a-f-]{36})',\n {3}\$help\$([^$]*?)\$help\$,\n {3}\$help\$([^$]*?)\$help\$,\n {3}\$help\$([^$]*?)\$help\$\)/g,
    )].map((match) => ({ id: match[1]!, old: match[2]!, next: match[3]!, note: match[4]! }));
    const correction = sql.slice(sql.indexOf("WITH changes(id, old_text, new_text, change_note)"));
    return {
      sql, fixes, correction,
      fix: (id: string, text: string) => fixes.filter((entry) => entry.id === id).reduce((result, entry) => result.replace(entry.old, entry.next), text),
    };
  }

  it("HELP-001 §8.3: migration 0188 follows the running HP attendance flow and stays unreviewed", async () => {
    const { changes } = await read0188();
    const { plain: plain0201 } = await read0201();
    const { fix } = await read0207();
    const plain = (text: string, id = "") => fix(id, plain0201(text));
    expect(changes.map((change) => change.id)).toEqual(ATTENDANCE_0188);
    const rows = await client.query<{ id: string; version: number; status: string; origin: string; title: string; body: string; revisionBody: string; revisionTitle: string; audits: number }>(
      `SELECT a.id, a.version, a.status, a.origin, a.title, a.body, r.body AS "revisionBody", r.title AS "revisionTitle",
              (SELECT count(*)::int FROM help_audit_events e
                WHERE e.article_id = a.id AND e.metadata->>'migration' = '0188'
                  AND e.event_type IN ('help.article.seed_corrected', 'help.article.created')) AS audits
         FROM help_articles a
         JOIN help_article_revisions r ON r.article_id = a.id AND r.version = 1
        WHERE a.id = ANY($1::uuid[])`,
      [[...ATTENDANCE_0188, ...NEW_0188]],
    );
    expect(rows.rows).toHaveLength(6);
    const byId = new Map(rows.rows.map((row) => [row.id, row]));
    for (const row of rows.rows) {
      // Nothing reaches employees before HC publishes it (D-03).
      expect(row, row.id).toMatchObject({ version: 1, status: "DRAFT", origin: "SEED", audits: 1 });
      expect(row.revisionBody, row.id).toBe(row.body);
      expect(row.revisionTitle, row.id).toBe(row.title);
      expect(row.body, row.id).not.toContain("\r");
      // The first HP screen and the status filter on clarifications are gone.
      expect(row.body, row.id).not.toMatch(/Baca GPS|Persiapan presensi|Klarifikasi saya|Belum lengkap, Terlambat, atau Tidak hadir, paling/);
    }
    for (const change of changes) {
      expect(byId.get(change.id)!.body).toBe(plain(change.next, change.id));
      expect(byId.get(change.id)!.title).toBe(plain(change.nextTitle));
    }
    const guide = byId.get(ATTENDANCE_0188[0]!)!.body;
    for (const words of ["Ambil foto", "Gunakan foto ini", "pratinjau akhir", "Kirim clock in", "Belum dihitung",
      "Ada scan baru", "7 hari", "Justifikasi", "Koreksi waktu", "Coba ulang pengiriman yang sama"]) {
      expect(guide).toContain(words);
    }
    // Still one guide per topic.
    const guides = await client.query<{ n: number }>("SELECT count(*)::int AS n FROM help_articles WHERE topic = 'ATTENDANCE' AND kind = 'GUIDE'");
    expect(guides.rows[0]!.n).toBe(1);
  });

  it("HELP-001 §8.3: migration 0188 edits a published untouched seed, never overrides HC, and re-runs cleanly", async () => {
    const { sql, changes } = await read0188();
    const [published, savedThenPublished, edited, archived] = changes;
    for (const change of changes) {
      await client.query("UPDATE help_articles SET title = $2, body = $3 WHERE id = $1", [change.id, change.oldTitle, change.old]);
    }
    // A CRLF-seeded row still matches.
    await client.query("UPDATE help_articles SET body = replace(body, E'\\n', E'\\r\\n'), status = 'PUBLISHED', published_at = now() WHERE id = $1", [published!.id]);
    await client.query(
      `UPDATE help_articles SET status = 'PUBLISHED', published_at = now(), version = 2 WHERE id = $1`,
      [savedThenPublished!.id],
    );
    await client.query(
      `INSERT INTO help_article_revisions(id, article_id, version, kind, topic, title, body, status, actor_account_id)
       SELECT $2, id, 2, kind, topic, title, body, 'DRAFT', $3 FROM help_articles WHERE id = $1`,
      [savedThenPublished!.id, randomUUID(), accounts.hc],
    );
    await client.query("UPDATE help_articles SET body = body || ' Disunting HC.', version = 2 WHERE id = $1", [edited!.id]);
    await client.query("UPDATE help_articles SET status = 'ARCHIVED', archived_at = now() WHERE id = $1", [archived!.id]);
    // Only the correction audits are cleared; the new FAQs keep their creation event.
    await client.query("DELETE FROM help_audit_events WHERE metadata->>'migration' = '0188' AND event_type <> 'help.article.created'");

    await client.query(sql);
    const rows = await client.query<{ id: string; version: number; title: string; body: string }>(
      "SELECT id, version, title, body FROM help_articles WHERE id = ANY($1::uuid[])", [ATTENDANCE_0188],
    );
    const byId = new Map(rows.rows.map((row) => [row.id, row]));
    expect(byId.get(published!.id)).toMatchObject({ version: 2, title: published!.nextTitle, body: published!.next });
    const revision = await client.query(
      "SELECT change_note FROM help_article_revisions WHERE article_id = $1 AND version = 2 AND actor_account_id IS NULL",
      [published!.id],
    );
    expect(revision.rows[0]?.change_note).toMatch(/ATT-006/);
    expect(byId.get(savedThenPublished!.id)).toMatchObject({ version: 2, body: savedThenPublished!.old });
    expect(byId.get(edited!.id)!.body).toBe(`${edited!.old} Disunting HC.`);
    expect(byId.get(archived!.id)).toMatchObject({ title: archived!.oldTitle, body: archived!.old });
    const audits = await client.query<{ article_id: string; event_type: string }>(
      "SELECT article_id, event_type FROM help_audit_events WHERE metadata->>'migration' = '0188' AND event_type <> 'help.article.created'",
    );
    expect(audits.rows).toEqual([{ article_id: published!.id, event_type: "help.article.edited" }]);

    // Re-running finds nothing left to change and adds no second copy of the new FAQs.
    await client.query(sql);
    expect((await client.query("SELECT 1 FROM help_audit_events WHERE metadata->>'migration' = '0188'")).rowCount).toBe(3);
    expect((await client.query("SELECT 1 FROM help_articles WHERE id = ANY($1::uuid[])", [NEW_0188])).rowCount).toBe(2);
    expect((await client.query("SELECT 1 FROM help_article_revisions WHERE article_id = ANY($1::uuid[])", [NEW_0188])).rowCount).toBe(2);
  });

  const PROFILE_0207 = [
    "5ead2c98-b0ca-49f6-82a8-643a8b7c5b7c", "bb255577-8ba6-4309-bb49-86da7a346970", "3f8436b9-6fd1-4a6d-a7bb-6ea05e4eb339",
  ];

  it("HELP-001 §8.5: migration 0207 removes the CAL-001 articles, adds the PROFILE guides and corrects six sentences", async () => {
    const { fixes } = await read0207();
    expect(fixes).toHaveLength(6);

    // CAL-001 left HCIS: no article or revision of the topic is left, the removal is on the audit
    // trail, and the topic is no longer accepted.
    const strays = await client.query("SELECT 1 FROM help_articles WHERE NOT (topic = ANY($1::text[]))", [[...HELP_TOPICS]]);
    expect(strays.rowCount).toBe(0);
    expect(HELP_TOPICS as readonly string[]).not.toContain("CALENDAR");
    const removed = await client.query<{ article_id: string; topic: string; reason: string | null }>(
      `SELECT article_id, metadata->>'topic' AS topic, reason FROM help_audit_events
        WHERE event_type = 'help.article.removed' AND metadata->>'migration' = '0207'`,
    );
    expect(removed.rows).toHaveLength(7);
    expect(removed.rows.every((row) => row.topic === "CALENDAR" && Boolean(row.reason))).toBe(true);
    expect(removed.rows.map((row) => row.article_id)).toContain(CALENDAR_0137);
    expect((await client.query("SELECT 1 FROM help_article_revisions WHERE article_id = ANY($1::uuid[])", [removed.rows.map((row) => row.article_id)])).rowCount).toBe(0);
    // The history of a removed article stays readable (no FK on purpose).
    expect((await client.query("SELECT 1 FROM help_audit_events WHERE article_id = $1 AND event_type = 'help.article.created'", [CALENDAR_0137])).rowCount).toBe(1);
    await client.query("SAVEPOINT calendar_topic");
    await expect(client.query(
      `INSERT INTO help_articles (id, kind, topic, title, body, created_by_account_id)
       VALUES ($1, 'FAQ', 'CALENDAR', 'Artikel topik yang sudah dihapus', 'Topik ini tidak lagi diterima oleh basis data.', $2)`,
      [randomUUID(), accounts.hc],
    )).rejects.toMatchObject({ code: "23514" });
    await client.query("ROLLBACK TO SAVEPOINT calendar_topic");

    // Three guides for the menus that had none, still unreviewed drafts (D-03).
    const guides = await client.query<{ id: string; kind: string; topic: string; status: string; version: number; origin: string; title: string; body: string; revisionBody: string; audits: number }>(
      `SELECT a.id, a.kind, a.topic, a.status, a.version, a.origin, a.title, a.body, r.body AS "revisionBody",
              (SELECT count(*)::int FROM help_audit_events e
                WHERE e.article_id = a.id AND e.event_type = 'help.article.created' AND e.metadata->>'migration' = '0207') AS audits
         FROM help_articles a JOIN help_article_revisions r ON r.article_id = a.id AND r.version = 1
        WHERE a.id = ANY($1::uuid[]) ORDER BY a.sort_order`,
      [PROFILE_0207],
    );
    expect(guides.rows.map((row) => row.title)).toEqual([
      "Panduan singkat: Profil Saya", "Panduan singkat: Jabatan Saya", "Panduan singkat: Bagan Organisasi",
    ]);
    for (const row of guides.rows) {
      expect(row, row.id).toMatchObject({ kind: "GUIDE", topic: "PROFILE", status: "DRAFT", version: 1, origin: "SEED", audits: 1 });
      expect(row.revisionBody, row.id).toBe(row.body);
      expect(row.body, row.id).not.toContain("\r");
    }

    // Six sentences corrected in place; the drafts stay version 1.
    const corrected = await client.query<{ id: string; version: number; status: string; body: string; revisionBody: string; audits: number }>(
      `SELECT a.id, a.version, a.status, a.body, r.body AS "revisionBody",
              (SELECT count(*)::int FROM help_audit_events e
                WHERE e.article_id = a.id AND e.event_type = 'help.article.seed_corrected'
                  AND e.metadata->>'migration' = '0207' AND e.reason IS NOT NULL) AS audits
         FROM help_articles a JOIN help_article_revisions r ON r.article_id = a.id AND r.version = 1
        WHERE a.id = ANY($1::uuid[])`,
      [fixes.map((entry) => entry.id)],
    );
    expect(corrected.rows).toHaveLength(6);
    const byId = new Map(corrected.rows.map((row) => [row.id, row]));
    for (const entry of fixes) {
      const row = byId.get(entry.id)!;
      expect(row, entry.id).toMatchObject({ version: 1, status: "DRAFT", audits: 1 });
      expect(row.body, entry.id).toContain(entry.next);
      expect(row.body, entry.id).not.toContain(entry.old);
      expect(row.revisionBody, entry.id).toBe(row.body);
    }
    const all = await client.query<{ title: string; body: string }>("SELECT title, body FROM help_articles WHERE origin = 'SEED'");
    for (const row of all.rows) {
      // Nothing still points at a menu that is gone or renamed.
      expect(`${row.title} ${row.body}`, row.title).not.toMatch(/undangan rapat|menu Data Saya|Kalender & Rapat|Nomor Surat|Tugas Checklist/);
    }
    // ATT-011 §10.2a in both places that explain clarification.
    expect(byId.get("4c7fa90b-0f67-56c3-ae00-a03fef434ecf")!.body).toContain("Hari libur dan tanggal yang tidak ada jadwal kerjanya tidak dapat diklarifikasi");
    expect(byId.get("a8dbc441-2de2-50f5-b214-251ebdf67dfb")!.body).toContain("Hari libur dan tanggal yang tidak ada jadwal kerjanya tidak dapat diklarifikasi");
  });

  it("HELP-001 §8.5: migration 0207 edits a published untouched seed, never overrides HC, and re-runs cleanly", async () => {
    const { sql, fixes, correction } = await read0207();
    const [published, savedThenPublished, edited, archived] = fixes;
    // Back to the sentence 0207 replaces, then four states HC can leave an article in.
    for (const entry of fixes) {
      await client.query("UPDATE help_articles SET body = replace(body, $3, $2) WHERE id = $1", [entry.id, entry.old, entry.next]);
    }
    // As in production: published, already at version 2 through an earlier migration edit (a revision
    // without an actor), and stored with CRLF, which the correction strips.
    await client.query("UPDATE help_articles SET body = replace(body, E'\\n', E'\\r\\n'), status = 'PUBLISHED', published_at = now(), version = 2 WHERE id = $1", [published!.id]);
    await client.query(
      `INSERT INTO help_article_revisions(id, article_id, version, kind, topic, title, body, status, actor_account_id)
       SELECT $2, id, 2, kind, topic, title, body, 'PUBLISHED', NULL FROM help_articles WHERE id = $1`,
      [published!.id, randomUUID()],
    );
    await client.query("UPDATE help_articles SET status = 'PUBLISHED', published_at = now(), version = 2 WHERE id = $1", [savedThenPublished!.id]);
    await client.query(
      `INSERT INTO help_article_revisions(id, article_id, version, kind, topic, title, body, status, actor_account_id)
       SELECT $2, id, 2, kind, topic, title, body, 'DRAFT', $3 FROM help_articles WHERE id = $1`,
      [savedThenPublished!.id, randomUUID(), accounts.hc],
    );
    await client.query("UPDATE help_articles SET body = body || ' Disunting HC.', version = 2 WHERE id = $1", [edited!.id]);
    await client.query("UPDATE help_articles SET status = 'ARCHIVED', archived_at = now() WHERE id = $1", [archived!.id]);
    await client.query("DELETE FROM help_audit_events WHERE metadata->>'migration' = '0207' AND event_type IN ('help.article.seed_corrected', 'help.article.edited')");

    await client.query(correction);
    const rows = await client.query<{ id: string; version: number; status: string; body: string }>(
      "SELECT id, version, status, body FROM help_articles WHERE id = ANY($1::uuid[])", [fixes.map((entry) => entry.id)],
    );
    const byId = new Map(rows.rows.map((row) => [row.id, row]));
    // Published and never saved by a person: edited like a save, version + 1, CR stripped.
    expect(byId.get(published!.id)).toMatchObject({ version: 3, status: "PUBLISHED" });
    expect(byId.get(published!.id)!.body).toContain(published!.next);
    expect(byId.get(published!.id)!.body).not.toContain("\r");
    const revision = await client.query<{ body: string; change_note: string | null; status: string }>(
      "SELECT body, change_note, status FROM help_article_revisions WHERE article_id = $1 AND version = 3 AND actor_account_id IS NULL",
      [published!.id],
    );
    expect(revision.rows[0]).toMatchObject({ body: byId.get(published!.id)!.body, change_note: published!.note, status: "PUBLISHED" });
    // Saved by HC, edited by HC, archived by HC: all left alone.
    expect(byId.get(savedThenPublished!.id)!.body).toContain(savedThenPublished!.old);
    expect(byId.get(savedThenPublished!.id)!.version).toBe(2);
    expect(byId.get(edited!.id)!.body).toContain(edited!.old);
    expect(byId.get(archived!.id)).toMatchObject({ status: "ARCHIVED" });
    expect(byId.get(archived!.id)!.body).toContain(archived!.old);
    // The two untouched drafts are corrected in place.
    for (const entry of fixes.slice(4)) {
      expect(byId.get(entry.id), entry.id).toMatchObject({ version: 1, status: "DRAFT" });
      expect(byId.get(entry.id)!.body, entry.id).toContain(entry.next);
    }
    const audits = await client.query<{ article_id: string; event_type: string }>(
      `SELECT article_id, event_type FROM help_audit_events
        WHERE metadata->>'migration' = '0207' AND event_type IN ('help.article.seed_corrected', 'help.article.edited')`,
    );
    expect(audits.rows.filter((row) => row.event_type === "help.article.edited").map((row) => row.article_id)).toEqual([published!.id]);
    expect(audits.rows.filter((row) => row.event_type === "help.article.seed_corrected").map((row) => row.article_id).sort())
      .toEqual(fixes.slice(4).map((entry) => entry.id).sort());

    // Re-running the whole migration changes nothing and adds no second copy of anything.
    const before = await client.query<{ n: number }>("SELECT count(*)::int AS n FROM help_audit_events WHERE metadata->>'migration' = '0207'");
    await client.query(sql);
    const after = await client.query<{ n: number }>("SELECT count(*)::int AS n FROM help_audit_events WHERE metadata->>'migration' = '0207'");
    expect(after.rows[0]!.n).toBe(before.rows[0]!.n);
    expect((await client.query("SELECT 1 FROM help_articles WHERE id = ANY($1::uuid[])", [PROFILE_0207])).rowCount).toBe(3);
    expect((await client.query("SELECT 1 FROM help_article_revisions WHERE article_id = ANY($1::uuid[])", [PROFILE_0207])).rowCount).toBe(3);
  });

  it("HELP-001 §8.5: the publish script only publishes untouched seed drafts and only reverts what it published", async () => {
    const script = (await readFile(new URL("../../../scripts/server/help-publish-initial-content.sql", import.meta.url), "utf8"))
      .replace(/\r\n/g, "\n");
    const setup = /CREATE TEMP TABLE help_publish_changed[\s\S]*?;\nCREATE TEMP TABLE help_publish_topics[\s\S]*?;/.exec(script)?.[0];
    const statements = /\\if :is_rollback\n(\s*WITH reverted[\s\S]*?;)\n\\else\n(\s*WITH published[\s\S]*?;)\n\\endif/.exec(script);
    expect(setup).toBeTruthy();
    expect(statements).toBeTruthy();
    const [, revert, publishSeeds] = statements!;
    /** One run of the script's statement for the given `-v topics=` value; returns the ids it changed. */
    const run = async (statement: string, topics: string) => {
      await client.query("DROP TABLE IF EXISTS help_publish_changed, help_publish_topics");
      await client.query(setup!.replaceAll(":'topics'", `'${topics}'`));
      await client.query(statement);
      return (await client.query<{ id: string }>("SELECT id FROM help_publish_changed")).rows.map((row) => row.id).sort();
    };
    const idsOf = async (topic: string) => (await client.query<{ id: string }>(
      "SELECT id FROM help_articles WHERE topic = $1 AND origin = 'SEED' ORDER BY sort_order, id", [topic],
    )).rows.map((row) => row.id);
    const state = async (id: string) => (await client.query<{ status: string; version: number; published: boolean }>(
      "SELECT status, version, published_at IS NOT NULL AS published FROM help_articles WHERE id = $1", [id],
    )).rows[0]!;

    const leave = await idsOf("LEAVE");
    const payslip = await idsOf("PAYSLIP");
    const overtime = await idsOf("OVERTIME");
    expect(leave.length).toBeGreaterThanOrEqual(6);
    const [untouched, saved, restored, publishedByHc, laterRepublished, laterEdited] = leave;
    // Three things a person can do to a seed draft before the script runs.
    await client.query("UPDATE help_articles SET version = 2, updated_by_account_id = $2 WHERE id = $1", [saved, accounts.hc]);
    await client.query(
      `INSERT INTO help_article_revisions(id, article_id, version, kind, topic, title, body, status, actor_account_id)
       SELECT $2, id, 2, kind, topic, title, body, 'DRAFT', $3 FROM help_articles WHERE id = $1`,
      [saved, randomUUID(), accounts.hc],
    );
    // Archived and restored through the routes: a draft at version 1 again, but no longer untouched.
    await client.query("UPDATE help_articles SET updated_by_account_id = $2 WHERE id = $1", [restored, accounts.hc]);
    await client.query("UPDATE help_articles SET status = 'PUBLISHED', published_at = now(), updated_by_account_id = $2 WHERE id = $1", [publishedByHc, accounts.hc]);

    // Topic codes are trimmed and upper-cased; other topics are not touched.
    const skipped = [saved, restored, publishedByHc];
    const expected = [...leave.filter((id) => !skipped.includes(id)), ...payslip].sort();
    expect(await run(publishSeeds!, "leave, payslip")).toEqual(expected);
    expect(await state(untouched!)).toEqual({ status: "PUBLISHED", version: 1, published: true });
    expect(await state(saved!)).toMatchObject({ status: "DRAFT", version: 2 });
    expect(await state(restored!)).toMatchObject({ status: "DRAFT", published: false });
    for (const id of overtime) expect((await state(id)).status, id).toBe("DRAFT");
    const events = await client.query<{ article_id: string }>(
      `SELECT article_id FROM help_audit_events
        WHERE event_type = 'help.article.published' AND actor_account_id IS NULL AND metadata->>'operation' = 'HELP-PUBLISH-20270102'`,
    );
    expect(events.rows.map((row) => row.article_id).sort()).toEqual(expected);
    // A second run finds nothing left to publish.
    expect(await run(publishSeeds!, "LEAVE,PAYSLIP")).toEqual([]);

    // After the script: HC archives, restores and republishes one article, and saves another.
    await client.query("UPDATE help_articles SET updated_by_account_id = $2 WHERE id = $1", [laterRepublished, accounts.hc]);
    await client.query("UPDATE help_articles SET version = 2, updated_by_account_id = $2 WHERE id = $1", [laterEdited, accounts.hc]);
    await client.query(
      `INSERT INTO help_article_revisions(id, article_id, version, kind, topic, title, body, status, actor_account_id)
       SELECT $2, id, 2, kind, topic, title, body, 'PUBLISHED', $3 FROM help_articles WHERE id = $1`,
      [laterEdited, randomUUID(), accounts.hc],
    );

    // Rollback of one topic leaves the other topic published.
    expect(await run(revert!, "PAYSLIP")).toEqual([...payslip].sort());
    expect(await state(untouched!)).toMatchObject({ status: "PUBLISHED" });
    // Rollback of everything reverts only what the script published and nobody acted on since.
    const reverted = leave.filter((id) => ![...skipped, laterRepublished, laterEdited].includes(id)).sort();
    expect(await run(revert!, "ALL")).toEqual(reverted);
    expect(await state(untouched!)).toEqual({ status: "DRAFT", version: 1, published: false });
    expect(await state(publishedByHc!)).toMatchObject({ status: "PUBLISHED" });
    expect(await state(laterRepublished!)).toMatchObject({ status: "PUBLISHED" });
    expect(await state(laterEdited!)).toMatchObject({ status: "PUBLISHED", version: 2 });
    expect((await client.query(
      "SELECT 1 FROM help_audit_events WHERE event_type = 'help.article.publication_reverted' AND article_id = ANY($1::uuid[])", [[...reverted, ...payslip]],
    )).rowCount).toBe(reverted.length + payslip.length);
    expect(await run(revert!, "ALL")).toEqual([]);

    // A reverted article is an untouched draft again, so a later run publishes it once more; an
    // article HC then publishes by hand is not reverted by a rollback re-run.
    expect(await run(publishSeeds!, "LEAVE")).toEqual(reverted);
    await client.query("UPDATE help_articles SET updated_by_account_id = $2 WHERE id = $1", [untouched, accounts.hc]);
    expect(await run(revert!, "ALL")).toEqual(reverted.filter((id) => id !== untouched));
    expect(await state(untouched!)).toMatchObject({ status: "PUBLISHED" });
  });

  it("UI-LANG-001: migration 0201 leaves no old screen word in the initial content and stays unreviewed", async () => {
    const { phrases } = await read0201();
    expect(phrases).toHaveLength(13);
    const rows = await client.query<{ id: string; version: number; status: string; title: string; body: string; revisionTitle: string; revisionBody: string; audits: number }>(
      `SELECT a.id, a.version, a.status, a.title, a.body, r.title AS "revisionTitle", r.body AS "revisionBody",
              (SELECT count(*)::int FROM help_audit_events e
                WHERE e.article_id = a.id AND e.event_type = 'help.article.seed_corrected'
                  AND e.metadata->>'migration' = '0201' AND e.reason IS NOT NULL) AS audits
         FROM help_articles a
         JOIN help_article_revisions r ON r.article_id = a.id AND r.version = 1
        WHERE a.origin = 'SEED'`,
    );
    for (const row of rows.rows) {
      expect(`${row.title} ${row.body}`, row.id).not.toMatch(/\bapprov(al|er)\b|\bserver\b|dipublikasikan|kalkulasi/i);
      expect(row, row.id).toMatchObject({ version: 1, status: "DRAFT", revisionTitle: row.title, revisionBody: row.body });
    }
    expect(rows.rows.filter((row) => row.audits === 1).length).toBeGreaterThanOrEqual(9);
    expect(rows.rows.every((row) => row.audits <= 1)).toBe(true);
    const bodies = rows.rows.map((row) => row.body).join(" ");
    expect(bodies).toContain("Beranda, Hadir, Cuti, Persetujuan, dan Lainnya");
    expect(bodies).toContain("Belum ada slip gaji yang diterbitkan");
  });

  it("UI-LANG-001: migration 0201 edits a published untouched seed, never overrides HC, and re-runs cleanly", async () => {
    const { sql } = await read0201();
    const seeds = await client.query<{ id: string }>("SELECT id FROM help_articles WHERE origin = 'SEED' ORDER BY id LIMIT 4");
    const [published, saved, archived, draft] = seeds.rows.map((row) => row.id) as [string, string, string, string];
    const old = "Disetujui atasan langsung lalu approver unit.\r\nSetelah itu HC diberi tahu.";
    await client.query("UPDATE help_articles SET body = $2 WHERE id = ANY($1::uuid[])", [seeds.rows.map((row) => row.id), old]);
    await client.query("UPDATE help_articles SET status = 'PUBLISHED', published_at = now() WHERE id = ANY($1::uuid[])", [[published, saved]]);
    await client.query("UPDATE help_articles SET status = 'ARCHIVED', archived_at = now() WHERE id = $1", [archived]);
    await client.query("UPDATE help_articles SET version = 2 WHERE id = $1", [saved]);
    await client.query(
      `INSERT INTO help_article_revisions(id, article_id, version, kind, topic, title, body, status, actor_account_id)
       SELECT $2, id, 2, kind, topic, title, body, status, $3 FROM help_articles WHERE id = $1`,
      [saved, randomUUID(), accounts.hc],
    );
    await client.query("DELETE FROM help_audit_events WHERE metadata->>'migration' = '0201'");

    await client.query(sql);
    const rows = await client.query<{ id: string; version: number; body: string }>(
      "SELECT id, version, body FROM help_articles WHERE id = ANY($1::uuid[])", [seeds.rows.map((row) => row.id)],
    );
    const byId = new Map(rows.rows.map((row) => [row.id, row]));
    const next = old.replace("approver unit", "penyetuju unit");
    expect(byId.get(published)).toMatchObject({ version: 2, body: next });
    expect(byId.get(draft)).toMatchObject({ version: 1, body: next });
    expect(byId.get(saved)).toMatchObject({ version: 2, body: old });
    expect(byId.get(archived)).toMatchObject({ version: 1, body: old });
    const revisions = await client.query<{ version: number; body: string }>(
      "SELECT version, body FROM help_article_revisions WHERE article_id = $1 AND version = 2 AND actor_account_id IS NULL AND change_note ~ 'UI-LANG-001'",
      [published],
    );
    expect(revisions.rows).toEqual([{ version: 2, body: next }]);
    const audits = async () => (await client.query<{ article_id: string; event_type: string }>(
      "SELECT article_id, event_type FROM help_audit_events WHERE metadata->>'migration' = '0201' ORDER BY event_type",
    )).rows;
    const expected = [
      { article_id: published, event_type: "help.article.edited" },
      { article_id: draft, event_type: "help.article.seed_corrected" },
    ];
    expect(await audits()).toEqual(expected);
    await client.query(sql);
    expect(await audits()).toEqual(expected);
  });

  it("HELP-001-A: a reader sees only published articles, in lists, counts and by id", async () => {
    const draft = await create({ title: `Draf rahasia ${marker} belum terbit` });
    const live = await create({ title: `Cara melihat saldo cuti ${marker}?` });
    expect((await publish(live.id, live.version)).statusCode).toBe(200);

    actAs("employee");
    const list = await app.inject({ method: "GET", url: `/help/articles?q=${marker}` });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json().items.map((item: { id: string }) => item.id)).toEqual([live.id]);
    expect(list.json().pagination.total).toBe(1);
    expect(list.json().items[0]).not.toHaveProperty("status");
    expect(list.json().items[0]).not.toHaveProperty("version");
    expect((await app.inject({ method: "GET", url: `/help/articles/${draft.id}` })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/help/articles/${live.id}` })).statusCode).toBe(200);

    const before = await client.query<{ total: number }>(
      "SELECT count(*)::int AS total FROM help_articles WHERE status = 'PUBLISHED' AND topic = 'LEAVE' AND kind = 'FAQ'",
    );
    const overview = await app.inject({ method: "GET", url: "/help/overview" });
    expect(overview.statusCode).toBe(200);
    expect(overview.json().topics).toHaveLength(HELP_TOPICS.length);
    expect(overview.json().topics.find((topic: { topic: string }) => topic.topic === "LEAVE").faqCount).toBe(before.rows[0]!.total);
  });

  it("HELP-001-E: search needs every word, treats wildcards literally and pages with total", async () => {
    const one = await create({ title: `Lembur di hari libur ${marker}`, topic: "OVERTIME", body: "Ajukan lembur sebelum dikerjakan; atasan menyetujui." });
    const two = await create({ title: `Tukar shift ${marker}`, topic: "ATTENDANCE", body: "Diskon 100% bukan istilah HCIS, ini teks uji lembur." });
    await publish(one.id, 1);
    await publish(two.id, 1);
    actAs("employee");
    const both = await app.inject({ method: "GET", url: `/help/articles?q=${marker}%20lembur` });
    // Title hit on "lembur" ranks first.
    expect(both.json().items.map((item: { id: string }) => item.id)).toEqual([one.id, two.id]);
    const literal = await app.inject({ method: "GET", url: `/help/articles?q=${marker}%20100%25` });
    expect(literal.json().items.map((item: { id: string }) => item.id)).toEqual([two.id]);
    const wildcard = await app.inject({ method: "GET", url: `/help/articles?q=${marker}%20%25%25` });
    expect(wildcard.json().pagination.total).toBe(0);
    const filtered = await app.inject({ method: "GET", url: `/help/articles?q=${marker}&topic=OVERTIME&kind=FAQ` });
    expect(filtered.json().items.map((item: { id: string }) => item.id)).toEqual([one.id]);
    // Equal title rank, so the D-01 topic order decides: Kehadiran (two) before Lembur (one).
    const paged = await app.inject({ method: "GET", url: `/help/articles?q=${marker}&pageSize=1&page=2` });
    expect(paged.json()).toMatchObject({ items: [{ id: one.id }], pagination: { page: 2, pageSize: 1, total: 2, pageCount: 2 } });
  });

  it("HELP-001-C/D/H: revisions, audit, stale versions and transitions", async () => {
    const article = await create();
    const edit = (version: number, title: string) => app.inject({
      method: "PUT", url: `/admin/help/articles/${article.id}`,
      payload: { kind: "FAQ", topic: "LEAVE", title, body: "Isi yang sudah diperbaiki oleh HC untuk pegawai.", version, changeNote: "perbaikan" },
    });
    actAs("hc", HC);
    expect((await edit(1, `Judul kedua ${marker}`)).json()).toMatchObject({ version: 2, status: "DRAFT" });
    // HELP-001-D: a second admin still holding version 1 is refused and nothing changes.
    const stale = await edit(1, `Judul basi ${marker}`);
    expect(stale.statusCode).toBe(409);
    expect(stale.json().code).toBe("HELP_ARTICLE_STALE");
    expect((await publish(article.id, 1)).json().code).toBe("HELP_ARTICLE_STALE");
    expect((await publish(article.id, 2)).statusCode).toBe(200);
    expect((await publish(article.id, 2)).json().code).toBe("HELP_ARTICLE_NOT_PUBLISHABLE");

    actAs("hc", HC);
    // D-04: editing a published article applies at once and keeps it published.
    expect((await edit(2, `Judul ketiga ${marker}`)).json()).toMatchObject({ version: 3, status: "PUBLISHED" });
    const archive = () => app.inject({ method: "POST", url: `/admin/help/articles/${article.id}/archive`, payload: { reason: "tidak relevan" } });
    expect((await archive()).statusCode).toBe(200);
    expect((await archive()).json().code).toBe("HELP_ARTICLE_ALREADY_ARCHIVED");
    expect((await edit(3, `Judul arsip ${marker}`)).json().code).toBe("HELP_ARTICLE_ARCHIVED");
    expect((await publish(article.id, 3)).json().code).toBe("HELP_ARTICLE_NOT_PUBLISHABLE");
    actAs("employee");
    expect((await app.inject({ method: "GET", url: `/help/articles/${article.id}` })).statusCode).toBe(404);
    actAs("hc", HC);
    const restore = () => app.inject({ method: "POST", url: `/admin/help/articles/${article.id}/restore` });
    expect((await restore()).json()).toMatchObject({ status: "DRAFT" });
    expect((await restore()).json().code).toBe("HELP_ARTICLE_NOT_ARCHIVED");

    const revisions = await app.inject({ method: "GET", url: `/admin/help/articles/${article.id}/revisions` });
    expect(revisions.json().items.map((row: { version: number }) => row.version)).toEqual([3, 2, 1]);
    expect(revisions.json().items[0]).toMatchObject({ changeNote: "perbaikan", status: "PUBLISHED" });
    expect(await auditTypes(article.id)).toEqual(expect.arrayContaining([
      "help.article.created", "help.article.edited", "help.article.published",
      "help.article.archived", "help.article.restored",
    ]));
    // Spec §7: audit metadata names the article but never carries its body.
    const metadata = await client.query<{ metadata: Record<string, unknown> }>(
      "SELECT metadata FROM help_audit_events WHERE article_id = $1", [article.id],
    );
    expect(metadata.rows.every((row) => !("body" in row.metadata))).toBe(true);

    const history = await app.inject({ method: "GET", url: "/admin/help/audit-events?pageSize=3" });
    expect(history.statusCode).toBe(200);
    expect(history.json().items).toHaveLength(3);
    expect(history.json().pagination.total).toBeGreaterThanOrEqual(6);
  });

  it("HELP-001-G: contacts are bounded, readable by employees when active, and deletion is audited", async () => {
    actAs("hc", HC);
    const add = (index: number, extra: Record<string, unknown> = {}) => app.inject({
      method: "POST", url: "/admin/help/contacts",
      payload: { label: `Layanan HC ${index}`, channel: "EMAIL", value: `hc${index}@example.invalid`, sortOrder: index, ...extra },
    });
    const first = await add(0, { channel: "WHATSAPP", value: "+62 800-0000-0000", note: "Senin–Jumat 08.00–15.00" });
    expect(first.statusCode, first.body).toBe(201);
    const hidden = await add(1, { active: false });
    for (let index = 2; index < 20; index += 1) expect((await add(index)).statusCode).toBe(201);
    const over = await add(20);
    expect(over.statusCode).toBe(409);
    expect(over.json().code).toBe("HELP_CONTACT_LIMIT");

    actAs("employee");
    const overview = await app.inject({ method: "GET", url: "/help/overview" });
    const ids = overview.json().contacts.map((contact: { id: string }) => contact.id);
    expect(ids).toContain(first.json().id);
    expect(ids).not.toContain(hidden.json().id);
    expect(overview.json().contacts[0]).not.toHaveProperty("active");

    actAs("hc", HC);
    const updated = await app.inject({
      method: "PUT", url: `/admin/help/contacts/${first.json().id}`,
      payload: { label: "Layanan HC", channel: "PHONE", value: "0274 000000", active: true, sortOrder: 0 },
    });
    expect(updated.statusCode, updated.body).toBe(200);
    const deleted = await app.inject({ method: "DELETE", url: `/admin/help/contacts/${first.json().id}` });
    expect(deleted.statusCode).toBe(200);
    expect((await app.inject({ method: "DELETE", url: `/admin/help/contacts/${first.json().id}` })).statusCode).toBe(404);
    const audit = await client.query<{ event_type: string; metadata: { before?: { value: string } } }>(
      "SELECT event_type, metadata FROM help_audit_events WHERE contact_id = $1 ORDER BY occurred_at, event_type",
      [first.json().id],
    );
    expect(audit.rows.map((row) => row.event_type)).toEqual(expect.arrayContaining([
      "help.contact.created", "help.contact.updated", "help.contact.deleted",
    ]));
    expect(audit.rows.find((row) => row.event_type === "help.contact.deleted")?.metadata.before?.value).toBe("0274 000000");
  });
});
