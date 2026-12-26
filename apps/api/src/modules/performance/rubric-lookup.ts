// PERF-001 D-19/D-20: rubrik mana yang berlaku untuk seorang pegawai pada satu tanggal.
//
// Dipindahkan apa adanya dari `routes.ts` (tidak ada perubahan perilaku) supaya ORG-017 "Jabatan
// Saya" dapat menampilkan indikator dan bobot yang benar-benar dipakai menilai pegawai itu,
// tanpa menyalin aturannya ke modul lain. Pemilihannya tetap `selectRubricVersion` di domain.

import type { Pool, PoolClient } from "pg";

// ORG-011: the classification codes bound to an employment, SUPPORT ones included. The two-slot
// resolver beside it drops SUPPORT, and an office boy's rubric is exactly what must not be lost.
import { bindingsOn } from "../organization/job-classification-resolver.js";

import { DEFAULT_RUBRIC, selectRubricVersion, type Rubric, type RubricVersion } from "./domain.js";

type Queryable = Pool | PoolClient;

/**
 * D-19/D-20: every rubric version that has already started on `date`, with the job classification
 * codes it covers. The table is append-only and small (one row per rubric decision), so reading
 * the whole in-force set and choosing in the domain rules keeps the choice testable without a
 * database.
 */
export async function rubricVersionsInForce(db: Queryable, date: string): Promise<RubricVersion[]> {
  const result = await db.query<RubricVersion>(
    `SELECT version.id, version.version, version.scope, version.name,
            to_char(version.effective_from, 'YYYY-MM-DD') AS "effectiveFrom",
            version.payload AS rubric,
            COALESCE(
              (SELECT array_agg(job.job_classification_code ORDER BY job.job_classification_code)
                 FROM performance_rubric_version_jobs job WHERE job.rubric_version_id = version.id),
              ARRAY[]::text[]
            ) AS "jobCodes"
       FROM performance_rubric_versions version
      WHERE version.effective_from <= $1::date
      ORDER BY version.version ASC`,
    [date],
  );
  return result.rows;
}

/**
 * D-20: the job classification codes bound to an employee on `date`, across every employment they
 * hold then. Codes only — the catalog carries no authority (ADR-0004) and this never reads one.
 */
export async function jobCodesOf(db: Queryable, employeeId: string, date: string): Promise<string[]> {
  const employments = await db.query<{ id: string }>(
    `SELECT id FROM employments
      WHERE employee_id = $1 AND voided_by_action_id IS NULL
        AND (started_on IS NULL OR started_on <= $2::date)
        AND (ended_on IS NULL OR ended_on >= $2::date)
      ORDER BY started_on NULLS FIRST, id`,
    [employeeId, date],
  );
  const codes = new Set<string>();
  for (const employment of employments.rows) {
    for (const binding of await bindingsOn(db, employment.id, date)) codes.add(binding.code);
  }
  return [...codes].sort();
}

/**
 * ORG-017 §5.5: rubrik yang berlaku bagi pegawai ini hari ini, di luar siklus mana pun. Dipakai
 * hanya untuk **menampilkan** indikator dan bobotnya; penilaian tetap membekukan rubriknya sendiri
 * pada review (PERF-001 D-20), dan layar ini tidak pernah menjadi sumber angka.
 *
 * Bila YSQ belum pernah menerbitkan versi rubrik, yang berlaku adalah rubrik bawaan PERF-001.
 */
export async function currentRubricFor(
  db: Queryable, employeeId: string, date: string,
): Promise<{ rubric: Rubric; versionId: string | null; version: number | null }> {
  const versions = await rubricVersionsInForce(db, date);
  const jobCodes = versions.some((version) => version.scope === "JOB_GROUP")
    ? await jobCodesOf(db, employeeId, date)
    : [];
  const chosen = selectRubricVersion(versions, jobCodes, date);
  return chosen
    ? { rubric: chosen.rubric, versionId: chosen.id, version: chosen.version }
    : { rubric: DEFAULT_RUBRIC, versionId: null, version: null };
}
