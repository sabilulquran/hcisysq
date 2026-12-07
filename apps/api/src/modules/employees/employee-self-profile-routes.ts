// EMP-013 (docs/domain/employee-profile.md): the signed-in employee's own employment profile.
//
// One read route, no permission: the employee is always taken from the session, so no request
// can name anyone else (P-05). HC reads the same facts through the employee detail screens under
// their existing permissions. Only data types HCIS already holds are returned (P-03): identity
// numbers are masked to the last four characters of a VERIFIED EMP-011 document, family identity
// numbers are never collected, and payroll data stays in Payroll. Notes HC writes and voided
// records are never sent. Reading one's own profile is not audited (P-08).

import type { FastifyInstance, FastifyReply } from "fastify";
import type { Pool } from "pg";

import type { ApiConfig } from "../../config/env.js";
import { AUTH_COOKIE_NAME, AuthService, readCookie } from "../auth/service.js";
import { DOCUMENT_TYPE_RULES, type DocumentType } from "../employee-documents/domain.js";
import { jakartaToday } from "../employment/infrastructure/postgres-employment-store.js";

/** P-03: the identity documents whose masked number the profile shows. */
export const PROFILE_IDENTITY_TYPES = ["KTP", "KK", "NPWP", "BPJS_KESEHATAN", "BPJS_KETENAGAKERJAAN"] as const satisfies readonly DocumentType[];

/** ENG-LIST-001 exception recorded in EMP-013 §4: one person's records, capped defensively. */
const RECORD_CAP = 50;

function send(reply: FastifyReply, status: number, body: unknown) {
  reply.header("Cache-Control", "no-store");
  return reply.status(status).send(body);
}

function capped<T>(rows: T[]): { rows: T[]; truncated: boolean } {
  return { rows: rows.slice(0, RECORD_CAP), truncated: rows.length > RECORD_CAP };
}

