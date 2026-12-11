// PAY-003 v1 payroll period lifecycle routes (specification section 6).
//
// Periods and their transitions only: the calculation itself, the period inputs
// and the reports arrive in their own steps. Every response is no-store, because
// a payroll screen carries pay data (specification section 8).

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";

import type { ApiConfig } from "../../config/env.js";
import { AUTH_COOKIE_NAME, AuthService, readCookie, type AuthPrincipal } from "../auth/service.js";
import {
  APPROVED_ONWARDS,
  availableActions,
  availableOperations,
  decideTransition,
  defaultCutoffWindow,
  mayReadPeriods,
  monthEnd,
  PERIOD_ACTIONS,
  reasonRequiredActions,
  type PeriodSnapshot,
  type PeriodState,
  type TransitionActor,
} from "./lifecycle.js";
import {
  applyTransition,
  countPeriods,
  createPeriod,
  getPeriod,
  hasCurrentCalculation,
  listEmploymentIdentities,
  listPeriods,
  listTransitions,
  writeAudit,
  type PeriodWithCalculation,
} from "./store.js";
import { applyAttendanceInputs } from "./attendance-inputs.js";
import {
  buildPeriodReport,
  buildTransferList,
  buildVariance,
  findPph21Policy,
  findPph21Settings,
  loadPph21MonthSources,
  pph21ReportToCsv,
  pph21RowNote,
  previousPeriodId,
  transferListToCsv,
} from "./reports.js";
import { buildPph21Report } from "./pph21.js";
import { calculatePeriod } from "./calculation.js";
import { masterDataDrift, masterDataDriftMessage } from "./master-snapshot.js";
import { draftPayslipsFromPeriod, publishPayslipsOfPeriod } from "./publication.js";
import { readinessAuditPayload } from "./readiness.js";
import {
  SIMULATION_EDUCATION_LEVELS,
  SIMULATION_PERCENT_RANGE,
  simulateSalaryChange,
  simulationAuditPayload,
  simulationEmployeesCsvRows,
  simulationToCsv,
  simulationUnitsCsvRows,
} from "./salary-simulation.js";
import {
  checkPayrollReadiness,
  loadReadinessInput,
  populationDrift,
  defaultScope,
  findRegularPeriod,
  readinessToCsv,
  type ReadinessScope,
} from "./readiness-store.js";
import {
  DECISION_REQUIRED_INPUT_KEYS,
  deleteInput,
  INPUT_KEYS,
  MANUAL_INPUT_KEYS,
  REASON_REQUIRED_INPUT_KEYS,
  THR_MANUAL_INPUT_KEYS,
  THR_ONLY_INPUT_KEYS,
  INPUT_ORIGINS,
  listInputs,
  listResults,
  ownEmploymentIds,
  saveInputs,
  type PeriodInputWrite,
} from "./inputs-store.js";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Tanggal harus berformat YYYY-MM-DD");
const firstOfMonth = isoDate.refine((value) => value.endsWith("-01"), "Periode harus tanggal 1 bulan tersebut");

import { parseThrPolicy } from "./policy.js";

const createBody = z.object({
  periodMonth: firstOfMonth,
  payDate: isoDate.optional(),
  cutoffStart: isoDate.optional(),
  cutoffEnd: isoDate.optional(),
  legalEntityKey: z.string().uuid().nullable().optional(),
  // PAY-003-THR T1: a THR period names its holiday.
  kind: z.enum(["REGULAR", "THR"]).default("REGULAR"),
  holidayDate: isoDate.optional(),
  holidayName: z.string().trim().min(1).max(120).optional(),
});

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(24),
});

const periodParams = z.object({ periodId: z.string().uuid() });

const transfersQuery = z.object({ format: z.enum(["json", "csv"]).default("json") });

/** PAY-005: a month (YYYY-MM) or one period, not both. */
const readinessQuery = z
  .object({
    periodId: z.string().uuid().optional(),
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Bulan harus berformat YYYY-MM").optional(),
    format: z.enum(["json", "csv"]).default("json"),
  })
  .refine((query) => (query.periodId === undefined) !== (query.month === undefined), {
    message: "Sebutkan periodId atau month, salah satu saja.",
  });

/** PAY-007: one scenario for one month. Nothing in it is stored. */
const simulationEducation = z.enum(SIMULATION_EDUCATION_LEVELS);
const salarySimulationBody = z.object({
  // 20xx only: a year PostgreSQL cannot hold as a date would otherwise end in a 500.
  month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, "Bulan harus berformat YYYY-MM"),
  scenario: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("PERCENT"),
      percent: z.number().finite()
        .min(SIMULATION_PERCENT_RANGE.min, `Persentase paling kecil ${SIMULATION_PERCENT_RANGE.min}.`)
        .max(SIMULATION_PERCENT_RANGE.max, `Persentase paling besar ${SIMULATION_PERCENT_RANGE.max}.`)
        .refine((value) => value !== 0, "Persentase 0 tidak mengubah apa pun."),
      educations: z.array(simulationEducation).max(SIMULATION_EDUCATION_LEVELS.length)
        .refine((items) => new Set(items).size === items.length, "Pendidikan tidak boleh berulang.")
        .optional(),
    }),
    z.object({
      kind: z.literal("SCALE"),
      // The SALARY_SCALE policy payload's own shape (policy.ts): one row per education, by MKG.
      scale: z.record(simulationEducation, z.array(z.number().finite().nonnegative().max(1_000_000_000)).min(1).max(60))
        .refine((scale) => Object.keys(scale).length > 0, "Isi skala untuk paling sedikit satu pendidikan."),
    }),
  ]),
  format: z.enum(["json", "csv"]).default("json"),
  /** CSV only: one row per employee, or one per unit with a total. */
  view: z.enum(["employees", "units"]).default("employees"),
  /** JSON only (ENG-LIST-001): the employee table is paged; units and totals are always whole. */
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(25),
  /** JSON only: narrows the employee table to one unit ("none": rows without a unit), before paging. */
  unitId: z.union([z.string().uuid(), z.literal("none")]).optional(),
});

/**
 * Who may run the PAY-005 readiness check: whoever opens a period or fixes the data it
 * reports on. It carries names and finding codes, never an amount, an account number or a
 * PTKP status, so it does not need the per-person figure permissions (payroll-readiness.md §6).
 */
export const READINESS_READER_PERMISSIONS: readonly string[] = [
  "payroll.periods.manage",
  "payroll.profiles.manage",
  "payroll.calculate",
  "payroll.inputs.manage",
];

const inputParams = z.object({
  periodId: z.string().uuid(),
  employmentId: z.string().uuid(),
  inputKey: z.enum(INPUT_KEYS),
});

