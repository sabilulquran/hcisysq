import {
  createRootRoute,
  createRoute,
  createRouter,
  notFound,
  Outlet,
  redirect,
  type ParsedLocation,
} from "@tanstack/react-router";

import { legacyAttendanceRedirects } from "@/lib/attendanceNavigation";
import {
  getCurrentSession,
  getCurrentSessionOutcome,
  landingPath,
  loginSearch,
  sessionRefusalAction,
  type LoginSearch,
} from "@/lib/auth";
import { canAccessAdminPath, canAccessBoard, canAccessEmployeeHcPath } from "@/lib/authorization";
import { AccountActivationPage } from "@/pages/AccountActivationPage";
import { AdminAccessPage } from "@/pages/AdminAccessPage";
import { AdminActivationMonitorPage } from "@/pages/AdminActivationMonitorPage";
import {
  AdminAdmsDeviceBiometricsRoutePage,
  AdminAdmsDeviceCommandsRoutePage,
  AdminAdmsDeviceDataRoutePage,
  AdminAdmsDeviceDiagnosticsRoutePage,
  AdminAdmsDeviceOperationsRoutePage,
  AdminAdmsDeviceMaintenanceRoutePage,
  AdminAdmsDeviceOverviewRoutePage,
  AdminAdmsDeviceSettingsRoutePage,
  AdminAdmsDeviceTransactionsRoutePage,
  AdminAdmsDeviceUsersRoutePage,
} from "@/pages/AdminAdmsDeviceRoutePages";
import { AdminAdmsBackOfficePage } from "@/pages/AdminAdmsBackOfficePage";
import { AdminAdmsGlobalTransactionsPage } from "@/pages/AdminAdmsGlobalTransactionsPage";
import { AdminAdmsDevicesPage } from "@/pages/AdminAdmsDevicesPage";
import { AdminAdmsAuditPage } from "@/pages/AdminAdmsAuditPage";
import { AdminAdmsHealthPage } from "@/pages/AdminAdmsHealthPage";
import { AdminAdmsJobsPage } from "@/pages/AdminAdmsJobsPage";
import { AdminAdmsUsersManagementPage } from "@/pages/AdminAdmsUsersManagementPage";
import { AdminAttendanceActionQueuePage } from "@/pages/AdminAttendanceActionQueuePage";
import { AdminAttendanceCorrectionsPage } from "@/pages/AdminAttendanceCorrectionsPage";
import { AdminAttendanceAssignmentsPage, AdminAttendanceLocationsPage, AdminAttendanceSchedulesPage } from "@/pages/AdminAttendanceConfigPages";
import { AdminAttendanceDailyPage } from "@/pages/AdminAttendanceDailyPage";
import { AdminAttendanceReportPrintPage } from "@/pages/AdminAttendanceReportPrintPage";
import { AdminAttendanceReportsPage } from "@/pages/AdminAttendanceReportsPage";
import { AdminAttendanceShiftSwapsPage } from "@/pages/AdminAttendanceShiftSwapsPage";
import { AdminAttendanceOvertimePage } from "@/pages/AdminAttendanceOvertimePage";
import { AdminAttendanceOvertimeRulesPage } from "@/pages/AdminAttendanceOvertimeRulesPage";
import { AdminAttendanceRosterPage } from "@/pages/AdminAttendanceRosterPage";
import { AdminAttendancePlannerPage } from "@/pages/AdminAttendancePlannerPage";
import { EmployeeTeamOvertimePage } from "@/pages/EmployeeTeamOvertimePage";
import { AdminAttendanceSummaryPage } from "@/pages/AdminAttendanceSummaryPage";
import { AdminComingSoonPage } from "@/pages/AdminComingSoonPage";
import { AdminEmployeeDetailRoutePage } from "@/pages/AdminEmployeeDetailRoutePage";
import { AdminEmployeeImportHistoryPage } from "@/pages/AdminEmployeeImportHistoryPage";
import { AdminChecklistDetailPage, AdminChecklistsPage } from "@/pages/AdminChecklistsPage";
import { AdminDecisionDocumentsPage } from "@/pages/AdminDecisionDocumentsPage";
import { AdminEmploymentConsistencyPage } from "@/pages/AdminEmploymentConsistencyPage";
import { AdminDataChangeRequestsPage } from "@/pages/AdminDataChangeRequestsPage";
import { AdminExpiringCertificatesPage } from "@/pages/AdminExpiringCertificatesPage";
import { AdminEmployeeDocumentsPage } from "@/pages/AdminEmployeeDocumentsPage";
import { EmployeeDocumentTypePage } from "@/pages/EmployeeDocumentTypePage";
import { EmployeeMyPositionPage } from "@/pages/EmployeeMyPositionPage";
import { EmployeeOrganizationPage } from "@/pages/EmployeeOrganizationPage";
import { EmployeeProfilePage } from "@/pages/EmployeeProfilePage";
import { AdminEmployeeImportPage } from "@/pages/AdminEmployeeImportPage";
import { AdminEmployeesPage } from "@/pages/AdminEmployeesPage";
import { AdminLeaveCalendarPage } from "@/pages/AdminLeaveCalendarPage";
import { AdminLeaveConfigurationPage } from "@/pages/AdminLeaveConfigurationPage";
import { AdminLeaveCriticalPeriodsPage } from "@/pages/AdminLeaveCriticalPeriodsPage";
import { AdminOrganizationPage } from "@/pages/AdminOrganizationPage";
import { AdminJobClassificationsPage } from "@/pages/AdminJobClassificationsPage";
import { AdminOrganizationInformationPage } from "@/pages/AdminOrganizationInformationPage";
import { AdminPage } from "@/pages/AdminPage";
import { AdminAnnouncementsPage } from "@/pages/AdminAnnouncementsPage";
import { AdminDocumentsPage } from "@/pages/AdminDocumentsPage";
import { AdminTripsPage } from "@/pages/AdminTripsPage";
import { AdminWorkArrangementsPage } from "@/pages/AdminWorkArrangementsPage";
import { AdminPerformancePage } from "@/pages/AdminPerformancePage";
import { AdminLoansPage } from "@/pages/AdminLoansPage";
import { AdminReimbursementsPage } from "@/pages/AdminReimbursementsPage";
import { AdminRewardsPage } from "@/pages/AdminRewardsPage";
import { AdminTripAdvancesPage } from "@/pages/AdminTripAdvancesPage";
import { AdminTrainingPage } from "@/pages/AdminTrainingPage";
import { AdminHrReportsPage } from "@/pages/AdminHrReportsPage";
import { AdminHelpPage } from "@/pages/AdminHelpPage";
import { AdminEmployeeCardPrintPage } from "@/pages/AdminEmployeeCardPrintPage";
import { AdminEmployeeCardsPage } from "@/pages/AdminEmployeeCardsPage";
import { AdminCommitteesPage } from "@/pages/AdminCommitteesPage";
import { AdminPayrollPage } from "@/pages/AdminPayrollPage";
import { AdminPayrollReferencePage } from "@/pages/AdminPayrollReferencePage";
import { AdminPayrollPph21AnnualPage } from "@/pages/AdminPayrollPph21AnnualPage";
import { AdminPayrollReadinessPage } from "@/pages/AdminPayrollReadinessPage";
import { AdminPayrollSalarySimulationPage } from "@/pages/AdminPayrollSalarySimulationPage";
import { AdminPayrollPeriodPage } from "@/pages/AdminPayrollPeriodPage";
import { AdminPayslipsPage } from "@/pages/AdminPayslipsPage";
import { AdminServicesPage } from "@/pages/AdminServicesPage";
import { EmployeeApprovalsPage } from "@/pages/EmployeeApprovalsPage";
import { EmployeeAssetsPage } from "@/pages/EmployeeAssetsPage";
import { EmployeeChecklistTasksPage } from "@/pages/EmployeeChecklistTasksPage";
import { EmployeeComingSoonPage } from "@/pages/EmployeeComingSoonPage";
import { EmployeeAttendancePage } from "@/pages/EmployeeAttendancePage";
import { EmployeeMobileAttendancePage } from "@/pages/EmployeeMobileAttendancePage";
import { EmployeeAnnouncementsPage } from "@/pages/EmployeeAnnouncementsPage";
import { EmployeeDocumentsPage } from "@/pages/EmployeeDocumentsPage";
import { EmployeeTripsPage } from "@/pages/EmployeeTripsPage";
import { EmployeeWorkArrangementsPage } from "@/pages/EmployeeWorkArrangementsPage";
import { EmployeePerformancePage } from "@/pages/EmployeePerformancePage";
import { EmployeeLoansPage } from "@/pages/EmployeeLoansPage";
import { EmployeeReimbursementsPage } from "@/pages/EmployeeReimbursementsPage";
import { EmployeeRewardsPage } from "@/pages/EmployeeRewardsPage";
import { EmployeeTripAdvancesPage } from "@/pages/EmployeeTripAdvancesPage";
import { EmployeeTrainingPage } from "@/pages/EmployeeTrainingPage";
import { EmployeeHelpPage } from "@/pages/EmployeeHelpPage";
import { EmployeeCardPage } from "@/pages/EmployeeCardPage";
import { PublicCardCheckPage } from "@/pages/PublicCardCheckPage";
import { PublicRewardVerifyPage } from "@/pages/PublicRewardVerifyPage";
import { EmployeeCommitteesPage } from "@/pages/EmployeeCommitteesPage";
import { EmployeeLettersPage } from "@/pages/EmployeeLettersPage";
import { AdminLettersPage } from "@/pages/AdminLettersPage";
import { EmployeeCalendarPage } from "@/pages/EmployeeCalendarPage";
import { EmployeeNotificationsPage } from "@/pages/EmployeeNotificationsPage";
import { EmployeeShiftSwapPage } from "@/pages/EmployeeShiftSwapPage";
import { EmployeeAttendanceResolutionPage } from "@/pages/EmployeeAttendanceResolutionPage";
import { EmployeeDashboardPage } from "@/pages/EmployeeDashboardPage";
import { EmployeeLeavePage } from "@/pages/EmployeeLeavePage";
import { EmployeePayslipsPage } from "@/pages/EmployeePayslipsPage";
import { EmployeePlannedLeavePage } from "@/pages/EmployeePlannedLeavePage";
import { EmployeeSpecialLeavePage } from "@/pages/EmployeeSpecialLeavePage";
import { EmployeeAnnualLeavePage } from "@/pages/EmployeeAnnualLeavePage";
import { EmployeeServicesPage } from "@/pages/EmployeeServicesPage";
import { FoundationBoardPage } from "@/pages/FoundationBoardPage";
import { HcAttendanceResolutionPage } from "@/pages/HcAttendanceResolutionPage";
import { HcLeaveValidationPage } from "@/pages/HcLeaveValidationPage";
import { HcPlannedLeavePage } from "@/pages/HcPlannedLeavePage";
import { LoginPage } from "@/pages/LoginPage";
import { NotFoundPage } from "@/pages/NotFoundPage";
import type { PrincipalType } from "@/types/hcis";

