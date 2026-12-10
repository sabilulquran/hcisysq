// EMP-005 / EMP-006 Package 1 S5 and S6: the employment actions (spec §5, §6,
// §11, §12). Contract actions (HIRE, CONTRACT_EXTENSION, CATEGORY_CHANGE,
// TERMINATION) and career actions (PLACEMENT, TRANSFER, PROMOTION, DEMOTION)
// are recorded here; reversal follows in S7. Every rule is the planner's;
// this file authenticates, loads history, persists the plan in one transaction,
// and maps a typed domain failure to its HTTP code.
//
// Actions need mode AUTHORITATIVE (spec §8.1): in OFF and SHADOW the register
// and the read screens work, but nothing may be recorded.

import { randomUUID } from "node:crypto";

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";

import type { ApiConfig } from "../../config/env.js";
import { OUTSIDE_HCIS_CODE, OUTSIDE_HCIS_MESSAGE } from "../employees/management-scope.js";
import type { EmploymentPermission } from "../auth/permissions.js";
import { AUTH_COOKIE_NAME, AuthService, readCookie, type AuthPrincipal } from "../auth/service.js";
import {
  DEFAULT_EMPLOYMENT_POLICY as policy,
  EmploymentDomainError,
  addDays,
  applyPlan,
  isIsoDate,
  planEmploymentAction,
  resolveEmployment,
  type ActionInput,
  type ActionPlan,
  type EmploymentFailureCode,
  type EmploymentHistory,
  type PositionRef,
  type UnitRef,
} from "./domain/index.js";
import {
  EmploymentVersionConflict,
  findActionByIdempotencyKey,
  loadDecisionDocumentRefs,
  loadReferenceExistence,
  persistAction,
} from "./infrastructure/postgres-action-store.js";
import { classificationOn } from "../organization/job-classification-service.js";
import { audit, getRolloutMode, jakartaToday, loadHistories } from "./infrastructure/postgres-employment-store.js";
import { buildActionBasis, diffActionBasis, type ActionBasis } from "./domain/action-basis.js";

/** HTTP status per typed domain failure (spec §12). */
export const STATUS_BY_CODE: Readonly<Record<EmploymentFailureCode, number>> = {
  EMPLOYMENT_FORBIDDEN: 403,
  EMPLOYMENT_SELF_ACTION_FORBIDDEN: 403,
  EMPLOYMENT_EFFECTIVE_DATE_REQUIRED: 400,
  EMPLOYMENT_NOT_ACTIVE: 409,
  EMPLOYMENT_ALREADY_ACTIVE: 409,
  EMPLOYMENT_OVERLAP: 409,
  EMPLOYMENT_ACTION_OUT_OF_ORDER: 409,
  EMPLOYMENT_BACKDATE_NOT_ALLOWED: 403,
  EMPLOYMENT_BACKDATE_REASON_REQUIRED: 400,
  EMPLOYMENT_REFERENCE_INVALID: 422,
  EMPLOYMENT_CROSS_ENTITY_UNSUPPORTED: 422,
  EMPLOYMENT_TERM_END_REQUIRED: 400,
  EMPLOYMENT_TERM_INVALID: 422,
  EMPLOYMENT_REASON_REQUIRED: 400,
  EMPLOYMENT_WARNINGS_NOT_ACKNOWLEDGED: 409,
  EMPLOYMENT_ACTION_NOT_REVERSIBLE: 409,
  EMPLOYMENT_BASELINE_MISSING: 409,
  DECISION_DOCUMENT_REQUIRED: 422,
  DECISION_DOCUMENT_KIND_INVALID: 422,
  DECISION_DOCUMENT_EMPLOYEE_MISMATCH: 422,
  DECISION_DOCUMENT_LINK_NOT_ALLOWED: 409,
  PK_TERM_MISMATCH: 422,
};

