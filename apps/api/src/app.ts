import Fastify from "fastify";
import type { Pool } from "pg";

import type { ApiConfig } from "./config/env.js";
import { createPool } from "./db/pool.js";
import { registerAdmsAdminRoutes } from "./modules/attendance/adms/admin-routes.js";
import { registerAdmsBiometricControlPlaneRoutes } from "./modules/attendance/adms/biometric-control-plane-routes.js";
import { registerAdmsPhysicalParityDeviceRoutes } from "./modules/attendance/adms/physical-parity-device-routes.js";
import { registerAdmsPhysicalParityExtendedRoutes } from "./modules/attendance/adms/physical-parity-extended-routes.js";
import { registerAdmsPhysicalParityObservabilityRoutes } from "./modules/attendance/adms/physical-parity-observability-routes.js";
import { registerAdmsPhysicalParityRegistryUserRoutes } from "./modules/attendance/adms/physical-parity-registry-user-routes.js";
import { registerAdmsPhysicalParityRoutes } from "./modules/attendance/adms/physical-parity-routes.js";
import { registerAdmsIngressRoutes } from "./modules/attendance/adms/routes.js";
import { registerAdmsManagementRoutes } from "./modules/attendance/adms/management-routes.js";
import { registerAdmsWave1AdminRoutes } from "./modules/attendance/adms/wave1-admin-routes.js";
import { registerAdmsWave1OpsRoutes } from "./modules/attendance/adms/wave1-ops-routes.js";
import { registerAdmsWave1RecoveryRoutes } from "./modules/attendance/adms/wave1-recovery-routes.js";
import { registerAdmsWave2AdminRoutes } from "./modules/attendance/adms/wave2-admin-routes.js";
import { registerAdmsWave2MappingAssistantRoutes } from "./modules/attendance/adms/wave2-mapping-assistant-routes.js";
import { registerAdmsWave2UserCorrectionRoutes } from "./modules/attendance/adms/wave2-user-correction-routes.js";
import { registerAdmsWave3AdminRoutes } from "./modules/attendance/adms/wave3-admin-routes.js";
import { registerAttendanceRoutes } from "./modules/attendance/routes.js";
import { registerAttendanceShiftSwapRoutes } from "./modules/attendance/shift-swap-routes.js";
import { registerWorkArrangementRoutes } from "./modules/attendance/work-arrangement-routes.js";
import { registerAttendanceWorkforceRoutes } from "./modules/attendance/workforce-routes.js";
import { registerAccountActivationAdminRoutes } from "./modules/auth/admin-account-activation-routes.js";
import { registerAccountActivationRoutes } from "./modules/auth/activation-routes.js";
import { canonicalCookieHeader, cookieHeaderWithBearerSession } from "./modules/auth/bearer-session.js";
import { isCrossSiteMutation, publicOrigin } from "./modules/auth/csrf.js";
import { readGateCookies, withGateContext } from "./modules/auth/gate.js";
import { AUTH_COOKIE_NAME, AuthError, readCookie } from "./modules/auth/service.js";
import { registerChecklistRoutes } from "./modules/checklists/routes.js";
import { registerChecklistRunner } from "./modules/checklists/runner.js";
import { registerAuthRoutes } from "./modules/auth/routes.js";
import { registerBoardDashboardRoutes } from "./modules/board/dashboard-routes.js";
import { registerEmployeeContactAdminRoutes } from "./modules/employees/admin-employee-contact-routes.js";
import { registerStaffIdentityRoutes } from "./modules/employees/staff-identity-routes.js";
import { registerRoleAdministrationRoutes } from "./modules/auth/role-administration-routes.js";
import { registerGovernanceDecisionRoutes } from "./modules/governance/decision-routes.js";
import { registerGovernancePayrollRoutes } from "./modules/governance/payroll-routes.js";
import { registerGovernanceSummaryRoutes } from "./modules/governance/routes.js";
import { registerEmployeeAdminRoutes } from "./modules/employees/admin-routes.js";
import { registerTemporaryReactivationRoutes } from "./modules/auth/temporary-reactivation-routes.js";
import { registerEmployeeManagementScopeRoutes } from "./modules/employees/employee-management-scope-routes.js";
import { registerEmployeeProfileRoutes } from "./modules/employees/employee-profile-routes.js";
import { registerEmployeeDataChangeRoutes } from "./modules/employees/employee-data-change-routes.js";
import { registerEmployeeSelfProfileRoutes } from "./modules/employees/employee-self-profile-routes.js";
import { registerEmployeeRelationsRoutes } from "./modules/employees/employee-relations-routes.js";
import { registerEmploymentActionRoutes } from "./modules/employment/action-routes.js";
import { registerEmploymentSelfServiceRoutes } from "./modules/employment/self-service-routes.js";
import { registerDecisionDocumentRoutes } from "./modules/employment/decision-document-routes.js";
import { registerEmploymentAdminRoutes } from "./modules/employment/admin-routes.js";
import { registerOrgAccessAdminRoutes } from "./modules/employees/admin-org-access-routes.js";
import { registerManagerAssignmentAdminRoutes } from "./modules/employees/admin-manager-assignment-routes.js";
import { registerLeaveAdminRoutes } from "./modules/leave/admin-routes.js";
import { registerLeaveBalanceLedgerAdminRoutes } from "./modules/leave/balance-ledger-admin-routes.js";
import { registerAttendanceResolutionRoutes } from "./modules/leave/attendance-resolution-routes.js";
import { registerLeaveCalendarAdminRoutes } from "./modules/leave/calendar-admin-routes.js";
import { registerLeaveCriticalPeriodRoutes } from "./modules/leave/critical-period-routes.js";
import { registerEmployeeLeaveRoutes } from "./modules/leave/employee-routes.js";
import { registerPlannedEvidenceRoutes } from "./modules/leave/planned-evidence-routes.js";
import { registerPlannedLeaveRoutes } from "./modules/leave/planned-leave-routes.js";
import { registerLeavePostponementRoutes } from "./modules/leave/postponement-routes.js";
import { registerSpecialLeaveRoutes } from "./modules/leave/special-leave-routes.js";
import { registerPayrollAdminRoutes } from "./modules/payroll/admin-routes.js";
import { registerPayrollRoutes } from "./modules/payroll/routes.js";
import { registerPph21AnnualRoutes } from "./modules/payroll/pph21-annual-routes.js";
import { registerPayslipRoutes } from "./modules/payslips/routes.js";
import { registerNotificationRoutes } from "./modules/notifications/routes.js";
import { registerEmployeeServiceRoutes } from "./modules/services/employee-service-routes.js";
import { registerAnnouncementRoutes } from "./modules/announcements/routes.js";
import { registerJobClassificationRoutes } from "./modules/organization/job-classification-routes.js";
import { registerLetterRoutes } from "./modules/documents/letter-routes.js";
import { registerDocumentRoutes } from "./modules/documents/routes.js";
import { registerEmployeeAssetRoutes } from "./modules/employee-assets/routes.js";
import { registerReportRoutes } from "./modules/reports/routes.js";
import { registerTrainingRoutes } from "./modules/training/routes.js";
import { registerHelpRoutes } from "./modules/help/routes.js";
import { registerEmployeeCardRoutes } from "./modules/employee-cards/routes.js";
import { registerEmployeeDocumentRoutes } from "./modules/employee-documents/routes.js";
import { registerCommitteeRoutes } from "./modules/committees/routes.js";
import { registerTripRoutes } from "./modules/trips/routes.js";
import { registerPerformanceRoutes } from "./modules/performance/routes.js";
import { registerLoanRoutes } from "./modules/loans/routes.js";
import { registerReimbursementRoutes } from "./modules/reimbursements/routes.js";
import { registerRewardRoutes, registerRewardScheduler } from "./modules/rewards/routes.js";
import { registerTripAdvanceRoutes } from "./modules/trip-advances/routes.js";
import { registerMeetingRoutes } from "./modules/meetings/routes.js";
import { registerMeetingRunner } from "./modules/meetings/runner.js";
import { registerReminderEngine } from "./modules/reminders/engine.js";
import { registerReminderRoutes } from "./modules/reminders/routes.js";
import { registerOrganizationAdminRoutes } from "./modules/organization/admin-routes.js";
import { registerMyPositionRoutes } from "./modules/organization/my-position-routes.js";
import { registerOrganizationInformationRoutes } from "./modules/organization/organization-information-routes.js";
import { registerOrganizationDirectoryRoutes } from "./modules/organization-directory/routes.js";
import { registerSystemRoutes } from "./modules/system/routes.js";

