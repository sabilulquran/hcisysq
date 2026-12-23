import { AdminApiError } from "@/lib/adminEmployees";

export interface OrganizationUnitSummary {
  id: string;
  name: string;
  employeeCount: number;
  activeCount: number;
}

export interface PositionSummary {
  id: string;
  name: string;
  employeeCount: number;
  activeCount: number;
}

export interface OrganizationAdminResponse {
  units: OrganizationUnitSummary[];
  positions: PositionSummary[];
  reportingLines: {
    activeEmployees: number;
    assignedManagers: number;
    missingManagers: number;
  };
}

export interface RoleAssignment {
  id: string;
  accountId: string;
  roleId: string;
  roleKey: string;
  roleName: string;
  scopeType: "own" | "unit" | "organization";
  organizationalUnitId: string | null;
  organizationalUnitName: string | null;
  startsOn: string | null;
  endsOn: string | null;
  reason: string | null;
  createdAt: string;
}

export interface EmployeeDetailResponse {
  employee: {
    id: string;
    employeeNumber: string;
    fullName: string;
    status: "active" | "inactive" | "resigned";
    employmentStatus: string | null;
    unitId: string | null;
    unitName: string | null;
    positionId: string | null;
    positionName: string | null;
    email: string | null;
    phone: string | null;
    education: string | null;
    startedOn: string | null;
    endedOn: string | null;
    /** EMP-005 S2B §8.7: OUTSIDE_HCIS means the record is read-only. */
    managementScope: "MANAGED" | "OUTSIDE_HCIS";
    managementScopeReason: string | null;
    managementScopeNote: string | null;
    managerEmployeeId: string | null;
    managerEmployeeNumber: string | null;
    managerFullName: string | null;
    accountId: string | null;
    accountEmail: string | null;
    accountStatus: "invited" | "active" | "suspended" | "inactive" | null;
  };
  /**
   * AUTH-002-INVITE: `invitation` berarti aktivasi berjalan lewat Akun SQ, dan tautan kata sandi
   * HCIS yang lama selalu ditolak. Boleh kosong: jawaban lama tidak memuatnya.
   */
  activationMethod?: "link" | "invitation";
  /**
   * ORG-004 D-R11: dari mana atasan langsung dibaca. `legacyReadBy` adalah alur yang masih membaca
   * kolom lama; kosong (`superseded`) berarti atasan datang dari bagan untuk semua alur dan kolom
   * lama tidak dapat diubah. `structural` diisi bila Cuti Tahunan orang ini sudah `STRUCTURE`.
   */
  managerSource?: {
    asOf: string;
    legacyReadBy: string[];
    superseded: boolean;
    structural: {
      manager: { employeeId: string; employeeNumber: string; fullName: string } | null;
      unresolvedCode: string | null;
    } | null;
  };
  managerCandidates: Array<{
    id: string;
    employeeNumber: string;
    fullName: string;
    unitName: string | null;
    positionName: string | null;
  }>;
  assignments: RoleAssignment[];
}

export interface AccessRole {
  id: string;
  roleKey: string;
  name: string;
  description: string | null;
  permissions: string[];
  /** AUTH-011 §Scope per peran: the scopes that make this role work, decided by the API. */
  allowedScopes?: Array<"own" | "unit" | "organization">;
}

export interface AccessAccount {
  id: string;
  employeeId: string | null;
  email: string;
  principalType: "EMPLOYEE" | "FOUNDATION_BOARD" | "SUPER_ADMIN";
  status: "invited" | "active" | "suspended" | "inactive";
  employeeNumber: string | null;
  employeeName: string | null;
  employeeStatus: "active" | "inactive" | "resigned" | null;
  unitName: string | null;
  createdAt: string;
  /** AUTH-002-INVITE: latest "Kirim aktivasi" for this account, without contacts. */
  latestInvitation?: ActivationInvitationSummary | null;
  /** AUTH-003-WA: an Akun SQ exists, so a WhatsApp activation link can be made for this account. */
  akunSqPrepared?: boolean;
  /** AUTH-003-WA: verification of the two contacts, from Akun SQ. Null when it could not answer. */
  contacts?: { emailVerified: boolean; emailPresent: boolean; whatsappVerified: boolean } | null;
  assignments: RoleAssignment[];
  /** AUTH-015: roles held because of a seat, not granted directly. `effective` is false while the account is not active. */
  seatRoles?: Array<{
    roleKey: string;
    roleName: string;
    positionKey: string;
    positionTitle: string;
    unitName: string | null;
    kind: "PRIMARY" | "ACTING";
    effective: boolean;
  }>;
}