const isoDate = z.string().refine(isIsoDate);
const category = z.enum(["TETAP", "KONTRAK", "KONTRAK_HONORER", "MAGANG", "PERCOBAAN", "LEPAS"]);
/**
 * Package 1 records placements against the legacy unit/position tables, the
 * same ones the nine projected `employees` columns point at. ORG-004 stable
 * keys are not accepted: until a mapping from node key to legacy unit is
 * agreed, projecting one would quietly clear an employee's unit for every
 * legacy consumer, and the import guard would stop import from restoring it.
 */
const placementBody = z.object({
  unitId: z.string().uuid(),
  positionId: z.string().uuid().nullish(),
  jobTitleLabel: z.string().trim().min(1).max(200),
  // ORG-011: optional. Absent or null means the seat's own classification applies; a code
  // here overrides it for this person. It is a payroll key and carries no authority.
  jobClassificationCode: z.string().trim().regex(/^[A-Z][A-Z0-9_]{0,47}$/).nullish(),
}).strict();

/**
 * EMP-015: the basis the preview handed out, sent back with the record request. Optional so an
 * API client that never previews keeps working; the dialog always sends it.
 */
const actionBasisBody = z.object({
  employeeStatus: z.string().max(40).nullable(),
  employments: z.array(z.object({ id: z.string().uuid(), version: z.number().int().min(0) }).strict()).max(50),
  latestActionId: z.string().uuid().nullable(),
  // Names are not capped here: the server's own basis carries whatever the unit table holds, and
  // the request body limit bounds them anyway.
  unit: z.object({ id: z.string().uuid(), name: z.string().nullable() }).strict().nullable(),
  position: z.object({ id: z.string().uuid(), name: z.string().nullable() }).strict().nullable(),
  documents: z.array(z.object({ id: z.string().uuid(), terms: z.string().max(400).nullable() }).strict()).max(10),
}).strict();

const common = {
  basis: actionBasisBody.optional(),
  reasonNote: z.string().trim().max(1000).nullish(),
  documentIds: z.array(z.string().uuid()).max(10).optional(),
  acknowledgedWarnings: z.array(z.enum(["BACKDATED", "TERM_GAP", "CONTRACT_DURATION_LONG", "PROBATION_DURATION_LONG"])).optional(),
};

/** EMP-006 §5: a career move always lands on a primary placement. */
const careerReasonCodes = z.enum(["RESTRUKTURISASI", "KINERJA", "DISIPLIN", "PERMINTAAN_PEGAWAI", "KEBUTUHAN_ORGANISASI", "LAINNYA"]);

const actionBody = z.discriminatedUnion("actionType", [
  z.object({
    actionType: z.literal("HIRE"),
    effectiveOn: isoDate,
    category,
    termEndOn: isoDate.nullish(),
    staffType: z.enum(["PENDIDIK", "KEPENDIDIKAN"]).nullish(),
    contractReference: z.string().trim().max(200).nullish(),
    placement: placementBody,
    ...common,
  }),
  z.object({
    actionType: z.literal("CONTRACT_EXTENSION"),
    effectiveOn: isoDate,
    termEndOn: isoDate,
    contractReference: z.string().trim().max(200).nullish(),
    ...common,
  }),
  z.object({
    actionType: z.literal("CATEGORY_CHANGE"),
    effectiveOn: isoDate,
    category,
    termEndOn: isoDate.nullish(),
    contractReference: z.string().trim().max(200).nullish(),
    ...common,
  }),
  z.object({
    actionType: z.literal("PLACEMENT"),
    effectiveOn: isoDate,
    placement: placementBody.extend({ kind: z.enum(["PRIMARY", "ADDITIONAL"]).default("PRIMARY") }),
    ...common,
  }),
  z.object({
    actionType: z.literal("PLACEMENT_END"),
    effectiveOn: isoDate,
    /** The additional duty to end; the primary placement is ended by a career move. */
    placementId: z.string().uuid(),
    ...common,
  }),
  z.object({
    actionType: z.enum(["TRANSFER", "PROMOTION", "DEMOTION"]),
    effectiveOn: isoDate,
    placement: placementBody,
    reasonCode: careerReasonCodes.nullish(),
    ...common,
  }),
  z.object({
    actionType: z.literal("TERMINATION"),
    lastDayOn: isoDate,
    reasonCode: z.enum(["RESIGN", "KONTRAK_BERAKHIR", "PENSIUN", "PEMBERHENTIAN", "MENINGGAL_DUNIA", "LAINNYA"]),
    ...common,
  }),
]);

