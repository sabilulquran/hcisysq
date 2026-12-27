import type { Pool } from "pg";
import type { AuthPrincipal } from "./service.js";

/**
 * AUTH-MON-001 (owner decision 22 Dec 2026, "untuk kepala hcm aja"): reading the activation
 * monitor and its "newly active" badge.
 *
 * Namanya sengaja bukan `access.*`. Awalan itu berarti pengurusan identitas, akun, dan peran:
 * AUTH-015 melarang izin ber-awalan `access.` mengikuti jabatan, dan menamainya begitu akan
 * diam-diam mencabut kemampuan `human_capital_lead` mengikuti kursi -- padahal yang ditambahkan di
 * sini hanya sebuah tampilan baca.
 *
 * Deliberately its own key rather than `access.manage`. That permission also sends activation
 * links, creates WhatsApp links and manages access itself; the Kepala HC was asked for a view of
 * who is still hanging, not the power to act on every account. It stays out of `ADMIN_PERMISSIONS`,
 * Ia MASUK `ADMIN_PERMISSIONS`, dan itu disengaja. Daftar itu adalah kemampuan API administrasi
 * yang terjangkau kompatibilitas Super Admin lama; akun break-glass sudah melihat pantauan ini
 * sejak rilis 21 Des lewat `access.manage`, dan menaruh kunci baru di luar daftar itu akan
 * mencabutnya darinya diam-diam. Yang diminta keputusan owner adalah menambah Kepala HC, bukan
 * menyempitkan siapa pun. Keanggotaan di sini tidak memberikan apa pun kepada peran mana pun:
 * pemberian ke peran hanya lewat migrasi 0204.
 *
 * Migrasi 0204 memberikannya kepada `human_capital_admin` dan `human_capital_lead`; staf HC biasa
 * tidak memegangnya.
 */
export const ACTIVATION_MONITOR_READ_PERMISSION = "activation.monitor.read";
export type ActivationMonitorPermission = typeof ACTIVATION_MONITOR_READ_PERMISSION;

export const HC_OPERATIONAL_PERMISSIONS = [
  "employees.manage", "employees.read.all", "leave.validate", "leave.evidence.read",
  "attendance.resolution.read", "attendance.resolution.manage", "payslips.import", "payslips.publish",
] as const;

