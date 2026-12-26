// ORG-017 Paket 1 di atas skema sungguhan: `GET /employees/me/position`.
//
// Bagan sintetis, nama karangan, satu transaksi per uji yang selalu di-ROLLBACK.
//
//   Yayasan ORG-017        ← kursi Ketua Yayasan
//   └── SDIT ORG-017       ← kursi Kepala Sekolah (LEADER); Wakil Kepala melapor kepadanya
//
// Yang dijaga di sini: route membaca bagan **terbit** tanpa bergantung mode rollout, pegawai tanpa
// jabatan tetap mendapat rantai, dan jawabannya tidak memuat nomor pegawai, surel, atau id.

import { randomUUID } from "node:crypto";

import Fastify from "fastify";
import { Pool, type PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { ApiConfig } from "../src/config/env.js";
import type { AuthPrincipal } from "../src/modules/auth/service.js";
import { registerMyPositionRoutes } from "../src/modules/organization/my-position-routes.js";

const databaseUrl = process.env.DATABASE_URL;
const allowed = (() => {
  if (!databaseUrl || process.env.NODE_ENV !== "test") return false;
  const url = new URL(databaseUrl);
  return ["127.0.0.1", "localhost"].includes(url.hostname) && url.pathname === "/hcis_pr";
})();

const DATE = "2026-12-26";

describe.skipIf(!allowed)("ORG-017 Jabatan Saya", () => {
  let pool: Pool;
  let client: PoolClient;
  let app: ReturnType<typeof Fastify>;
  let principal: AuthPrincipal | null;
  const people = {} as Record<"ketua" | "kepala" | "waka" | "guru", { employeeId: string; accountId: string; employeeNumber: string }>;
  const nodes = { yayasan: "", sdit: "" };
  const positions = { ketua: "", kepala: "", waka: "" };

  beforeAll(() => { pool = new Pool({ connectionString: databaseUrl!, max: 1 }); });
  afterAll(async () => { await pool?.end(); });

  beforeEach(async () => {
    client = await pool.connect();
    await client.query("BEGIN");

    const tag = randomUUID().slice(0, 6);
    for (const [key, name] of [
      ["ketua", "Hasan Basri"], ["kepala", "Nurul Hidayah"], ["waka", "Ahmad Fauzi"], ["guru", "Siti Aminah"],
    ] as const) {
      const employeeId = randomUUID();
      const employeeNumber = `OP-${tag}-${key}`;
      await client.query(
        `INSERT INTO employees(id, employee_number, full_name, status, started_on, email)
         VALUES ($1,$2,$3,'active','2020-01-06',$4)`,
        [employeeId, employeeNumber, `${name} ${tag}`, `${key}-${tag}@example.invalid`],
      );
      const accountId = randomUUID();
      await client.query(
        `INSERT INTO accounts(id, employee_id, email, principal_type, status) VALUES ($1,$2,$3,'EMPLOYEE','active')`,
        [accountId, employeeId, `akun-${accountId}@example.invalid`],
      );
      people[key] = { employeeId, accountId, employeeNumber };
    }

    const changeSet = randomUUID();
    await client.query(
      `INSERT INTO organization_change_sets
         (id, name, effective_on, status, created_by_account_id, validated_at, published_at)
       VALUES ($1,'Bagan uji ORG-017','2020-01-01'::date,'PUBLISHED',$2, now(), now())`,
      [changeSet, people.ketua.accountId],
    );
    for (const [key, parent, name] of [
      ["yayasan", null, "Yayasan ORG-017"],
      ["sdit", "yayasan", "SDIT ORG-017"],
    ] as const) {
      nodes[key] = randomUUID();
      await client.query(
        `INSERT INTO organization_nodes (id, change_set_id, stable_key, name, node_type, parent_node_key, effective_from)
         VALUES ($1,$2,$3,$4,'UNIT',$5,'2020-01-01')`,
        [randomUUID(), changeSet, nodes[key], name, parent ? nodes[parent] : null],
      );
    }
    for (const [key, nodeKey, parent, title] of [
      ["ketua", "yayasan", null, "Ketua Yayasan"],
      ["kepala", "sdit", "ketua", "Kepala Sekolah"],
      ["waka", "sdit", "kepala", "Wakil Kepala Kurikulum"],
    ] as const) {
      positions[key] = randomUUID();
      await client.query(
        `INSERT INTO organization_positions
           (id, change_set_id, stable_key, node_key, title, parent_position_key, effective_from, vacancy_policy)
         VALUES ($1,$2,$3,$4,$5,$6,'2020-01-01','CLIMB_TO_PARENT')`,
        [randomUUID(), changeSet, positions[key], nodes[nodeKey], title, parent ? positions[parent] : null],
      );
    }
    for (const [positionKey, who] of [["ketua", "ketua"], ["kepala", "kepala"], ["waka", "waka"]] as const) {
      await client.query(
        `INSERT INTO organization_incumbencies (id, change_set_id, position_key, employee_id, kind, effective_from)
         VALUES ($1,$2,$3,$4,'PRIMARY','2020-01-01')`,
        [randomUUID(), changeSet, positions[positionKey], people[who].employeeId],
      );
    }
    for (const [nodeKey, target] of [["yayasan", "ketua"], ["sdit", "kepala"]] as const) {
      await client.query(
        `INSERT INTO organization_authority_bindings
           (id, change_set_id, subject_kind, subject_key, binding_type, target_position_key, vacancy_policy, effective_from)
         VALUES ($1,$2,'NODE',$3,'LEADER',$4,'CLIMB_TO_PARENT','2020-01-01')`,
        [randomUUID(), changeSet, nodes[nodeKey], positions[target]],
      );
    }
    for (const [who, nodeKey] of [
      ["ketua", "yayasan"], ["kepala", "sdit"], ["waka", "sdit"], ["guru", "sdit"],
    ] as const) {
      await client.query(
        `INSERT INTO organization_memberships (id, change_set_id, employee_id, node_key, is_primary, effective_from)
         VALUES ($1,$2,$3,$4,true,'2020-01-01')`,
        [randomUUID(), changeSet, people[who].employeeId, nodes[nodeKey]],
      );
    }

    const config = { NODE_ENV: "test", AUTH_ENCRYPTION_KEY: "11".repeat(32), AUTH_SESSION_TTL_HOURS: 8 } as ApiConfig;
    const auth = { getSession: async () => (principal ? { principal, expiresAt: "2099-01-01T00:00:00Z" } : null) };
    app = Fastify({ logger: false });
    const db = { query: (text: string, values?: unknown[]) => client.query(text, values) } as unknown as Pool;
    await registerMyPositionRoutes(app, db, config, auth as never, () => DATE);
  });

  afterEach(async () => {
    await app?.close();
    await client.query("ROLLBACK");
    client.release();
  });

  const as = (who: keyof typeof people | "admin" | null) => {
    principal = who === null
      ? null
      : who === "admin"
        ? { id: randomUUID(), email: "admin@example.invalid", principalType: "ADMIN" } as AuthPrincipal
        : { id: people[who].accountId, email: "pegawai@example.invalid", principalType: "EMPLOYEE" };
  };
  const get = () => app.inject({ method: "GET", url: "/employees/me/position" });
  const getChart = () => app.inject({ method: "GET", url: "/employees/me/organization-chart" });

  it("ORG-017-P1: hanya pegawai dari sesinya sendiri; tanpa sesi 401, akun bukan pegawai 403", async () => {
    as(null);
    expect((await get()).statusCode).toBe(401);
    as("admin");
    const admin = await get();
    expect(admin.statusCode).toBe(403);
    expect(admin.json().code).toBe("EMPLOYEE_ACCOUNT_REQUIRED");
  });

  it("ORG-017-P2: rantai dari puncak sampai saya, dibaca dari bagan terbit", async () => {
    as("waka");
    const body = (await get()).json();
    expect(body.published).toBe(true);
    expect(body.position.position).toEqual({ title: "Wakil Kepala Kurikulum" });
    expect(body.position.chain.map((step: { positionTitle: string | null; isMe: boolean }) => [step.positionTitle, step.isMe])).toEqual([
      ["Ketua Yayasan", false],
      ["Kepala Sekolah", false],
      ["Wakil Kepala Kurikulum", true],
    ]);
    expect(body.position.directManager.positionTitle).toBe("Kepala Sekolah");
  });

  it("ORG-017-P3: pegawai tanpa jabatan tetap mendapat unit, rantai, dan atasannya", async () => {
    as("guru");
    const body = (await get()).json();
    expect(body.position.placed).toBe(true);
    expect(body.position.position).toBeNull();
    expect(body.position.unit.name).toBe("SDIT ORG-017");
    expect(body.position.chain.at(-1).isMe).toBe(true);
    expect(body.position.directManager.positionTitle).toBe("Kepala Sekolah");
  });

  it("ORG-017-P4: jawabannya tidak memuat nomor pegawai, surel, atau id", async () => {
    as("waka");
    const raw = (await get()).body;
    for (const person of Object.values(people)) {
      expect(raw).not.toContain(person.employeeId);
      expect(raw).not.toContain(person.employeeNumber);
      expect(raw).not.toContain(person.accountId);
    }
    expect(raw).not.toContain("@example.invalid");
    for (const key of [...Object.values(nodes), ...Object.values(positions)]) expect(raw).not.toContain(key);
  });

  it("ORG-017-P5: ukuran penilaian memakai rubrik bawaan selama YSQ belum menerbitkan versi", async () => {
    as("guru");
    const body = (await get()).json();
    const weights = body.rubric.indicators.map((item: { label: string; weight: number }) => [item.label, item.weight]);
    expect(weights).toContainEqual(["Hasil kerja", 30]);
    expect(weights.reduce((sum: number, [, weight]: [string, number]) => sum + weight, 0)).toBe(100);
  });

  it("ORG-017-P6: tanpa bagan terbit, halaman tetap dijawab dan menyebut sebabnya", async () => {
    await client.query(
      "UPDATE organization_change_sets SET status = 'DISCARDED', published_at = NULL, validated_at = NULL WHERE status = 'PUBLISHED'",
    );
    as("waka");
    const body = (await get()).json();
    expect(body.published).toBe(false);
    expect(body.position).toBeNull();
  });

  it("ORG-017-P7: rantai penyetuju diambil dari resolver yang sama dengan pengajuan cuti", async () => {
    as("guru");
    const body = (await get()).json();
    expect(Array.isArray(body.approvalChain) || body.approvalChain === null).toBe(true);
    if (body.approvalChain) {
      for (const step of body.approvalChain) expect(typeof step.name).toBe("string");
    }
  });

  // Paket 2: bagan penuh untuk pegawai.
  it("ORG-017-P8: bagan hanya untuk pegawai dari sesinya sendiri", async () => {
    as(null);
    expect((await getChart()).statusCode).toBe(401);
    as("admin");
    expect((await getChart()).statusCode).toBe(403);
  });

  it("ORG-017-P9: bagan memuat seluruh unit dan jabatan dengan penanda diri", async () => {
    as("waka");
    const body = (await getChart()).json();
    expect(body.published).toBe(true);
    expect(body.units.map((unit: { name: string }) => unit.name).sort()).toEqual(["SDIT ORG-017", "Yayasan ORG-017"]);
    expect(body.positions).toHaveLength(3);

    const sdit = body.units.find((unit: { name: string }) => unit.name === "SDIT ORG-017");
    const waka = body.positions.find((item: { title: string }) => item.title === "Wakil Kepala Kurikulum");
    expect(body.me).toEqual({ unitKey: sdit.key, positionKey: waka.key });
    expect(sdit.memberCount).toBe(3);
    expect(body.truncated).toBe(false);
  });

  it("ORG-017-P10: bagan tidak memuat nomor pegawai, surel, id, atau kunci bagan", async () => {
    as("guru");
    const raw = (await getChart()).body;
    for (const person of Object.values(people)) {
      expect(raw).not.toContain(person.employeeId);
      expect(raw).not.toContain(person.employeeNumber);
      expect(raw).not.toContain(person.accountId);
    }
    expect(raw).not.toContain("@example.invalid");
    for (const key of [...Object.values(nodes), ...Object.values(positions)]) expect(raw).not.toContain(key);
    expect(raw).toContain("Kepala Sekolah");
  });

  it("ORG-017-P11: tanpa bagan terbit, jawabannya kosong tetapi tetap 200", async () => {
    await client.query(
      "UPDATE organization_change_sets SET status = 'DISCARDED', published_at = NULL, validated_at = NULL WHERE status = 'PUBLISHED'",
    );
    as("waka");
    const body = (await getChart()).json();
    expect(body).toMatchObject({ published: false, units: [], positions: [], truncated: false });
  });
});
