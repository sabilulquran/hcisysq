/**
 * PAY-005 R10 (docs/domain/payroll-readiness.md): what a monthly calculation read from
 * master data, kept per result as three digests, so a submission can tell whether an
 * employment that stayed in the period changed after the last calculation.
 *
 * - employment: start, service start, end date, end basis and precision, legal entity,
 *   staff type, whether it was voided (an end date set in the middle of the period), and
 *   whether the person keeps an employment with this employer past the period end (a rehire
 *   recorded or voided afterwards decides between Pasal 17 and TER for employer-borne PPh21,
 *   calculation.ts continuingEmployees);
 * - term: the employment term in force on the pay date, by id and category (another
 *   category, a contract that lapsed or was extended);
 * - profile: the compensation profile in force on the pay date, every column except the
 *   bookkeeping ones and its closing date (a new profile in force, or one corrected in
 *   place). Closing it for a successor that starts after the pay date changes nothing the
 *   calculation read, so it is not a change.
 *
 * Digests only: no amount, account or identity number leaves the database here.
 */
import type { Pool, PoolClient } from "pg";

import { LATEST_RESULTS_OF_PERIOD } from "./store.js";

export type MasterSnapshot = { employment: string; term: string | null; profile: string | null };

export type MasterDataDrift = {
  /** Employments with at least one change, or with no snapshot at all. */
  changed: number;
  employment: number;
  term: number;
  profile: number;
  /** Results calculated before R10 or on an employment no longer on record: unknown, so stale. */
  unrecorded: number;
};

/**
 * The three digests of employment `e`, read on the pay date bound to `payDateParam` and the
 * period end bound to `periodEndParam`. All three are NULL when `e` is not on record.
 */
function digestColumns(payDateParam: string, periodEndParam: string): string {
  return `
    CASE WHEN e.id IS NULL THEN NULL ELSE md5(jsonb_build_object(
      'started_on', e.started_on, 'service_start_on', e.service_start_on,
      'ended_on', e.ended_on, 'end_basis', e.end_basis, 'end_precision', e.end_precision,
      'legal_entity_key', e.legal_entity_key, 'staff_type', e.staff_type,
      'voided', e.voided_by_action_id IS NOT NULL,
      'continuing', EXISTS (
        SELECT 1 FROM employments other
        WHERE other.employee_id = e.employee_id
          AND other.voided_by_action_id IS NULL
          AND coalesce(other.legal_entity_key, '00000000-0000-0000-0000-000000000000'::uuid)
              = coalesce(e.legal_entity_key, '00000000-0000-0000-0000-000000000000'::uuid)
          AND (other.ended_on IS NULL OR other.ended_on > ${periodEndParam}::date)))::text) END AS "employment",
    (SELECT md5(jsonb_build_object('id', t.id, 'category', t.category)::text)
       FROM employment_terms t
       WHERE t.employment_id = e.id
         AND t.voided_by_action_id IS NULL
         AND (t.effective_from IS NULL OR t.effective_from <= ${payDateParam}::date)
         AND (t.effective_to IS NULL OR t.effective_to >= ${payDateParam}::date)
       ORDER BY t.sequence DESC LIMIT 1) AS "term",
    (SELECT md5((to_jsonb(p) - 'effective_to' - 'recorded_at' - 'recorded_by_account_id')::text)
       FROM payroll_compensation_profiles p
       WHERE p.employment_id = e.id
         AND p.effective_from <= ${payDateParam}::date
         AND (p.effective_to IS NULL OR p.effective_to >= ${payDateParam}::date)
       ORDER BY p.effective_from DESC LIMIT 1) AS "profile"`;
}

/**
 * The snapshot of every employment of one legal entity, taken at the start of a monthly
 * calculation, before the population and the profiles are read. A change committed while
 * the run reads its data is then fingerprinted as the older state, and the submission
 * sees it as a change: a false alarm that asks for one more calculation, never a miss.
 * An employment created after this read has no snapshot and counts as unrecorded.
 */
export async function loadMasterSnapshots(
  client: PoolClient,
  scope: { legalEntityKey: string | null; payDate: string; periodEnd: string },
): Promise<Map<string, MasterSnapshot>> {
  const { rows } = await client.query<MasterSnapshot & { employmentId: string }>(
    `SELECT e.id AS "employmentId", ${digestColumns("$2", "$3")}
     FROM employments e
     WHERE coalesce(e.legal_entity_key, '00000000-0000-0000-0000-000000000000'::uuid)
           = coalesce($1::uuid, '00000000-0000-0000-0000-000000000000'::uuid)`,
    [scope.legalEntityKey, scope.payDate, scope.periodEnd],
  );
  return new Map(rows.map(({ employmentId, ...snapshot }) => [employmentId, snapshot]));
}

type DriftRow = { stored: MasterSnapshot | null; current: MasterSnapshot | null };

/** Pure: how the stored snapshots of the last run differ from master data now. */
export function compareMasterSnapshots(rows: readonly DriftRow[]): MasterDataDrift {
  const drift: MasterDataDrift = { changed: 0, employment: 0, term: 0, profile: 0, unrecorded: 0 };
  for (const { stored, current } of rows) {
    if (!stored || !current) {
      drift.unrecorded += 1;
      drift.changed += 1;
      continue;
    }
    const employment = stored.employment !== current.employment;
    const term = stored.term !== current.term;
    const profile = stored.profile !== current.profile;
    if (employment) drift.employment += 1;
    if (term) drift.term += 1;
    if (profile) drift.profile += 1;
    if (employment || term || profile) drift.changed += 1;
  }
  return drift;
}

/** The last run of a monthly period against master data now (submission, R10). */
export async function masterDataDrift(
  pool: Pool | PoolClient,
  periodId: string,
  payDate: string,
  periodEnd: string,
): Promise<MasterDataDrift> {
  const { rows } = await pool.query<{
    stored: MasterSnapshot | null;
    employment: string | null;
    term: string | null;
    profile: string | null;
  }>(
    `SELECT latest.master_snapshot AS "stored", ${digestColumns("$2", "$3")}
     FROM (${LATEST_RESULTS_OF_PERIOD}) latest
     LEFT JOIN employments e ON e.id = latest.employment_id`,
    [periodId, payDate, periodEnd],
  );
  return compareMasterSnapshots(
    rows.map((row) => ({
      stored: row.stored,
      current: row.employment === null ? null : { employment: row.employment, term: row.term, profile: row.profile },
    })),
  );
}

/** The refusal message, in counts only. */
export function masterDataDriftMessage(drift: MasterDataDrift): string {
  const parts = [
    drift.employment > 0 ? `data kepegawaian ${drift.employment}` : null,
    drift.term > 0 ? `ketentuan kerja ${drift.term}` : null,
    drift.profile > 0 ? `profil kompensasi ${drift.profile}` : null,
    drift.unrecorded > 0 ? `belum tercatat ${drift.unrecorded}` : null,
  ].filter((part): part is string => part !== null);
  return `Data induk ${drift.changed} pegawai berubah sesudah perhitungan terakhir (${parts.join(", ")}). Hitung ulang periode lebih dulu.`;
}
