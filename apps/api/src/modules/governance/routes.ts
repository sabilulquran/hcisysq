import { authorizationHeaderCount } from "../auth/bearer-session.js";
import { randomUUID } from "node:crypto";

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";

import { getOidcRuntimeConfig, isGovernanceSummaryEnabled, type ApiConfig } from "../../config/env.js";
import {
  ApplicationAccessError,
  SqHubApplicationAccessClient,
  type AccessDecisionCode,
  type OrganMembership,
} from "../auth/application-access.js";
import { readBearerToken } from "../organization-directory/machine-auth.js";
import {
  GovernanceAccountDenied as SummaryDenied,
  resolveGovernanceAccount,
  type ResolvedGovernanceAccount,
} from "./account.js";
import { loadBoardAggregates } from "../board/aggregates.js";
import { employeeListQuerySchema, loadOrganEmployeeList } from "./employee-list.js";
import {
  buildGovernanceSummary,
  type EmploymentRolloutMode,
  type EmploymentSpan,
  type PendingDecisions,
} from "./summary.js";
import {
  createGovernanceTokenVerifier,
  GovernanceTokenError,
  type GovernanceIdentity,
  type VerifyGovernanceToken,
} from "./token-verifier.js";

// ORG-010 §3: GET /governance/summary, and ORG-014 GET /governance/employees. Bearer-only, disabled by
// default. The exchanged token is read on these two routes and nowhere else; no session or cookie is created. The token, its claims and the
// response body are never logged or stored.

export interface GovernanceSummaryDependencies {
  verifyToken: VerifyGovernanceToken;
  /** `checkAccess` on the summary route (ORG-010-Q needs SQ Hub's decision code), `isAllowed` elsewhere. */
  applicationAccess: Pick<SqHubApplicationAccessClient, "isAllowed" | "checkAccess">;
  /** ORG-010-Q (DRAFT): SQ Hub's organ-membership fact, asked on the summary route only. */
  organMembership: Pick<SqHubApplicationAccessClient, "checkOrganMembership">;
  applicationKey: string;
  publicOrigin: string;
  /** ORG-014: `azp` values allowed on the employee list (the portal client only, by default). */
  employeeListClients?: ReadonlySet<string>;
  now?: () => Date;
}

const MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: "Token akses tidak ditemukan.",
  INVALID_TOKEN: "Token akses tidak valid.",
  FORBIDDEN_AUDIENCE: "Token akses bukan untuk HCIS.",
  FORBIDDEN_CLIENT: "Token akses tidak berasal dari klien yang diizinkan.",
  JWKS_UNAVAILABLE: "Kunci verifikasi belum dapat dimuat. Coba lagi.",
  OIDC_ACCOUNT_NOT_MAPPED: "Identitas SQ belum dipetakan ke akun HCIS.",
  ACCOUNT_INACTIVE: "Akun HCIS tidak aktif.",
  BOARD_ACCESS_REQUIRED: "Akun ini tidak memiliki akses Panel Organ Yayasan.",
  HCIS_ACCESS_DENIED: "Akses ke HCIS tidak diberikan.",
  APPLICATION_ACCESS_UNAVAILABLE: "Akses HCIS belum dapat diverifikasi. Coba lagi.",
  ORGAN_MEMBERSHIP_UNAVAILABLE: "Keanggotaan Organ Yayasan belum dapat diverifikasi. Coba lagi.",
};

/**
 * ORG-010-Q (amendment 2026-12-24, DRAFT): the refusals SQ Hub's organ-membership fact may lift on
 * the summary route. Reading the summary comes with membership itself, not with Application Access
 * to HCIS (which means "may use HCIS as staff"), so HCIS_ACCESS_DENIED is liftable too, but only
 * for a decision about this person's grant (MEMBERSHIP_LIFTS_DECISION). ACCOUNT_INACTIVE is
 * deliberately absent: an inactive HCIS account is never bypassed. APPLICATION_ACCESS_UNAVAILABLE
 * is absent as well: an outage stays an outage.
 */
const ORGAN_MEMBERSHIP_FALLBACK = new Set(["OIDC_ACCOUNT_NOT_MAPPED", "BOARD_ACCESS_REQUIRED", "HCIS_ACCESS_DENIED"]);
/**
 * SQ Hub refusals about this person's grant: the only HCIS_ACCESS_DENIED a member may read past.
 * APPLICATION_INACTIVE and UNKNOWN_APPLICATION say HCIS itself is off on SQ Hub: everyone is
 * refused then, members included.
 */