// Owner decision 2026-10-16 (AUTH-011): no access.roles.assign; only Super Admin grants roles (migration 0057).
export const HC_ADMIN_PERMISSIONS = [
  ...HC_OPERATIONAL_PERMISSIONS, "organization.manage", "access.manage",
  "leave.configuration.manage", "attendance.records.manage",
  "attendance.schedule.manage", "attendance.policy.manage",
  "attendance.clarification.manage", "attendance.reports.read", "attendance.overtime.manage",
  "attendance.shift_swap.manage", "attendance.devices.read", "attendance.devices.configure",
  "attendance.devices.operate", "attendance.devices.export", "attendance.calculation.run",
  // employment.correct joined the bundle by owner decision of 2026-12-11 (migration 0196,
  // spec §9.1), superseding the separate-assignment half of D-16: the senior role D-16 imagined
  // was never created, so the permission was held by nobody and reversals, corrections of a
  // linked PK/SK, and late entries beyond the backdating window were impossible for everyone.
  "employment.read", "employment.manage", "employment.correct",
  // DOC-002 D-13: migration 0102 grants documents.discipline.manage to human_capital_admin.
  "documents.read", "documents.manage", "documents.discipline.manage",
  // NOTIF-002: migration 0105 grants both to human_capital_admin.
  "announcements.read", "announcements.manage",
  // TRIP-001: migration 0116 grants both to human_capital_admin.
  "trips.read", "trips.manage",
  // ATT-015: migration 0125 grants both to human_capital_admin.
  "attendance.arrangements.read", "attendance.arrangements.manage",
  // PERF-001: migration 0121 grants both to human_capital_admin.
  "performance.read", "performance.manage",
  // LOAN-001 D-13: migration 0123 grants loans.read to human_capital_admin. loans.manage stays
  // with finance_officer, which owns the money.
  "loans.read",
  // REIMB-001 D-12: migration 0149 grants reimbursements.read to human_capital_admin.
  // reimbursements.manage stays with finance_officer, which owns the money.
  "reimbursements.read",
  // TRIP-002 D-15: migration 0160 grants trip_advances.read and trip_per_diem.manage to
  // human_capital_admin. trip_advances.manage stays with finance_officer, which owns the money.
  "trip_advances.read", "trip_per_diem.manage",
  // TRAIN-001: migration 0119 grants both to human_capital_admin.
  "training.read", "training.manage",
  // REWARD-001: migration 0163 grants reward.read and reward.import to human_capital_admin.
  // reward.manage stays with human_capital_lead (Kepala HCM), who decides.
  "reward.read", "reward.import",
  // HELP-001 D-08: migration 0131 grants help.manage to human_capital_admin.
  "help.manage",
  // EMP-012: migration 0133 grants employee_cards.manage to human_capital_admin.
  "employee_cards.manage",
  // EMP-011: migration 0143 grants both to human_capital_admin.
  "employee_documents.read", "employee_documents.manage",
  // ORG-012 D-18: migration 0135 grants both to human_capital_admin.
  "committees.read", "committees.manage",
  // ORG-011: migration 0110 grants both to human_capital_admin.
  "job_classifications.read", "job_classifications.manage",
  // ORG-017 Paket 3: migrasi 0206 memberi organization_information.manage kepada
  // human_capital_admin. Isi yang sudah terbit dibaca pegawai tanpa izin apa pun.
  "organization_information.manage",
  // EMP-005 D-15: migration 0101 grants this to human_capital_admin, so the
  // bundle here says the same. Legacy Super Admin compatibility reads
  // ADMIN_PERMISSIONS, which deliberately leaves it out.
  "access.accounts.temporary_reactivate",
  // LEAVE-011: migration 0192 grants leave.balance.adjust to human_capital_admin only. It is not
  // in ADMIN_PERMISSIONS, so legacy Super Admin compatibility never reaches it.
  "leave.balance.adjust",
  // AUTH-MON-001: migrasi 0204. Administrator HC-lah yang mengirim aktivasi, jadi daftar ini
  // adalah daftar pekerjaannya; aturan rutenya tetap satu kunci.
  ACTIVATION_MONITOR_READ_PERMISSION,
] as const;

/** LEAVE-011: posting a correction to an employee's Cuti Tahunan ledger. */
export const LEAVE_BALANCE_ADJUST_PERMISSION = "leave.balance.adjust";
/** LEAVE-011: reading an employee's Cuti Tahunan ledger (any one of these). */
export const LEAVE_BALANCE_READ_PERMISSIONS: readonly string[] = [
  "leave.configuration.manage",
  LEAVE_BALANCE_ADJUST_PERMISSION,
];

/** DOC-001/DOC-002: HC-only; never granted through legacy Super Admin compatibility.
 * documents.discipline.manage joins human_capital_admin in migration 0102: at YSQ the HC
 * administrator issues warning letters, and no unit-scoped role carries it.
 * documents.correct stays outside every bundle and is granted through the separate
 * document_corrector role (spec §6, D-16). */
export const DOCUMENT_CORRECTOR_ROLE_KEY = "document_corrector";

/** NOTIF-002: HC-only; never granted through legacy Super Admin compatibility. */
export const ANNOUNCEMENT_PERMISSIONS = ["announcements.read", "announcements.manage"] as const;
export type AnnouncementPermission = (typeof ANNOUNCEMENT_PERMISSIONS)[number];

/** TRIP-001: HC-only; never granted through legacy Super Admin compatibility. */
export const TRIP_PERMISSIONS = ["trips.read", "trips.manage"] as const;
export type TripPermission = (typeof TRIP_PERMISSIONS)[number];

