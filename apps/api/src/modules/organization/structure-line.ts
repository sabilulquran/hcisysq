import type { OrganizationQueryable } from "./repository.js";

import { OrganizationResolutionError } from "./domain.js";
import { PostgresOrganizationRepository } from "./repository.js";
import { OrganizationAuthorityResolver } from "./resolver.js";
import type { OrganizationWorkflowKey } from "./workflow-keys.js";

/**
 * ORG-004 D-R10 (DRAFT, 2026-12-03): atasan langsung untuk pembaca yang tidak punya kunci rollout
 * sendiri — daftar bawahan perintah lembur, penerima notifikasi cuti khusus, dan metrik Portal
 * Organ. Masing-masing dipasangkan pada satu kunci rollout yang sudah ada (lihat
 * `docs/domain/approval-source-transition.md` §1), lalu:
 *
 * - pegawai yang mode kunci itu `STRUCTURE` dibaca dari bagan, dengan resolver dan validator yang
 *   sama dengan runtime (rantai `LINE_ONLY`, termasuk pintas penyetuju tata kelola);
 * - pegawai yang modenya `LEGACY` atau `SHADOW` tetap dibaca dari
 *   `employees.direct_manager_employee_id`, persis seperti sebelumnya.
 *
 * Tanpa baris `STRUCTURE` untuk kunci itu (keadaan production hari ini) tidak ada resolusi bagan
 * sama sekali, sehingga perilaku dan biaya kuerinya sama dengan sebelum perubahan ini.
 */

type Db = OrganizationQueryable;

export type LineManagerSource = "LEGACY" | "STRUCTURE";

export interface LineManagerAnswer {
  employeeId: string | null;
  source: LineManagerSource;
  /** Kode penolakan resolver bila bagan tidak menunjuk siapa pun; `null` pada `LEGACY`. */
  unresolvedCode: string | null;
}

/** Apakah ada baris `STRUCTURE` untuk kunci ini yang berlaku pada tanggal itu. */
export async function anyStructureRow(db: Db, workflowKey: OrganizationWorkflowKey, effectiveDate: string) {
  const result = await db.query(
    `SELECT 1 FROM organization_rollout_settings
      WHERE workflow_key = $1 AND mode = 'STRUCTURE'
        AND effective_from <= $2::date AND (effective_to IS NULL OR effective_to >= $2::date)
      LIMIT 1`,
    [workflowKey, effectiveDate],
  );
  return Boolean(result.rowCount);
}

/**
 * Atasan langsung menurut bagan untuk pegawai-pegawai yang modenya `STRUCTURE`. Pegawai yang tidak
 * `STRUCTURE` tidak ada di peta hasil. Satu snapshot untuk seluruh daftar.
 */
export async function structuralLineManagers(
  db: Db,
  input: { workflowKey: OrganizationWorkflowKey; employeeIds: readonly string[]; effectiveDate: string },
): Promise<Map<string, LineManagerAnswer>> {
  const answers = new Map<string, LineManagerAnswer>();
  if (input.employeeIds.length === 0 || !(await anyStructureRow(db, input.workflowKey, input.effectiveDate))) {
    return answers;
  }
  const repository = new PostgresOrganizationRepository(db);
  const modes = await repository.resolveRolloutModes(input.workflowKey, input.employeeIds, input.effectiveDate);
  const structured = input.employeeIds.filter((id) => modes.get(id) === "STRUCTURE");
  if (structured.length === 0) return answers;
  const snapshot = await repository.loadEffectiveSnapshot(input.effectiveDate);
  const resolver = new OrganizationAuthorityResolver(
    { loadEffectiveSnapshot: async () => snapshot },
    { eligibilityValidator: repository },
  );
  for (const employeeId of structured) {
    try {
      const result = await resolver.resolveLineAuthorities(
        { requesterEmployeeId: employeeId, effectiveDate: input.effectiveDate, workflowKey: input.workflowKey },
        "LINE_ONLY",
      );
      const authority = result.authorities.find((item) => (item.sources ?? [item.source]).includes("DIRECT_MANAGER"))
        ?? result.authorities.find((item) => (item.sources ?? [item.source]).includes("GOVERNANCE_APPROVER"));
      const managerId = authority?.employeeId && authority.employeeId !== employeeId ? authority.employeeId : null;
      answers.set(employeeId, {
        employeeId: managerId, source: "STRUCTURE", unresolvedCode: managerId ? null : "DIRECT_MANAGER_MISSING",
      });
    } catch (error) {
      if (!(error instanceof OrganizationResolutionError)) throw error;
      answers.set(employeeId, { employeeId: null, source: "STRUCTURE", unresolvedCode: error.code });
    }
  }
  return answers;
}

/** Atasan langsung satu pegawai untuk pembaca tanpa kunci, dari sumber yang berlaku baginya. */
export async function lineManagerOf(
  db: Db,
  input: { workflowKey: OrganizationWorkflowKey; employeeId: string; effectiveDate: string; legacyManagerEmployeeId: string | null },
): Promise<LineManagerAnswer> {
  const structural = await structuralLineManagers(db, {
    workflowKey: input.workflowKey, employeeIds: [input.employeeId], effectiveDate: input.effectiveDate,
  });
  return structural.get(input.employeeId)
    ?? { employeeId: input.legacyManagerEmployeeId, source: "LEGACY", unresolvedCode: null };
}

/**
 * Bawahan langsung aktif seorang atasan untuk satu kunci: dari kolom lama bagi pegawai yang belum
 * `STRUCTURE`, dari bagan bagi yang sudah. Pegawai `STRUCTURE` yang kolom lamanya masih menunjuk
 * atasan ini tidak ikut — kolom lama tidak dibaca lagi untuk mereka.
 */
export async function lineReportsOf(
  db: Db,
  input: { workflowKey: OrganizationWorkflowKey; managerEmployeeId: string; effectiveDate: string },
): Promise<string[]> {
  const legacy = await db.query<{ id: string }>(
    `SELECT id FROM employees
      WHERE direct_manager_employee_id = $1 AND status = 'active' AND id <> $1`,
    [input.managerEmployeeId],
  );
  if (!(await anyStructureRow(db, input.workflowKey, input.effectiveDate))) return legacy.rows.map((row) => row.id);

  const active = await db.query<{ id: string }>(
    "SELECT id FROM employees WHERE status = 'active' AND removed_at IS NULL AND id <> $1",
    [input.managerEmployeeId],
  );
  const structural = await structuralLineManagers(db, {
    workflowKey: input.workflowKey, employeeIds: active.rows.map((row) => row.id), effectiveDate: input.effectiveDate,
  });
  const reports = new Set<string>();
  for (const row of legacy.rows) if (!structural.has(row.id)) reports.add(row.id);
  for (const [employeeId, answer] of structural) {
    if (answer.employeeId === input.managerEmployeeId) reports.add(employeeId);
  }
  return [...reports];
}
