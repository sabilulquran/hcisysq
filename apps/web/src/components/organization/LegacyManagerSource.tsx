import { ROLLOUT_WORKFLOW_WORDING } from "@/lib/organizationLanguage";
import type { EmployeeDetailResponse } from "@/lib/adminOrgAccess";

/**
 * ORG-004 D-R11: kolom atasan langsung lama berhenti menjadi input kedua. Server menolak
 * penulisan ketika tidak satu pun alur masih membacanya; layar ini menjelaskan alasannya
 * sebelum admin mencoba, dan menyebut alur yang masih membacanya selama mode campuran.
 * Tidak ada aturan yang dihitung di sini — semua datang dari `managerSource` API.
 */
type ManagerSource = NonNullable<EmployeeDetailResponse["managerSource"]>;

export function workflowList(keys: readonly string[]) {
  return keys.map((key) => ROLLOUT_WORKFLOW_WORDING[key] ?? key).join(", ");
}

/** `true` bila kolom lama masih dibaca setidaknya satu alur dan karena itu masih boleh diubah. */
export function legacyManagerEditable(source: ManagerSource | undefined) {
  return !source || !source.superseded;
}

export function LegacyManagerSourceNote({ source }: { source: ManagerSource | undefined }) {
  if (!source) return null;
  const structural = source.structural;
  const structuralName = structural?.manager
    ? `${structural.manager.fullName} · ${structural.manager.employeeNumber}`
    : "Bagan belum menunjuk atasan untuk pegawai ini";

  if (source.superseded) {
    return (
      <div className="mt-3 rounded-xl border border-brand-primary/30 bg-brand-primary/5 p-3 text-xs leading-5" data-testid="manager-source-structure">
        <p className="font-semibold text-foreground">Dari bagan organisasi: {structuralName}</p>
        <p className="mt-1 text-muted-foreground">
          Semua alur persetujuan pegawai ini sudah mengambil atasan dari Struktur Organisasi. Kolom
          atasan lama di bawah tidak dibaca lagi dan tidak dapat diubah; ubah atasan lewat bagan.
        </p>
      </div>
    );
  }

  if (!structural) return null;
  return (
    <div className="mt-3 rounded-xl border border-border/70 bg-surface p-3 text-xs leading-5" data-testid="manager-source-mixed">
      <p className="font-semibold text-foreground">Cuti Tahunan memakai bagan: {structuralName}</p>
      <p className="mt-1 text-muted-foreground">
        Atasan di atas adalah data lama yang masih dibaca oleh: {workflowList(source.legacyReadBy)}.
      </p>
    </div>
  );
}