/** ATT-015: HC-only; never granted through legacy Super Admin compatibility. */
export const WORK_ARRANGEMENT_PERMISSIONS = ["attendance.arrangements.read", "attendance.arrangements.manage"] as const;
export type WorkArrangementPermission = (typeof WORK_ARRANGEMENT_PERMISSIONS)[number];

/** PERF-001: HC-only; never granted through legacy Super Admin compatibility. Results are personal data. */
export const PERFORMANCE_PERMISSIONS = ["performance.read", "performance.manage"] as const;
export type PerformancePermission = (typeof PERFORMANCE_PERMISSIONS)[number];
/** LOAN-001: Finance and HC only; never granted through legacy Super Admin compatibility.
 * Migration 0123 grants both to finance_officer and loans.read to human_capital_admin. */
export const LOAN_PERMISSIONS = ["loans.read", "loans.manage"] as const;
export type LoanPermission = (typeof LOAN_PERMISSIONS)[number];

/** REIMB-001: Finance and HC only; never granted through legacy Super Admin compatibility.
 * Migration 0149 grants both to finance_officer and reimbursements.read to human_capital_admin. */
export const REIMBURSEMENT_PERMISSIONS = ["reimbursements.read", "reimbursements.manage"] as const;
export type ReimbursementPermission = (typeof REIMBURSEMENT_PERMISSIONS)[number];
/** REWARD-001: HC-only; never granted through legacy Super Admin compatibility. Migration 0163
 * grants reward.read and reward.import to human_capital_admin, reward.read and reward.manage to
 * human_capital_lead. Seeing the recipients list and one's own awards needs no permission. */
export const REWARD_PERMISSIONS = ["reward.read", "reward.manage", "reward.import"] as const;
export type RewardPermission = (typeof REWARD_PERMISSIONS)[number];
/** TRIP-002: Finance and HC only; never granted through legacy Super Admin compatibility.
 * Migration 0160 grants all three to finance_officer and trip_advances.read plus
 * trip_per_diem.manage to human_capital_admin. */
export const TRIP_ADVANCE_PERMISSIONS = ["trip_advances.read", "trip_advances.manage", "trip_per_diem.manage"] as const;
export type TripAdvancePermission = (typeof TRIP_ADVANCE_PERMISSIONS)[number];
/** TRAIN-001: HC-only; never granted through legacy Super Admin compatibility. */
export const TRAINING_PERMISSIONS = ["training.read", "training.manage"] as const;
export type TrainingPermission = (typeof TRAINING_PERMISSIONS)[number];
/** HELP-001: HC-only; never granted through legacy Super Admin compatibility. Reading the help
 * center needs no permission (D-07). */
export const HELP_PERMISSIONS = ["help.manage"] as const;
export type HelpPermission = (typeof HELP_PERMISSIONS)[number];
/** EMP-012: HC-only; never granted through legacy Super Admin compatibility. Viewing one's own
 * card needs no permission. */
export const EMPLOYEE_CARD_PERMISSIONS = ["employee_cards.manage"] as const;
export type EmployeeCardPermission = (typeof EMPLOYEE_CARD_PERMISSIONS)[number];
/** EMP-011 D-08..D-10: HC-only; never granted through legacy Super Admin compatibility and never
 * carried by a unit-scoped role, so managers do not read their staff's documents. Reading,
 * downloading, proposing and withdrawing one's own documents needs no permission. */
export const EMPLOYEE_DOCUMENT_PERMISSIONS = ["employee_documents.read", "employee_documents.manage"] as const;
export type EmployeeDocumentPermission = (typeof EMPLOYEE_DOCUMENT_PERMISSIONS)[number];
/** ORG-012: HC-only; never granted through legacy Super Admin compatibility. "Kepanitiaan Saya"
 * needs no permission (D-15). */
export const COMMITTEE_PERMISSIONS = ["committees.read", "committees.manage"] as const;
export type CommitteePermission = (typeof COMMITTEE_PERMISSIONS)[number];