// SEC-09: never write credentials or session material to the log.
const LOG_REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  "res.headers[\"set-cookie\"]",
  "*.password",
  "*.token",
  "*.accessToken",
  "*.refreshToken",
  "*.idToken",
  "*.clientSecret",
  "err.detail",
];

// SEC-09: query strings can carry search terms with names; device ingress keeps them for protocol diagnosis.
// EMP-012 §7: an employee card's check code is a bearer of the card's public page; keep it out of the log.
export function logUrl(url: string) {
  if (url.startsWith("/iclock/")) return url;
  const path = url.split("?")[0]!;
  // REWARD-001 §9: a certificate's verification code is a bearer of its public check, too.
  return path
    .replace(/^\/public\/employee-cards\/[^/]+/, "/public/employee-cards/[code]")
    .replace(/^\/public\/rewards\/verify\/[^/]+/, "/public/rewards/verify/[code]");
}

const INTERNAL_ERROR_BODY = {
  code: "INTERNAL_ERROR",
  message: "Terjadi kesalahan di HCIS. Coba lagi beberapa saat.",
};

export function securityHeaders(config: Pick<ApiConfig, "NODE_ENV">): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    // The API serves JSON, files and redirects, never pages: it must not be framed. The page CSP belongs to
    // the SPA static server at the edge (SEC-07 edge part, owner-approved device change).
    "Content-Security-Policy": "frame-ancestors 'none'",
  };
  if (config.NODE_ENV === "production") headers["Strict-Transport-Security"] = "max-age=31536000";
  return headers;
}

