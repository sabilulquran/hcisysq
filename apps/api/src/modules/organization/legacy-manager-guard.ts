import { WORKFLOW_APPROVAL_PROFILES } from "./approval-readiness.js";
import { jakartaBusinessDate } from "./jakarta-date.js";
import { PostgresOrganizationRepository, type OrganizationQueryable } from "./repository.js";
import { ORGANIZATION_WORKFLOW_KEYS, type OrganizationWorkflowKey } from "./workflow-keys.js";

/**
 * ORG-004 D-R11 (DRAFT, 2026-12-03): kolom atasan lama berhenti menjadi input kedua.
 *
 * Keputusan Kepala HCM: bagan adalah satu-satunya sumber atasan. Selama masih ada alur yang
 * membaca kolom lama untuk seorang pegawai (modenya `LEGACY` atau `SHADOW`), kolom itu tetap boleh
 * ditulis — mematikannya akan memutus alur yang masih berjalan di atasnya. Begitu **setiap** alur
 * yang membacanya sudah `STRUCTURE` untuk pegawai itu, menulis kolom itu hanya membuat data kedua
 * yang tidak dibaca siapa pun dan bisa diam-diam berbeda dari bagan; penulisan ditolak.
 *
 * Pembaca tanpa kunci rollout sendiri sudah dipasangkan pada kunci (D-R10): daftar bawahan lembur
 * pada `OVERTIME`, notifikasi atasan cuti khusus dan metrik Portal Organ pada `leave.annual`.
 * Karena keduanya membaca kolom atasan langsung, keduanya sudah termasuk di daftar di bawah.
 *
 * Kolom tidak dihapus atau dikosongkan. Mengakhiri baris rollout (D-R4) mengembalikan alurnya ke
 * `LEGACY`, kolom lama kembali dibaca apa adanya, dan penjagaan ini otomatis terangkat.
 */
export type LegacyColumn = "DIRECT_MANAGER" | "UNIT_APPROVER";

export const LEGACY_COLUMN_READER_KEYS: Record<LegacyColumn, readonly OrganizationWorkflowKey[]> = {
  DIRECT_MANAGER: ORGANIZATION_WORKFLOW_KEYS.filter((key) => WORKFLOW_APPROVAL_PROFILES[key].legacy.directManager !== "UNUSED"),
  UNIT_APPROVER: ORGANIZATION_WORKFLOW_KEYS.filter((key) => WORKFLOW_APPROVAL_PROFILES[key].legacy.unitApprover !== "UNUSED"),
};

export const LEGACY_MANAGER_SUPERSEDED_CODE = "LEGACY_MANAGER_SUPERSEDED";
export const LEGACY_MANAGER_SUPERSEDED_MESSAGE =
  "Atasan langsung pegawai ini sudah diambil dari bagan organisasi untuk semua alur. Ubah lewat Struktur Organisasi, bukan kolom atasan lama.";
export const LEGACY_UNIT_APPROVER_SUPERSEDED_CODE = "LEGACY_UNIT_APPROVER_SUPERSEDED";
export const LEGACY_UNIT_APPROVER_SUPERSEDED_MESSAGE =
  "Penyetuju unit ini sudah diambil dari bagan organisasi untuk semua alur pegawai di unit ini. Ubah lewat Struktur Organisasi.";

/**
 * Untuk setiap pegawai: kunci alur yang masih membaca kolom itu (mode bukan `STRUCTURE`) pada
 * tanggal itu. Daftar kosong berarti kolomnya sudah tidak dibaca siapa pun untuk pegawai itu.
 */
export async function legacyColumnReaders(
  db: OrganizationQueryable,
  column: LegacyColumn,
  employeeIds: readonly string[],
  effectiveDate: string = jakartaBusinessDate(),
): Promise<Map<string, OrganizationWorkflowKey[]>> {
  const keys = LEGACY_COLUMN_READER_KEYS[column];
  const readers = new Map<string, OrganizationWorkflowKey[]>(employeeIds.map((id) => [id, [...keys]]));
  if (employeeIds.length === 0) return readers;
  // Jalur cepat, dan keadaan production hari ini: tanpa satu pun baris STRUCTURE semua alur
  // masih membaca kolom lama.
  const structured = await db.query<{ workflowKey: OrganizationWorkflowKey }>(
    `SELECT DISTINCT workflow_key AS "workflowKey" FROM organization_rollout_settings
      WHERE mode = 'STRUCTURE' AND workflow_key = ANY($1::text[])
        AND effective_from <= $2::date AND (effective_to IS NULL OR effective_to >= $2::date)`,
    [keys, effectiveDate],
  );
  if (structured.rows.length === 0) return readers;
  const repository = new PostgresOrganizationRepository(db);
  for (const { workflowKey } of structured.rows) {
    const modes = await repository.resolveRolloutModes(workflowKey, employeeIds, effectiveDate);
    for (const employeeId of employeeIds) {
      if (modes.get(employeeId) === "STRUCTURE") {
        readers.set(employeeId, readers.get(employeeId)!.filter((key) => key !== workflowKey));
      }
    }
  }
  return readers;
}

/** Pegawai yang kolom atasan langsung lamanya sudah tidak dibaca alur mana pun. */
export async function supersededDirectManagerColumns(
  db: OrganizationQueryable,
  employeeIds: readonly string[],
  effectiveDate?: string,
): Promise<Set<string>> {
  const readers = await legacyColumnReaders(db, "DIRECT_MANAGER", employeeIds, effectiveDate);
  return new Set([...readers].filter(([, keys]) => keys.length === 0).map(([id]) => id));
}

/**
 * Penyetuju unit lama sebuah unit dibaca oleh pegawai aktif yang `organizational_unit_id`-nya unit
 * itu. Ia hanya dianggap tergantikan bila unit itu punya pegawai aktif dan tidak satu pun dari
 * mereka masih membacanya. Unit tanpa pegawai aktif tidak dijaga: tidak ada alur yang dapat putus.
 */
export async function unitApproverColumnReaders(
  db: OrganizationQueryable,
  unitId: string,
  effectiveDate?: string,
): Promise<{ activeEmployees: number; stillReadBy: OrganizationWorkflowKey[]; superseded: boolean }> {
  const members = await db.query<{ id: string }>(
    // EMP-005 S2B §8.7: pegawai di luar pengelolaan HCIS tidak mengajukan apa pun, jadi tidak
    // membaca kolom ini — sama dengan populasi layar Konfigurasi Cuti.
    "SELECT id FROM employees WHERE organizational_unit_id = $1 AND status = 'active' AND removed_at IS NULL AND management_scope = 'MANAGED'",
    [unitId],
  );
  const readers = await legacyColumnReaders(db, "UNIT_APPROVER", members.rows.map((row) => row.id), effectiveDate);
  const stillReadBy = [...new Set([...readers.values()].flat())];
  return {
    activeEmployees: members.rows.length,
    stillReadBy,
    superseded: members.rows.length > 0 && stillReadBy.length === 0,
  };
}
