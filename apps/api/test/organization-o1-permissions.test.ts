import { readFile } from "node:fs/promises";

import Fastify from "fastify";
import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import {
  HC_ADMIN_PERMISSIONS,
  HC_LEAD_PERMISSIONS,
  HC_LEAD_ROLE_KEY,
  HC_OPERATIONAL_PERMISSIONS,
} from "../src/modules/auth/permissions.js";
import { canDelegateRole } from "../src/modules/auth/role-assignment.js";
import { registerOrganizationAdminRoutes } from "../src/modules/organization/admin-routes.js";

/**
 * ORG-008-8, decision O-1 (2026-10-16) with the Kepala HC role (owner decision 2026-10-24).
 *
 *   HC administrator   composes every part of a change set, including incumbents, acting holders,
 *                      authority and reporting exceptions — nothing in a draft takes effect.
 *   Kepala HC          the second pair of eyes: publishes, and changes approval policy that takes
 *                      effect (rollout, live direct managers, live unit leave approvers).
 *   HC operator        neither.
 *
 * Authorization review: this file is the matrix. A row that flips is a permission change.
 */

const config = {
  NODE_ENV: "test" as const,
  HOST: "127.0.0.1",
  PORT: 3001,
  DATABASE_URL: "postgres://organization-o1-test",
  AUTH_ENCRYPTION_KEY: "11".repeat(32),
  AUTH_SESSION_TTL_HOURS: 8,
};

const DRAFT = "00000000-0000-4000-8000-000000000010";
const ITEM = "00000000-0000-4000-8000-000000000020";
const KEY = "00000000-0000-4000-8000-000000000030";
const EMPLOYEE = "00000000-0000-4000-8000-000000000040";

const PERSONAS = {
  hcOperator: [...HC_OPERATIONAL_PERMISSIONS] as string[],
  hcAdmin: [...HC_ADMIN_PERMISSIONS] as string[],
  hcLead: [...HC_LEAD_PERMISSIONS] as string[],
} as const;

type Persona = keyof typeof PERSONAS;

/** Every query past authorization answers empty, so a route that is allowed ends in 404 or 400. */
function createPool(permissions: string[]) {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes('SELECT DISTINCT role_permission.permission_key AS "permissionKey"')) {
      return { rows: permissions.map((permissionKey) => ({ permissionKey })), rowCount: permissions.length };
    }
    if (sql.includes("FROM auth_sessions s")) {
      return {
        rows: [{
          sessionId: "00000000-0000-4000-8000-000000000001",
          accountId: "00000000-0000-4000-8000-000000000002",
          email: "synthetic@example.invalid",
          principalType: "EMPLOYEE",
          expiresAt: new Date("2027-01-01T00:00:00.000Z"),
        }],
        rowCount: 1,
      };
    }
    if (sql.includes("UPDATE auth_sessions SET last_seen_at")) return { rows: [], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
  const client = { query, release: vi.fn() };
  return { query, connect: vi.fn(async () => client) } as unknown as Pool;
}

async function status(persona: Persona, method: string, url: string, payload?: unknown) {
  const app = Fastify({ logger: false });
  await registerOrganizationAdminRoutes(app, createPool(PERSONAS[persona]), config);
  const response = await app.inject({
    method: method as "GET",
    url,
    headers: { cookie: "hcis_session=synthetic" },
    ...(payload === undefined ? {} : { payload }),
  });
  await app.close();
  return response.statusCode;
}

const drafts = `/admin/organization/designer/drafts/${DRAFT}`;

/** Composing inside an unpublished change set. */
const COMPOSE: Array<[string, string, string, unknown]> = [
  ["pejabat & Plt", "PUT", `${drafts}/incumbencies`, { positionKey: KEY, primaryEmployeeId: EMPLOYEE, effectiveFrom: "2027-01-01" }],
  ["kewenangan", "POST", `${drafts}/authority-bindings`,
    { sourceType: "NODE", sourceKey: KEY, authorityType: "LEADER", targetPositionKey: KEY, vacancyPolicy: "CLIMB_TO_PARENT", effectiveFrom: "2027-01-01" }],
  ["atasan khusus", "POST", `${drafts}/reporting-overrides`,
    { employeeId: EMPLOYEE, managerPositionKey: KEY, reason: "Pengecualian sintetis", effectiveFrom: "2027-01-01" }],
  ["hapus kewenangan", "DELETE", `${drafts}/authority-bindings/${ITEM}`, undefined],
  ["akhiri kewenangan", "PATCH", `${drafts}/authority-bindings/${ITEM}`, { effectiveTo: "2027-06-30" }],
  ["perintah Tunjuk Plt", "POST", `${drafts}/commands`,
    { type: "APPOINT_ACTING", positionKey: KEY, employeeId: EMPLOYEE, effectiveFrom: "2027-01-01", effectiveTo: "2027-06-30", reason: "Sintetis" }],
  ["usulan dari data lama", "POST", "/admin/organization/designer/drafts/from-legacy",
    { name: "Usulan sintetis", effectiveOn: "2027-01-01" }],
  // ORG-008 follow-up: the open-change list and discarding a stale change set (O-1: HC admin discards).
  ["lihat perubahan terbuka", "GET", "/admin/organization/designer/drafts?status=OPEN", undefined],
  ["buang perubahan", "POST", `${drafts}/discard`, { reason: "Perubahan lama sintetis" }],
];

