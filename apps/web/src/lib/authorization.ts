import type { AuthSession } from "@/types/hcis";

export function hasPermission(session: AuthSession | null, permission: string): boolean {
  return session?.authorization?.organizationPermissions.includes(permission) === true;
}

/**
 * RPT-001 D-15: the report roles work for the whole organization or for one unit, so either list
 * opens the screen. Only the report keys are ever in unitPermissions; no other check reads it.
 */
export function hasReportPermission(session: AuthSession | null, permission: "reports.read.organization" | "reports.export.organization"): boolean {
  return hasPermission(session, permission) || session?.authorization?.unitPermissions?.includes(permission) === true;
}

const ATTENDANCE_PATH_PERMISSIONS: Record<string, string> = {
  "/admin/attendance/shifts": "attendance.schedule.manage",
  "/admin/attendance/schedules": "attendance.schedule.manage",
  "/admin/attendance/schedules/dates": "attendance.schedule.manage",
  "/admin/attendance/schedules/swaps": "attendance.shift_swap.manage",
  "/admin/attendance/daily": "attendance.reports.read",
  "/admin/attendance/reports": "attendance.reports.read",
  "/admin/attendance/reports/print": "attendance.reports.read",
  "/admin/attendance/overtime": "attendance.overtime.manage",
  "/admin/attendance/settings/locations": "attendance.schedule.manage",
  "/admin/attendance/settings/overtime-rules": "attendance.policy.manage",
};

// Ringkasan shows one card per area the account can load, so any attendance permission opens it.
const ATTENDANCE_SUMMARY_PERMISSIONS = [
  "attendance.reports.read", "attendance.clarification.manage", "attendance.overtime.manage",
  "attendance.shift_swap.manage", "attendance.schedule.manage", "attendance.records.manage", "attendance.policy.manage",
  "attendance.calculation.run",
];