const rootRoute = createRootRoute({
  component: () => <Outlet />,
  notFoundComponent: NotFoundPage,
});

/**
 * SQ-GATE §4.4: a session route REFUSED with a 401 goes straight to the start route — with
 * `periksa=1` when the gate only has to be re-checked, without it otherwise. There is no screen
 * with a "Masuk dengan Akun SQ" button on this path any more. The one exception is a browser that
 * has just come back from Akun SQ carrying a failure marker: then the existing failure screen is
 * shown and nothing starts again, which is what keeps a broken sign-in from looping.
 */
function signInRedirect(location: ParsedLocation, code: string) {
  const action = sessionRefusalAction(code, location.href, typeof window === "undefined" ? "" : window.location.search);
  if (action.kind === "start" && typeof window !== "undefined") window.location.replace(action.href);
  return redirect({ to: "/", search: { returnTo: location.href } });
}

/**
 * The session behind this route, or a redirect.
 *
 * A 401 carries its code to the gate rule above. Anything else — a 500, an edge error, a dropped
 * connection — is not an answer about this session and is not a refusal: the browser stays on the
 * HCIS login entry, exactly as it did before SQ-GATE. §4.4 governs 401s only, and throwing a
 * broken API at Akun SQ would strand people on raw JSON when Akun SQ is unreachable too.
 */