export async function createApp(config: ApiConfig, injectedPool?: Pool) {
  const pool = injectedPool ?? createPool(config.DATABASE_URL);
  const app = Fastify({
    logger: config.NODE_ENV !== "test"
      ? {
        redact: { paths: LOG_REDACT_PATHS, censor: "[redacted]" },
        serializers: {
          req: (request) => ({
            method: request.method,
            url: logUrl(request.url),
            host: request.host,
            remoteAddress: request.ip,
            remotePort: request.socket?.remotePort ?? 0,
          }),
        },
      }
      : false,
    trustProxy: true,
  });

  // SEC-07: baseline headers on every API response; a route that sets its own value keeps it.
  app.addHook("onSend", async (_request, reply) => {
    for (const [name, value] of Object.entries(securityHeaders(config))) {
      if (!reply.hasHeader(name)) reply.header(name, value);
    }
    // MOBILE-001: a bearer request carries no Cookie at all, so a cache that keys private
    // responses on the cookie alone would serve one person's answer to another.
    if (!reply.hasHeader("Vary")) reply.header("Vary", "Authorization, Cookie");
  });

  // The same condition every AuthService is built with: Secure cookies, hence `__Host-` names.
  const secureCookies = config.NODE_ENV === "production";

  // SQ-GATE (SQ Hub HUB-IMPL-025 §4.3): every request carries what the gate check needs, and the
  // check itself lives in AuthService.getSession, which every route already goes through. Reading
  // the cookies HERE, before the bearer hook below rewrites the cookie header, is what keeps the
  // rule honest: `browserSessionToken` is the token a real browser sent, so a session resolved
  // from a bearer token, a device or a job is never measured against a browser marker.
  // SEC-11: it is read through canonicalCookieHeader, because under Secure cookies the browser
  // sends the session as `__Host-hcis_session`; reading the bare name from the raw header would
  // find nothing (or a planted pair) and the gate would silently never run.
  //
  // In local auth mode there is no Akun SQ, so there is no gate to be on the wrong side of and no
  // start route to be sent to: no context is bound, and the check does not run. That is the
  // development and break-glass path only; production HCIS is AUTH_MODE=oidc.
  app.addHook("onRequest", (request, _reply, done) => {
    if (config.AUTH_MODE !== "oidc") return done();
    const cookieHeader = request.headers.cookie;
    const canonical = cookieHeader === undefined ? undefined : canonicalCookieHeader(cookieHeader, secureCookies);
    withGateContext(
      {
        cookies: readGateCookies(cookieHeader, config.HCIS_GATE_COOKIE_NAME),
        browserSessionToken: readCookie(canonical ?? cookieHeader, AUTH_COOKIE_NAME),
        ipAddress: request.ip || null,
        userAgent: request.headers["user-agent"]?.slice(0, 500) ?? null,
        onRecheckSuppressed: () => request.log.info({ url: logUrl(request.url) }, "gate.recheck_suppressed"),
      },
      done,
    );
  });

  // SEC-11 + MOBILE-001 §2A.2. Two things, in this order, before any route guard reads a cookie:
  // the credential cookies are canonicalized from their `__Host-` wire names, dropping any
  // unprefixed pair a sibling SQ Suite application could have planted; then the session token from
  // `Authorization: Bearer` is accepted for clients with no cookie jar (the native app), by
  // presenting it as the cookie the API already reads. A real session cookie always wins; see
  // bearer-session.ts for both rules and for why CSRF is unaffected.
  app.addHook("onRequest", async (request) => {
    const cookieHeader = cookieHeaderWithBearerSession(request, secureCookies);
    if (cookieHeader !== undefined) request.headers.cookie = cookieHeader;
  });

  const appOrigin = publicOrigin(config);
  app.addHook("onRequest", async (request, reply) => {
    if (!isCrossSiteMutation(request.method, request.url, request.headers, appOrigin)) return;
    request.log.warn({ method: request.method, url: logUrl(request.url) }, "cross-site mutation rejected");
    return reply.status(403).send({
      code: "CROSS_SITE_REQUEST_REJECTED",
      message: "Permintaan ditolak karena tidak berasal dari aplikasi HCIS.",
    });
  });

  app.addContentTypeParser(
    [
      "application/octet-stream",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "text/csv",
    ],
    { parseAs: "buffer" },
    (_request, body, done) => done(null, body),
  );

  // EMP-005 §8.5: the employment guard is registered before every route, so a
  // plugin context added later cannot escape it. It reads the session cookie in its own
  // root-level onRequest hook, so it must stay BELOW the SEC-11 hook above, which is what
  // canonicalizes that cookie — see auth-host-session-cookie.test.ts.
  await registerTemporaryReactivationRoutes(app, pool, config);
  await registerSystemRoutes(app, pool);
  await registerAdmsPhysicalParityDeviceRoutes(app, pool, config);
  await registerAdmsIngressRoutes(app, pool, config);
  await registerAuthRoutes(app, pool, config);
  await registerAccountActivationRoutes(app, pool, config);
  await registerAccountActivationAdminRoutes(app, pool, config);
  await registerBoardDashboardRoutes(app, pool, config);
  registerGovernanceSummaryRoutes(app, pool, config);
  registerGovernanceDecisionRoutes(app, pool, config);
  registerGovernancePayrollRoutes(app, pool, config);
  await registerEmployeeAdminRoutes(app, pool, config);
  await registerEmployeeManagementScopeRoutes(app, pool, config);
  await registerEmployeeProfileRoutes(app, pool, config);
  await registerEmployeeRelationsRoutes(app, pool, config);
  await registerEmployeeDataChangeRoutes(app, pool, config);
  // EMP-013: the employee's own profile.
  await registerEmployeeSelfProfileRoutes(app, pool, config);
  await registerOrgAccessAdminRoutes(app, pool, config);
  await registerManagerAssignmentAdminRoutes(app, pool, config);
  await registerOrganizationAdminRoutes(app, pool, config);
  // ORG-017: "Jabatan Saya" — kedudukan pegawai sendiri pada bagan terbit.
  await registerMyPositionRoutes(app, pool, config);
  await registerOrganizationInformationRoutes(app, pool, config);
  await registerOrganizationDirectoryRoutes(app, pool, config);
  registerStaffIdentityRoutes(app, pool, config);
  // AUTH-014 F4: registered always, inert unless HCIS_ROLE_ADMIN_ENABLED=1.
  registerRoleAdministrationRoutes(app, pool, config);
  await registerEmployeeContactAdminRoutes(app, pool, config);
  await registerEmploymentAdminRoutes(app, pool, config);
  await registerDecisionDocumentRoutes(app, pool, config);
  await registerEmploymentActionRoutes(app, pool, config);
  await registerEmploymentSelfServiceRoutes(app, pool, config);
  await registerEmployeeAssetRoutes(app, pool, config);
  await registerAttendanceRoutes(app, pool, config);
  await registerAttendanceWorkforceRoutes(app, pool, config);
  await registerAttendanceShiftSwapRoutes(app, pool, config);
  await registerWorkArrangementRoutes(app, pool, config);
  await registerAdmsAdminRoutes(app, pool, config);
  await registerAdmsManagementRoutes(app, pool, config);
  await registerAdmsWave1AdminRoutes(app, pool, config);
  await registerAdmsWave1OpsRoutes(app, pool, config);
  await registerAdmsWave1RecoveryRoutes(app, pool, config);
  await registerAdmsWave2AdminRoutes(app, pool, config);
  await registerAdmsBiometricControlPlaneRoutes(app, pool, config);
  await registerAdmsWave2MappingAssistantRoutes(app, pool, config);
  await registerAdmsWave2UserCorrectionRoutes(app, pool, config);
  await registerAdmsWave3AdminRoutes(app, pool, config);
  await registerAdmsPhysicalParityRoutes(app, pool, config);
  await registerAdmsPhysicalParityExtendedRoutes(app, pool, config);
  await registerAdmsPhysicalParityRegistryUserRoutes(app, pool, config);
  await registerAdmsPhysicalParityObservabilityRoutes(app, pool, config);
  await registerLeaveAdminRoutes(app, pool, config);
  await registerLeaveBalanceLedgerAdminRoutes(app, pool, config);
  await registerLeaveCalendarAdminRoutes(app, pool, config);
  await registerLeaveCriticalPeriodRoutes(app, pool, config);
  await registerEmployeeLeaveRoutes(app, pool, config);
  await registerPlannedLeaveRoutes(app, pool, config);
  await registerLeavePostponementRoutes(app, pool, config);
  await registerPlannedEvidenceRoutes(app, pool, config);
  await registerSpecialLeaveRoutes(app, pool, config);
  await registerAttendanceResolutionRoutes(app, pool, config);
  await registerPayrollAdminRoutes(app, pool, config);
  await registerPayrollRoutes(app, pool, config);
  await registerPph21AnnualRoutes(app, pool, config);
  await registerPayslipRoutes(app, pool, config);
  await registerNotificationRoutes(app, pool, config);
  await registerEmployeeServiceRoutes(app, pool, config);
  // NOTIF-003: reminder preferences (docs/domain/reminders.md §6).
  await registerReminderRoutes(app, pool, config);
  await registerAnnouncementRoutes(app, pool, config);
  await registerJobClassificationRoutes(app, pool, config);
  await registerDocumentRoutes(app, pool, config);
  // DOC-003: outgoing letter numbering register (docs/domain/outgoing-letter-register.md).
  await registerLetterRoutes(app, pool, config);
  await registerTripRoutes(app, pool, config);
  await registerPerformanceRoutes(app, pool, config);
  await registerLoanRoutes(app, pool, config);
  await registerReimbursementRoutes(app, pool, config);
  // REWARD-001: award rounds from the Al-Qur'an scoreboard, and the monthly scheduler (not in tests).
  registerRewardScheduler(app, config, await registerRewardRoutes(app, pool, config));
  await registerTripAdvanceRoutes(app, pool, config);
  await registerTrainingRoutes(app, pool, config);
  await registerReportRoutes(app, pool, config);
  await registerHelpRoutes(app, pool, config);
  await registerEmployeeCardRoutes(app, pool, config);
  await registerEmployeeDocumentRoutes(app, pool, config);
  await registerCommitteeRoutes(app, pool, config);
  await registerMeetingRoutes(app, pool, config);
  // CAL-001 §9.3: reminders and WhatsApp hand-over, inside this process (not in tests).
  registerMeetingRunner(app, pool, config);
  // NOTIF-003 D-01: the reminder engine runs beside the meeting runner, behind the same switch.
  registerReminderEngine(app, pool, config);
  // EMP-014: onboarding, exit clearance and handover checklists from employment actions, and their
  // runner behind the same switch (SQ Hub ADR-0016).
  await registerChecklistRoutes(app, pool, config);
  registerChecklistRunner(app, pool, config);

  app.setErrorHandler((error, request, reply) => {
    // SQ-GATE: the gate check lives inside AuthService.getSession so that no route can forget it,
    // which means it refuses by throwing. Routes that already catch AuthError are unaffected;
    // this gives the same body `{ code, message }` to the ones that do not.
    if (error instanceof AuthError) {
      return reply.status(error.statusCode).send({ code: error.code, message: error.message });
    }
    const databaseError = error as Error & { code?: string; constraint?: string };
    if (
      databaseError.code === "23514" &&
      databaseError.message === "active leave request overlaps another active leave request"
    ) {
      return reply.status(409).send({
        code: "LEAVE_REQUEST_OVERLAP",
        message: "Rentang cuti bertabrakan dengan pengajuan aktif lain.",
      });
    }
    if (
      databaseError.code === "23514" &&
      databaseError.message === "ADMS employee mapping overlaps existing mapping"
    ) {
      return reply.status(409).send({
        code: "ADMS_MAPPING_OVERLAP",
        message: "Masa berlaku PIN ini bertumpuk dengan riwayat hubungan PIN yang sudah ada.",
      });
    }
    if (
      databaseError.code === "23514" &&
      [
        "attendance resolution is already final",
        "attendance resolution is awaiting employee decision",
        "invalid attendance resolution transition",
      ].includes(databaseError.message)
    ) {
      return reply.status(409).send({
        code: "ATTENDANCE_RESOLUTION_STATE_CONFLICT",
        message: "Status penyelesaian kehadiran sudah berubah. Muat ulang sebelum mengambil keputusan.",
      });
    }
    if (
      databaseError.code === "23505" &&
      databaseError.constraint === "leave_request_approval_steps_one_pending_idx"
    ) {
      return reply.status(409).send({
        code: "APPROVAL_STATE_CONFLICT",
        message: "Tahap persetujuan aktif sudah berubah. Muat ulang sebelum mengambil keputusan.",
      });
    }
    if (
      databaseError.code === "23505" &&
      databaseError.constraint === "leave_hajj_one_active_request_idx"
    ) {
      return reply.status(409).send({
        code: "HAJJ_REQUEST_ALREADY_ACTIVE",
        message: "Masih ada pengajuan Cuti Ibadah Haji Wajib yang aktif untuk pegawai ini.",
      });
    }
    if (
      databaseError.code === "23505" &&
      databaseError.constraint === "leave_hajj_final_usage_pkey"
    ) {
      return reply.status(409).send({
        code: "HAJJ_ALREADY_USED",
        message: "Hak Cuti Ibadah Haji Wajib sudah pernah digunakan selama masa kerja.",
      });
    }
    // SEC-10: a 5xx body never carries the internal message; details stay in the log.
    const statusCode = (error as { statusCode?: number }).statusCode ?? 500;
    if (statusCode >= 500) {
      request.log.error({ err: error }, "unhandled request error");
      return reply.status(statusCode).send(INTERNAL_ERROR_BODY);
    }
    return reply.send(error);
  });

  app.addHook("onClose", async () => {
    if (!injectedPool) await pool.end();
  });

  return app;
}