/**
 * ORG-017 Paket 3: mengisi dan menerbitkan arah yayasan, arah unit, dan uraian jabatan.
 * HC-only dan tidak pernah lewat kompatibilitas Super Admin lama. Asumsi DRAFT (spec §9): kepala
 * unit belum diberi kunci ini; membukanya untuk mereka adalah keputusan tersendiri.
 */
export const ORGANIZATION_INFORMATION_PERMISSION = "organization_information.manage";

/** ORG-011: HC-only; never granted through legacy Super Admin compatibility. The catalog is
 * compensation reference data, so reading it is not part of the ordinary structure read. */
export const JOB_CLASSIFICATION_PERMISSIONS = [
  "job_classifications.read", "job_classifications.manage",
] as const;
export type JobClassificationPermission = (typeof JOB_CLASSIFICATION_PERMISSIONS)[number];
export const DOCUMENT_PERMISSIONS = [
  "documents.read", "documents.manage", "documents.discipline.manage", "documents.correct",
] as const;
export type DocumentPermission = (typeof DOCUMENT_PERMISSIONS)[number];

/**
 * ORG-008-8 (O-1, owner decision 2026-10-24): the second pair of eyes. It reads the structure and
 * holds approvals.policy.manage in full as AUTH-011 defines it; it holds no operational HC permission.
 */
export const HC_LEAD_ROLE_KEY = "human_capital_lead";

/**
 * PAY-003: Kepala HC runs payroll up to submission. The approval, the payment
 * confirmation and the reopen approval stay with other roles, so no account can
 * carry a period from input to approval on its own.
 */
export const PAYROLL_HC_LEAD_PERMISSIONS = [
  "payroll.policies.manage",
  "payroll.profiles.manage",
  "payroll.periods.manage",
  "payroll.inputs.manage",
  "payroll.calculate",
  "payroll.submit",
] as const;

/**
 * PAY-003: every payroll permission, and the roles that carry the ones Kepala HC
 * does not. Listed here so role assignment recognises them; Super Admin receives
 * none of them through legacy compatibility (ADR-0003).
 */
export const PAYROLL_PERMISSIONS = [
  "payroll.policies.manage",
  "payroll.profiles.manage",
  "payroll.periods.manage",
  "payroll.inputs.manage",
  "payroll.calculate",
  "payroll.submit",
  "payroll.approve",
  "payroll.reopen.approve",
  "payroll.loans.manage",
  "payroll.payments.confirm",
  "payroll.reports.read.organization",
  "payroll.transfers.read.organization",
  // Migration 0151: per-person figures (results, inputs, variance, PPh21), apart from the
  // aggregate report and from running the lifecycle.
  "payroll.results.read.organization",
] as const;

export const PAYROLL_ROLE_KEYS = ["finance_officer", "finance_lead", "director"] as const;

export const HC_LEAD_PERMISSIONS = [
  "organization.manage",
  "approvals.policy.manage",
  ...PAYROLL_HC_LEAD_PERMISSIONS,
  // ORG-011, owner decision 2026-10-30: Kepala HC manages the classification and grade
  // catalogs too. Migration 0113 grants both. The catalog carries no money and no authority
  // (ADR-0004), so this widens nothing Kepala HC can approve or publish.
  ...JOB_CLASSIFICATION_PERMISSIONS,
  // REWARD-001 §7 (DRAFT): the Kepala HCM decides and publishes employee awards. Migration 0163
  // grants both. An award carries no money and no authority (R-05), and reward.import stays with
  // the HC administrator, so the Kepala HCM never both supplies and picks the candidates.
  "reward.read", "reward.manage",
  // AUTH-MON-001: the Kepala HC watches activation without being able to send anything.
  ACTIVATION_MONITOR_READ_PERMISSION,
] as const;

/** EMP-005/EMP-006: HC-only; never granted through legacy Super Admin compatibility. */
export const EMPLOYMENT_PERMISSIONS = ["employment.read", "employment.manage", "employment.correct"] as const;

/**
 * EMP-005 D-15: granting a former employee a time-boxed reactivation. Carried
 * by human_capital_admin only (migration 0101) and deliberately outside
 * ADMIN_PERMISSIONS, so legacy Super Admin compatibility never grants it.
 */
