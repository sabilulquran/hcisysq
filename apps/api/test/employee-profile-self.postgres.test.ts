// EMP-013 acceptance against a real schema: the employee's own profile.
// Synthetic employees only; every test runs inside one rolled-back transaction.

import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { ApiConfig } from "../src/config/env.js";
import type { AuthPrincipal } from "../src/modules/auth/service.js";
import { registerEmployeeSelfProfileRoutes } from "../src/modules/employees/employee-self-profile-routes.js";

const databaseUrl = process.env.DATABASE_URL;
const allowed = (() => {
  if (!databaseUrl || process.env.NODE_ENV !== "test") return false;
  const url = new URL(databaseUrl);
  return ["127.0.0.1", "localhost"].includes(url.hostname) && url.pathname === "/hcis_pr";
})();

describe.skipIf(!allowed)("EMP-013 Profil Saya", () => {
  let pool: Pool;
  let client: PoolClient;
  let app: ReturnType<typeof Fastify>;
  let principal: AuthPrincipal | null;
  const tag = `Prof${randomUUID().slice(0, 6)}`;
  const people = {} as Record<"aisyah" | "bilal", { employeeId: string; accountId: string }>;

  async function insertEmployee(name: string, extra: { email?: string; phone?: string } = {}) {
    const id = randomUUID();
    await client.query(
      `INSERT INTO employees(id, employee_number, full_name, status, started_on, email, phone)
       VALUES ($1,$2,$3,'active','2020-01-06',$4,$5)`,
      [id, `PF-${id.slice(0, 8)}`, name, extra.email ?? null, extra.phone ?? null],
    );
    return id;
  }

  async function insertDocument(employeeId: string, type: string, status: string, last4: string | null) {
    await client.query(
      `INSERT INTO employee_documents (id, employee_id, document_type, number_last4, number_ciphertext, number_iv, number_auth_tag,
                                       status, source, submitted_by_account_id, decided_at)
       VALUES ($1, $2, $3, $4, 'synthetic', 'synthetic', 'synthetic', $5, 'HC', $6, now())`,
      [randomUUID(), employeeId, type, last4, status, people.bilal.accountId],
    );
  }

  beforeAll(() => { pool = new Pool({ connectionString: databaseUrl!, max: 1 }); });
  afterAll(async () => { await pool?.end(); });

  beforeEach(async () => {
    client = await pool.connect();
    await client.query("BEGIN");
    for (const key of ["aisyah", "bilal"] as const) {
      const employeeId = await insertEmployee(`${tag} ${key}`, { email: `${key}@example.invalid`, phone: "081200000000" });
      const accountId = randomUUID();
      await client.query(
        `INSERT INTO accounts(id, employee_id, email, principal_type, status) VALUES ($1,$2,$3,'EMPLOYEE','active')`,
        [accountId, employeeId, `profile-${accountId}@example.invalid`],
      );
      people[key] = { employeeId, accountId };
    }
    const config = { NODE_ENV: "test", AUTH_ENCRYPTION_KEY: "11".repeat(32), AUTH_SESSION_TTL_HOURS: 8 } as ApiConfig;
    const auth = { getSession: async () => (principal ? { principal, expiresAt: "2099-01-01T00:00:00Z" } : null) };
    app = Fastify({ logger: false });
    const db = { query: (text: string, values?: unknown[]) => client.query(text, values) } as unknown as Pool;
    await registerEmployeeSelfProfileRoutes(app, db, config, auth as never, () => "2026-12-03");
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
        : { id: people[who].accountId, email: `${who}@example.invalid`, principalType: "EMPLOYEE" };
  };
  const get = () => app.inject({ method: "GET", url: "/employees/me/profile" });

  it("EMP-013-A: only the session's own employee; 401 without a session, 403 for a non-employee account", async () => {
    as(null);
    expect((await get()).statusCode).toBe(401);
    as("admin");
    const admin = await get();
    expect(admin.statusCode).toBe(403);
    expect(admin.json().code).toBe("EMPLOYEE_ACCOUNT_REQUIRED");

    as("aisyah");
    const mine = await get();
    expect(mine.statusCode, mine.body).toBe(200);
    expect(mine.headers["cache-control"]).toBe("no-store");
    expect(mine.json().main.fullName).toBe(`${tag} aisyah`);
    expect(mine.json().contact).toMatchObject({ email: "aisyah@example.invalid", phone: "081200000000" });
    expect(mine.body).not.toContain(`${tag} bilal`);
    // A query string cannot point the route at someone else.
    const probe = await app.inject({ method: "GET", url: `/employees/me/profile?employeeId=${people.bilal.employeeId}` });
    expect(probe.json().main.fullName).toBe(`${tag} aisyah`);
  });

  it("EMP-013-B/C: masked numbers from VERIFIED documents only; voided records and HC notes stay out", async () => {
    const me = people.aisyah.employeeId;
    await insertDocument(me, "KTP", "VERIFIED", "8901");
    await insertDocument(me, "NPWP", "PENDING_REVIEW", "4321");
    await insertDocument(me, "KK", "REJECTED", "5555");
    await client.query(
      `INSERT INTO employee_addresses (id, employee_id, kind, address_line, city, valid_from, notes)
       VALUES ($1, $2, 'KTP', 'Jl. Sintetis 1', 'Kota Uji', '2020-01-01', 'catatan HC rahasia'),
              ($3, $2, 'DOMISILI', 'Jl. Sintetis 2', 'Kota Uji', '2020-01-01', NULL)`,
      [randomUUID(), me, randomUUID()],
    );
    await client.query(
      `INSERT INTO employee_family_members (id, employee_id, relation, full_name, birth_date, is_dependent,
                                            is_emergency_contact, emergency_phone, emergency_priority, valid_from, notes)
       VALUES ($1, $2, 'PASANGAN', 'Pasangan Sintetis', '1990-01-01', true, true, '0813000000', 1, '2020-01-01', 'catatan HC rahasia')`,
      [randomUUID(), me],
    );
    await client.query(
      `INSERT INTO employee_family_members (id, employee_id, relation, full_name, valid_from, voided_at, voided_reason)
       VALUES ($1, $2, 'ANAK', 'Anak Dibatalkan', '2020-01-01', now(), 'salah input')`,
      [randomUUID(), me],
    );
    await client.query(
      `INSERT INTO employee_education (id, employee_id, level, institution_name, completion_status, completed_year, notes, certificate_number)
       VALUES ($1, $2, 'D4_S1', 'Universitas Sintetis', 'SELESAI', 2012, 'catatan HC rahasia', 'IJZ-998877')`,
      [randomUUID(), me],
    );

    as("aisyah");
    const body = (await get()).json();
    const numbers = Object.fromEntries(body.sensitive.identityNumbers.map((row: { documentType: string; numberMasked: string | null }) => [row.documentType, row.numberMasked]));
    expect(numbers).toEqual({ KTP: "••••8901", KK: null, NPWP: null, BPJS_KESEHATAN: null, BPJS_KETENAGAKERJAAN: null });
    expect(body.sensitive.ktpAddress).toMatchObject({ addressLine: "Jl. Sintetis 1", city: "Kota Uji" });
    expect(body.contact.domicileAddress).toMatchObject({ addressLine: "Jl. Sintetis 2" });
    expect(body.sensitive.family).toEqual([
      { relation: "PASANGAN", fullName: "Pasangan Sintetis", birthDate: "1990-01-01", gender: null, isDependent: true },
    ]);
    expect(body.contact.emergencyContacts).toEqual([{ fullName: "Pasangan Sintetis", relation: "PASANGAN", phone: "0813000000", priority: 1 }]);
    expect(body.contact.emergencyContactsTruncated).toBe(false);
    expect(body.education.rows).toHaveLength(1);
    const raw = JSON.stringify(body);
    expect(raw).not.toContain("catatan HC rahasia");
    expect(raw).not.toContain("Anak Dibatalkan");
    expect(raw).not.toContain("IJZ-998877");
    expect(raw).not.toContain("4321");
    expect(raw).not.toContain("5555");
    expect(body.canPropose).toBe(true);
  });
});