/** What takes effect: only the second pair of eyes. */
const TAKE_EFFECT: Array<[string, string, string, unknown]> = [
  ["terbitkan", "POST", `${drafts}/publish`, undefined],
  // ORG-004 (DRAFT D-R1): kunci dari himpunan tertutup. Dengan `"LEAVE"` payload ini ditolak 400
  // sebelum mencapai INSERT, dan baris positif di bawah — satu-satunya pernyataan di repo bahwa
  // Kepala HC benar-benar bisa mengoperasikan sakelar rollout — menyusut jadi "bukan 401/403".
  ["ubah rollout", "PATCH", "/admin/organization/rollout", { mode: "LEGACY", workflowKey: "leave.annual" }],
  // ORG-004 (DRAFT D-R4): mengakhiri baris rollout juga berlaku seketika — ia memindahkan sebuah
  // unit kembali ke LEGACY — jadi ia duduk di sisi yang sama dengan menyalakannya.
  ["akhiri rollout", "POST", `/admin/organization/rollout/${ITEM}/end`, { reason: "Sintetis" }],
];

const DENIED = new Set([401, 403]);

describe("ORG-008-8 HC administrators compose every part of a change set (O-1)", () => {
  it.each(COMPOSE)("HC admin may %s", async (_name, method, url, payload) => {
    expect(DENIED.has(await status("hcAdmin", method, url, payload))).toBe(false);
  });

  it.each(COMPOSE)("HC operator may not %s", async (_name, method, url, payload) => {
    expect(await status("hcOperator", method, url, payload)).toBe(403);
  });
});

describe("ORG-008-8 only the second pair of eyes makes anything take effect", () => {
  it.each(TAKE_EFFECT)("HC admin may not %s", async (_name, method, url, payload) => {
    expect(await status("hcAdmin", method, url, payload)).toBe(403);
  });

  it.each(TAKE_EFFECT)("Kepala HC may %s", async (_name, method, url, payload) => {
    expect(DENIED.has(await status("hcLead", method, url, payload))).toBe(false);
  });

  it.each(TAKE_EFFECT)("HC operator may not %s", async (_name, method, url, payload) => {
    expect(await status("hcOperator", method, url, payload)).toBe(403);
  });

  it("keeps live direct managers and unit leave approvers behind approvals.policy.manage", async () => {
    // These two routes live in other modules; the manifest is their source of truth, and this PR must
    // not loosen them. They are what LEGACY approval routing reads today.
    const manifest = JSON.parse(await readFile(
      new URL("../../../docs/domain/AUTH-011-admin-route-permissions.json", import.meta.url), "utf8",
    )) as Array<{ method: string; url: string; permissions: string[] }>;
    const permissionsOf = (method: string, url: string) =>
      manifest.find((entry) => entry.method === method && entry.url === url)?.permissions;

    expect(permissionsOf("PATCH", "/admin/employees/:employeeId/manager")).toEqual(["approvals.policy.manage"]);
    expect(permissionsOf("PATCH", "/admin/leave/units/:unitId/approver")).toEqual(["approvals.policy.manage"]);
    expect(permissionsOf("POST", "/admin/organization/designer/drafts/:draftId/publish")).toEqual(["approvals.policy.manage"]);
    expect(permissionsOf("PATCH", "/admin/organization/rollout")).toEqual(["approvals.policy.manage"]);
    expect(permissionsOf("POST", "/admin/organization/rollout/:id/end")).toEqual(["approvals.policy.manage"]);
  });

  it("leaves approvals.policy.manage guarding exactly what takes effect, and nothing else", async () => {
    const manifest = JSON.parse(await readFile(
      new URL("../../../docs/domain/AUTH-011-admin-route-permissions.json", import.meta.url), "utf8",
    )) as Array<{ method: string; url: string; permissions: string[] }>;
    const guarded = manifest
      .filter((entry) => entry.permissions.includes("approvals.policy.manage"))
      .map((entry) => `${entry.method} ${entry.url}`)
      .sort();

    expect(guarded).toEqual([
      "PATCH /admin/employees/:employeeId/manager",
      "PATCH /admin/leave/units/:unitId/approver",
      "PATCH /admin/organization/rollout",
      // ORG-001 (2026-11-20): the bulk direct-manager path writes exactly what the single route
      // writes, under exactly the same rules, so it carries the same permission and no new one.
      // Its dry-run is listed too: it reads nothing a holder of this permission cannot already
      // read, and keeping both calls on one permission is what stops a half-authorized apply.
      "POST /admin/employees/manager-assignments/apply",
      "POST /admin/employees/manager-assignments/preview",
      // APR-001 "Reassignment" (2026-11-24): moving one stored approval step decides who signs a
      // request that is already in flight, which is the same kind of authority as naming the unit
      // approver above. It carries the same permission and no new one.
      "POST /admin/leave/approvals/:stepId/reassign",
      "POST /admin/organization/designer/drafts/:draftId/publish",
      // ORG-004 (DRAFT D-R4): mematikan sakelar sama beratnya dengan menyalakannya.
      "POST /admin/organization/rollout/:id/end",
    ]);
  });
});