export const ACCESS_REACTIVATION_PERMISSION = "access.accounts.temporary_reactivate";
export type EmploymentPermission = (typeof EMPLOYMENT_PERMISSIONS)[number];

/** ORG-010: read the Panel Organ Yayasan (aggregate only). Carried only by foundation_board_viewer;
 * outside every HC bundle and never granted through legacy Super Admin compatibility. */
export const BOARD_READ_PERMISSION = "board.read";
export const BOARD_VIEWER_ROLE_KEY = "foundation_board_viewer";

/**
 * ADR-0008 (owner decision 2026-11-18, B5): per-person payroll figures for an organ account, on the
 * Portal Organ Yayasan surface only. Migration 0180 creates the key and the role; no account holds
 * either until one is granted.
 *
 * Deliberately placed here beside BOARD_READ_PERMISSION rather than in PAYROLL_PERMISSIONS: like
 * board.read it sits outside every HC bundle and outside legacy Super Admin compatibility, and an
 * employee account may never receive it (ADR-0008 D-3). It is not a payroll role key either — the
 * lifecycle, the inputs, the policy and the transfer list stay exactly where they were.
 */
export const GOVERNANCE_PAYROLL_READ_PERMISSION = "payroll.governance.results.read";
export const GOVERNANCE_PAYROLL_READER_ROLE_KEY = "governance_payroll_reader";

/**
 * RPT-001 (docs/domain/hr-reports.md D-01, D-02): finance ("Pembaca Laporan") carries read,
 * management ("Pimpinan (Laporan)") carries both. Outside every HC bundle and outside legacy Super
 * Admin compatibility (D-13). Despite the ".organization" suffix from migration 0004, the report
 * routes also honour a unit-scoped assignment of these two keys, and they are the only keys that do.
 */
export const REPORT_PERMISSIONS = ["reports.read.organization", "reports.export.organization"] as const;
export type ReportPermission = (typeof REPORT_PERMISSIONS)[number];
/** RPT-001 D-15: permissions whose API honours a unit-scoped assignment. Every other guard reads
 * organization scope only (AUTH-011 §Scope per peran). */
export const UNIT_SCOPED_PERMISSIONS: readonly string[] = REPORT_PERMISSIONS;

/**
 * AUTH-014 §4 (migration 0111): the Module Administrator. Module configuration only — shifts and
 * schedules, attendance policy, non-destructive device work, leave types, payroll policy and
 * periods. It never grants a role and never touches an account, which is the whole line between
 * this layer and the Platform Administrator in SQ Hub.
 */
export const MODULE_ADMIN_ROLE_KEY = "hcis_module_admin";
export const MODULE_ADMIN_PERMISSIONS = [
  "attendance.schedule.manage", "attendance.policy.manage", "attendance.shift_swap.manage",
  "attendance.calculation.run",
  "attendance.devices.read", "attendance.devices.configure", "attendance.devices.operate",
  "attendance.devices.export", "attendance.devices.technical",
  "leave.configuration.manage",
  "payroll.policies.manage", "payroll.periods.manage",
] as const;

/**
 * AUTH-014 §2.6 / ADR-0006 D-5: the permissions that decide who may grant roles and manage
 * governance accounts. No HCIS role may carry any of them, on any channel.
 *
 * Without this, the self-grant prohibition is decorative: a Platform Administrator cannot grant to
 * themselves, but could grant `access.roles.assign` to a second account they control, sign in as
 * it, and grant themselves anything. The ban lives here and in `canDelegateRole` rather than on the
 * channel route, so it binds break-glass too — a route-level ban would leave break-glass able to
 * mint and grant such a role, reopening the loop permanently.
 *
 * They stay in `ADMIN_PERMISSIONS` because legacy Super Admin compatibility still reads that list.
 * What changes is that no *role* may carry them.
 */
export const IDENTITY_PERMISSIONS = [
  "access.roles.assign", "access.roles.delegate", "access.governance.manage",
] as const;