export type InvitationEmailStatus = "sent" | "not_needed" | "failed";
export type InvitationWhatsAppStatus = "pending" | "sent" | "dry_run" | "no_phone" | "not_allowlisted" | "failed" | "skipped";
export type InvitationHubAccess = "granted" | "already_active" | "revoked";

export interface ActivationInvitationSummary {
  sentAt: string;
  emailStatus: InvitationEmailStatus;
  whatsappStatus: InvitationWhatsAppStatus;
  hubAccess: InvitationHubAccess;
  completedAt: string | null;
  revokedAt: string | null;
}

export interface AccessAdminResponse {
  /** AUTH-002-INVITE: `invitation` when HCIS signs in with Akun SQ, `link` in local mode. */
  activationMethod?: "link" | "invitation";
  /** One page of accounts with their role assignments (ENG-LIST-001). */
  accounts: AccessAccount[];
  pagination: { page: number; pageSize: number; total: number; pageCount: number };
  roles: AccessRole[];
  units: Array<{ id: string; name: string }>;
  summary: {
    accounts: number;
    active: number;
    invited: number;
    unaccountedActiveEmployees: number;
  };
}

async function readJson<T>(response: Response): Promise<T> {
  if (response.ok) {
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  const body = (await response.json().catch(() => null)) as
    | { code?: string; message?: string }
    | null;
  throw new AdminApiError(
    response.status,
    body?.code ?? "REQUEST_FAILED",
    body?.message ?? "Permintaan tidak dapat diproses.",
  );
}

export async function getOrganizationAdmin(): Promise<OrganizationAdminResponse> {
  const response = await fetch("/api/admin/organization", {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  return readJson<OrganizationAdminResponse>(response);
}

export async function getEmployeeDetail(employeeId: string): Promise<EmployeeDetailResponse> {
  const response = await fetch(`/api/admin/employees/${employeeId}`, {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  return readJson<EmployeeDetailResponse>(response);
}

export async function updateEmployeeContact(
  employeeId: string,
  input: { email: string | null; phone: string | null },
): Promise<{ employeeId: string; email: string | null; phone: string | null; accountEmailChanged: false }> {
  const response = await fetch(`/api/admin/employees/${employeeId}/contact`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(input),
  });
  return readJson(response);
}

export async function updateDirectManager(
  employeeId: string,
  managerEmployeeId: string | null,
): Promise<{ employeeId: string; managerEmployeeId: string | null }> {
  const response = await fetch(`/api/admin/employees/${employeeId}/manager`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ managerEmployeeId }),
  });
  return readJson(response);
}

export interface AccessAdminQuery {
  q?: string;
  includeInactive?: boolean;
  page?: number;
  pageSize?: number;
}

export async function getAccessAdmin(query: AccessAdminQuery = {}): Promise<AccessAdminResponse> {
  const params = new URLSearchParams();
  if (query.q?.trim()) params.set("q", query.q.trim());
  if (query.includeInactive) params.set("includeInactive", "true");
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  const suffix = params.size ? `?${params.toString()}` : "";
  const response = await fetch(`/api/admin/access${suffix}`, {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  return readJson<AccessAdminResponse>(response);
}

export async function prepareEmployeeAccount(input: {
  employeeId: string;
  email?: string;
}): Promise<{
  id: string;
  employeeId: string;
  email: string;
  principalType: "EMPLOYEE";
  status: "invited";
}> {
  const response = await fetch("/api/admin/access/employee-accounts", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(input),
  });
  return readJson(response);
}

export async function updateAccountStatus(
  accountId: string,
  status: "invited" | "active" | "suspended" | "inactive",
): Promise<{ id: string; status: string }> {
  const response = await fetch(`/api/admin/access/accounts/${accountId}/status`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ status }),
  });
  return readJson(response);
}