describe("ORG-008-8 the Kepala HC role", () => {
  it("holds the two ORG-008-8 permissions, payroll up to submission, and the ORG-011 catalog", () => {
    // Widened twice by owner decision, each time with something that decides nothing
    // operational on its own: PAY-003 up to submission, and ORG-011 on 2026-10-30, whose
    // catalog carries no money and no authority.
    expect([...HC_LEAD_PERMISSIONS].sort()).toEqual([
      // AUTH-MON-001 (keputusan owner 22 Des 2026, "untuk kepala hcm aja"): melihat pantauan
      // aktivasi dan lencana "baru aktif". Baca saja -- pengiriman aktivasi tetap di balik
      // access.manage, yang tidak dipegang peran ini.
      "activation.monitor.read",
      "approvals.policy.manage",
      "job_classifications.manage",
      "job_classifications.read",
      "organization.manage",
      "payroll.calculate",
      "payroll.inputs.manage",
      "payroll.periods.manage",
      "payroll.policies.manage",
      "payroll.profiles.manage",
      "payroll.submit",
      // REWARD-001 §7 (DRAFT): the Kepala HCM decides employee awards; no money, no authority.
      "reward.manage",
      "reward.read",
    ]);
  });

  it("cannot approve a payroll period, confirm its payment, or approve a reopen", () => {
    for (const permission of ["payroll.approve", "payroll.payments.confirm", "payroll.reopen.approve"]) {
      expect(HC_LEAD_PERMISSIONS as readonly string[]).not.toContain(permission);
    }
  });

  it("holds no operational HC permission, so it is not a back door into day-to-day HC work", () => {
    for (const permission of HC_OPERATIONAL_PERMISSIONS) {
      expect(HC_LEAD_PERMISSIONS as readonly string[]).not.toContain(permission);
    }
  });

  it("does not put approvals.policy.manage into the HC admin bundle, which would collapse the four eyes", () => {
    expect(HC_ADMIN_PERMISSIONS as readonly string[]).not.toContain("approvals.policy.manage");
  });

  it("can be granted through the reviewed path, but never by an HC administrator", () => {
    const role = { roleKey: HC_LEAD_ROLE_KEY, permissions: [...HC_LEAD_PERMISSIONS] };
    // Super Admin holds access.roles.delegate through compatibility, so it may grant the role.
    expect(canDelegateRole(role, true)).toBe(true);
    // Nobody else may; the Super Admin principal check runs before this as well.
    expect(canDelegateRole(role, false)).toBe(false);
  });

  it("is created by migration with no account assigned", async () => {
    const sql = await readFile(new URL("../migrations/0065_human_capital_lead_role.sql", import.meta.url), "utf8");
    const body = sql.split("\n").filter((line) => !line.trim().startsWith("--")).join("\n");

    expect(body).toContain("'human_capital_lead'");
    expect(body).toContain("'organization.manage'");
    expect(body).toContain("'approvals.policy.manage'");
    expect(body).not.toMatch(/INSERT INTO account_role_assignments/i);
    expect(sql).toContain("Rollback/recovery");
  });
});