// UI eligibility only. The API independently authorizes every operation.
export function canAccessAdminPath(session: AuthSession | null, path: string): boolean {
  if (!session || session.principal.principalType === "FOUNDATION_BOARD") return false;
  // RPT-001: Pembaca Laporan and Pimpinan (Laporan) hold nothing else that opens the shell.
  if (path === "/admin" && hasReportPermission(session, "reports.read.organization")) return true;
  if (path === "/admin") return [
    "employees.manage", "organization.manage", "access.manage", "attendance.records.manage",
    "leave.configuration.manage", "payslips.import", "attendance.devices.read",
    "attendance.schedule.manage", "attendance.policy.manage", "attendance.clarification.manage", "attendance.reports.read", "attendance.overtime.manage", "attendance.shift_swap.manage",
    "attendance.calculation.run",
    // AUTH-MON-001: kalau kelak ada peran yang hanya memegang kunci baca ini, cangkang admin
    // memulangkannya ke "/" sebelum butir menunya sempat tampil. Sama persis dengan cacat yang
    // sudah dua kali dicatat di bawah untuk ORG-011 dan PAY-003.
    "activation.monitor.read",
    // ORG-011: the catalog permissions are HC-only and belong to no other bundle, so without
    // them here the shell bounced an account that holds only the catalog straight back to the
    // home page and the menu entry below could never be reached. Same defect PAY-003 hit.
    "job_classifications.read", "job_classifications.manage",
    // PAY-003: payroll roles hold none of the permissions above, so without
    // these the admin shell bounced a Director or a finance account straight
    // back to the home page, whatever the payroll rules below said.
    "payroll.periods.manage", "payroll.approve", "payroll.reopen.approve", "payroll.payments.confirm",
    "payroll.reports.read.organization", "payroll.policies.manage", "payroll.loans.manage",
    "payroll.profiles.manage", "payroll.results.read.organization",
    // DOC-002-F: document_corrector carries only documents.read and documents.correct, so
    // without this the shell bounced the one role that may revoke a letter (spec §12).
    "documents.read",
    // LOAN-001: finance_officer reaches the loan register with loans.read, which no bundle
    // above carries for that role.
    "loans.read",
    // REIMB-001: finance_officer reaches the reimbursement register with reimbursements.read.
    "reimbursements.read",
    // TRIP-002: Finance and HC reach the advance register or the per diem rate table.
    "trip_advances.read", "trip_per_diem.manage",
    // HELP-001: help.manage opens its own screen even for an account holding nothing else.
    "help.manage",
    // EMP-012: employee_cards.manage opens its own screen even for an account holding nothing else.
    "employee_cards.manage",
    // EMP-011: employee_documents.read opens its own worklist even for an account holding nothing else.
    "employee_documents.read",
    // ORG-012: committees.read opens its own screen even for an account holding nothing else.
    "committees.read",
    // REWARD-001: the Kepala HCM holds reward.read without any other screen's permission.
    "reward.read",
    // ORG-017 Paket 3: organization_information.manage membuka layarnya sendiri, juga bagi akun
    // yang tidak memegang kunci lain.
    "organization_information.manage",
  ].some((permission) => hasPermission(session, permission));
  // EMP-007 §5.1: a read-only worklist over employee master data, so
  // employees.read.all is enough. It has to come before the rule below, which
  // would otherwise demand employees.manage for every /admin/employees path.
  if (path === "/admin/employees/certificates/expiring") return hasPermission(session, "employees.read.all");
  // EMP-003 §7.4: HC reads the queue with employees.read.all; deciding needs
  // employees.manage, which the API checks on each decision.
  if (path === "/admin/employees/data-changes") return hasPermission(session, "employees.read.all");
  if (/^\/admin\/employees(?:\/|$)/.test(path)) return hasPermission(session, "employees.manage");
  // EMP-005: HC-only; Super Admin legacy compatibility never carries employment.*.
  if (path === "/admin/employment/consistency") return hasPermission(session, "employment.read");
  // EMP-010: the PK/SK register is read with employment.read; writes are authorized by the API.
  if (path === "/admin/decision-documents") return hasPermission(session, "employment.read");
  // EMP-014: checklists are read with employment.read; task actions need employment.manage (API).
  if (path === "/admin/checklists") return hasPermission(session, "employment.read");
  if (path === "/admin/organization") return hasPermission(session, "organization.manage");
  // ORG-011: the catalog is HC-only and read is its own permission, so an account that may
  // publish structure does not automatically see it.
  if (path === "/admin/job-classifications") return hasPermission(session, "job_classifications.read");
  // ORG-017 Paket 3: kunci sempit tersendiri. Yang boleh menerbitkan bagan tidak otomatis boleh
  // menulis visi, misi, dan uraian jabatan.
  if (path === "/admin/organization-information") return hasPermission(session, "organization_information.manage");
  // PAY-003: exactly the permissions the API lets read a period
  // (PERIOD_READ_PERMISSIONS in the payroll lifecycle). Opening the screen to
  // anyone else would show them a menu entry leading to a 403.
  // PAY-003 reference data: a different set of permissions from the periods.
  // Finance holds the loan register and nothing else here; human capital holds
  // the policy and the profiles. Checked before the period rule below, which
  // would otherwise answer for this path too. The rule after it is the one
  // about reading a period (PERIOD_READ_PERMISSIONS in the payroll lifecycle).
  if (path === "/admin/payroll/reference") {
    return [
      "payroll.policies.manage",
      "payroll.loans.manage",
      "payroll.profiles.manage",
    ].some((permission) => hasPermission(session, permission));
  }
  // PAY-003 §7.4: the annual PPh21 recap and 1721-A1 carry per-person figures, so the screen
  // opens exactly to the API's per-person readers (§7.3), before the period rule below.
  if (path === "/admin/payroll/pph21-annual") {
    return [
      "payroll.results.read.organization",
      "payroll.calculate",
      "payroll.inputs.manage",
    ].some((permission) => hasPermission(session, permission));
  }
  // PAY-007: the salary-increase simulation shows per-person figures, so it opens exactly to
  // the API's per-person readers (§7.3), like the annual PPh21 screen. Before the period rule.
  if (path === "/admin/payroll/salary-simulation") {
    return [
      "payroll.results.read.organization",
      "payroll.calculate",
      "payroll.inputs.manage",
    ].some((permission) => hasPermission(session, permission));
  }
  // PAY-005: the readiness check opens to the API's readers (READINESS_READER_PERMISSIONS),
  // the people who open a period or fix what it reads. Before the period rule below.
  if (path === "/admin/payroll/readiness") {
    return [
      "payroll.periods.manage",
      "payroll.profiles.manage",
      "payroll.calculate",
      "payroll.inputs.manage",
    ].some((permission) => hasPermission(session, permission));
  }
  if (/^\/admin\/payroll(?:\/|$)/.test(path)) {
    return [
      "payroll.periods.manage",
      "payroll.approve",
      "payroll.reopen.approve",
      "payroll.payments.confirm",
      "payroll.reports.read.organization",
      "payroll.results.read.organization",
    ].some((permission) => hasPermission(session, permission));
  }
  if (/^\/admin\/attendance\/adms(?:\/|$)/.test(path)) return hasPermission(session, "attendance.devices.read");
  if (/^\/admin\/attendance\/devices(?:\/|$)/.test(path)) {
    return hasPermission(session, "attendance.devices.read")
      && (!path.endsWith("/biometrics") || hasPermission(session, "attendance.devices.biometrics"))
      && (!path.endsWith("/settings") || hasPermission(session, "attendance.devices.configure"))
      && (!path.endsWith("/diagnostics") || hasPermission(session, "attendance.devices.technical"));
  }
  // ATT-011-3 Perlu Tindakan: any permission that acts on one of the queue's kinds opens it.
  if (path === "/admin/attendance/action-queue") {
    return ["attendance.clarification.manage", "attendance.records.manage", "attendance.reports.read", "attendance.schedule.manage"]
      .some((permission) => hasPermission(session, permission));
  }
  // ATT-011-5 Jadwal calendar: HC Admin changes it; attendance.reports.read sees it read-only (D-1).
  if (path === "/admin/attendance/schedules/calendar") {
    return hasPermission(session, "attendance.schedule.manage") || hasPermission(session, "attendance.reports.read");
  }
  // ATT-011-3R Perbaikan Absen: deciding requests or entering corrections each open it.
  if (path === "/admin/attendance/corrections") {
    return hasPermission(session, "attendance.clarification.manage") || hasPermission(session, "attendance.records.manage");
  }
  // ATT-011-1: each screen is offered only to accounts whose permission loads its data (K-8).
  const attendancePermission = ATTENDANCE_PATH_PERMISSIONS[path];
  if (attendancePermission) return hasPermission(session, attendancePermission);
  if (path === "/admin/attendance") return ATTENDANCE_SUMMARY_PERMISSIONS.some((permission) => hasPermission(session, permission));
  if (path === "/admin/leave" || path === "/admin/leave/calendar" || path === "/admin/leave/critical-periods") {
    return hasPermission(session, "leave.configuration.manage");
  }
  if (path === "/admin/payslips") return hasPermission(session, "payslips.import");
  // DOC-001/DOC-002: HC-only; Super Admin legacy compatibility never carries documents.*.
  if (path === "/admin/documents") return hasPermission(session, "documents.read");
  // DOC-003 D-11: the letter book reuses documents.read; settings need documents.manage (API-checked).
  if (path === "/admin/letters") return hasPermission(session, "documents.read");
  // NOTIF-002: HC-only; Super Admin legacy compatibility never carries announcements.*.
  if (path === "/admin/announcements") return hasPermission(session, "announcements.read");
  // TRIP-001: HC-only; Super Admin legacy compatibility never carries trips.*.
  if (path === "/admin/trips") return hasPermission(session, "trips.read");
  // ATT-015: HC-only; Super Admin legacy compatibility never carries attendance.arrangements.*.
  if (path === "/admin/attendance/arrangements") return hasPermission(session, "attendance.arrangements.read");
  // PERF-001: HC-only; Super Admin legacy compatibility never carries performance.*.
  if (path === "/admin/performance") return hasPermission(session, "performance.read");
  // LOAN-001: Finance and HC only; Super Admin legacy compatibility never carries loans.*.
  if (path === "/admin/loans") return hasPermission(session, "loans.read");
  // REIMB-001: Finance and HC only; Super Admin legacy compatibility never carries reimbursements.*.
  if (path === "/admin/reimbursements") return hasPermission(session, "reimbursements.read");
  // REWARD-001: HC-only; Super Admin legacy compatibility never carries reward.*.
  if (path === "/admin/rewards") return hasPermission(session, "reward.read");
  // TRIP-002: Finance and HC only; the rate table alone opens the page for trip_per_diem.manage.
  if (path === "/admin/trip-advances") return hasPermission(session, "trip_advances.read") || hasPermission(session, "trip_per_diem.manage");
  // TRAIN-001: HC-only; Super Admin legacy compatibility never carries training.*.
  if (path === "/admin/training") return hasPermission(session, "training.read");
  // RPT-001: organization- or unit-scoped; the API narrows every report to the account's units.
  if (path === "/admin/reports") return hasReportPermission(session, "reports.read.organization");
  // HELP-001: HC-only; Super Admin legacy compatibility never carries help.manage.
  if (path === "/admin/help") return hasPermission(session, "help.manage");
  // EMP-012: HC-only; Super Admin legacy compatibility never carries employee_cards.manage.
  if (path === "/admin/employee-cards" || path === "/admin/employee-cards/print") {
    return hasPermission(session, "employee_cards.manage");
  }
  // EMP-011 D-09: HC-only; Super Admin legacy compatibility never carries employee_documents.*.
  if (path === "/admin/employee-documents") return hasPermission(session, "employee_documents.read");
  // ORG-012: HC-only; Super Admin legacy compatibility never carries committees.*.
  if (path === "/admin/committees") return hasPermission(session, "committees.read");
  if (path === "/admin/access") return hasPermission(session, "access.manage");
  // AUTH-MON-001: pantauan aktivasi berdiri di balik izin yang sama dengan Akun & Akses.
  // AUTH-MON-001 (keputusan owner 22 Des 2026): Kepala HC melihat pantauan aktivasi tanpa
  // memegang access.manage, yang juga membuka pengiriman aktivasi dan pengelolaan akses.
  // Satu kunci, sama persis dengan rutenya. Administrator HC memegangnya lewat migrasi 0204, dan
  // akun break-glass lewat ADMIN_PERMISSIONS.
  if (path === "/admin/access/aktivasi") return hasPermission(session, "activation.monitor.read");
  return false;
}


// UI eligibility only. Owner decision 2026-10-16 (AUTH-011): the API grants or removes roles
// only for a Super Admin principal holding access.roles.assign; everyone else gets 403.
export function canManageRoleAssignments(session: AuthSession | null): boolean {
  return session?.principal.principalType === "SUPER_ADMIN" && hasPermission(session, "access.roles.assign");
}

// ORG-010 §1.4: UI eligibility for /board only; GET /board/dashboard authorizes independently.
export function canAccessBoard(session: AuthSession | null): boolean {
  if (!session) return false;
  if (session.principal.principalType === "FOUNDATION_BOARD") return true;
  return session.principal.principalType === "EMPLOYEE" && hasPermission(session, "board.read");
}

export function canAccessEmployeeHcPath(session: AuthSession | null, path: string): boolean {
  if (!session || session.principal.principalType !== "EMPLOYEE") return false;
  if (path === "/app/hc/leave" || path === "/app/hc/planned-leave") {
    return hasPermission(session, "leave.validate");
  }
  if (path === "/app/hc/attendance-resolution") {
    return hasPermission(session, "attendance.resolution.manage");
  }
  return false;
}