const PERSONAL_ACCESS_REFUSAL: ReadonlySet<AccessDecisionCode> = new Set(["NO_GRANT", "GRANT_REVOKED"]);
/** For a member §3.3 never asked about HCIS: HCIS is on, whether or not this person holds a grant. */
const HCIS_ON_DECISION: ReadonlySet<AccessDecisionCode> = new Set(["active_grant", "NO_GRANT", "GRANT_REVOKED"]);
const ORGAN_MEMBERSHIP_BASIS = "ORGAN_MEMBERSHIP";

type ResolvedAccount = ResolvedGovernanceAccount;

function productionDependencies(config: ApiConfig): GovernanceSummaryDependencies {
  const oidc = getOidcRuntimeConfig(config);
  const allowedClients = new Set(
    (config.GOVERNANCE_SUMMARY_ALLOWED_CLIENTS ?? "").split(",").map((value) => value.trim()).filter(Boolean),
  );
  // One client, so the membership check reuses the access check's machine token.
  const hub = new SqHubApplicationAccessClient(
    oidc.issuer, oidc.machineClientId, oidc.machineClientSecret, oidc.applicationAccessUrl,
  );
  return {
    verifyToken: createGovernanceTokenVerifier({
      issuer: oidc.issuer,
      audience: config.GOVERNANCE_SUMMARY_AUDIENCE!,
      allowedClients,
    }),
    applicationAccess: hub,
    organMembership: hub,
    applicationKey: config.GOVERNANCE_SUMMARY_APPLICATION_KEY!,
    employeeListClients: new Set(
      (config.GOVERNANCE_EMPLOYEES_ALLOWED_CLIENTS ?? "sq-organ").split(",").map((value) => value.trim()).filter(Boolean),
    ),
    // detailUrl and attention links live on the HCIS public origin, the one users sign in on.
    publicOrigin: new URL(oidc.redirectUri).origin,
  };
}

