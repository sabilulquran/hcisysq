/**
 * LEAVE-011 (docs/domain/leave-balance-ledger.md): HC reads an employee's Cuti Tahunan ledger
 * and posts corrections to it.
 *
 * - GET  /admin/leave/employees/:employeeId/annual-ledger?year=  leave.configuration.manage or
 *   leave.balance.adjust
 * - POST /admin/leave/employees/:employeeId/annual-ledger/adjustments  leave.balance.adjust
 *
 * A correction never edits an entry: it is one more entry, with a reason, the account that posted
 * it, and an audit event. Nobody corrects their own balance.
 */
import { randomUUID } from "node:crypto";

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";

import { annualLeaveSemesterQuotaEffectiveFrom, type ApiConfig } from "../../config/env.js";
import { loadAnnualLeaveQuotaRules } from "./annual-quota-rules-store.js";
import { LEAVE_BALANCE_READ_PERMISSIONS, LEAVE_BALANCE_ADJUST_PERMISSION } from "../auth/permissions.js";
import { AUTH_COOKIE_NAME, AuthService, readCookie, type AuthPrincipal } from "../auth/service.js";
import { OUTSIDE_HCIS_CODE, OUTSIDE_HCIS_MESSAGE } from "../employees/management-scope.js";
import { ANNUAL_LEAVE_PERIOD_KEYS } from "./domain/annual-leave-policy.js";
import {
  ANNUAL_LEDGER_YEAR_OUT_OF_RANGE,
  isAnnualLedgerYearOpen,
  LEAVE_LEDGER_MAX_ADJUSTMENT_DAYS,
} from "./domain/annual-leave-ledger.js";
import {
  LeaveLedgerAdjustmentError,
  loadAnnualLedgerEntries,
  lockEmployeeLedger,
  postAnnualLedgerAdjustment,
  readAnnualLedgerBalance,
} from "./balance-ledger-store.js";
import { jakartaToday } from "./employee-routes.js";

const employeeIdSchema = z.object({ employeeId: z.string().uuid() });
const yearQuerySchema = z.object({ year: z.coerce.number().int().min(2000).max(2200).optional() });
const adjustmentSchema = z.object({
  year: z.number().int().min(2000).max(2200),
  periodKey: z.enum(ANNUAL_LEAVE_PERIOD_KEYS as unknown as [string, ...string[]]),
  days: z
    .number()
    .int()
    .min(-LEAVE_LEDGER_MAX_ADJUSTMENT_DAYS)
    .max(LEAVE_LEDGER_MAX_ADJUSTMENT_DAYS)
    .refine((value) => value !== 0, "Penyesuaian nol tidak mengubah apa pun."),
  reason: z.string().trim().min(10).max(500),
  idempotencyKey: z.string().uuid(),
});

type LedgerEmployeeRow = {
  id: string;
  startedOn: string | null;
  leaveEntitlementGroup: string | null;
  outside: boolean;
};

