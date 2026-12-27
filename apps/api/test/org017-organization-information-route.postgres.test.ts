// ORG-017 Paket 3 di atas skema sungguhan: layar pengisian "Informasi organisasi" dan imporanya.
//
// Bagan sintetis, nama karangan, satu transaksi per uji yang selalu di-ROLLBACK.
//
// Yang dijaga di sini: kunci izinnya sempit, draf tidak pernah mengubah kalimat yang sudah dibaca
// pegawai, impor tidak dapat membuat unit atau jabatan baru, dan satu baris salah membatalkan
// seluruh berkas.

import { randomUUID } from "node:crypto";

import Fastify from "fastify";
import { Pool, type PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { ApiConfig } from "../src/config/env.js";
import type { AuthPrincipal } from "../src/modules/auth/service.js";
import { registerMyPositionRoutes } from "../src/modules/organization/my-position-routes.js";
import { registerOrganizationInformationRoutes } from "../src/modules/organization/organization-information-routes.js";

const databaseUrl = process.env.DATABASE_URL;
const allowed = (() => {
  if (!databaseUrl || process.env.NODE_ENV !== "test") return false;
  const url = new URL(databaseUrl);
  return ["127.0.0.1", "localhost"].includes(url.hostname) && url.pathname === "/hcis_pr";
})();

const DATE = "2026-12-26";
const BASE = "/admin/organization-information";

describe.skipIf(!allowed)("ORG-017 Informasi organisasi", () => {
  let pool: Pool;
  let client: PoolClient;
  let app: ReturnType<typeof Fastify>;
  let principal: AuthPrincipal | null;
  let permissions: string[];
  const people = {} as Record<"hc" | "guru", { employeeId: string; accountId: string }>;
  const nodes = { yayasan: "", sdit: "" };
  const positions = { kepala: "", guru: "" };

  beforeAll(() => { pool = new Pool({ connectionString: databaseUrl!, max: 1 }); });
  afterAll(async () => { await pool?.end(); });

  beforeEach(async () => {
    client = await pool.connect();
    await client.query("BEGIN");

    const tag = randomUUID().slice(0, 6);
    for (const [key, name] of [["hc", "Rahmawati"], ["guru", "Siti Aminah"]] as const) {
      const employeeId = randomUUID();
      await client.query(
        `INSERT INTO employees(id, employee_number, full_name, status, started_on, email)
         VALUES ($1,$2,$3,'active','2020-01-06',$4)`,
        [employeeId, `INF-${tag}-${key}`, `${name} ${tag}`, `${key}-${tag}@example.invalid`],
      );
      const accountId = randomUUID();
      await client.query(
        `INSERT INTO accounts(id, employee_id, email, principal_type, status) VALUES ($1,$2,$3,'EMPLOYEE','active')`,
        [accountId, employeeId, `akun-${accountId}@example.invalid`],
      );
      people[key] = { employeeId, accountId };
    }

    const changeSet = randomUUID();
    await client.query(
      `INSERT INTO organization_change_sets
         (id, name, effective_on, status, created_by_account_id, validated_at, published_at)
       VALUES ($1,'Bagan uji informasi','2020-01-01'::date,'PUBLISHED',$2, now(), now())`,
      [changeSet, people.hc.accountId],
    );
    for (const [key, parent, name] of [
      ["yayasan", null, "Yayasan Informasi"], ["sdit", "yayasan", "SDIT Informasi"],
    ] as const) {
      nodes[key] = randomUUID();
      await client.query(
        `INSERT INTO organization_nodes (id, change_set_id, stable_key, name, node_type, parent_node_key, effective_from)
         VALUES ($1,$2,$3,$4,'UNIT',$5,'2020-01-01')`,
        [randomUUID(), changeSet, nodes[key], name, parent ? nodes[parent] : null],
      );
    }
    for (const [key, nodeKey, parent, title] of [
      ["kepala", "sdit", null, "Kepala Sekolah Informasi"],
      ["guru", "sdit", "kepala", "Guru Kelas Informasi"],
    ] as const) {
      positions[key] = randomUUID();
      await client.query(
        `INSERT INTO organization_positions
           (id, change_set_id, stable_key, node_key, title, parent_position_key, effective_from, vacancy_policy)
         VALUES ($1,$2,$3,$4,$5,$6,'2020-01-01','CLIMB_TO_PARENT')`,
        [randomUUID(), changeSet, positions[key], nodes[nodeKey], title, parent ? positions[parent] : null],
      );
    }
    await client.query(
      `INSERT INTO organization_incumbencies (id, change_set_id, position_key, employee_id, kind, effective_from)
       VALUES ($1,$2,$3,$4,'PRIMARY','2020-01-01')`,
      [randomUUID(), changeSet, positions.guru, people.guru.employeeId],
    );
    await client.query(
      `INSERT INTO organization_memberships (id, change_set_id, employee_id, node_key, is_primary, effective_from)
       VALUES ($1,$2,$3,$4,true,'2020-01-01')`,
      [randomUUID(), changeSet, people.guru.employeeId, nodes.sdit],
    );

    permissions = ["organization_information.manage"];
    const config = { NODE_ENV: "test", AUTH_ENCRYPTION_KEY: "11".repeat(32), AUTH_SESSION_TTL_HOURS: 8 } as ApiConfig;
    const auth = {
      getSession: async () => (principal ? { principal, expiresAt: "2099-01-01T00:00:00Z" } : null),
      getAuthorizationContext: async () => ({ organizationPermissions: permissions }),
    };
    app = Fastify({ logger: false });
    app.addContentTypeParser(["text/csv"], { parseAs: "buffer" }, (_request, body, done) => done(null, body));
    // Harness ini sudah memegang satu transaksi yang di-ROLLBACK tiap uji. Kode produksi memanggil
    // BEGIN/COMMIT sendiri, dan pada koneksi yang sama COMMIT itu akan menutup transaksi harness —
    // datanya lalu tertinggal di database. Maka transaksi dalam diterjemahkan menjadi SAVEPOINT.
    let depth = 0;
    const query = (text: string, values?: unknown[]) => {
      const statement = text.trim().toUpperCase();
      if (statement === "BEGIN") { depth += 1; return client.query(`SAVEPOINT uji_${depth}`); }
      if (statement === "COMMIT") { const level = depth; depth = Math.max(0, depth - 1); return client.query(`RELEASE SAVEPOINT uji_${level}`); }
      if (statement === "ROLLBACK") { const level = depth; depth = Math.max(0, depth - 1); return client.query(`ROLLBACK TO SAVEPOINT uji_${level}`); }
      return client.query(text, values);
    };
    const db = { query, connect: async () => ({ query, release: () => {} }) } as unknown as Pool;
    await registerOrganizationInformationRoutes(app, db, config, auth as never, () => DATE);
    await registerMyPositionRoutes(app, db, config, auth as never, () => DATE);
  });

  afterEach(async () => {
    await app?.close();
    await client.query("ROLLBACK");
    client.release();
  });

  const as = (who: keyof typeof people | null) => {
    principal = who === null
      ? null
      : { id: people[who].accountId, email: "orang@example.invalid", principalType: who === "hc" ? "ADMIN" : "EMPLOYEE" } as AuthPrincipal;
  };
  const put = (payload: unknown) => app.inject({ method: "PUT", url: BASE, payload: payload as object });
  const read = (scope: string, subjectKey?: string) =>
    app.inject({ method: "GET", url: `${BASE}?scope=${scope}${subjectKey ? `&subjectKey=${subjectKey}` : ""}` });
  const importCsv = (csv: string, kind: string, dryRun: boolean) => app.inject({
    method: "POST",
    url: `${BASE}/imports?kind=${kind}&dryRun=${dryRun ? "true" : "false"}`,
    headers: { "content-type": "text/csv" },
    payload: csv,
  });

  it("ORG-017-I1: tanpa sesi 401, tanpa kunci izin 403", async () => {
    as(null);
    expect((await read("FOUNDATION")).statusCode).toBe(401);
    as("hc");
    permissions = [];
    const forbidden = await read("FOUNDATION");
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json().code).toBe("INFORMATION_FORBIDDEN");
  });

  it("ORG-017-I2: draf tersimpan tetapi belum dibaca pegawai; terbit barulah dibaca", async () => {
    as("hc");
    const draft = await put({
      scope: "FOUNDATION", content: { vision: "Menjadi rumah Qur'an", mission: ["Mendidik"] },
      expectedVersion: null, publish: false,
    });
    expect(draft.statusCode).toBe(200);
    expect(draft.json().record.status).toBe("DRAFT");
    expect(draft.json().record.publishedContent).toBeNull();

    as("guru");
    expect((await app.inject({ method: "GET", url: "/employees/me/position" })).json().foundation).toBeNull();

    as("hc");
    const published = await put({
      scope: "FOUNDATION", content: { vision: "Menjadi rumah Qur'an", mission: ["Mendidik"] },
      expectedVersion: 1, publish: true,
    });
    expect(published.json().record.status).toBe("PUBLISHED");

    as("guru");
    const view = (await app.inject({ method: "GET", url: "/employees/me/position" })).json();
    expect(view.foundation).toEqual({ vision: "Menjadi rumah Qur'an", mission: ["Mendidik"], values: [] });
  });

  it("ORG-017-I3: menyimpan draf di atas naskah terbit tidak mengubah yang dibaca pegawai", async () => {
    as("hc");
    await put({ scope: "FOUNDATION", content: { vision: "Kalimat lama" }, expectedVersion: null, publish: true });
    await put({ scope: "FOUNDATION", content: { vision: "Kalimat baru" }, expectedVersion: 1, publish: false });

    const record = (await read("FOUNDATION")).json().record;
    expect(record.status).toBe("PUBLISHED");
    expect(record.hasUnpublishedChanges).toBe(true);
    expect((record.publishedContent as { vision: string }).vision).toBe("Kalimat lama");

    as("guru");
    const view = (await app.inject({ method: "GET", url: "/employees/me/position" })).json();
    expect(view.foundation.vision).toBe("Kalimat lama");
  });

  it("ORG-017-I4: isi kosong boleh jadi draf, tidak boleh diterbitkan", async () => {
    as("hc");
    expect((await put({ scope: "UNIT", subjectKey: nodes.sdit, content: {}, expectedVersion: null, publish: false })).statusCode).toBe(200);
    const refused = await put({ scope: "UNIT", subjectKey: nodes.sdit, content: {}, expectedVersion: 1, publish: true });
    expect(refused.statusCode).toBe(422);
    expect(refused.json().code).toBe("INFORMATION_EMPTY");
  });

  it("ORG-017-I5: versi yang tidak cocok ditolak, bukan menimpa tulisan orang lain", async () => {
    as("hc");
    await put({ scope: "UNIT", subjectKey: nodes.sdit, content: { vision: "A" }, expectedVersion: null, publish: false });
    const stale = await put({ scope: "UNIT", subjectKey: nodes.sdit, content: { vision: "B" }, expectedVersion: null, publish: false });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().code).toBe("INFORMATION_VERSION_CONFLICT");
  });

  it("ORG-017-I6: unit di luar bagan terbit ditolak", async () => {
    as("hc");
    const outside = await put({
      scope: "UNIT", subjectKey: randomUUID(), content: { vision: "A" }, expectedVersion: null, publish: false,
    });
    expect(outside.statusCode).toBe(404);
    expect(outside.json().code).toBe("SUBJECT_NOT_IN_CHART");
  });

  it("ORG-017-I7: daftar subjek menyebut statusnya dan menyaring sebelum memotong halaman", async () => {
    as("hc");
    await put({ scope: "UNIT", subjectKey: nodes.sdit, content: { vision: "A" }, expectedVersion: null, publish: true });
    const page = (await app.inject({ method: "GET", url: `${BASE}/subjects?scope=UNIT&q=SDIT` })).json();
    expect(page.pagination.total).toBe(1);
    expect(page.items[0]).toMatchObject({ name: "SDIT Informasi", status: "PUBLISHED" });
  });

  it("ORG-017-I8: pratinjau impor tidak menulis apa pun, lalu impor sungguhan mendarat sebagai draf", async () => {
    as("hc");
    const csv = [
      "kunci,unit,bagian,isi",
      `${nodes.sdit},SDIT Informasi,VISI,Sekolah yang menghafal`,
      `${nodes.sdit},SDIT Informasi,MISI,Membina hafalan`,
    ].join("\r\n");

    const preview = await importCsv(csv, "UNIT", true);
    expect(preview.statusCode).toBe(200);
    expect(preview.json().applied).toBe(false);
    expect(preview.json().summary).toMatchObject({ filled: 2, subjects: 1, error: 0 });
    expect((await read("UNIT", nodes.sdit)).json().record).toBeNull();

    const applied = await importCsv(csv, "UNIT", false);
    expect(applied.json().applied).toBe(true);
    const record = (await read("UNIT", nodes.sdit)).json().record;
    expect(record.status).toBe("DRAFT");
    expect(record.content).toEqual({ vision: "Sekolah yang menghafal", mission: ["Membina hafalan"] });
  });

  it("ORG-017-I9: satu baris salah membatalkan seluruh berkas", async () => {
    as("hc");
    const csv = [
      "kunci,unit,bagian,isi",
      `${nodes.sdit},SDIT Informasi,VISI,Sekolah yang menghafal`,
      `,Unit Karangan,VISI,Tidak ada di bagan`,
    ].join("\r\n");
    const applied = await importCsv(csv, "UNIT", false);
    expect(applied.statusCode).toBe(422);
    expect(applied.json().applied).toBe(false);
    expect(applied.json().summary.error).toBe(1);
    expect((await read("UNIT", nodes.sdit)).json().record).toBeNull();
  });

  it("ORG-017-I10: impor memperingatkan subjek yang sudah terbit dan tidak mengubah kalimatnya", async () => {
    as("hc");
    await put({ scope: "UNIT", subjectKey: nodes.sdit, content: { vision: "Kalimat terbit" }, expectedVersion: null, publish: true });
    const csv = ["kunci,unit,bagian,isi", `${nodes.sdit},SDIT Informasi,VISI,Kalimat berkas`].join("\r\n");
    const applied = await importCsv(csv, "UNIT", false);
    expect(applied.json().subjects[0]).toMatchObject({ action: "DRAFT_OVER_PUBLISHED" });

    const record = (await read("UNIT", nodes.sdit)).json().record;
    expect((record.publishedContent as { vision: string }).vision).toBe("Kalimat terbit");
    expect((record.content as { vision: string }).vision).toBe("Kalimat berkas");
  });

  it("ORG-017-I11: uraian jabatan terbit sampai ke pemegang kursinya, targetnya terpisah dari rubrik", async () => {
    as("hc");
    await put({
      scope: "POSITION", subjectKey: positions.guru,
      content: {
        purpose: "Mengajar dengan sabar",
        responsibilities: ["Menyiapkan bahan ajar"],
        authorities: ["Menilai tugas murid"],
        targets: ["Kehadiran murid di atas 90%"],
      },
      expectedVersion: null, publish: true,
    });

    as("guru");
    const view = (await app.inject({ method: "GET", url: "/employees/me/position" })).json();
    expect(view.jobDescription.purpose).toBe("Mengajar dengan sabar");
    expect(view.jobDescription.targets).toEqual(["Kehadiran murid di atas 90%"]);
    // PERF-001 tidak berubah: bobot rubrik tetap milik rubrik.
    expect(view.rubric.indicators.some((item: { label: string }) => item.label.includes("Kehadiran murid"))).toBe(false);
  });

  it("ORG-017-I12: menarik naskah membuat pegawai berhenti melihatnya, isinya tetap tersimpan", async () => {
    as("hc");
    await put({ scope: "FOUNDATION", content: { vision: "Kalimat terbit" }, expectedVersion: null, publish: true });
    const archived = await app.inject({ method: "POST", url: `${BASE}/archive`, payload: { scope: "FOUNDATION" } });
    expect(archived.json().record.status).toBe("ARCHIVED");

    as("guru");
    expect((await app.inject({ method: "GET", url: "/employees/me/position" })).json().foundation).toBeNull();

    as("hc");
    const history = (await app.inject({ method: "GET", url: `${BASE}/revisions?scope=FOUNDATION` })).json();
    expect(history.items.map((item: { version: number }) => item.version)).toEqual([2, 1]);
  });

  it("ORG-017-I14: menarik naskah dari layar yang kedaluwarsa ditolak, bukan dijalankan diam-diam", async () => {
    as("hc");
    await put({ scope: "FOUNDATION", content: { vision: "Versi satu" }, expectedVersion: null, publish: true });
    // Orang lain menerbitkan perubahan; layar yang pertama masih memegang versi 1.
    await put({ scope: "FOUNDATION", content: { vision: "Versi dua" }, expectedVersion: 1, publish: true });

    const stale = await app.inject({
      method: "POST", url: `${BASE}/archive`, payload: { scope: "FOUNDATION", expectedVersion: 1 },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().code).toBe("INFORMATION_VERSION_CONFLICT");

    as("guru");
    expect((await app.inject({ method: "GET", url: "/employees/me/position" })).json().foundation.vision)
      .toBe("Versi dua");
  });

  it("ORG-017-I13: templat memuat unit dan jabatan dari bagan terbit", async () => {
    as("hc");
    const csv = await app.inject({ method: "GET", url: `${BASE}/template?format=csv&kind=JABATAN` });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.body).toContain("Kepala Sekolah Informasi");
    expect(csv.body).toContain(positions.guru);

    const workbook = await app.inject({ method: "GET", url: `${BASE}/template?format=xlsx` });
    expect(workbook.statusCode).toBe(200);
    // "PK" adalah dua byte pertama setiap berkas xlsx.
    expect(workbook.rawPayload.subarray(0, 2).toString("latin1")).toBe("PK");
  });
});