// Only capabilities of the existing administrative APIs are eligible for legacy access.
// access.roles.assign stays here: legacy Super Admin compatibility is the only remaining role grantor.
export const ADMIN_PERMISSIONS = [
  "employees.manage", "employees.read.all", "organization.manage", "access.manage",
  "access.roles.assign", "access.roles.delegate", "access.governance.manage",
  "approvals.policy.manage", "leave.configuration.manage", "attendance.records.manage",
  "payslips.import", "payslips.publish", "attendance.devices.read",
  // AUTH-MON-001: di sini supaya akun break-glass tidak kehilangan pantauan aktivasi yang sudah
  // dilihatnya sejak rilis 21 Des. Tidak memberikan apa pun kepada peran mana pun.
  ACTIVATION_MONITOR_READ_PERMISSION,
  "attendance.devices.configure", "attendance.devices.operate", "attendance.devices.export",
  "attendance.devices.destructive", "attendance.devices.firmware", "attendance.devices.biometrics",
  "attendance.devices.technical",
  "attendance.schedule.manage", "attendance.policy.manage",
  "attendance.clarification.manage", "attendance.reports.read", "attendance.overtime.manage",
  "attendance.shift_swap.manage", "attendance.calculation.run",
] as const;
export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

export interface AuthorizationContext {
  organizationPermissions: string[];
  /** RPT-001 D-15: only on /auth/me and login, only keys in UNIT_SCOPED_PERMISSIONS. UI hint;
   * the report routes resolve the scope themselves on every call. */
  unitPermissions?: string[];
}

/** @deprecated AUTH-011: remove only after accepted OIDC cutover and administrator UAT.
 * This is HCIS compatibility, never SQ Platform Administrator or workflow approval.
 */
export function hasLegacySuperAdminCompatibility(principal: AuthPrincipal, permission: string): boolean {
  return principal.principalType === "SUPER_ADMIN"
    && (ADMIN_PERMISSIONS as readonly string[]).includes(permission);
}

export async function hasOrganizationPermission(
  db: Pick<Pool, "query">,
  accountId: string,
  permissionKey: string,
): Promise<boolean> {
  const result = await db.query<{ allowed: boolean }>(
    `SELECT EXISTS (
      SELECT 1
      FROM account_role_assignments assignment
      JOIN role_permissions role_permission ON role_permission.role_id = assignment.role_id
      JOIN accounts principal_account ON principal_account.id = assignment.account_id
      JOIN employees principal_employee ON principal_employee.id = principal_account.employee_id
      WHERE assignment.account_id = $1
        AND role_permission.permission_key = $2
        AND principal_account.principal_type = 'EMPLOYEE'
        AND principal_account.status = 'active' AND principal_employee.status = 'active'
        AND assignment.scope_type = 'organization'
        AND assignment.organizational_unit_id IS NULL
        AND (assignment.starts_on IS NULL OR assignment.starts_on <= current_date)
        AND (assignment.ends_on IS NULL OR assignment.ends_on >= current_date)
    ) OR EXISTS (
      -- AUTH-015 (ADR-0007): a role linked to a seat this account's employee holds today. The
      -- function applies the same account and employee guards and never yields access.*.
      SELECT 1 FROM hcis_seat_permissions(current_date, $1::uuid) seat WHERE seat.permission_key = $2
    ) AS allowed`,
    [accountId, permissionKey],
  );
  return result.rows[0]?.allowed === true;
}

export async function hasEffectiveOrganizationPermission(
  db: Pick<Pool, "query">, principal: AuthPrincipal, permission: string,
): Promise<boolean> {
  if (hasLegacySuperAdminCompatibility(principal, permission)) return true;
  if (principal.principalType !== "EMPLOYEE") return false;
  return hasOrganizationPermission(db, principal.id, permission);
}

/** ORG-010 §1.3: an active FOUNDATION_BOARD account (path B), or an active EMPLOYEE with an active
 * employee record and an effective organization-scope board.read assignment (path A). No cache. */