const inputsBody = z.object({
  inputs: z
    .array(
      z.object({
        employmentId: z.string().uuid(),
        inputKey: z.enum(INPUT_KEYS),
        value: z.number().finite(),
        origin: z.enum(INPUT_ORIGINS).default("MANUAL"),
        reason: z.string().trim().max(500).optional(),
        decisionReference: z.string().trim().max(200).optional(),
      }),
    )
    .min(1)
    .max(2000)
    .superRefine((inputs, ctx) => {
      for (const [index, input] of inputs.entries()) {
        // Mirrors payroll_period_inputs_proration_range in migration 0069, so a
        // value out of range comes back as a 400 rather than a failed INSERT.
        if (input.inputKey === "PRORATION_FACTOR" && !(input.value > 0 && input.value <= 1)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [index, "value"],
            message: "Faktor prorata harus berada pada rentang 0 < f <= 1.",
          });
        }
        if (input.inputKey === "FULL_PAY_DESPITE_LEAVING" && input.value !== 0 && input.value !== 1) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [index, "value"],
            message: "Pernyataan dibayar penuh bernilai 0 atau 1.",
          });
        }
        if (NON_NEGATIVE_INPUTS.includes(input.inputKey) && input.value < 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [index, "value"],
            message: `Input ${input.inputKey} tidak boleh bernilai negatif.`,
          });
        }
        // Mirrors payroll_period_inputs_pj_media_count_whole in migration 0197: a count of
        // content is whole and not negative (payroll-calculation-v1.md section 5.6). Zero is
        // allowed: it states that no content was approved this period.
        if (
          input.inputKey === "PJ_MEDIA_CONTENT_COUNT"
          && !(Number.isSafeInteger(input.value) && input.value >= 0)
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [index, "value"],
            message: "Jumlah konten Pj. Media harus bilangan bulat nol atau lebih.",
          });
        }
        // Mirrors payroll_period_inputs_thr_average_wage_whole in migration 0167: an average wage
        // is a positive whole rupiah (payroll-thr.md section 2.1 H8).
        if (input.inputKey === "THR_AVERAGE_WAGE" && !(Number.isSafeInteger(input.value) && input.value > 0)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [index, "value"],
            message: "Rata-rata upah THR harus rupiah bulat lebih dari nol.",
          });
        }
      }
    }),
});

/** Only an adjustment may be negative; the rest are counts, hours or amounts. */
const NON_NEGATIVE_INPUTS: readonly string[] = [
  "OVERTIME_HOURS",
  "CONTRACT_ATTENDANCE_DAYS",
  "CONTRACT_TEACHING_HOURS",
  "CHILD_EDUCATION",
  "PJ_MEDIA",
  "PJ_MEDIA_CONTENT_COUNT",
  "ARREARS",
  "OTHER_INCOME",
  "TEACHING_HOURS_PER_WEEK_OVERRIDE",
  "ANNUAL_PERFORMANCE_OVERRIDE",
  "MONTHLY_PERFORMANCE_OVERRIDE",
];

/**
 * The two permissions whose holders build a period's per-person figures while it is still being
 * worked on, so they see them before approval. Not payroll.periods.manage: the module
 * administrator role holds it to run the lifecycle, and running a period is no licence to read
 * each person's pay (specification section 7.3).
 */
const FIGURE_BUILDER_PERMISSIONS: readonly string[] = ["payroll.calculate", "payroll.inputs.manage"];

/**
 * Who may read per-person figures: results, period inputs, the period comparison and the PPh21
 * report (specification section 7.3, AUTH-011 manifest). payroll.reports.read.organization alone
 * opens the aggregate report only.
 */
export const PER_PERSON_READER_PERMISSIONS: readonly string[] = [
  "payroll.results.read.organization",
  ...FIGURE_BUILDER_PERMISSIONS,
];

/** Who may read the aggregate period report (section 7). */
const REPORT_READER_PERMISSIONS: readonly string[] = [
  "payroll.reports.read.organization",
  ...PER_PERSON_READER_PERMISSIONS,
];

function holdsAny(actor: TransitionActor, permissions: readonly string[]): boolean {
  return permissions.some((permission) => actor.organizationPermissions.includes(permission));
}

/** Whether the actor sees a period's figures before it is approved (section 6). */
function buildsFigures(actor: TransitionActor): boolean {
  return holdsAny(actor, FIGURE_BUILDER_PERMISSIONS);
}

const REASON_REQUIRED: readonly string[] = REASON_REQUIRED_INPUT_KEYS;

/**
 * Inputs belong to the collecting phase. Once a period is calculated and on its
 * way to approval, changing them behind the calculation is not an edit but a
 * different period (specification section 6).
 */
const INPUT_EDITABLE_STATES: readonly PeriodState[] = ["COLLECTING", "CALCULATED"];

const transitionBody = z.object({
  action: z.enum(PERIOD_ACTIONS),
  reason: z.string().trim().max(500).optional(),
});

function send(reply: FastifyReply, status: number, body: unknown) {
  reply.header("Cache-Control", "no-store");
  return reply.status(status).send(body);
}

function snapshotOf(period: PeriodWithCalculation): PeriodSnapshot {
  return {
    kind: period.kind,
    state: period.state,
    stateBeforeReopenRequest: period.stateBeforeReopenRequest as PeriodState | null,
    submittedByAccountId: period.submittedByAccountId,
    hasCurrentCalculation: hasCurrentCalculation(period),
    blockerCount: period.blockerCount,
  };
}