export function registerGovernanceSummaryRoutes(
  app: FastifyInstance,
  pool: Pool,
  config: ApiConfig,
  injected?: GovernanceSummaryDependencies,
) {
  const enabled = isGovernanceSummaryEnabled(config);
  const dependencies = enabled ? (injected ?? productionDependencies(config)) : null;

  async function audit(request: FastifyRequest, eventType: string, accountId: string | null, reasonCode: string | null) {
    await pool.query(
      `INSERT INTO auth_audit_events (id, account_id, event_type, ip_address, user_agent, reason_code)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [randomUUID(), accountId, eventType, request.ip ?? null, request.headers["user-agent"] ?? null, reasonCode],
    );
  }

  async function resolveAccount(identity: GovernanceIdentity): Promise<ResolvedAccount> {
    return await resolveGovernanceAccount(pool, dependencies!.applicationAccess, identity);
  }

  /**
   * ORG-010-O: the caller's own pending leave steps. An organ account decides on /board through the
   * account principal (ORG-013); an employee with board access decides in /app/approvals. Age is
   * counted from submission, the only timestamp a step's request carries.
   */
  async function loadPendingDecisions(account: ResolvedAccount): Promise<PendingDecisions | null> {
    const organ = account.principalType === "FOUNDATION_BOARD";
    if (!organ && !account.employeeId) return null;
    // LOAN-002 M3: employee loans join leave here. Under ORG-004 `STRUCTURE` a kasbon reaches the
    // Ketua Yayasan, Bendahara Yayasan and Pembina seats, which organ accounts hold, and counting
    // only leave would leave those steps invisible — the request would simply stop.
    //
    // Each workflow carries its own capability, so the predicate is per branch, not shared: an
    // account that may approve leave but not loans must not see loan steps, and the reverse.
    const result = await pool.query<{ count: number; oldest: Date | null }>(
      `WITH holds AS (
         SELECT rp.permission_key AS capability
           FROM account_role_assignments ara
           JOIN role_permissions rp ON rp.role_id = ara.role_id
          WHERE ara.account_id = $3 AND ara.scope_type = 'organization'
            AND rp.permission_key IN ('leave.governance.approve', 'loans.governance.approve')
            AND (ara.starts_on IS NULL OR ara.starts_on <= (now() AT TIME ZONE 'Asia/Jakarta')::date)
            AND (ara.ends_on IS NULL OR ara.ends_on >= (now() AT TIME ZONE 'Asia/Jakarta')::date)
       ), pending AS (
         SELECT r.submitted_at
           FROM leave_request_approval_steps s
           JOIN leave_requests r ON r.id = s.leave_request_id
          WHERE s.status = 'pending' AND r.status = 'in_review'
            AND ${organ ? "s.approver_account_id = $1" : "s.approver_employee_id = $1"}
            -- An organ account decides only while it holds the governance capability, as the
            -- /leave/approvals inbox requires; otherwise the link would end in 403.
            AND (NOT $2::boolean
                 OR EXISTS (SELECT 1 FROM holds WHERE capability = 'leave.governance.approve'))
         UNION ALL
         SELECT loan.submitted_at
           FROM employee_loan_approval_steps step
           JOIN employee_loans loan ON loan.id = step.loan_id
          WHERE step.status = 'pending' AND loan.status = 'IN_REVIEW'
            AND ${organ ? "step.approver_account_id = $1" : "step.approver_employee_id = $1"}
            AND (NOT $2::boolean
                 OR EXISTS (SELECT 1 FROM holds WHERE capability = 'loans.governance.approve'))
       )
       SELECT count(*)::int AS count, min(submitted_at) AS oldest FROM pending`,
      [organ ? account.id : account.employeeId, organ, account.id],
    );
    const row = result.rows[0];
    return { count: row?.count ?? 0, oldestSubmittedAt: row?.oldest ?? null, path: organ ? "/board" : "/app/approvals" };
  }

  /**
   * ORG-010-Q (DRAFT): a caller refused only for lacking an HCIS mapping, board access or a grant of
   * HCIS on SQ Hub may still read the summary while SQ Hub records them as an active organ member.
   * A grant is not required (the right to read comes with membership), but HCIS must be on: SQ Hub
   * answering APPLICATION_INACTIVE or UNKNOWN_APPLICATION refuses members too, and then membership is
   * not asked. `decision` is SQ Hub's code when §3.3 got as far as asking it (HCIS_ACCESS_DENIED);
   * otherwise SQ Hub is asked here, for a member only. Returns the refusal to send, or null to
   * serve. SQ Hub unreachable or malformed is 503: never an allowance.
   */
  async function organMembershipRefusal(
    identity: GovernanceIdentity, original: SummaryDenied, decision: AccessDecisionCode | null,
  ): Promise<{ statusCode: number; code: string } | null> {
    const hubIdentity = { issuer: identity.issuer, subject: identity.subject };
    const hcisOff = { statusCode: 403, code: "HCIS_ACCESS_DENIED" };
    if (original.code === "HCIS_ACCESS_DENIED" && !(decision && PERSONAL_ACCESS_REFUSAL.has(decision))) return hcisOff;

    let membership: OrganMembership;
    try {
      membership = await dependencies!.organMembership.checkOrganMembership(hubIdentity);
    } catch (error) {
      if (!(error instanceof ApplicationAccessError)) throw error;
      return { statusCode: 503, code: "ORGAN_MEMBERSHIP_UNAVAILABLE" };
    }
    if (!membership.member) return { statusCode: original.statusCode, code: original.code };
    if (original.code === "HCIS_ACCESS_DENIED") return null;

    // Unmapped or without board access: §3.3 stopped before asking SQ Hub about HCIS.
    try {
      decision = (await dependencies!.applicationAccess.checkAccess(hubIdentity)).decision;
    } catch (error) {
      if (!(error instanceof ApplicationAccessError)) throw error;
      return { statusCode: 503, code: "APPLICATION_ACCESS_UNAVAILABLE" };
    }
    return HCIS_ON_DECISION.has(decision) ? null : hcisOff;
  }

  async function loadEmploymentHistory(): Promise<{ mode: EmploymentRolloutMode | null; spans: EmploymentSpan[] }> {
    const mode = await pool.query<{ mode: EmploymentRolloutMode }>("SELECT mode FROM employment_rollout_settings WHERE id = 1");
    const current = mode.rows[0]?.mode ?? null;
    if (current !== "AUTHORITATIVE") return { mode: current, spans: [] };
    const spans = await pool.query<EmploymentSpan>(
      `SELECT to_char(started_on, 'YYYY-MM-DD') AS "startedOn", to_char(ended_on, 'YYYY-MM-DD') AS "endedOn",
              end_basis AS "endBasis", source IN ('BASELINE_FROM_MASTER', 'BASELINE_FROM_IMPORT') AS baseline
       FROM employments WHERE voided_by_action_id IS NULL`,
    );
    return { mode: current, spans: spans.rows };
  }

  async function deny(
    request: FastifyRequest, reply: FastifyReply, statusCode: number, code: string, accountId: string | null,
    eventType = "governance.summary.denied",
  ) {
    await audit(request, eventType, accountId, code);
    return reply.status(statusCode).send({ code, message: MESSAGES[code] ?? "Permintaan ditolak." });
  }

  app.get("/governance/summary", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!dependencies) return reply.status(404).send({ code: "NOT_FOUND", message: "Tidak ditemukan." });

    try {
      // A cookie never authenticates this route; exactly one bearer token is required.
      const token = authorizationHeaderCount(request) === 1 ? readBearerToken(request.headers.authorization) : null;
      if (!token) return await deny(request, reply, 401, "UNAUTHENTICATED", null);

      let identity: GovernanceIdentity;
      try {
        identity = await dependencies.verifyToken(token);
      } catch (error) {
        if (!(error instanceof GovernanceTokenError)) throw error;
        return await deny(request, reply, error.statusCode, error.code, null);
      }

      // `account` is null only when the caller is served on SQ Hub's organ-membership fact (ORG-010-Q);
      // `auditAccountId` is then the mapped account, if any, or null.
      let account: ResolvedAccount | null;
      let auditAccountId: string | null;
      let basis: string | null = null;
      // §3.3 as everywhere, but keeping SQ Hub's decision code for ORG-010-Q.
      const seen: { decision: AccessDecisionCode | null } = { decision: null };
      const recordingAccess = {
        isAllowed: async (hubIdentity: Pick<GovernanceIdentity, "issuer" | "subject">) => {
          const answer = await dependencies.applicationAccess.checkAccess(hubIdentity);
          seen.decision = answer.decision;
          return answer.allowed;
        },
      };
      try {
        account = await resolveGovernanceAccount(pool, recordingAccess, identity);
        auditAccountId = account.id;
      } catch (error) {
        if (!(error instanceof SummaryDenied)) throw error;
        if (!ORGAN_MEMBERSHIP_FALLBACK.has(error.code)) {
          return await deny(request, reply, error.statusCode, error.code, error.accountId);
        }
        const refusal = await organMembershipRefusal(identity, error, seen.decision);
        if (refusal) return await deny(request, reply, refusal.statusCode, refusal.code, error.accountId);
        account = null;
        auditAccountId = error.accountId;
        basis = ORGAN_MEMBERSHIP_BASIS;
      }

      // Membership is a right to read, not to decide: no decisions block without a board account.
      const [aggregates, history, pendingDecisions] = await Promise.all([
        loadBoardAggregates(pool), loadEmploymentHistory(), account ? loadPendingDecisions(account) : Promise.resolve(null),
      ]);
      const summary = buildGovernanceSummary({
        aggregates,
        employmentMode: history.mode,
        employmentSpans: history.spans,
        applicationKey: dependencies.applicationKey,
        publicOrigin: dependencies.publicOrigin,
        now: dependencies.now?.() ?? new Date(),
        pendingDecisions,
      });
      await audit(request, "governance.summary.served", auditAccountId, basis);
      reply.header("Cache-Control", "private, no-store");
      return reply.status(200).send(summary);
    } catch (error) {
      // §7: a database or unexpected error returns 500 without detail. Only the error class/code is
      // logged, never the request headers, claims or summary.
      request.log.error({ errorName: (error as Error)?.name, errorCode: (error as { code?: string })?.code }, "governance summary failed");
      return reply.status(500).send({ code: "INTERNAL_ERROR", message: "Terjadi kesalahan." });
    }
  });

  /**
   * ORG-014: the active employees, with name, NIP, unit, position, employment status and start date
   * only, for a caller with board access. Authenticated exactly as the summary (ORG-010 §3).
   */
  app.get("/governance/employees", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!dependencies) return reply.status(404).send({ code: "NOT_FOUND", message: "Tidak ditemukan." });
    const denied = "governance.employees.denied";

    try {
      const token = authorizationHeaderCount(request) === 1 ? readBearerToken(request.headers.authorization) : null;
      if (!token) return await deny(request, reply, 401, "UNAUTHENTICATED", null, denied);

      let identity: GovernanceIdentity;
      try {
        identity = await dependencies.verifyToken(token);
      } catch (error) {
        if (!(error instanceof GovernanceTokenError)) throw error;
        return await deny(request, reply, error.statusCode, error.code, null, denied);
      }

      // Least privilege: the named list goes to the Portal Organ client, not to every summary client.
      if (!(dependencies.employeeListClients ?? new Set(["sq-organ"])).has(identity.client)) {
        return await deny(request, reply, 403, "FORBIDDEN_CLIENT", null, denied);
      }

      let account: ResolvedAccount;
      try {
        account = await resolveAccount(identity);
      } catch (error) {
        if (!(error instanceof SummaryDenied)) throw error;
        return await deny(request, reply, error.statusCode, error.code, error.accountId, denied);
      }

      const query = employeeListQuerySchema.safeParse(request.query);
      if (!query.success) return reply.status(400).send({ code: "INVALID_QUERY", message: "Parameter tidak valid." });
      const list = await loadOrganEmployeeList(pool, query.data);
      await audit(request, "governance.employees.listed", account.id, null);
      reply.header("Cache-Control", "private, no-store");
      return reply.status(200).send(list);
    } catch (error) {
      request.log.error({ errorName: (error as Error)?.name, errorCode: (error as { code?: string })?.code }, "governance employee list failed");
      return reply.status(500).send({ code: "INTERNAL_ERROR", message: "Terjadi kesalahan." });
    }
  });
}