export async function registerEmployeeSelfProfileRoutes(
  app: FastifyInstance,
  pool: Pool,
  config: ApiConfig,
  injectedAuth?: Pick<AuthService, "getSession">,
  today: () => string = jakartaToday,
) {
  if (!config.AUTH_ENCRYPTION_KEY) throw new Error("AUTH_ENCRYPTION_KEY is required for employee profile routes");
  const auth = injectedAuth ?? new AuthService(
    pool,
    config.AUTH_ENCRYPTION_KEY,
    config.AUTH_SESSION_TTL_HOURS,
    config.NODE_ENV === "production",
  );

  app.get("/employees/me/profile", async (request, reply) => {
    const session = await auth.getSession(readCookie(request.headers.cookie, AUTH_COOKIE_NAME));
    if (!session) return send(reply, 401, { code: "UNAUTHENTICATED", message: "Sesi tidak ditemukan atau sudah berakhir." });
    const account = await pool.query<{ employeeId: string }>(
      `SELECT employee_id AS "employeeId" FROM accounts
        WHERE id = $1 AND principal_type = 'EMPLOYEE' AND employee_id IS NOT NULL`,
      [session.principal.id],
    );
    const employeeId = account.rows[0]?.employeeId;
    if (!employeeId) {
      return send(reply, 403, { code: "EMPLOYEE_ACCOUNT_REQUIRED", message: "Halaman ini hanya untuk akun pegawai." });
    }

    const main = await pool.query<{
      employeeNumber: string; fullName: string; status: string; employmentStatus: string | null;
      employmentType: string | null; unitName: string | null; positionName: string | null;
      functionalPosition: string | null; structuralPosition: string | null; startedOn: string | null;
      education: string | null; managerName: string | null; managementScope: string;
      email: string | null; phone: string | null;
    }>(
      `SELECT e.employee_number AS "employeeNumber", e.full_name AS "fullName", e.status,
              e.employment_status AS "employmentStatus", e.employment_type AS "employmentType",
              u.name AS "unitName", p.name AS "positionName",
              e.functional_position AS "functionalPosition", e.structural_position AS "structuralPosition",
              to_char(e.started_on, 'YYYY-MM-DD') AS "startedOn", e.education,
              manager.full_name AS "managerName", e.management_scope AS "managementScope",
              e.email, e.phone
         FROM employees e
         LEFT JOIN organizational_units u ON u.id = e.organizational_unit_id
         LEFT JOIN positions p ON p.id = e.position_id
         LEFT JOIN employees manager ON manager.id = e.direct_manager_employee_id
        WHERE e.id = $1 AND e.removed_at IS NULL`,
      [employeeId],
    );
    const employee = main.rows[0];
    if (!employee) return send(reply, 404, { code: "EMPLOYEE_NOT_FOUND", message: "Data pegawai tidak ditemukan." });

    const date = today();
    const [identity, addresses, family, education, skills, emergency] = await Promise.all([
      pool.query<{ documentType: DocumentType; numberLast4: string | null }>(
        `SELECT DISTINCT ON (document_type) document_type AS "documentType", number_last4 AS "numberLast4"
           FROM employee_documents
          WHERE employee_id = $1 AND status = 'VERIFIED' AND document_type = ANY($2::text[])
          ORDER BY document_type, decided_at DESC NULLS LAST, created_at DESC`,
        [employeeId, [...PROFILE_IDENTITY_TYPES]],
      ),
      pool.query<{
        kind: "DOMISILI" | "KTP"; addressLine: string; village: string | null; district: string | null;
        city: string; province: string | null; postalCode: string | null; validFrom: string;
      }>(
        `SELECT kind, address_line AS "addressLine", village, district, city, province,
                postal_code AS "postalCode", to_char(valid_from, 'YYYY-MM-DD') AS "validFrom"
           FROM employee_addresses
          WHERE employee_id = $1 AND voided_at IS NULL
            AND valid_from <= $2::date AND (valid_to IS NULL OR valid_to >= $2::date)
          ORDER BY kind, valid_from DESC, created_at DESC, id`,
        [employeeId, date],
      ),
      pool.query<{
        relation: string; fullName: string; birthDate: string | null; gender: string | null;
        isDependent: boolean; isEmergencyContact: boolean; emergencyPhone: string | null; emergencyPriority: number | null;
      }>(
        `SELECT relation, full_name AS "fullName", to_char(birth_date, 'YYYY-MM-DD') AS "birthDate", gender,
                is_dependent AS "isDependent", is_emergency_contact AS "isEmergencyContact",
                emergency_phone AS "emergencyPhone", emergency_priority AS "emergencyPriority"
           FROM employee_family_members
          WHERE employee_id = $1 AND voided_at IS NULL
            AND valid_from <= $2::date AND (valid_to IS NULL OR valid_to >= $2::date)
          ORDER BY relation, dependent_order NULLS LAST, full_name
          LIMIT ${RECORD_CAP + 1}`,
        [employeeId, date],
      ),
      pool.query<{
        level: string; institutionName: string; major: string | null; startedYear: number | null;
        completedYear: number | null; completionStatus: string; degreeTitle: string | null; verificationStatus: string;
      }>(
        `SELECT level, institution_name AS "institutionName", major, started_year AS "startedYear",
                completed_year AS "completedYear", completion_status AS "completionStatus",
                degree_title AS "degreeTitle", verification_status AS "verificationStatus"
           FROM employee_education
          WHERE employee_id = $1 AND voided_at IS NULL
          ORDER BY completed_year DESC NULLS FIRST, created_at DESC
          LIMIT ${RECORD_CAP + 1}`,
        [employeeId],
      ),
      pool.query<{
        kind: string; name: string; category: string; proficiency: string | null; issuer: string | null;
        issuedOn: string | null; expiresOn: string | null; verificationStatus: string;
      }>(
        `SELECT kind, name, category, proficiency, issuer,
                to_char(issued_on, 'YYYY-MM-DD') AS "issuedOn", to_char(expires_on, 'YYYY-MM-DD') AS "expiresOn",
                verification_status AS "verificationStatus"
           FROM employee_skills
          WHERE employee_id = $1 AND voided_at IS NULL
          ORDER BY kind, expires_on NULLS LAST, name
          LIMIT ${RECORD_CAP + 1}`,
        [employeeId],
      ),
      // Its own query, not a filter over the capped family list: an emergency contact sorted
      // past the family cap would otherwise disappear without any marker.
      pool.query<{ fullName: string; relation: string; phone: string | null; priority: number | null }>(
        `SELECT full_name AS "fullName", relation, emergency_phone AS "phone", emergency_priority AS "priority"
           FROM employee_family_members
          WHERE employee_id = $1 AND voided_at IS NULL AND is_emergency_contact
            AND valid_from <= $2::date AND (valid_to IS NULL OR valid_to >= $2::date)
          ORDER BY emergency_priority NULLS LAST, full_name
          LIMIT ${RECORD_CAP + 1}`,
        [employeeId, date],
      ),
    ]);

    const numbers = new Map(identity.rows.map((row) => [row.documentType, row.numberLast4]));
    const address = (kind: "DOMISILI" | "KTP") => addresses.rows.find((row) => row.kind === kind) ?? null;
    const familyRows = capped(family.rows);
    const emergencyRows = capped(emergency.rows);
    const { email, phone, ...mainFields } = employee;

    return send(reply, 200, {
      date,
      main: mainFields,
      sensitive: {
        identityNumbers: PROFILE_IDENTITY_TYPES.map((documentType) => {
          const last4 = numbers.get(documentType);
          return {
            documentType,
            label: DOCUMENT_TYPE_RULES[documentType].label,
            numberMasked: last4 ? `••••${last4}` : null,
            onFile: numbers.has(documentType),
          };
        }),
        ktpAddress: address("KTP"),
        family: familyRows.rows.map(({ relation, fullName, birthDate, gender, isDependent }) => ({
          relation, fullName, birthDate, gender, isDependent,
        })),
        familyTruncated: familyRows.truncated,
      },
      contact: {
        email,
        phone,
        domicileAddress: address("DOMISILI"),
        emergencyContacts: emergencyRows.rows,
        emergencyContactsTruncated: emergencyRows.truncated,
      },
      education: capped(education.rows),
      skills: capped(skills.rows),
      canPropose: employee.managementScope !== "OUTSIDE_HCIS" && employee.status === "active",
    });
  });
}