export async function createRoleAssignment(
  accountId: string,
  input: {
    roleId: string;
    scopeType: "own" | "unit" | "organization";
    organizationalUnitId?: string | null;
    startsOn?: string | null;
    endsOn?: string | null;
    reason?: string | null;
  },
): Promise<{ id: string }> {
  const response = await fetch(`/api/admin/access/accounts/${accountId}/role-assignments`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(input),
  });
  return readJson(response);
}

export async function removeRoleAssignment(assignmentId: string): Promise<void> {
  const response = await fetch(`/api/admin/access/role-assignments/${assignmentId}`, {
    method: "DELETE",
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  await readJson<void>(response);
}

/**
 * AUTH-015 (ADR-0007): a role follows the seats it is linked to. Whoever holds a linked seat today
 * (primary or Plt) holds the role; the API decides that on every request.
 */
export type RoleSeatStatus = "NO_PUBLISHED_STRUCTURE" | "SEAT_NOT_IN_STRUCTURE" | "SEAT_VACANT" | "HELD";
export type SeatNotEffectiveReason = "NO_ACCOUNT" | "ACCOUNT_NOT_ACTIVE" | "EMPLOYEE_NOT_ACTIVE";

export interface RoleSeat {
  positionKey: string;
  title: string | null;
  unitName: string | null;
  reason: string;
  setAt: string;
  status: RoleSeatStatus;
  incumbents: Array<{
    employeeId: string;
    name: string;
    kind: "PRIMARY" | "ACTING";
    accountId: string | null;
    roleEffective: boolean;
    notEffectiveReason: SeatNotEffectiveReason | null;
    alsoDirect: boolean;
  }>;
}

export type RoleSeatMismatch =
  | { kind: "DIRECT_HOLDER_NOT_SEATED"; accountId: string; employeeId: string | null; name: string }
  | {
      kind: "SEAT_HOLDER_NOT_EFFECTIVE";
      positionKey: string;
      employeeId: string;
      name: string;
      incumbentKind: "PRIMARY" | "ACTING";
      reason: SeatNotEffectiveReason;
    };

export interface RoleSeatCheck {
  roleKey: string;
  roleName: string;
  asOf: string;
  seats: RoleSeat[];
  holders: Array<{ accountId: string; employeeId: string | null; name: string }>;
  mismatches: RoleSeatMismatch[];
}

export interface RoleSeatChecksResponse {
  asOf: string;
  items: RoleSeatCheck[];
  /** Roles the API allows to follow a seat; never one that administers access. */
  linkableRoles: Array<{ roleKey: string; roleName: string }>;
}

export async function getRoleSeatChecks(): Promise<RoleSeatChecksResponse> {
  const response = await fetch("/api/admin/access/role-seat-checks", {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  return readJson(response);
}

export interface RoleSeatHolderPreview {
  employeeId: string;
  name: string;
  kind: "PRIMARY" | "ACTING";
  effectiveFrom: string;
  effectiveTo: string | null;
  accountStatus: string | null;
}

/** Super Admin only: who would receive the role through this seat, today or later. Writes nothing. */
export async function previewRoleSeatLink(
  input: { roleKey: string; positionKey: string; reason: string },
): Promise<{ preview: true; holders: RoleSeatHolderPreview[] }> {
  const response = await fetch("/api/admin/access/role-seat-links", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ ...input, preview: true }),
  });
  return readJson(response);
}

/** Super Admin only: linking a seat grants the role to whoever holds it. */
export async function addRoleSeatLink(
  input: { roleKey: string; positionKey: string; reason: string },
): Promise<{ roleKey: string; check: RoleSeatCheck | null }> {
  const response = await fetch("/api/admin/access/role-seat-links", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(input),
  });
  return readJson(response);
}

/** Super Admin only: the role stops following this seat at the next request. */
export async function removeRoleSeatLink(
  roleKey: string,
  positionKey: string,
  reason: string,
): Promise<{ roleKey: string; check: RoleSeatCheck | null }> {
  const response = await fetch(
    `/api/admin/access/role-seat-links/${encodeURIComponent(roleKey)}/${encodeURIComponent(positionKey)}`,
    {
      method: "DELETE",
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ reason }),
    },
  );
  return readJson(response);
}