type ActionBody = z.infer<typeof actionBody>;

const employeeParams = z.object({ employeeId: z.string().uuid() });

function send(reply: FastifyReply, status: number, body: unknown) {
  reply.header("Cache-Control", "no-store");
  return reply.status(status).send(body);
}

function unitRefOf(placement: z.infer<typeof placementBody>): UnitRef {
  return { kind: "LEGACY_UNIT", id: placement.unitId };
}

function positionRefOf(placement: z.infer<typeof placementBody>): PositionRef | null {
  return placement.positionId ? { kind: "LEGACY_POSITION", id: placement.positionId } : null;
}

/**
 * ORG-011: the code of another placement that already fills the same slot on that date.
 *
 * Only placements that are still open and not voided count, and only ones carrying a code of
 * the same family. The same code twice is not a clash: the resolver treats it as one
 * classification stated twice.
 */
async function firstSlotClash(
  pool: Pool,
  history: { placements: Array<{ jobClassificationCode: string | null; effectiveFrom: string; effectiveTo: string | null; voided: boolean }> },
  code: string,
  family: string,
  onDate: string,
): Promise<string | null> {
  const active = history.placements.filter((placement) =>
    !placement.voided
    && placement.jobClassificationCode
    && placement.jobClassificationCode !== code
    && placement.effectiveFrom <= onDate
    && (placement.effectiveTo === null || placement.effectiveTo >= onDate));
  for (const placement of active) {
    const other = await classificationOn(pool, placement.jobClassificationCode!, onDate);
    if (other?.family === family) return other.code;
  }
  return null;
}