async function requireSession(location: ParsedLocation) {
  const outcome = await getCurrentSessionOutcome();
  if (outcome.kind === "unavailable") throw redirect({ to: "/", search: { returnTo: location.href } });
  if (outcome.kind !== "session") throw signInRedirect(location, outcome.code);
  return outcome.session;
}

async function requirePrincipal(location: ParsedLocation, expected: PrincipalType) {
  const session = await requireSession(location);
  if (session.principal.principalType !== expected) throw notFound();
  return session;
}

async function requireAdminPath(location: ParsedLocation, path: string) {
  const session = await requireSession(location);
  if (!canAccessAdminPath(session, path)) throw notFound();
  return session;
}

async function requireBoardAccess(location: ParsedLocation) {
  const session = await requireSession(location);
  if (!canAccessBoard(session)) throw notFound();
  return session;
}

async function requireEmployeeHcPath(location: ParsedLocation, path: string) {
  const session = await requireSession(location);
  if (!canAccessEmployeeHcPath(session, path)) throw notFound();
  return session;
}

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  validateSearch: (search: Record<string, unknown>): LoginSearch => loginSearch(search),
  beforeLoad: async () => {
    const session = await getCurrentSession();
    if (session) throw redirect({ to: landingPath(session) });
  },
  component: LoginPage,
});

const activationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/activate",
  component: AccountActivationPage,
});

// EMP-012 D-11: the check page a printed card's QR opens; public, no session required.
const publicCardCheckRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/cek/$code",
  component: function PublicCardCheckRouteComponent() {
    const { code } = publicCardCheckRoute.useParams();
    return <PublicCardCheckPage code={code} />;
  },
});

// REWARD-001 §9: the check link printed on an award certificate; public, no session required.
const publicRewardVerifyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/verifikasi/penghargaan/$code",
  component: function PublicRewardVerifyRouteComponent() {
    const { code } = publicRewardVerifyRoute.useParams();
    return <PublicRewardVerifyPage code={code} />;
  },
});

const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeDashboardPage,
});

const employeeAttendanceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/attendance",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeAttendancePage,
});

const employeeMobileAttendanceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/attendance/clock",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeMobileAttendancePage,
});

const employeeShiftSwapRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/attendance/shift-swap",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeShiftSwapPage,
});

// ATT-011-6b-2 Lembur Tim: open to every employee; the API shows only what the signed-in supervisor decides.
const employeeTeamOvertimeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/attendance/team-overtime",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeTeamOvertimePage,
});

const employeeNotificationsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/notifications",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeNotificationsPage,
});

const employeeDocumentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/documents",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeDocumentsPage,
});

const employeeLettersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/letters",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeLettersPage,
});

const employeeWorkArrangementsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/attendance/arrangements",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeWorkArrangementsPage,
});

const employeeTripsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/trips",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeTripsPage,
});

const employeePerformanceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/performance",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeePerformancePage,
});

const employeeLoansRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/loans",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeLoansPage,
});

const employeeReimbursementsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/reimbursements",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeReimbursementsPage,
});

// REWARD-001 §9: recipients, one's own awards and certificates, and the Al-Qur'an link.
const employeeRewardsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/rewards",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeRewardsPage,
});

// TRIP-002: an employee session requests and follows its own trip advances.
const employeeTripAdvancesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/trip-advances",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeTripAdvancesPage,
});

// HELP-001: any employee session reads the help center (D-07).
const employeeHelpRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/help",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeHelpPage,
});

// EMP-012: every employee session sees its own card.
const employeeCardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/employee-card",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeCardPage,
});

// ORG-012: membership is the access rule; the API answers 404 for anything else (D-15).
const employeeCommitteesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/committees",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeCommitteesPage,
});

const employeeTrainingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/training",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeTrainingPage,
});

const employeeCalendarRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/calendar",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeCalendarPage,
});

const employeeAnnouncementsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/announcements",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeAnnouncementsPage,
});

const employeeLeaveRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/leave",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeLeavePage,
});

// EMP-013: "Profil Saya", the employee's own full profile.
const employeeProfileRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/profile",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeProfilePage,
});

// ORG-017: "Jabatan Saya", kedudukan pegawai sendiri pada bagan yang berlaku.
const employeeMyPositionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/my-position",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeMyPositionPage,
});

// ORG-017 Paket 2: bagan organisasi penuh, hanya untuk dilihat.
const employeeOrganizationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/organization",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeOrganizationPage,
});

// EMP-011 D-18: one document type's own archive and upload flow.
const employeeDocumentTypeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/profile/dokumen/$jenis",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeDocumentTypePage,
});

// EMP-013 P-01: "Data Saya" became Profil Saya; old links (and their ?usulan=/?dokumen=) keep working.
const employeeDataChangesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/my-data",
  beforeLoad: ({ location }) => {
    throw redirect({ href: `/app/profile${location.searchStr ?? ""}`, replace: true });
  },
});

const adminDataChangeRequestsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/employees/data-changes",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/employees/data-changes"),
  component: AdminDataChangeRequestsPage,
});

const employeePayslipsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/payslips",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeePayslipsPage,
});

const employeeAnnualLeaveRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/leave/annual",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeAnnualLeavePage,
});

const employeeSpecialLeaveRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/leave/special",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeSpecialLeavePage,
});

const employeePlannedLeaveRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/leave/planned",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeePlannedLeavePage,
});

const employeeAttendanceResolutionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/attendance-resolution",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeAttendanceResolutionPage,
});

const employeeApprovalsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/approvals",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeApprovalsPage,
});

const employeeServicesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/services",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeServicesPage,
});

// ASSET-001: a real page; the static segment wins over $serviceKey.
const employeeAssetsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/services/assets",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeAssetsPage,
});

// EMP-014: the employee's own checklist tasks (the link in reminders and WhatsApp).
const employeeChecklistTasksRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/checklists",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeChecklistTasksPage,
});

const employeeComingSoonRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/services/$serviceKey",
  beforeLoad: ({ location }) => requirePrincipal(location, "EMPLOYEE"),
  component: EmployeeComingSoonPage,
});

const hcLeaveValidationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/hc/leave",
  beforeLoad: ({ location }) => requireEmployeeHcPath(location, "/app/hc/leave"),
  component: HcLeaveValidationPage,
});

const hcPlannedLeaveRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/hc/planned-leave",
  beforeLoad: ({ location }) => requireEmployeeHcPath(location, "/app/hc/planned-leave"),
  component: HcPlannedLeavePage,
});

const hcAttendanceResolutionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/hc/attendance-resolution",
  beforeLoad: ({ location }) => requireEmployeeHcPath(location, "/app/hc/attendance-resolution"),
  component: HcAttendanceResolutionPage,
});

const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin"),
  component: AdminPage,
});

const adminEmployeesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/employees",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/employees"),
  component: AdminEmployeesPage,
});

const adminEmployeeDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/employees/$employeeId",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/employees/$employeeId"),
  component: AdminEmployeeDetailRoutePage,
});

const adminEmployeeImportRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/employees/import",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/employees/import"),
  component: AdminEmployeeImportPage,
});

const adminEmployeeImportHistoryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/employees/imports",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/employees/imports"),
  component: AdminEmployeeImportHistoryPage,
});

const adminExpiringCertificatesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/employees/certificates/expiring",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/employees/certificates/expiring"),
  component: AdminExpiringCertificatesPage,
});

const adminEmploymentConsistencyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/employment/consistency",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/employment/consistency"),
  component: AdminEmploymentConsistencyPage,
});

const adminDecisionDocumentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/decision-documents",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/decision-documents"),
  component: AdminDecisionDocumentsPage,
});

// EMP-014: employment checklists (list, then one checklist).
const adminChecklistsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/checklists",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/checklists"),
  component: AdminChecklistsPage,
});

const adminChecklistDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/checklists/$runId",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/checklists"),
  component: AdminChecklistDetailPage,
});

const adminOrganizationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/organization",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/organization"),
  component: AdminOrganizationPage,
});

// ORG-011: katalog klasifikasi jabatan dan golongan.
const adminJobClassificationsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/job-classifications",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/job-classifications"),
  component: AdminJobClassificationsPage,
});

// ORG-017 Paket 3: layar pengisian informasi organisasi.
const adminOrganizationInformationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/organization-information",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/organization-information"),
  component: AdminOrganizationInformationPage,
});

// ATT-011-1: "Waktu & Kehadiran" sections (docs/domain/attendance-operational-simplification-spec.md §3).
const adminAttendanceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance"),
  component: AdminAttendanceSummaryPage,
});

const adminAttendanceShiftsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/shifts",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/shifts"),
  component: AdminAttendanceSchedulesPage,
});

const adminAttendanceSchedulePatternsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/schedules",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/schedules"),
  component: AdminAttendanceAssignmentsPage,
});

const adminAttendanceScheduleCalendarRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/schedules/calendar",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/schedules/calendar"),
  component: AdminAttendancePlannerPage,
});

const adminAttendanceScheduleDatesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/schedules/dates",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/schedules/dates"),
  component: AdminAttendanceRosterPage,
});

const adminAttendanceShiftSwapsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/schedules/swaps",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/schedules/swaps"),
  component: AdminAttendanceShiftSwapsPage,
});

const adminAttendanceDailyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/daily",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/daily"),
  component: AdminAttendanceDailyPage,
});

const adminAttendanceActionQueueRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/action-queue",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/action-queue"),
  component: AdminAttendanceActionQueuePage,
});

const adminAttendanceCorrectionsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/corrections",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/corrections"),
  component: AdminAttendanceCorrectionsPage,
});

const adminAttendanceReportsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/reports",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/reports"),
  component: AdminAttendanceReportsPage,
});

// ATT-014 §19.2: the standalone print document, without the admin shell.
const adminAttendanceReportPrintRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/reports/print",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/reports/print"),
  component: AdminAttendanceReportPrintPage,
});

const adminAttendanceOvertimeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/overtime",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/overtime"),
  component: AdminAttendanceOvertimePage,
});

const adminAttendanceLocationsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/settings/locations",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/settings/locations"),
  component: AdminAttendanceLocationsPage,
});

const adminAttendanceOvertimeRulesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/settings/overtime-rules",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/settings/overtime-rules"),
  component: AdminAttendanceOvertimeRulesPage,
});

// Routes before ATT-011 stay reachable for at least one release and forward to their new home.
const adminAttendanceLegacyRoutes = Object.entries(legacyAttendanceRedirects).map(([path, target]) => createRoute({
  getParentRoute: () => rootRoute,
  path,
  beforeLoad: () => {
    throw redirect({ href: target, replace: true });
  },
}));

const adminAdmsBackOfficeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/adms",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/adms"),
  component: AdminAdmsBackOfficePage,
});


const adminAdmsGlobalTransactionsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/adms/transactions",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/adms/transactions"),
  component: AdminAdmsGlobalTransactionsPage,
});

const adminAdmsUsersManagementRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/adms/users",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/adms/users"),
  component: AdminAdmsUsersManagementPage,
});

const adminAdmsJobsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/adms/jobs",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/adms/jobs"),
  component: AdminAdmsJobsPage,
});

const adminAdmsHealthRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/adms/health",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/adms/health"),
  component: AdminAdmsHealthPage,
});

const adminAdmsAuditRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/adms/audit",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/adms/audit"),
  component: AdminAdmsAuditPage,
});

const adminAdmsDevicesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/devices",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/devices"),
  component: AdminAdmsDevicesPage,
});

const adminAdmsDeviceOverviewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/devices/$deviceId",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/devices/$deviceId"),
  component: AdminAdmsDeviceOverviewRoutePage,
});

const adminAdmsDeviceUsersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/devices/$deviceId/users",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/devices/$deviceId/users"),
  component: AdminAdmsDeviceUsersRoutePage,
});

const adminAdmsDeviceBiometricsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/devices/$deviceId/biometrics",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/devices/$deviceId/biometrics"),
  component: AdminAdmsDeviceBiometricsRoutePage,
});

const adminAdmsDeviceDataRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/devices/$deviceId/data",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/devices/$deviceId/data"),
  component: AdminAdmsDeviceDataRoutePage,
});

const adminAdmsDeviceTransactionsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/devices/$deviceId/transactions",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/devices/$deviceId/transactions"),
  component: AdminAdmsDeviceTransactionsRoutePage,
});

const adminAdmsDeviceCommandsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/devices/$deviceId/commands",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/devices/$deviceId/commands"),
  component: AdminAdmsDeviceCommandsRoutePage,
});

const adminAdmsDeviceOperationsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/devices/$deviceId/operations",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/devices/$deviceId/operations"),
  component: AdminAdmsDeviceOperationsRoutePage,
});

const adminAdmsDeviceSettingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/devices/$deviceId/settings",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/devices/$deviceId/settings"),
  component: AdminAdmsDeviceSettingsRoutePage,
});

const adminAdmsDeviceMaintenanceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/devices/$deviceId/maintenance",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/devices/$deviceId/maintenance"),
  component: AdminAdmsDeviceMaintenanceRoutePage,
});

const adminAdmsDeviceDiagnosticsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/devices/$deviceId/diagnostics",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/devices/$deviceId/diagnostics"),
  component: AdminAdmsDeviceDiagnosticsRoutePage,
});

const adminLeaveRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/leave",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/leave"),
  component: AdminLeaveConfigurationPage,
});

const adminLeaveCalendarRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/leave/calendar",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/leave/calendar"),
  component: AdminLeaveCalendarPage,
});

const adminLeaveCriticalPeriodsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/leave/critical-periods",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/leave/critical-periods"),
  component: AdminLeaveCriticalPeriodsPage,
});

const adminPayrollRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/payroll",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/payroll"),
  component: AdminPayrollPage,
});

// Declared before the $periodId route so "reference" is not read as a period id.
const adminPayrollReferenceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/payroll/reference",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/payroll/reference"),
  component: AdminPayrollReferencePage,
});

// Also declared before the $periodId route.
const adminPayrollPph21AnnualRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/payroll/pph21-annual",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/payroll/pph21-annual"),
  component: AdminPayrollPph21AnnualPage,
});

// PAY-005: also declared before the $periodId route.
const adminPayrollReadinessRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/payroll/readiness",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/payroll/readiness"),
  component: AdminPayrollReadinessPage,
});

// PAY-007: also declared before the $periodId route.
const adminPayrollSalarySimulationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/payroll/salary-simulation",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/payroll/salary-simulation"),
  component: AdminPayrollSalarySimulationPage,
});

const adminPayrollPeriodRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/payroll/$periodId",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/payroll"),
  component: AdminPayrollPeriodPage,
});

const adminPayslipsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/payslips",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/payslips"),
  component: AdminPayslipsPage,
});

const adminDocumentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/documents",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/documents"),
  component: AdminDocumentsPage,
});

const adminLettersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/letters",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/letters"),
  component: AdminLettersPage,
});

const adminWorkArrangementsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/attendance/arrangements",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/attendance/arrangements"),
  component: AdminWorkArrangementsPage,
});

const adminTripsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/trips",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/trips"),
  component: AdminTripsPage,
});

const adminPerformanceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/performance",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/performance"),
  component: AdminPerformancePage,
});

const adminLoansRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/loans",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/loans"),
  component: AdminLoansPage,
});

const adminReimbursementsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/reimbursements",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/reimbursements"),
  component: AdminReimbursementsPage,
});

const adminRewardsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/rewards",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/rewards"),
  component: AdminRewardsPage,
});

const adminTripAdvancesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/trip-advances",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/trip-advances"),
  component: AdminTripAdvancesPage,
});

const adminHelpRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/help",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/help"),
  component: AdminHelpPage,
});

const adminEmployeeCardsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/employee-cards",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/employee-cards"),
  component: AdminEmployeeCardsPage,
});

// EMP-011 §10: the HC worklist of expiring and pending employee documents.
const adminEmployeeDocumentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/employee-documents",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/employee-documents"),
  component: AdminEmployeeDocumentsPage,
});

// EMP-012 D-12: the standalone CR80 print sheet, without the admin shell.
const adminEmployeeCardPrintRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/employee-cards/print",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/employee-cards/print"),
  component: AdminEmployeeCardPrintPage,
});

const adminCommitteesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/committees",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/committees"),
  component: AdminCommitteesPage,
});

const adminTrainingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/training",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/training"),
  component: AdminTrainingPage,
});

const adminHrReportsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/reports",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/reports"),
  component: AdminHrReportsPage,
});

const adminAnnouncementsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/announcements",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/announcements"),
  component: AdminAnnouncementsPage,
});

const adminAccessRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/access",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/access"),
  component: AdminAccessPage,
});

// AUTH-MON-001: rute anak Akun & Akses; izinnya sama, access.manage.
const adminActivationMonitorRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/access/aktivasi",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin/access/aktivasi"),
  component: AdminActivationMonitorPage,
});

const adminServicesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/services",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin"),
  component: AdminServicesPage,
});

const adminComingSoonRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/services/$serviceKey",
  beforeLoad: ({ location }) => requireAdminPath(location, "/admin"),
  component: AdminComingSoonPage,
});

const boardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/board",
  beforeLoad: ({ location }) => requireBoardAccess(location),
  component: FoundationBoardPage,
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  activationRoute,
  publicCardCheckRoute,
  publicRewardVerifyRoute,
  appRoute,
  employeeAttendanceRoute,
  employeeMobileAttendanceRoute,
  employeeShiftSwapRoute,
  employeeTeamOvertimeRoute,
  employeeNotificationsRoute,
  employeeDocumentsRoute,
  employeeLettersRoute,
  employeeTripsRoute,
  employeeWorkArrangementsRoute,
  employeePerformanceRoute,
  employeeLoansRoute,
  employeeReimbursementsRoute,
  employeeRewardsRoute,
  employeeTripAdvancesRoute,
  employeeTrainingRoute,
  employeeCommitteesRoute,
  employeeHelpRoute,
  employeeCardRoute,
  employeeCalendarRoute,
  employeeAnnouncementsRoute,
  employeeLeaveRoute,
  employeeProfileRoute,
  employeeMyPositionRoute,
  employeeOrganizationRoute,
  employeeDocumentTypeRoute,
  employeeDataChangesRoute,
  adminDataChangeRequestsRoute,
  employeePayslipsRoute,
  employeeAnnualLeaveRoute,
  employeeSpecialLeaveRoute,
  employeePlannedLeaveRoute,
  employeeAttendanceResolutionRoute,
  employeeApprovalsRoute,
  employeeServicesRoute,
  employeeAssetsRoute,
  employeeChecklistTasksRoute,
  employeeComingSoonRoute,
  hcLeaveValidationRoute,
  hcPlannedLeaveRoute,
  hcAttendanceResolutionRoute,
  adminRoute,
  adminEmployeesRoute,
  adminEmployeeDetailRoute,
  adminEmployeeImportRoute,
  adminEmployeeImportHistoryRoute,
  adminExpiringCertificatesRoute,
  adminEmploymentConsistencyRoute,
  adminDecisionDocumentsRoute,
  adminChecklistsRoute,
  adminChecklistDetailRoute,
  adminOrganizationRoute,
  adminOrganizationInformationRoute,
  adminJobClassificationsRoute,
  adminAttendanceRoute,
  adminAttendanceShiftsRoute,
  adminAttendanceSchedulePatternsRoute,
  adminAttendanceScheduleCalendarRoute,
  adminAttendanceScheduleDatesRoute,
  adminAttendanceShiftSwapsRoute,
  adminAttendanceDailyRoute,
  adminAttendanceActionQueueRoute,
  adminAttendanceCorrectionsRoute,
  adminAttendanceReportsRoute,
  adminAttendanceReportPrintRoute,
  adminAttendanceOvertimeRoute,
  adminAttendanceLocationsRoute,
  adminAttendanceOvertimeRulesRoute,
  ...adminAttendanceLegacyRoutes,
  adminAdmsBackOfficeRoute,
  adminAdmsGlobalTransactionsRoute,
  adminAdmsUsersManagementRoute,
  adminAdmsJobsRoute,
  adminAdmsHealthRoute,
  adminAdmsAuditRoute,
  adminAdmsDevicesRoute,
  adminAdmsDeviceOverviewRoute,
  adminAdmsDeviceUsersRoute,
  adminAdmsDeviceBiometricsRoute,
  adminAdmsDeviceDataRoute,
  adminAdmsDeviceTransactionsRoute,
  adminAdmsDeviceCommandsRoute,
  adminAdmsDeviceOperationsRoute,
  adminAdmsDeviceSettingsRoute,
  adminAdmsDeviceMaintenanceRoute,
  adminAdmsDeviceDiagnosticsRoute,
  adminLeaveRoute,
  adminLeaveCalendarRoute,
  adminLeaveCriticalPeriodsRoute,
  adminPayrollRoute,
  adminPayrollReferenceRoute,
  adminPayrollPph21AnnualRoute,
  adminPayrollReadinessRoute,
  adminPayrollSalarySimulationRoute,
  adminPayrollPeriodRoute,
  adminPayslipsRoute,
  adminDocumentsRoute,
  adminLettersRoute,
  adminTripsRoute,
  adminWorkArrangementsRoute,
  adminPerformanceRoute,
  adminLoansRoute,
  adminReimbursementsRoute,
  adminRewardsRoute,
  adminTripAdvancesRoute,
  adminTrainingRoute,
  adminCommitteesRoute,
  adminHrReportsRoute,
  adminHelpRoute,
  adminEmployeeCardsRoute,
  adminEmployeeDocumentsRoute,
  adminEmployeeCardPrintRoute,
  adminAnnouncementsRoute,
  adminAccessRoute,
  adminActivationMonitorRoute,
  adminServicesRoute,
  adminComingSoonRoute,
  boardRoute,
]);

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