export async function registerLeaveBalanceLedgerAdminRoutes(
  app: FastifyInstance,
  pool: Pool,
  config: ApiConfig,
) {
  if (!config.AUTH_ENCRYPTION_KEY) {
    throw new Error("AUTH_ENCRYPTION_KEY is required for leave balance ledger routes");
  }
  /**
   * LEAVE-012: the Cuti Tahunan term rule is read from `leave_annual_quota_rules` on every request,
   * so a version HC adds applies without a restart. The LEAVE-003 R2 environment date only stands
   * in for an empty table.
   */
  const quotaRulesFallback = annualLeaveSemesterQuotaEffectiveFrom(config);
  const quotaRules = (db: Pool | PoolClient) => loadAnnualLeaveQuotaRules(db, quotaRulesFallback);
  /** Inside a writing transaction: also holds the rules until commit (LEAVE-012 review #1). */
  const quotaRulesForWrite = (client: PoolClient) =>
    loadAnnualLeaveQuotaRules(client, quotaRulesFallback, { lockForWrite: true });
  const auth = new AuthService(
    pool,
    config.AUTH_ENCRYPTION_KEY,
    config.AUTH_SESSION_TTL_HOURS,
    config.NODE_ENV === "production",
  );

  async function authorize(
    request: FastifyRequest,
    reply: FastifyReply,
    anyOf: readonly string[],
  ): Promise<{ principal: AuthPrincipal; permissions: string[] } | null> {
    reply.header("Cache-Control", "no-store");
    const session = await auth.getSession(readCookie(request.headers.cookie, AUTH_COOKIE_NAME));
    if (!session) {
      await reply.status(401).send({ code: "UNAUTHENTICATED", message: "Sesi tidak ditemukan atau sudah berakhir." });
      return null;
    }
    const context = await auth.getAuthorizationContext(session.principal);
    const held = anyOf.filter((key) => context.organizationPermissions.includes(key));
    if (!held.length) {
      await reply.status(403).send({
        code: "FORBIDDEN",
        message: "Akun ini tidak memiliki izin administrasi yang diperlukan.",
      });
      return null;
    }
    return { principal: session.principal, permissions: context.organizationPermissions };
  }

  async function loadEmployee(employeeId: string, db: Pool | PoolClient = pool, forUpdate = false) {
    const { rows } = await db.query<LedgerEmployeeRow>(
      `SELECT id, started_on::text AS "startedOn", leave_entitlement_group AS "leaveEntitlementGroup",
              management_scope = 'OUTSIDE_HCIS' AS outside
       FROM employees WHERE id = $1 AND removed_at IS NULL
       ${forUpdate ? "FOR UPDATE" : ""}`,
      [employeeId],
    );
    return rows[0] ?? null;
  }

  function notApplicable(reply: FastifyReply) {
    return reply.status(409).send({
      code: "ANNUAL_LEAVE_NOT_APPLICABLE",
      message: "Cuti Tahunan individual hanya berlaku untuk tenaga non-pendidikan dengan tanggal mulai kerja.",
    });
  }

  app.get("/admin/leave/employees/:employeeId/annual-ledger", async (request, reply) => {
    const access = await authorize(request, reply, LEAVE_BALANCE_READ_PERMISSIONS);
    if (!access) return;
    const params = employeeIdSchema.safeParse(request.params);
    const query = yearQuerySchema.safeParse(request.query);
    if (!params.success || !query.success) {
      return reply.status(400).send({ code: "INVALID_LEAVE_LEDGER_QUERY", message: "Pegawai atau tahun tidak valid." });
    }
    const employee = await loadEmployee(params.data.employeeId);
    if (!employee) {
      return reply.status(404).send({ code: "EMPLOYEE_NOT_FOUND", message: "Pegawai tidak ditemukan." });
    }
    // Reading posts rights and expiries, so a record HCIS does not manage is refused here as the
    // correction is (review #460).
    if (employee.outside) return reply.status(409).send({ code: OUTSIDE_HCIS_CODE, message: OUTSIDE_HCIS_MESSAGE });
    if (!employee.startedOn || employee.leaveEntitlementGroup !== "non_education") return notApplicable(reply);

    const today = jakartaToday();
    const year = query.data.year ?? Number(today.slice(0, 4));
    if (!isAnnualLedgerYearOpen(year, today)) return reply.status(409).send(ANNUAL_LEDGER_YEAR_OUT_OF_RANGE);
    const balance = await readAnnualLedgerBalance(pool, {
      employeeId: employee.id,
      employmentStartedOn: employee.startedOn,
      year,
      today,
      semesterEffectiveFrom: await quotaRules(pool),
    });
    const entries = await loadAnnualLedgerEntries(pool, employee.id, year);
    return reply.send({
      employeeId: employee.id,
      referenceDate: today,
      ...balance,
      entries,
      canAdjust: access.permissions.includes(LEAVE_BALANCE_ADJUST_PERMISSION),
    });
  });

  app.post("/admin/leave/employees/:employeeId/annual-ledger/adjustments", async (request, reply) => {
    const access = await authorize(request, reply, [LEAVE_BALANCE_ADJUST_PERMISSION]);
    if (!access) return;
    const params = employeeIdSchema.safeParse(request.params);
    const body = adjustmentSchema.safeParse(request.body);
    if (!params.success || !body.success) {
      return reply.status(400).send({
        code: "INVALID_LEAVE_BALANCE_ADJUSTMENT",
        message: "Penyesuaian saldo tidak valid: tahun, periode, jumlah hari (selain nol, paling banyak 12) dan alasan minimal 10 karakter wajib diisi.",
      });
    }

    const today = jakartaToday();
    if (!isAnnualLedgerYearOpen(body.data.year, today)) {
      return reply.status(409).send(ANNUAL_LEDGER_YEAR_OUT_OF_RANGE);
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Lock order (review #460): the ledger lock first, as every posting read takes it, and only
      // then the row lock an annual submission takes. The other way round, a read holding the
      // ledger lock waits on this row for its foreign-key check while this waits on the ledger
      // lock — a deadlock. Submissions never take the ledger lock, so they cannot join the cycle.
      await lockEmployeeLedger(client, params.data.employeeId);
      const employee = await loadEmployee(params.data.employeeId, client, true);
      if (!employee) {
        await client.query("ROLLBACK");
        return reply.status(404).send({ code: "EMPLOYEE_NOT_FOUND", message: "Pegawai tidak ditemukan." });
      }
      if (employee.outside) {
        await client.query("ROLLBACK");
        return reply.status(409).send({ code: OUTSIDE_HCIS_CODE, message: OUTSIDE_HCIS_MESSAGE });
      }
      if (!employee.startedOn || employee.leaveEntitlementGroup !== "non_education") {
        await client.query("ROLLBACK");
        return notApplicable(reply);
      }
      const actor = await client.query<{ employeeId: string | null }>(
        `SELECT employee_id AS "employeeId" FROM accounts WHERE id = $1`,
        [access.principal.id],
      );
      if (actor.rows[0]?.employeeId === employee.id) {
        await client.query("ROLLBACK");
        return reply.status(403).send({
          code: "LEAVE_BALANCE_SELF_ADJUSTMENT",
          message: "Saldo cuti sendiri tidak dapat disesuaikan sendiri; minta rekan HC lain.",
        });
      }

      const posted = await postAnnualLedgerAdjustment(client, {
        employeeId: employee.id,
        year: body.data.year,
        periodKey: body.data.periodKey as (typeof ANNUAL_LEAVE_PERIOD_KEYS)[number],
        days: body.data.days,
        reason: body.data.reason,
        actorAccountId: access.principal.id,
        idempotencyKey: body.data.idempotencyKey,
        today,
        semesterEffectiveFrom: await quotaRulesForWrite(client),
      });
      if (!posted.replay) {
        await client.query(
          `INSERT INTO access_audit_events (id, actor_account_id, action, entity_type, entity_id, payload)
           VALUES ($1, $2, 'leave.balance.adjusted', 'employee', $3, $4::jsonb)`,
          [
            randomUUID(),
            access.principal.id,
            employee.id,
            JSON.stringify({
              entryId: posted.id,
              year: body.data.year,
              periodKey: body.data.periodKey,
              days: body.data.days,
            }),
          ],
        );
      }
      const balance = await readAnnualLedgerBalance(client, {
        employeeId: employee.id,
        employmentStartedOn: employee.startedOn,
        year: body.data.year,
        today,
        semesterEffectiveFrom: await quotaRulesForWrite(client),
      });
      await client.query("COMMIT");
      return reply.status(posted.replay ? 200 : 201).send({
        entryId: posted.id,
        idempotentReplay: posted.replay,
        ...balance,
      });
    } catch (error) {
      await client.query("ROLLBACK");
      if (error instanceof LeaveLedgerAdjustmentError) {
        return reply.status(error.statusCode).send({ code: error.code, message: error.message });
      }
      // The key is unique across employees; the replay check runs under one employee's lock, so
      // the same key reused for another employee at the same moment surfaces here (review #460).
      if ((error as { code?: string; constraint?: string }).code === "23505"
          && (error as { constraint?: string }).constraint === "leave_balance_entries_idempotency_idx") {
        return reply.status(409).send({
          code: "LEAVE_BALANCE_IDEMPOTENCY_CONFLICT",
          message: "Kunci idempotensi ini sudah dipakai untuk penyesuaian lain.",
        });
      }
      throw error;
    } finally {
      client.release();
    }
  });
}