export async function registerEmploymentActionRoutes(app: FastifyInstance, pool: Pool, config: ApiConfig) {
  if (!config.AUTH_ENCRYPTION_KEY) throw new Error("AUTH_ENCRYPTION_KEY is required for employment action routes");
  const auth = new AuthService(
    pool,
    config.AUTH_ENCRYPTION_KEY,
    config.AUTH_SESSION_TTL_HOURS,
    config.NODE_ENV === "production",
  );

  async function authenticate(
    request: FastifyRequest,
    reply: FastifyReply,
    permission: EmploymentPermission,
  ): Promise<{ principal: AuthPrincipal; canCorrect: boolean } | null> {
    const session = await auth.getSession(readCookie(request.headers.cookie, AUTH_COOKIE_NAME));
    if (!session) {
      await send(reply, 401, { code: "UNAUTHENTICATED", message: "Sesi tidak ditemukan atau sudah berakhir." });
      return null;
    }
    const context = await auth.getAuthorizationContext(session.principal);
    if (!context.organizationPermissions.includes(permission)) {
      await send(reply, 403, { code: "EMPLOYMENT_FORBIDDEN", message: "Anda tidak memiliki akses untuk tindakan ini." });
      return null;
    }
    return {
      principal: session.principal,
      canCorrect: context.organizationPermissions.includes("employment.correct"),
    };
  }

  /** Actions exist only in AUTHORITATIVE (spec §8.1); preview is an action too. */
  async function requireAuthoritative(reply: FastifyReply): Promise<boolean> {
    const { mode } = await getRolloutMode(pool);
    if (mode !== "AUTHORITATIVE") {
      await send(reply, 409, { code: "EMPLOYMENT_HISTORY_DISABLED", message: "Riwayat kepegawaian belum diaktifkan." });
      return false;
    }
    return true;
  }

  /** The employee linked to the acting account, for the self-action guard. */
  async function actorEmployeeId(principal: AuthPrincipal): Promise<string | null> {
    const result = await pool.query<{ employeeId: string }>(
      `SELECT employee_id AS "employeeId" FROM accounts WHERE id = $1 AND employee_id IS NOT NULL`,
      [principal.id],
    );
    return result.rows[0]?.employeeId ?? null;
  }

  function toActionInput(body: ActionBody, documents: Awaited<ReturnType<typeof loadDecisionDocumentRefs>>): ActionInput {
    const shared = {
      reasonNote: body.reasonNote ?? null,
      documents,
      acknowledgedWarnings: body.acknowledgedWarnings ?? [],
    };
    switch (body.actionType) {
      case "HIRE":
        return {
          ...shared,
          actionType: "HIRE",
          effectiveOn: body.effectiveOn,
          category: body.category,
          termEndOn: body.termEndOn ?? null,
          staffType: body.staffType ?? null,
          contractReference: body.contractReference ?? null,
          placement: {
            kind: "PRIMARY",
            unitRef: unitRefOf(body.placement),
            positionRef: positionRefOf(body.placement),
            jobTitleLabel: body.placement.jobTitleLabel,
            jobClassificationCode: body.placement.jobClassificationCode ?? null,
          },
        };
      case "CONTRACT_EXTENSION":
        return {
          ...shared,
          actionType: "CONTRACT_EXTENSION",
          effectiveOn: body.effectiveOn,
          termEndOn: body.termEndOn,
          contractReference: body.contractReference ?? null,
        };
      case "CATEGORY_CHANGE":
        return {
          ...shared,
          actionType: "CATEGORY_CHANGE",
          effectiveOn: body.effectiveOn,
          category: body.category,
          termEndOn: body.termEndOn ?? null,
          contractReference: body.contractReference ?? null,
        };
      case "PLACEMENT":
        return {
          ...shared,
          actionType: "PLACEMENT",
          effectiveOn: body.effectiveOn,
          placement: {
            kind: body.placement.kind,
            unitRef: unitRefOf(body.placement),
            positionRef: positionRefOf(body.placement),
            jobTitleLabel: body.placement.jobTitleLabel,
            jobClassificationCode: body.placement.jobClassificationCode ?? null,
          },
        };
      case "PLACEMENT_END":
        return {
          ...shared,
          actionType: "PLACEMENT",
          effectiveOn: body.effectiveOn,
          endAdditionalPlacementId: body.placementId,
        };
      case "TRANSFER":
      case "PROMOTION":
      case "DEMOTION":
        return {
          ...shared,
          actionType: body.actionType,
          effectiveOn: body.effectiveOn,
          placement: {
            unitRef: unitRefOf(body.placement),
            positionRef: positionRefOf(body.placement),
            jobTitleLabel: body.placement.jobTitleLabel,
            jobClassificationCode: body.placement.jobClassificationCode ?? null,
          },
          reasonCode: body.reasonCode ?? null,
        };
      case "TERMINATION":
        return { ...shared, actionType: "TERMINATION", lastDayOn: body.lastDayOn, reasonCode: body.reasonCode };
    }
  }

  function describePlan(plan: ActionPlan, history: EmploymentHistory, today: string, basis: ActionBasis) {
    return {
      /** EMP-015: send back with the record request; a change in it fails the action. */
      basis,
      actionType: plan.actionType,
      effectiveOn: plan.effectiveOn,
      reasonCode: plan.reasonCode,
      warnings: plan.warnings,
      previous: plan.previousSnapshot,
      next: plan.newSnapshot,
      documentIds: plan.documentIds,
      expectedVersion: plan.expectedVersion,
      /** The derived state once the action is recorded, not the current one. */
      state: resolveEmployment(applyPlan(history, plan, new Date().toISOString()), today, policy).state,
      /**
       * EMP-006 D-18: a placement records where the employee works; it never
       * writes ORG-004 and never moves approval authority. The dialog shows
       * this on every career move so nobody expects the structure to follow.
       */
      structureNote:
        plan.actionType === "PLACEMENT" || plan.actionType === "TRANSFER"
          || plan.actionType === "PROMOTION" || plan.actionType === "DEMOTION"
          ? "Penempatan ini tidak mengubah Struktur Organisasi maupun kewenangan approval."
          : null,
      /** EMP-005 D-15: when the employee's login account closes, if at all. */
      accountDeactivation:
        plan.actionType === "TERMINATION" && plan.effectiveOn
          ? { willDeactivate: true, onDate: addDays(plan.effectiveOn, 1) }
          : { willDeactivate: false, onDate: null },
    };
  }

  async function prepare(
    request: FastifyRequest,
    reply: FastifyReply,
    mode: "preview" | "record",
    session: { principal: AuthPrincipal; canCorrect: boolean },
    employeeId: string,
  ): Promise<
    | null
    | {
        plan: ActionPlan;
        history: EmploymentHistory;
        body: ActionBody;
        principal: AuthPrincipal;
        today: string;
        basis: ActionBasis;
      }
  > {
    const params = { data: { employeeId } };
    const body = actionBody.safeParse(request.body);
    if (!body.success) {
      await send(reply, 400, { code: "INVALID_EMPLOYMENT_REQUEST", message: "Data tindakan tidak valid." });
      return null;
    }
    if (!(await requireAuthoritative(reply))) return null;

    // A record removed from the master (EMP-001) is read-only history; an
    // action on it would re-project it as an active employee.
    const employee = await pool.query<{ id: string; outside: boolean; status?: string }>(
      `SELECT id, management_scope = 'OUTSIDE_HCIS' AS outside, status
       FROM employees WHERE id = $1 AND removed_at IS NULL`,
      [params.data.employeeId],
    );
    if (!employee.rows[0]) {
      await send(reply, 404, { code: "EMPLOYEE_NOT_FOUND", message: "Pegawai tidak ditemukan." });
      return null;
    }
    // S2B §8.7: BUMY and Pengurus Yayasan records are read-only, so no
    // employment action may be recorded or even previewed against one.
    if (employee.rows[0].outside) {
      await send(reply, 409, { code: OUTSIDE_HCIS_CODE, message: OUTSIDE_HCIS_MESSAGE });
      return null;
    }

    const today = jakartaToday();
    const history =
      (await loadHistories(pool, [params.data.employeeId])).get(params.data.employeeId) ??
      ({ employeeId: params.data.employeeId, employments: [], terms: [], placements: [], actions: [] } satisfies EmploymentHistory);
    if (body.data.actionType !== "HIRE" && history.employments.length === 0) {
      await send(reply, 409, {
        code: "EMPLOYMENT_BASELINE_MISSING",
        message: "Data awal kepegawaian pegawai ini belum tersedia.",
      });
      return null;
    }

    // The planner asks whether a unit and position exist; without an answer a
    // wrong id would only fail on the foreign key, as a 500.
    const placementInput = "placement" in body.data ? body.data.placement : null;
    const references = placementInput
      ? await loadReferenceExistence(pool, placementInput.unitId, placementInput.positionId ?? null)
      : { unit: false, position: false, unitName: null, positionName: null };

    const requestedDocumentIds = body.data.documentIds ?? [];
    const documents = await loadDecisionDocumentRefs(pool, requestedDocumentIds);

    // The planner refuses an action on the actor's own record (403); it is asked here, once, so
    // that refusal wins over EMP-015's comparison below and the audit names the right one.
    const actor = await actorEmployeeId(session.principal);

    // EMP-015: what this action is read against. A record request that brings the basis its
    // preview showed is refused when any of it changed, before the action is planned, so HC is
    // told what changed instead of meeting whatever refusal the new data happens to cause.
    const basis = buildActionBasis({
      employeeStatus: employee.rows[0].status ?? null,
      history,
      unit: placementInput ? { id: placementInput.unitId, name: references.unitName } : null,
      position: placementInput?.positionId ? { id: placementInput.positionId, name: references.positionName } : null,
      documentIds: requestedDocumentIds,
      documents,
    });
    if (mode === "record" && body.data.basis && actor !== params.data.employeeId) {
      const changes = diffActionBasis(body.data.basis, basis, history);
      if (changes.length > 0) {
        try {
          await audit(pool, {
            actorAccountId: session.principal.id,
            action: "employment.action.stale_refused",
            entityType: "employee",
            entityId: params.data.employeeId,
            employeeId: params.data.employeeId,
            payload: { actionType: body.data.actionType, changes: changes.map((change) => change.code) },
          });
        } catch (error) {
          // The refusal stands without its audit row; HC still has to be told what changed.
          request.log.error({ err: error }, "employment.action.stale_refused audit failed");
        }
        await send(reply, 409, {
          code: "EMPLOYMENT_ACTION_STALE",
          message: "Gagal dicatat: data yang dirujuk tindakan ini berubah sejak pratinjau. Aktifkan ulang untuk memakai data terbaru.",
          changes,
        });
        return null;
      }
    }

    // ORG-011: the catalog is effective-dated and lives outside employment, so a code is
    // checked against the day this action takes effect. Without this the code would be stored
    // unchecked and the resolver would raise CLASSIFICATION_NOT_EFFECTIVE later, during a
    // payroll run, far from the operator who typed it.
    const classificationCode = placementInput?.jobClassificationCode ?? null;
    if (classificationCode) {
      const effectiveOn = "effectiveOn" in body.data ? String(body.data.effectiveOn) : today;
      const chosen = await classificationOn(pool, classificationCode, effectiveOn);
      if (!chosen) {
        await send(reply, 400, {
          code: "EMPLOYMENT_CLASSIFICATION_NOT_EFFECTIVE",
          message: `Klasifikasi ${classificationCode} tidak berlaku pada ${effectiveOn}.`,
        });
        return null;
      }
      // The resolver gives one functional and one structural slot, and raises
      // CLASSIFICATION_AMBIGUOUS when two placements fill the same one. That failure would
      // surface during a payroll run, far from whoever typed it, so the collision is refused
      // here instead. SUPPORT fills no slot, so it can never collide.
      if (chosen.family !== "SUPPORT") {
        const clash = await firstSlotClash(pool, history, classificationCode, chosen.family, effectiveOn);
        if (clash) {
          await send(reply, 400, {
            code: "EMPLOYMENT_CLASSIFICATION_AMBIGUOUS",
            message: `Penempatan lain yang berlaku pada ${effectiveOn} sudah memakai klasifikasi ${chosen.family === "FUNCTIONAL" ? "fungsional" : "struktural"} ${clash}.`,
          });
          return null;
        }
      }
    }

    if (documents.length !== requestedDocumentIds.length) {
      await send(reply, 404, { code: "DECISION_DOCUMENT_NOT_FOUND", message: "Dokumen dasar tidak ditemukan." });
      return null;
    }
    try {
      const plan = planEmploymentAction(history, toActionInput(body.data, documents), policy, {
        today,
        actorEmployeeId: actor,
        canCorrect: session.canCorrect,
        mode,
        newId: randomUUID,
        isReferenceValid: (unitRef, positionRef) =>
          (unitRef.kind !== "LEGACY_UNIT" || references.unit)
          && (positionRef === null || positionRef.kind !== "LEGACY_POSITION" || references.position),
      });
      return { plan, history, body: body.data, principal: session.principal, today, basis };
    } catch (error) {
      if (error instanceof EmploymentDomainError) {
        await send(reply, STATUS_BY_CODE[error.code], { code: error.code, message: error.message });
        return null;
      }
      throw error;
    }
  }

  app.post("/admin/employees/:employeeId/employment-actions/preview", async (request, reply) => {
    const session = await authenticate(request, reply, "employment.manage");
    if (!session) return;
    const params = employeeParams.safeParse(request.params);
    if (!params.success) return send(reply, 400, { code: "INVALID_EMPLOYMENT_REQUEST", message: "Pegawai tidak valid." });
    const prepared = await prepare(request, reply, "preview", session, params.data.employeeId);
    if (!prepared) return;
    return send(reply, 200, describePlan(prepared.plan, prepared.history, prepared.today, prepared.basis));
  });

  app.post("/admin/employees/:employeeId/employment-actions", async (request, reply) => {
    // Authentication first: the replay lookup reads recorded actions, so it
    // must never answer an unauthenticated caller.
    const session = await authenticate(request, reply, "employment.manage");
    if (!session) return;
    const params = employeeParams.safeParse(request.params);
    if (!params.success) return send(reply, 400, { code: "INVALID_EMPLOYMENT_REQUEST", message: "Pegawai tidak valid." });

    const idempotencyKey = request.headers["idempotency-key"];
    if (typeof idempotencyKey !== "string" || idempotencyKey.trim().length < 8) {
      return send(reply, 400, {
        code: "IDEMPOTENCY_KEY_REQUIRED",
        message: "Permintaan tindakan membutuhkan header Idempotency-Key.",
      });
    }
    const replay = await findActionByIdempotencyKey(pool, idempotencyKey);
    if (replay) {
      // The same key for another employee is a client bug; answering "already
      // recorded" would drop that second action without anyone noticing.
      if (replay.employeeId !== params.data.employeeId) {
        return send(reply, 409, {
          code: "IDEMPOTENCY_KEY_CONFLICT",
          message: "Kunci idempotensi ini sudah dipakai untuk pegawai lain.",
        });
      }
      return send(reply, 200, { actionId: replay.id, replayed: true });
    }

    const prepared = await prepare(request, reply, "record", session, params.data.employeeId);
    if (!prepared) return;

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await persistAction(client, {
        plan: prepared.plan,
        actorAccountId: prepared.principal.id,
        idempotencyKey,
        reasonNote: prepared.body.reasonNote ?? null,
        acknowledgedWarnings: prepared.body.acknowledgedWarnings ?? [],
        today: prepared.today,
      });
      await client.query("COMMIT");
      return send(reply, 201, {
        actionId: result.actionId,
        replayed: false,
        projection: result.projection,
        deactivatedAccounts: result.deactivatedAccountIds.length,
      });
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // A failed ROLLBACK must not hide the error that caused it.
      }
      if (error instanceof EmploymentVersionConflict) {
        return send(reply, 409, {
          code: "EMPLOYMENT_VERSION_CONFLICT",
          message: "Data berubah sejak Anda membuka halaman. Muat ulang lalu ulangi.",
        });
      }
      const sqlState = (error as { code?: string } | null)?.code;
      if (sqlState === "23505") {
        const existing = await findActionByIdempotencyKey(pool, idempotencyKey);
        if (existing) return send(reply, 200, { actionId: existing.id, replayed: true });
      }
      // The exclusion constraints are the real concurrency defence: two
      // actions racing for the same period lose here, and that is a refusal
      // (spec §12), not a server error.
      if (sqlState === "23P01" || sqlState === "23505") {
        return send(reply, 409, {
          code: "EMPLOYMENT_OVERLAP",
          message: "Periode bertabrakan dengan data yang sudah ada.",
        });
      }
      throw error;
    } finally {
      client.release();
    }
  });
}