export async function registerPayrollRoutes(app: FastifyInstance, pool: Pool, config: ApiConfig) {
  if (!config.AUTH_ENCRYPTION_KEY) throw new Error("AUTH_ENCRYPTION_KEY is required for payroll routes");
  const auth = new AuthService(
    pool,
    config.AUTH_ENCRYPTION_KEY,
    config.AUTH_SESSION_TTL_HOURS,
    config.NODE_ENV === "production",
  );

  /**
   * Returns the signed-in actor and the permissions they hold. Authorization per
   * action is the lifecycle's decision, not this function's, so a reader finds
   * the whole rule in one place.
   */
  async function authenticate(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<{ principal: AuthPrincipal; actor: TransitionActor } | null> {
    const session = await auth.getSession(readCookie(request.headers.cookie, AUTH_COOKIE_NAME));
    if (!session) {
      await send(reply, 401, { code: "UNAUTHENTICATED", message: "Sesi tidak ditemukan atau sudah berakhir." });
      return null;
    }
    const context = await auth.getAuthorizationContext(session.principal);
    return {
      principal: session.principal,
      actor: {
        accountId: session.principal.id,
        organizationPermissions: context.organizationPermissions,
      },
    };
  }

  async function requirePermission(
    request: FastifyRequest,
    reply: FastifyReply,
    permission: string,
  ): Promise<TransitionActor | null> {
    const authenticated = await authenticate(request, reply);
    if (!authenticated) return null;
    if (!authenticated.actor.organizationPermissions.includes(permission)) {
      await send(reply, 403, {
        code: "PAYROLL_FORBIDDEN",
        message: "Anda tidak memiliki akses untuk tindakan ini.",
      });
      return null;
    }
    return authenticated.actor;
  }

  /** Any one of these permissions is enough. The check runs before the lookup. */
  async function requireAnyPermission(
    request: FastifyRequest,
    reply: FastifyReply,
    permissions: readonly string[],
  ): Promise<TransitionActor | null> {
    const authenticated = await authenticate(request, reply);
    if (!authenticated) return null;
    if (!permissions.some((permission) => authenticated.actor.organizationPermissions.includes(permission))) {
      await send(reply, 403, {
        code: "PAYROLL_FORBIDDEN",
        message: "Anda tidak memiliki akses untuk tindakan ini.",
      });
      return null;
    }
    return authenticated.actor;
  }

  /**
   * Reading a period is open to everyone who has a decision to make about it, not
   * only to whoever runs it. The check comes before the period is looked up, so a
   * 404 never tells an outsider which periods exist.
   */
  async function requireReader(request: FastifyRequest, reply: FastifyReply): Promise<TransitionActor | null> {
    const authenticated = await authenticate(request, reply);
    if (!authenticated) return null;
    if (!mayReadPeriods(authenticated.actor)) {
      await send(reply, 403, {
        code: "PAYROLL_FORBIDDEN",
        message: "Anda tidak memiliki akses untuk tindakan ini.",
      });
      return null;
    }
    return authenticated.actor;
  }

  /**
   * Per-person pay is sensitive, so reading it is itself recorded. The payload
   * carries the scope and a row count, never a figure (specification section 8).
   */
  async function recordSensitiveRead(
    accountId: string,
    periodId: string,
    scope: string,
    rowCount: number,
  ): Promise<void> {
    const client = await pool.connect();
    try {
      await writeAudit(client, {
        actorAccountId: accountId,
        action: "payroll.report.read",
        periodId,
        payload: { scope, row_count: rowCount },
      });
    } finally {
      client.release();
    }
  }

  /**
   * The review threshold, read from policy so the process owner can move it. It
   * is guidance rather than a statutory rule, so its absence falls back to the
   * specification's default instead of refusing the comparison.
   */
  async function varianceThreshold(
    payDate: string,
  ): Promise<{ relative: number; absolute: number; manualInput: number }> {
    const { rows } = await pool.query<{
      payload: { relative?: number; absolute?: number; manualInput?: number };
    }>(
      `SELECT payload FROM payroll_policy_versions
       WHERE policy_key = 'VARIANCE_THRESHOLD'
         AND effective_from <= $1::date
         AND (effective_to IS NULL OR effective_to >= $1::date)
       LIMIT 1`,
      [payDate],
    );
    const payload = rows[0]?.payload;
    // A threshold has to be a non-negative number to mean anything; anything else
    // falls back to the specified default rather than filtering nothing at all.
    const positive = (value: unknown, fallback: number) =>
      typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
    return {
      relative: positive(payload?.relative, 0.1),
      absolute: positive(payload?.absolute, 50_000),
      manualInput: positive(payload?.manualInput, 1_000_000),
    };
  }

  function periodView(period: PeriodWithCalculation, actor: TransitionActor) {
    const snapshot = snapshotOf(period);
    return {
      ...period,
      hasCurrentCalculation: hasCurrentCalculation(period),
      availableActions: availableActions(snapshot, actor),
      // The work that is not a lifecycle transition, and which actions carry a
      // reason: a screen must not re-derive either from a state of its own.
      availableOperations: availableOperations(snapshot, actor),
      reasonRequiredActions: reasonRequiredActions(),
      // Which figure panels this actor may open at all. The state gate still applies per request;
      // this only lets a screen hide a panel that would always answer 403 (section 7.3).
      readAccess: {
        report: holdsAny(actor, REPORT_READER_PERMISSIONS),
        perPerson: holdsAny(actor, PER_PERSON_READER_PERMISSIONS),
        transfers: actor.organizationPermissions.includes("payroll.transfers.read.organization"),
      },
      // Which period inputs are typed by hand, and which of those the server
      // will refuse without a reason or a decision reference. A screen must not
      // keep its own copy of a payroll rule.
      inputRules: {
        // Whether this period accepts a change to its inputs at all. The same
        // condition refuses the write below, so a screen never has to know the
        // state table.
        editable: INPUT_EDITABLE_STATES.includes(period.state),
        manual: period.kind === "THR" ? THR_MANUAL_INPUT_KEYS : MANUAL_INPUT_KEYS,
        reasonRequired: REASON_REQUIRED_INPUT_KEYS,
        decisionRequired: DECISION_REQUIRED_INPUT_KEYS,
      },
    };
  }

  app.post("/payroll/periods", async (request, reply) => {
    const actor = await requirePermission(request, reply, "payroll.periods.manage");
    if (!actor) return;

    const parsed = createBody.safeParse(request.body ?? {});
    if (!parsed.success) {
      return send(reply, 400, {
        code: "PAYROLL_INVALID_PERIOD",
        message: parsed.error.issues[0]?.message ?? "Permintaan tidak valid.",
      });
    }

    const { periodMonth, payDate, cutoffStart, cutoffEnd, legalEntityKey, kind, holidayDate, holidayName } =
      parsed.data;

    // PAY-003-THR T1/T3: a THR period is paid on a date the operator chooses, before the holiday
    // it is for. The deadline in days comes from the THR policy and is checked when calculating.
    if (kind === "THR") {
      if (!payDate || !holidayDate || !holidayName) {
        return send(reply, 400, {
          code: "PAYROLL_INVALID_PERIOD",
          message: "Periode THR membutuhkan tanggal bayar, tanggal hari raya, dan nama hari raya.",
        });
      }
      if (holidayDate <= payDate) {
        return send(reply, 400, {
          code: "PAYROLL_INVALID_PERIOD",
          message: "Tanggal bayar THR harus sebelum hari raya.",
        });
      }
      // A period's pay date cannot be changed afterwards, so a date the THR policy would refuse at
      // calculation is refused here, before it takes the month's THR slot. The calculation checks
      // again, against whatever policy is in force then.
      const policyRows = await pool.query<{ id: string; policyKey: string; payload: unknown }>(
        `SELECT id, policy_key AS "policyKey", payload FROM payroll_policy_versions
         WHERE policy_key = 'THR' AND effective_from <= $1::date
           AND (effective_to IS NULL OR effective_to >= $1::date)`,
        [payDate],
      );
      const thrPolicy = parseThrPolicy(policyRows.rows);
      if (!thrPolicy.ok) {
        return send(reply, 409, { code: "PAYROLL_POLICY_MISSING", message: thrPolicy.problem.message });
      }
      const latest = new Date(`${holidayDate}T00:00:00Z`);
      latest.setUTCDate(latest.getUTCDate() - thrPolicy.policy.paymentDeadlineDaysBeforeHoliday);
      const latestPayDate = latest.toISOString().slice(0, 10);
      if (payDate > latestPayDate) {
        return send(reply, 409, {
          code: "PAYROLL_THR_PAY_DATE_LATE",
          message: `THR harus dibayar paling lambat ${latestPayDate} menurut kebijakan THR.`,
          latestPayDate,
        });
      }
    } else if (holidayDate || holidayName) {
      return send(reply, 400, {
        code: "PAYROLL_INVALID_PERIOD",
        message: "Tanggal dan nama hari raya hanya untuk periode THR.",
      });
    }

    // Validate the window that will actually be stored, defaults included: giving
    // only one end would otherwise reach the database and fail its check there.
    const fallback = defaultCutoffWindow(periodMonth);
    const effectiveCutoffStart = cutoffStart ?? fallback.start;
    const effectiveCutoffEnd = cutoffEnd ?? fallback.end;
    if (effectiveCutoffEnd < effectiveCutoffStart) {
      return send(reply, 400, {
        code: "PAYROLL_INVALID_PERIOD",
        message: "Akhir cutoff mendahului awalnya.",
      });
    }
    if (payDate && (payDate < periodMonth || payDate > monthEnd(periodMonth))) {
      return send(reply, 400, {
        code: "PAYROLL_INVALID_PERIOD",
        message: "Tanggal gajian berada di luar bulan periode.",
      });
    }

    try {
      const period = await createPeriod(pool, {
        periodMonth,
        payDate,
        cutoffStart,
        cutoffEnd,
        legalEntityKey,
        kind,
        holidayDate: holidayDate ?? null,
        holidayName: holidayName ?? null,
        actorAccountId: actor.accountId,
      });
      return send(reply, 201, { period });
    } catch (error) {
      // The month is guarded by an exclusion constraint, so a duplicate loses the
      // race in the database rather than in a check that could go stale.
      if ((error as { code?: string }).code === "23P01") {
        return send(reply, 409, {
          code: "PAYROLL_PERIOD_EXISTS",
          message:
            kind === "THR"
              ? "Periode THR untuk bulan tersebut sudah ada."
              : "Periode untuk bulan tersebut sudah ada.",
        });
      }
      throw error;
    }
  });

  app.get("/payroll/periods", async (request, reply) => {
    const actor = await requireReader(request, reply);
    if (!actor) return;

    const parsed = listQuery.safeParse(request.query ?? {});
    if (!parsed.success) {
      return send(reply, 400, { code: "PAYROLL_INVALID_QUERY", message: "Parameter tidak valid." });
    }
    const { page, pageSize } = parsed.data;
    const [periods, total] = await Promise.all([
      listPeriods(pool, pageSize, (page - 1) * pageSize),
      countPeriods(pool),
    ]);
    return send(reply, 200, {
      page,
      pageSize,
      total,
      periods: periods.map((period) => periodView(period, actor)),
    });
  });

  app.get("/payroll/periods/:periodId", async (request, reply) => {
    const actor = await requireReader(request, reply);
    if (!actor) return;

    const params = periodParams.safeParse(request.params);
    if (!params.success) {
      return send(reply, 400, { code: "PAYROLL_INVALID_QUERY", message: "Identifier periode tidak valid." });
    }
    const period = await getPeriod(pool, params.data.periodId);
    if (!period) {
      return send(reply, 404, { code: "PAYROLL_PERIOD_NOT_FOUND", message: "Periode tidak ditemukan." });
    }
    return send(reply, 200, {
      period: periodView(period, actor),
      transitions: await listTransitions(pool, period.id),
    });
  });

  app.get("/payroll/periods/:periodId/inputs", async (request, reply) => {
    // One input row is one person's rapel or penyesuaian: a per-person figure (section 7.3).
    const actor = await requireAnyPermission(request, reply, PER_PERSON_READER_PERMISSIONS);
    if (!actor) return;
    const params = periodParams.safeParse(request.params);
    if (!params.success) {
      return send(reply, 400, { code: "PAYROLL_INVALID_QUERY", message: "Identifier periode tidak valid." });
    }
    const period = await getPeriod(pool, params.data.periodId);
    if (!period) {
      return send(reply, 404, { code: "PAYROLL_PERIOD_NOT_FOUND", message: "Periode tidak ditemukan." });
    }
    // An input row carries one person's rapel, penyesuaian or other income, so
    // it is as sensitive as the result it feeds. Same gate as the results list
    // (section 6): before approval only the people running the period see the
    // figures they are still working on.
    if (!APPROVED_ONWARDS.includes(period.state) && !buildsFigures(actor)) {
      return send(reply, 409, {
        code: "PAYROLL_NOT_APPROVED_YET",
        message: "Input periode baru dapat dibaca setelah periode disahkan.",
      });
    }
    const inputs = await listInputs(pool, period.id);
    await recordSensitiveRead(actor.accountId, period.id, "period_inputs", inputs.length);
    return send(reply, 200, { inputs });
  });

  app.put("/payroll/periods/:periodId/inputs", async (request, reply) => {
    const actor = await requirePermission(request, reply, "payroll.inputs.manage");
    if (!actor) return;

    const params = periodParams.safeParse(request.params);
    const body = inputsBody.safeParse(request.body ?? {});
    if (!params.success || !body.success) {
      return send(reply, 400, {
        code: "PAYROLL_INVALID_INPUT",
        message: body.success ? "Identifier periode tidak valid." : (body.error.issues[0]?.message ?? "Input tidak valid."),
      });
    }

    const period = await getPeriod(pool, params.data.periodId);
    if (!period) {
      return send(reply, 404, { code: "PAYROLL_PERIOD_NOT_FOUND", message: "Periode tidak ditemukan." });
    }
    // Inputs belong to the collecting phase. Once a period is calculated and on
    // its way to approval, changing them behind the calculation is not an edit
    // but a different period (specification section 6).
    if (!INPUT_EDITABLE_STATES.includes(period.state)) {
      return send(reply, 409, {
        code: "PAYROLL_STATE_CONFLICT",
        message: `Input hanya dapat diubah saat periode COLLECTING atau CALCULATED; periode ini ${period.state}.`,
      });
    }

    // The resolver owns its two keys: it writes them and clears them. A hand
    // written value would be thrown away by the next resolve, so this route
    // refuses what it does not publish as manual.
    // PAY-003-THR T8: a THR period pays one month of wages; it takes an adjustment and, for an
    // honorarium worker, the average wage human capital established (T5).
    if (period.kind === "THR") {
      const foreign = body.data.inputs.find((input) => !THR_MANUAL_INPUT_KEYS.includes(input.inputKey));
      if (foreign) {
        return send(reply, 409, {
          code: "PAYROLL_INPUT_NOT_FOR_THR",
          message: `Input ${foreign.inputKey} tidak berlaku untuk periode THR; hanya penyesuaian dan rata-rata upah THR yang dapat dicatat.`,
        });
      }
    } else {
      const thrOnly = body.data.inputs.find((input) => THR_ONLY_INPUT_KEYS.includes(input.inputKey));
      if (thrOnly) {
        return send(reply, 409, {
          code: "PAYROLL_INPUT_ONLY_FOR_THR",
          message: `Input ${thrOnly.inputKey} hanya berlaku untuk periode THR.`,
        });
      }
    }
    const resolverOwned = body.data.inputs.find(
      (input) => !MANUAL_INPUT_KEYS.includes(input.inputKey) && !THR_ONLY_INPUT_KEYS.includes(input.inputKey),
    );
    if (resolverOwned) {
      return send(reply, 409, {
        code: "PAYROLL_INPUT_RESOLVER_OWNED",
        message: `Input ${resolverOwned.inputKey} berasal dari kehadiran dan ditulis ulang oleh "Ambil lembur & kehadiran"; tidak dapat diketik di sini.`,
      });
    }

    const missingReason = body.data.inputs.find(
      (input) => REASON_REQUIRED.includes(input.inputKey) && (input.reason ?? "").trim().length === 0,
    );
    if (missingReason) {
      return send(reply, 400, {
        code: "PAYROLL_REASON_REQUIRED",
        message: `Input ${missingReason.inputKey} membutuhkan alasan.`,
      });
    }
    const missingDecision = body.data.inputs.find(
      (input) =>
        DECISION_REQUIRED_INPUT_KEYS.includes(input.inputKey)
        && (input.decisionReference ?? "").trim().length === 0,
    );
    if (missingDecision) {
      return send(reply, 400, {
        code: "PAYROLL_DECISION_REQUIRED",
        message:
          missingDecision.inputKey === "THR_AVERAGE_WAGE"
            ? "Rata-rata upah THR membutuhkan referensi keputusan."
            : "Penyesuaian gaji membutuhkan referensi keputusan.",
      });
    }

    const own = await ownEmploymentIds(pool, actor.accountId);
    if (body.data.inputs.some((input) => own.has(input.employmentId))) {
      return send(reply, 403, {
        code: "PAYROLL_OWN_RECORD",
        message: "Anda tidak dapat mencatat input periode untuk diri sendiri.",
      });
    }

    try {
      await saveInputs(pool, period.id, body.data.inputs as PeriodInputWrite[], actor.accountId);
    } catch (error) {
      const code = (error as { code?: string }).code;
      // A check or foreign key the request violated is the caller's mistake, not
      // a server fault: an unknown employment, or a value the schema refuses.
      if (code === "23514") {
        return send(reply, 400, { code: "PAYROLL_INVALID_INPUT", message: "Nilai input ditolak oleh aturan periode." });
      }
      if (code === "23503") {
        return send(reply, 404, { code: "PAYROLL_INPUT_NOT_FOUND", message: "Employment tidak ditemukan." });
      }
      throw error;
    }
    return send(reply, 200, { inputs: await listInputs(pool, period.id) });
  });

  app.post("/payroll/periods/:periodId/inputs/from-attendance", async (request, reply) => {
    const actor = await requirePermission(request, reply, "payroll.inputs.manage");
    if (!actor) return;

    const params = periodParams.safeParse(request.params);
    if (!params.success) {
      return send(reply, 400, { code: "PAYROLL_INVALID_INPUT", message: "Identifier periode tidak valid." });
    }
    const period = await getPeriod(pool, params.data.periodId);
    if (!period) {
      return send(reply, 404, { code: "PAYROLL_PERIOD_NOT_FOUND", message: "Periode tidak ditemukan." });
    }
    if (!INPUT_EDITABLE_STATES.includes(period.state)) {
      return send(reply, 409, {
        code: "PAYROLL_STATE_CONFLICT",
        message: `Input hanya dapat diubah saat periode COLLECTING atau CALCULATED; periode ini ${period.state}.`,
      });
    }

    if (period.kind === "THR") {
      return send(reply, 409, {
        code: "PAYROLL_OPERATION_NOT_FOR_THR",
        message: "Periode THR tidak memakai lembur atau kehadiran.",
      });
    }

    // Resolving is an explicit action rather than something the calculation does,
    // because it overwrites whatever is stored for those two keys, including a
    // correction human capital typed by hand.
    const counts = await applyAttendanceInputs(
      pool,
      {
        periodId: period.id,
        cutoffStart: period.cutoffStart,
        cutoffEnd: period.cutoffEnd,
        legalEntityKey: period.legalEntityKey,
      },
      actor.accountId,
    );

    return send(reply, 200, { ...counts, inputs: await listInputs(pool, period.id) });
  });

  app.delete("/payroll/periods/:periodId/inputs/:employmentId/:inputKey", async (request, reply) => {
    const actor = await requirePermission(request, reply, "payroll.inputs.manage");
    if (!actor) return;

    const params = inputParams.safeParse(request.params);
    if (!params.success) {
      return send(reply, 400, { code: "PAYROLL_INVALID_INPUT", message: "Identifier input tidak valid." });
    }
    const period = await getPeriod(pool, params.data.periodId);
    if (!period) {
      return send(reply, 404, { code: "PAYROLL_PERIOD_NOT_FOUND", message: "Periode tidak ditemukan." });
    }
    if (!INPUT_EDITABLE_STATES.includes(period.state)) {
      return send(reply, 409, {
        code: "PAYROLL_STATE_CONFLICT",
        message: `Input hanya dapat diubah saat periode COLLECTING atau CALCULATED; periode ini ${period.state}.`,
      });
    }
    const own = await ownEmploymentIds(pool, actor.accountId);
    if (own.has(params.data.employmentId)) {
      return send(reply, 403, {
        code: "PAYROLL_OWN_RECORD",
        message: "Anda tidak dapat mengubah input periode untuk diri sendiri.",
      });
    }

    const removed = await deleteInput(
      pool,
      period.id,
      params.data.employmentId,
      params.data.inputKey,
      actor.accountId,
    );
    if (!removed) {
      return send(reply, 404, { code: "PAYROLL_INPUT_NOT_FOUND", message: "Input tidak ditemukan." });
    }
    return send(reply, 204, null);
  });

  app.get("/payroll/periods/:periodId/results", async (request, reply) => {
    // Per-person pay. Reading or deciding on a period does not open it (section 7.3).
    const actor = await requireAnyPermission(request, reply, PER_PERSON_READER_PERMISSIONS);
    if (!actor) return;

    const params = periodParams.safeParse(request.params);
    if (!params.success) {
      return send(reply, 400, { code: "PAYROLL_INVALID_QUERY", message: "Identifier periode tidak valid." });
    }
    const period = await getPeriod(pool, params.data.periodId);
    if (!period) {
      return send(reply, 404, { code: "PAYROLL_PERIOD_NOT_FOUND", message: "Periode tidak ditemukan." });
    }

    // Section 6: the payroll report becomes visible to report readers only once
    // the period is approved. Before that, only the people running the period
    // see the figures they are still working on.
    if (!APPROVED_ONWARDS.includes(period.state) && !buildsFigures(actor)) {
      return send(reply, 409, {
        code: "PAYROLL_NOT_APPROVED_YET",
        message: "Hasil periode baru dapat dibaca setelah periode disahkan.",
      });
    }

    const { results, lines } = await listResults(pool, period.id);
    // Per-person pay is sensitive, so reading it is itself recorded
    // (specification section 2 and section 8).
    const client = await pool.connect();
    try {
      await writeAudit(client, {
        actorAccountId: actor.accountId,
        action: "payroll.report.read",
        periodId: period.id,
        payload: { row_count: results.length, scope: "period_results" },
      });
    } finally {
      client.release();
    }

    return send(reply, 200, { results, lines, employees: await listEmploymentIdentities(pool, period.id) });
  });

  app.get("/payroll/periods/:periodId/report", async (request, reply) => {
    // Section 7 names payroll.reports.read.organization for this report. Holding
    // payroll.approve or payroll.payments.confirm is a decision, not a licence to
    // read the figures, and neither is payroll.periods.manage alone (section 7.3);
    // the people building the figures see it throughout.
    const actor = await requireAnyPermission(request, reply, REPORT_READER_PERMISSIONS);
    if (!actor) return;

    const params = periodParams.safeParse(request.params);
    if (!params.success) {
      return send(reply, 400, { code: "PAYROLL_INVALID_QUERY", message: "Identifier periode tidak valid." });
    }
    const period = await getPeriod(pool, params.data.periodId);
    if (!period) {
      return send(reply, 404, { code: "PAYROLL_PERIOD_NOT_FOUND", message: "Periode tidak ditemukan." });
    }
    if (!APPROVED_ONWARDS.includes(period.state) && !buildsFigures(actor)) {
      return send(reply, 409, {
        code: "PAYROLL_NOT_APPROVED_YET",
        message: "Laporan periode baru dapat dibaca setelah periode disahkan.",
      });
    }

    const report = await buildPeriodReport(pool, period.id);
    await recordSensitiveRead(actor.accountId, period.id, "period_report", report.totals.employeeCount);
    return send(reply, 200, { report });
  });

  app.get("/payroll/periods/:periodId/transfers", async (request, reply) => {
    // The transfer list carries account numbers, so it has a permission of its
    // own and the director does not hold it (specification section 7).
    const actor = await requirePermission(request, reply, "payroll.transfers.read.organization");
    if (!actor) return;

    const params = periodParams.safeParse(request.params);
    const query = transfersQuery.safeParse(request.query ?? {});
    if (!params.success || !query.success) {
      return send(reply, 400, { code: "PAYROLL_INVALID_QUERY", message: "Parameter tidak valid." });
    }
    const period = await getPeriod(pool, params.data.periodId);
    if (!period) {
      return send(reply, 404, { code: "PAYROLL_PERIOD_NOT_FOUND", message: "Periode tidak ditemukan." });
    }
    if (!APPROVED_ONWARDS.includes(period.state)) {
      return send(reply, 409, {
        code: "PAYROLL_NOT_APPROVED_YET",
        message: "Daftar transfer baru tersedia setelah periode disahkan.",
      });
    }

    const transfers = await buildTransferList(pool, period.id);
    await recordSensitiveRead(
      actor.accountId,
      period.id,
      query.data.format === "csv" ? "transfer_list_csv" : "transfer_list",
      transfers.length,
    );

    if (query.data.format === "csv") {
      reply.header("Cache-Control", "no-store");
      reply.header("Content-Type", "text/csv; charset=utf-8");
      reply.header(
        "Content-Disposition",
        `attachment; filename="daftar-transfer-${period.kind === "THR" ? "thr-" : ""}${period.periodMonth.slice(0, 7)}.csv"`,
      );
      return reply.status(200).send(transferListToCsv(transfers));
    }
    return send(reply, 200, { transfers });
  });

  app.get("/payroll/periods/:periodId/pph21", async (request, reply) => {
    // Per-person readers only (section 7.3): each row is one person's gross and
    // tax. payroll.periods.manage alone is not enough, and since migration 0151
    // neither is the aggregate payroll.reports.read.organization.
    const actor = await requireAnyPermission(request, reply, PER_PERSON_READER_PERMISSIONS);
    if (!actor) return;

    const params = periodParams.safeParse(request.params);
    const query = transfersQuery.safeParse(request.query ?? {});
    if (!params.success || !query.success) {
      return send(reply, 400, { code: "PAYROLL_INVALID_QUERY", message: "Parameter tidak valid." });
    }
    const period = await getPeriod(pool, params.data.periodId);
    if (!period) {
      return send(reply, 404, { code: "PAYROLL_PERIOD_NOT_FOUND", message: "Periode tidak ditemukan." });
    }
    // A tax report is built from final results only, so unlike the payroll
    // report it stays closed to the people running the period too until the
    // director has approved it (specification section 5.3, DRAFT).
    if (!APPROVED_ONWARDS.includes(period.state)) {
      return send(reply, 409, {
        code: "PAYROLL_NOT_APPROVED_YET",
        message: "Laporan PPh21 baru tersedia setelah periode disahkan.",
      });
    }

    // PAY-003-THR T10: the masa pajak is the month, salary and THR together. The TER policy is
    // read on the latest pay date among the included periods, so the same masa pajak gives the
    // same tax whichever of its periods the report is opened from.
    const month = await loadPph21MonthSources(pool, period.id);
    const taxDate = month.periods.reduce((latest, entry) => (entry.payDate > latest ? entry.payDate : latest), period.payDate);
    const lookup = await findPph21Policy(pool, taxDate);
    if (!lookup.ok) {
      return send(reply, 409, { code: lookup.code, message: lookup.message });
    }
    const settings = await findPph21Settings(pool, taxDate);
    if (!settings.ok) {
      return send(reply, 409, { code: settings.code, message: settings.message });
    }
    const report = buildPph21Report({
      period: { periodMonth: period.periodMonth, periodStart: period.periodStart, periodEnd: period.periodEnd },
      policy: lookup.policy,
      rows: month.rows,
      settings: settings.settings,
    });
    // Every period whose per-person figures the report carries is recorded as read.
    for (const entry of month.periods.length > 0 ? month.periods : [{ id: period.id }]) {
      await recordSensitiveRead(
        actor.accountId,
        entry.id,
        query.data.format === "csv" ? "pph21_report_csv" : "pph21_report",
        report.rows.length,
      );
    }

    if (query.data.format === "csv") {
      reply.header("Cache-Control", "no-store");
      reply.header("Content-Type", "text/csv; charset=utf-8");
      reply.header("Content-Disposition", `attachment; filename="pph21-ter-${report.taxPeriod}.csv"`);
      return reply.status(200).send(pph21ReportToCsv(report));
    }
    // Rupiah travel as text, like every other payroll figure in this API.
    return send(reply, 200, {
      report: {
        taxPeriod: report.taxPeriod,
        objectCode: report.objectCode,
        periods: month.periods,
        pendingPeriodCount: month.pendingPeriodCount,
        policy: {
          versionId: lookup.versionId,
          effectiveFrom: lookup.effectiveFrom,
          source: lookup.policy.source,
        },
        // Section 7.6: whether the employer-paid BPJS Kesehatan premium is part of
        // the gross of this masa pajak, and under which PPH21_SETTINGS version.
        settings: {
          versionId: settings.versionId,
          employerHealthPremiumTaxable: settings.settings.employerHealthPremiumTaxable,
        },
        totals: {
          ...report.totals,
          gross: String(report.totals.gross),
          tax: String(report.totals.tax),
          employerHealthPremium: String(report.totals.employerHealthPremium),
          employerRiskPremium: String(report.totals.employerRiskPremium),
        },
        rows: report.rows.map((row) => ({
          ...row,
          gross: String(row.gross),
          tax: row.tax === null ? null : String(row.tax),
          employerHealthPremium: String(row.employerHealthPremium),
          employerRiskPremium: String(row.employerRiskPremium),
          note: pph21RowNote(row),
        })),
      },
    });
  });

  app.get("/payroll/periods/:periodId/variance", async (request, reply) => {
    // Names a person and the amounts that moved for them: a per-person figure (section 7.3).
    const actor = await requireAnyPermission(request, reply, PER_PERSON_READER_PERMISSIONS);
    if (!actor) return;

    const params = periodParams.safeParse(request.params);
    if (!params.success) {
      return send(reply, 400, { code: "PAYROLL_INVALID_QUERY", message: "Identifier periode tidak valid." });
    }
    const period = await getPeriod(pool, params.data.periodId);
    if (!period) {
      return send(reply, 404, { code: "PAYROLL_PERIOD_NOT_FOUND", message: "Periode tidak ditemukan." });
    }
    if (!APPROVED_ONWARDS.includes(period.state) && !buildsFigures(actor)) {
      return send(reply, 409, {
        code: "PAYROLL_NOT_APPROVED_YET",
        message: "Perbandingan periode baru dapat dibaca setelah periode disahkan.",
      });
    }

    const previousId = await previousPeriodId(pool, period.id);
    if (previousId === null) {
      // The first period has nothing to compare against, which is an answer
      // rather than an error.
      return send(reply, 200, { previousPeriodId: null, threshold: null, variances: [], employees: [] });
    }

    const threshold = await varianceThreshold(period.payDate);
    const variances = await buildVariance(pool, period.id, previousId, threshold);
    await recordSensitiveRead(actor.accountId, period.id, "period_variance", variances.length);
    // Only the people a variance row is actually about. An actor may hold
    // payroll.calculate, which opens this comparison but not the result list,
    // so naming the whole period here would hand them a roster they cannot
    // read anywhere else.
    const named = new Set(variances.map((row) => row.employmentId));
    const identities = (await listEmploymentIdentities(pool, period.id)).filter((entry) =>
      named.has(entry.employmentId),
    );
    return send(reply, 200, { previousPeriodId: previousId, threshold, variances, employees: identities });
  });

  app.post("/payroll/periods/:periodId/payslips", async (request, reply) => {
    const actor = await requirePermission(request, reply, "payroll.periods.manage");
    if (!actor) return;

    const params = periodParams.safeParse(request.params);
    if (!params.success) {
      return send(reply, 400, { code: "PAYROLL_INVALID_QUERY", message: "Identifier periode tidak valid." });
    }
    const period = await getPeriod(pool, params.data.periodId);
    if (!period) {
      return send(reply, 404, { code: "PAYROLL_PERIOD_NOT_FOUND", message: "Periode tidak ditemukan." });
    }
    // Section 6: slips are drafted once the payment is confirmed. Drafting them
    // earlier would put a figure in front of an employee that nobody has paid.
    if (period.state !== "PAYMENT_CONFIRMED" && period.state !== "PUBLISHED") {
      return send(reply, 409, {
        code: "PAYROLL_STATE_CONFLICT",
        message: `Slip baru dapat disiapkan setelah pembayaran dikonfirmasi; periode ini ${period.state}.`,
      });
    }

    const outcome = await draftPayslipsFromPeriod(pool, period.id, actor.accountId);
    if (!outcome.ok) {
      return send(reply, 409, {
        code: outcome.code,
        message:
          outcome.code === "PAYROLL_BLOCKERS_PRESENT"
            ? `Periode masih memiliki ${outcome.blockerCount} blocker; slip tidak disiapkan.`
            : outcome.code === "PAYROLL_STATE_CONFLICT"
              ? `Periode berubah menjadi ${outcome.state} saat slip disiapkan; muat ulang lalu coba lagi.`
              : outcome.code === "PAYSLIP_LAYOUT_POLICY_INVALID"
                ? `Isi kebijakan PAYSLIP_LAYOUT yang berlaku tidak sesuai bentuk yang dibutuhkan: ${outcome.message}. Slip tidak disiapkan.`
                : "Periode belum memiliki hasil yang dapat dijadikan slip.",
      });
    }

    // Drafting is where payroll stops. Publishing is a separate call that asks
    // for payslips.publish, so the decision to show a slip stays where PAY-002
    // put it.
    return send(reply, 200, {
      drafted: outcome.drafted,
      revised: outcome.revised,
      alreadyCurrent: outcome.alreadyCurrent,
      importConflicts: outcome.importConflicts,
    });
  });

  app.post("/payroll/periods/:periodId/payslips/publish", async (request, reply) => {
    // payslips.publish, not a payroll permission: showing a slip to an employee
    // is the PAY-002 decision, and payroll does not take it over by calculating.
    const actor = await requirePermission(request, reply, "payslips.publish");
    if (!actor) return;

    const params = periodParams.safeParse(request.params);
    if (!params.success) {
      return send(reply, 400, { code: "PAYROLL_INVALID_QUERY", message: "Identifier periode tidak valid." });
    }

    const outcome = await publishPayslipsOfPeriod(pool, params.data.periodId, actor.accountId);
    if (!outcome.ok) {
      return send(reply, 409, {
        code: outcome.code,
        message:
          outcome.code === "PAYROLL_STATE_CONFLICT"
            ? `Periode berstatus ${outcome.state}; slip hanya dapat diterbitkan setelah pembayaran dikonfirmasi.`
            : "Tidak ada slip draft dari periode ini untuk diterbitkan.",
      });
    }
    return send(reply, 200, { published: outcome.published });
  });

  // PAY-005: the readiness check, any time, for a month or for one monthly period.
  app.get("/payroll/readiness", async (request, reply) => {
    const actor = await requireAnyPermission(request, reply, READINESS_READER_PERMISSIONS);
    if (!actor) return;

    const query = readinessQuery.safeParse(request.query ?? {});
    if (!query.success) {
      return send(reply, 400, {
        code: "PAYROLL_INVALID_QUERY",
        message: query.error.issues[0]?.message ?? "Parameter tidak valid.",
      });
    }

    let scope: ReadinessScope;
    let periodRef: { periodId: string; state: string } | null = null;
    let periodMonth: string;
    if (query.data.periodId) {
      const period = await getPeriod(pool, query.data.periodId);
      if (!period) {
        return send(reply, 404, { code: "PAYROLL_PERIOD_NOT_FOUND", message: "Periode tidak ditemukan." });
      }
      if (period.kind === "THR") {
        return send(reply, 409, {
          code: "PAYROLL_READINESS_NOT_APPLICABLE",
          message: "Pemeriksaan kesiapan data berlaku untuk periode gaji bulanan, bukan periode THR.",
        });
      }
      scope = {
        legalEntityKey: period.legalEntityKey,
        periodStart: period.periodStart,
        periodEnd: period.periodEnd,
        payDate: period.payDate,
      };
      periodRef = { periodId: period.id, state: period.state };
      periodMonth = period.periodMonth;
    } else {
      periodMonth = `${query.data.month!}-01`;
      const existing = await findRegularPeriod(pool, periodMonth);
      if (existing) {
        scope = {
          legalEntityKey: existing.legalEntityKey,
          periodStart: existing.periodStart,
          periodEnd: existing.periodEnd,
          payDate: existing.payDate,
        };
        periodRef = { periodId: existing.periodId, state: existing.state };
      } else {
        scope = defaultScope(periodMonth);
      }
    }

    const report = await checkPayrollReadiness(pool, scope);

    if (query.data.format === "csv") {
      // Names and finding codes leave HCIS in this file, so the export is recorded.
      const client = await pool.connect();
      try {
        await writeAudit(client, {
          actorAccountId: actor.accountId,
          action: "payroll.readiness.exported",
          periodId: periodRef?.periodId ?? null,
          payload: { pay_date: scope.payDate, row_count: report.rows.length },
        });
      } finally {
        client.release();
      }
      reply.header("Content-Type", "text/csv; charset=utf-8");
      reply.header(
        "Content-Disposition",
        `attachment; filename="kesiapan-payroll-${periodMonth.slice(0, 7)}.csv"`,
      );
      return send(reply, 200, readinessToCsv(report));
    }

    return send(reply, 200, {
      scope: {
        periodId: periodRef?.periodId ?? null,
        periodState: periodRef?.state ?? null,
        periodMonth,
        ...scope,
      },
      report,
    });
  });

  // PAY-007: what a scale change or a raise would cost, per employee and per unit. Read-only: it
  // runs the engine on today's data twice and stores nothing but the audit of who looked.
  app.post("/payroll/salary-simulation", async (request, reply) => {
    const actor = await requireAnyPermission(request, reply, PER_PERSON_READER_PERMISSIONS);
    if (!actor) return;

    const body = salarySimulationBody.safeParse(request.body ?? {});
    if (!body.success) {
      return send(reply, 400, {
        code: "PAYROLL_INVALID_SIMULATION",
        message: body.error.issues[0]?.message ?? "Skenario simulasi tidak valid.",
      });
    }

    const periodMonth = `${body.data.month}-01`;
    const existing = await findRegularPeriod(pool, periodMonth);
    const scope: ReadinessScope = existing
      ? {
          legalEntityKey: existing.legalEntityKey,
          periodStart: existing.periodStart,
          periodEnd: existing.periodEnd,
          payDate: existing.payDate,
        }
      : defaultScope(periodMonth);
    const input = await loadReadinessInput(pool, scope);
    if (!input.policy.ok) {
      return send(reply, 409, {
        code: "PAYROLL_POLICY_UNAVAILABLE",
        message: "Kebijakan payroll untuk tanggal bayar ini belum lengkap, jadi simulasi tidak bisa dihitung.",
        problems: input.policy.problems,
      });
    }
    // The period report groups pay by the profile's unit_ref; name those units for the same grouping.
    const payrollUnitIds = [...new Set(input.employments
      .map((facts) => facts.engineProfile?.unitRef ?? null)
      .filter((id): id is string => id !== null && /^[0-9a-f-]{36}$/i.test(id)))];
    const payrollUnits = payrollUnitIds.length === 0
      ? []
      : (await pool.query<{ id: string; name: string }>(
        "SELECT id, name FROM organizational_units WHERE id = ANY($1::uuid[])",
        [payrollUnitIds],
      )).rows;
    const report = simulateSalaryChange(
      input,
      input.policy.policy,
      body.data.scenario,
      new Map(payrollUnits.map((unit) => [unit.id, unit.name])),
    );

    // Per-person pay is read here, so every look is recorded, like the period reports (section 7.3).
    const client = await pool.connect();
    try {
      await writeAudit(client, {
        actorAccountId: actor.accountId,
        action: body.data.format === "csv" ? "payroll.salary_simulation.exported" : "payroll.salary_simulation.read",
        periodId: existing?.periodId ?? null,
        payload: {
          ...simulationAuditPayload(report),
          ...(body.data.format === "csv" ? { view: body.data.view } : {}),
        },
      });
    } finally {
      client.release();
    }

    if (body.data.format === "csv") {
      const units = body.data.view === "units";
      reply.header("Content-Type", "text/csv; charset=utf-8");
      reply.header(
        "Content-Disposition",
        `attachment; filename="simulasi-gaji-${units ? "unit" : "pegawai"}-${body.data.month}.csv"`,
      );
      return send(reply, 200, units
        ? simulationToCsv(simulationUnitsCsvRows(report), null)
        : simulationToCsv(simulationEmployeesCsvRows(report), 0));
    }
    const { page, pageSize, unitId } = body.data;
    const rows = unitId === undefined
      ? report.rows
      : report.rows.filter((row) => row.unitId === (unitId === "none" ? null : unitId));
    return send(reply, 200, {
      scope: { periodId: existing?.periodId ?? null, periodMonth, ...scope },
      report: { ...report, rows: rows.slice((page - 1) * pageSize, page * pageSize) },
      rowsPage: { page, pageSize, total: rows.length },
    });
  });

  app.post("/payroll/periods/:periodId/transitions", async (request, reply) => {
    const actor = await requireReader(request, reply);
    if (!actor) return;

    const params = periodParams.safeParse(request.params);
    const body = transitionBody.safeParse(request.body ?? {});
    if (!params.success || !body.success) {
      return send(reply, 400, {
        code: "PAYROLL_INVALID_TRANSITION",
        message: "Tindakan atau identifier periode tidak valid.",
      });
    }

    const period = await getPeriod(pool, params.data.periodId);
    if (!period) {
      return send(reply, 404, { code: "PAYROLL_PERIOD_NOT_FOUND", message: "Periode tidak ditemukan." });
    }

    const reason = body.data.reason ?? null;
    const decision = decideTransition(body.data.action, snapshotOf(period), actor, reason);
    if (!decision.allowed) {
      const status = decision.refusal.code === "PAYROLL_FORBIDDEN" ? 403 : 409;
      return send(reply, status, decision.refusal);
    }

    // PAY-005 R1: a monthly period opens only when no employee it will pay has a blocking
    // data finding. R8: the same check runs again on submission, because a profile or an
    // employment changed after the last calculation leaves no blocker on the stored results
    // (only an input change makes a calculation stale). Checked after the lifecycle decision,
    // so only an actor who may take the action triggers it, and recorded either way with
    // counts only (specification section 8).
    const gated = body.data.action === "start_collecting" || body.data.action === "submit";
    if (gated && period.kind !== "THR") {
      const report = await checkPayrollReadiness(pool, {
        legalEntityKey: period.legalEntityKey,
        periodStart: period.periodStart,
        periodEnd: period.periodEnd,
        payDate: period.payDate,
      });
      // R8: on submission, also whether anyone joined or left the population since the last
      // calculation; counts only, like the rest of the payload.
      const drift = body.data.action === "submit" ? await populationDrift(pool, period.id, report) : null;
      // R10: and whether an employment that stayed in the period changed under the last
      // calculation (an end date in the period, another term, a profile changed); counts only.
      const masterDrift = body.data.action === "submit" ? await masterDataDrift(pool, period.id, period.payDate, period.periodEnd) : null;
      const client = await pool.connect();
      try {
        await writeAudit(client, {
          actorAccountId: actor.accountId,
          action: "payroll.period.readiness_checked",
          periodId: period.id,
          payload: {
            ...readinessAuditPayload(report),
            transition: body.data.action,
            ...(drift ? { population_added: drift.added, population_removed: drift.removed } : {}),
            ...(masterDrift ? { master_data_changed: masterDrift.changed } : {}),
          },
        });
      } finally {
        client.release();
      }
      if (!report.canOpen) {
        const people = report.summary.blocking;
        const periodLevel = report.periodFindings.filter((finding) => finding.severity === "BLOCKING").length;
        const opening = body.data.action === "start_collecting";
        const refused = opening ? "Periode belum dapat dibuka" : "Periode belum dapat diajukan";
        return send(reply, 409, {
          code: "PAYROLL_READINESS_BLOCKED",
          message:
            people > 0
              ? `${refused}: ${people} pegawai masih memiliki data penghalang. Perbaiki lewat layar Kesiapan Data Payroll${opening ? "" : ", lalu hitung ulang"}.`
              : `${refused}: kebijakan payroll untuk tanggal gajian belum lengkap.`,
          readiness: {
            blockingEmployees: people,
            blockingFindings: report.summary.blockingFindings,
            periodBlockingFindings: periodLevel,
            warningFindings: report.summary.warningFindings,
          },
        });
      }
      if (drift && drift.added + drift.removed > 0) {
        const parts = [
          drift.added > 0 ? `${drift.added} pegawai belum dihitung` : null,
          drift.removed > 0 ? `${drift.removed} pegawai tidak lagi ikut periode ini` : null,
        ].filter((part): part is string => part !== null);
        return send(reply, 409, {
          code: "PAYROLL_CALCULATION_STALE",
          message: `Data kepegawaian berubah sesudah perhitungan terakhir: ${parts.join(", ")}. Hitung ulang periode lebih dulu.`,
          population: drift,
        });
      }
      if (masterDrift && masterDrift.changed > 0) {
        return send(reply, 409, {
          code: "PAYROLL_CALCULATION_STALE",
          message: masterDataDriftMessage(masterDrift),
          masterData: masterDrift,
        });
      }
    }

    // Calculating is the one action that does work of its own before the state
    // moves: the results it writes are what the next transitions are judged on.
    if (body.data.action === "calculate") {
      const outcome = await calculatePeriod(
        pool,
        {
          id: period.id,
          legalEntityKey: period.legalEntityKey,
          periodStart: period.periodStart,
          periodEnd: period.periodEnd,
          payDate: period.payDate,
          kind: period.kind,
          holidayDate: period.holidayDate,
        },
        actor.accountId,
        period.version,
        {
          employeeLoanDeduction: config.LOAN_PAYROLL_DEDUCTION_ENABLED === "1",
          reimbursementHandoff: config.REIMBURSEMENT_PAYROLL_HANDOFF_ENABLED === "1",
        },
      );
      if (outcome.thrPayDateLate) {
        return send(reply, 409, {
          code: "PAYROLL_THR_PAY_DATE_LATE",
          message: `THR harus dibayar paling lambat ${outcome.thrPayDateLate.latestPayDate} menurut kebijakan THR; ubah tanggal bayar periode.`,
          latestPayDate: outcome.thrPayDateLate.latestPayDate,
        });
      }
      if (outcome.conflict) {
        return send(reply, 409, {
          code: "PAYROLL_STATE_CONFLICT",
          message: "Periode berubah saat perhitungan dimulai; muat ulang lalu coba lagi.",
        });
      }
      if (outcome.policyProblems.length > 0) {
        return send(reply, 409, {
          code: "PAYROLL_POLICY_MISSING",
          message: "Kebijakan payroll belum lengkap untuk tanggal gajian periode ini.",
          problems: outcome.policyProblems,
        });
      }
    }

    const result = await applyTransition(pool, {
      periodId: period.id,
      action: body.data.action,
      nextState: decision.nextState,
      auditAction: decision.auditAction,
      actorAccountId: actor.accountId,
      reason,
      expectedVersion: period.version,
      blockerCount: period.blockerCount,
      fromState: period.state,
    });

    if (!result.applied && result.refusal) {
      return send(reply, 409, result.refusal);
    }
    if (!result.applied) {
      return send(reply, 409, {
        code: "PAYROLL_STATE_CONFLICT",
        message: "Periode berubah saat permintaan ini diproses; muat ulang lalu coba lagi.",
      });
    }

    const refreshed = await getPeriod(pool, period.id);
    return send(reply, 200, {
      period: refreshed ? periodView(refreshed, actor) : result.period,
      applied: true,
    });
  });
}
