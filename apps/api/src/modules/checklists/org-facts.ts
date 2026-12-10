// EMP-014 §4 (SQ Hub ADR-0016 D3, A-03–A-05): organization facts as HCIS knows them today, for the
// shared assignment rules. Read from the employee master and the latest published ORG-004
// structure; nothing here writes, and nothing new is registered about people.

import type { Pool, PoolClient } from "pg";

import type { OrgFacts } from "./engine.js";

type Db = Pool | PoolClient;

/** The same namespaced ids as the Organization Directory, so stored rules look alike in both apps. */
export const EMPLOYEE_REF = "hcis:employee:";
export const POSITION_REF = "hcis:org-position:";
export const NODE_REF = "hcis:org-node:";

export const employeeRef = (id: string): string => `${EMPLOYEE_REF}${id}`;
export function employeeIdOf(ref: string | null | undefined): string | null {
  return ref?.startsWith(EMPLOYEE_REF) ? ref.slice(EMPLOYEE_REF.length) : null;
}

/**
 * Tanggal kerja hari ini menurut Asia/Jakarta, bukan `current_date`.
 *
 * `current_date` adalah tanggal menurut zona waktu sesi database. Di Mi8VPS zona itu kebetulan
 * Asia/Jakarta sehingga keduanya sama, tapi di CI (UTC) keduanya berbeda setiap hari antara
 * 17:00 dan 24:00 UTC, yaitu 00:00–07:00 WIB. Pada jam-jam itu struktur organisasi yang mulai
 * berlaku hari ini belum dianggap berlaku, sehingga `resolveAssignee` tidak menemukan atasan
 * dan setiap tugas SUBJECT_MANAGER jatuh ke pemilik checklist. Ketergantungan pada konfigurasi
 * server itu sendiri yang jadi bug-nya; repo ini memang sudah memakai idiom di bawah
 * (`checklists/service.ts` baris 96).
 */
const HARI_INI = "(now() AT TIME ZONE 'Asia/Jakarta')::date";

const LATEST_PUBLISHED = `
  SELECT id FROM organization_change_sets
   WHERE status = 'PUBLISHED' AND effective_on <= ${HARI_INI}
   ORDER BY effective_on DESC, published_at DESC NULLS LAST, created_at DESC, id DESC
   LIMIT 1`;

const CURRENT = (alias: string) =>
  `${alias}.effective_from <= ${HARI_INI} AND (${alias}.effective_to IS NULL OR ${alias}.effective_to >= ${HARI_INI})`;

/**
 * `subjectEmployeeId` is eligible even when no longer active: an exit checklist may start after
 * the last day, and its tasks for the leaving person still go to them (EMP-014 §4).
 */
export async function loadOrgFacts(db: Db, subjectEmployeeId: string | null): Promise<OrgFacts> {
  const employees = await db.query<{ id: string; status: string; managerId: string | null }>(
    `SELECT id, status, direct_manager_employee_id AS "managerId" FROM employees WHERE removed_at IS NULL`,
  );
  const seats = await db.query<{ key: string; nodeKey: string; parentKey: string | null }>(
    `WITH latest AS (${LATEST_PUBLISHED})
     SELECT position.stable_key AS key, position.node_key AS "nodeKey", position.parent_position_key AS "parentKey"
       FROM latest JOIN organization_positions position ON position.change_set_id = latest.id
      WHERE position.active AND ${CURRENT("position")}`,
  );
  const holders = await db.query<{ positionKey: string; employeeId: string; kind: string }>(
    `WITH latest AS (${LATEST_PUBLISHED})
     SELECT incumbent.position_key AS "positionKey", incumbent.employee_id AS "employeeId", incumbent.kind
       FROM latest JOIN organization_incumbencies incumbent ON incumbent.change_set_id = latest.id
      WHERE ${CURRENT("incumbent")}`,
  );
  const leaders = await db.query<{ nodeKey: string; positionKey: string }>(
    `WITH latest AS (${LATEST_PUBLISHED})
     SELECT binding.subject_key AS "nodeKey", binding.target_position_key AS "positionKey"
       FROM latest JOIN organization_authority_bindings binding ON binding.change_set_id = latest.id
      WHERE binding.subject_kind = 'NODE' AND binding.binding_type = 'LEADER' AND ${CURRENT("binding")}`,
  );

  const active = new Set(employees.rows.filter((row) => row.status === "active").map((row) => employeeRef(row.id)));
  const managerOfRow = new Map(employees.rows.map((row) => [employeeRef(row.id), row.managerId]));
  const parentOf = new Map(seats.rows.map((row) => [row.key, row.parentKey]));
  const incumbents = new Map<string, string[]>();
  const primarySeat = new Map<string, { key: string; primary: boolean }>();
  for (const row of holders.rows) {
    if (!parentOf.has(row.positionKey)) continue; // the seat is inactive or out of date
    const person = employeeRef(row.employeeId);
    incumbents.set(row.positionKey, [...(incumbents.get(row.positionKey) ?? []), person]);
    // A-05: the person's own seat — a PRIMARY incumbency first, then the smallest seat key.
    const current = primarySeat.get(person);
    const primary = row.kind === "PRIMARY";
    if (!current || (primary && !current.primary) || (primary === current.primary && row.positionKey < current.key)) {
      primarySeat.set(person, { key: row.positionKey, primary });
    }
  }
  const holdersOf = (key: string | null | undefined): string[] => (key ? [...(incumbents.get(key) ?? [])].sort() : []);
  const subject = subjectEmployeeId ? employeeRef(subjectEmployeeId) : null;

  return {
    isActive: (id) => active.has(id),
    incumbentsOf: (positionRef) => (positionRef.startsWith(POSITION_REF) ? holdersOf(positionRef.slice(POSITION_REF.length)) : []),
    // A-03: the holders of the seat bound as LEADER of the unit.
    leadersOf: (unitRef) => {
      if (!unitRef.startsWith(NODE_REF)) return [];
      const nodeKey = unitRef.slice(NODE_REF.length);
      return leaders.rows.filter((row) => row.nodeKey === nodeKey).flatMap((row) => holdersOf(row.positionKey));
    },
    // A-05: the recorded direct manager when active, otherwise the holder of the parent seat,
    // climbing past vacant seats.
    managerOf: (personRef) => {
      const direct = managerOfRow.get(personRef);
      if (direct && active.has(employeeRef(direct)) && employeeRef(direct) !== personRef) return employeeRef(direct);
      const seen = new Set<string>();
      let current = parentOf.get(primarySeat.get(personRef)?.key ?? "") ?? null;
      while (current && !seen.has(current)) {
        seen.add(current);
        const found = holdersOf(current).filter((id) => id !== personRef && active.has(id));
        if (found.length > 0) return found[0]!;
        current = parentOf.get(current) ?? null;
      }
      return null;
    },
    isEligible: (id) => active.has(id) || id === subject,
  };
}