export async function hasBoardAccess(
  db: Pick<Pool, "query">, account: { id: string; principalType: string; status?: string },
): Promise<boolean> {
  if (account.status !== undefined && account.status !== "active") return false;
  if (account.principalType === "FOUNDATION_BOARD") return true;
  if (account.principalType !== "EMPLOYEE") return false;
  return hasOrganizationPermission(db, account.id, BOARD_READ_PERMISSION);
}

export async function resolveAuthorizationContext(
  db: Pick<Pool, "query">, principal: AuthPrincipal,
): Promise<AuthorizationContext> {
  const compatibility = ADMIN_PERMISSIONS.filter((key) => hasLegacySuperAdminCompatibility(principal, key));
  if (principal.principalType !== "EMPLOYEE") return { organizationPermissions: compatibility };
  const result = await db.query<{ permissionKey: string }>(
    `SELECT DISTINCT role_permission.permission_key AS "permissionKey"
     FROM account_role_assignments assignment
     JOIN role_permissions role_permission ON role_permission.role_id = assignment.role_id
     JOIN accounts principal_account ON principal_account.id = assignment.account_id
     JOIN employees principal_employee ON principal_employee.id = principal_account.employee_id
     WHERE assignment.account_id = $1::uuid
       AND principal_account.principal_type = 'EMPLOYEE'
       AND principal_account.status = 'active' AND principal_employee.status = 'active'
       AND assignment.scope_type = 'organization'
       AND assignment.organizational_unit_id IS NULL
       AND (assignment.starts_on IS NULL OR assignment.starts_on <= current_date)
       AND (assignment.ends_on IS NULL OR assignment.ends_on >= current_date)
     UNION
     -- AUTH-015 (ADR-0007): roles that follow a seat the employee holds today, evaluated on every
     -- request so a change of seat holder moves the role with no further step.
     SELECT seat.permission_key FROM hcis_seat_permissions(current_date, $1::uuid) seat
     ORDER BY 1`, [principal.id],
  );
  return { organizationPermissions: result.rows.map((row) => row.permissionKey) };
}

/**
 * RPT-001 D-15: the UNIT_SCOPED_PERMISSIONS this account holds through an effective unit-scoped
 * assignment, so the screen can offer the report menu. Same account, employee and date checks as
 * the organization guard. Nothing authorizes from this list; the report routes resolve the units.
 */
export async function resolveUnitScopedPermissions(
  db: Pick<Pool, "query">, principal: AuthPrincipal,
): Promise<string[]> {
  if (principal.principalType !== "EMPLOYEE") return [];
  const result = await db.query<{ permissionKey: string }>(
    `SELECT DISTINCT role_permission.permission_key AS "permissionKey"
     FROM account_role_assignments assignment
     JOIN role_permissions role_permission ON role_permission.role_id = assignment.role_id
     JOIN accounts principal_account ON principal_account.id = assignment.account_id
     JOIN employees principal_employee ON principal_employee.id = principal_account.employee_id
     WHERE assignment.account_id = $1
       AND role_permission.permission_key = ANY($2::text[])
       AND principal_account.principal_type = 'EMPLOYEE'
       AND principal_account.status = 'active' AND principal_employee.status = 'active'
       AND assignment.scope_type = 'unit'
       AND assignment.organizational_unit_id IS NOT NULL
       AND (assignment.starts_on IS NULL OR assignment.starts_on <= current_date)
       AND (assignment.ends_on IS NULL OR assignment.ends_on >= current_date)
     ORDER BY role_permission.permission_key`, [principal.id, [...UNIT_SCOPED_PERMISSIONS]],
  );
  return result.rows.map((row) => row.permissionKey);
}

/** /auth/me and login: the organization context plus the RPT-001 unit-scoped hint. */
export async function resolveSessionAuthorization(
  db: Pick<Pool, "query">, principal: AuthPrincipal,
): Promise<AuthorizationContext> {
  const context = await resolveAuthorizationContext(db, principal);
  return { ...context, unitPermissions: await resolveUnitScopedPermissions(db, principal) };
}
