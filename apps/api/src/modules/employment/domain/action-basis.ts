/**
 * EMP-015 (docs/domain/employment-action-staleness.md): the data an employment action was
 * previewed against, and what changed in it before HC confirmed.
 *
 * HC confirms what the preview showed. Without this, the record step re-plans from whatever the
 * database holds at that moment, so an action previewed against yesterday's data (another HC
 * recorded a transfer, the employee was ended, the destination unit was renamed, the SK was
 * corrected) would be recorded against today's without anyone seeing the difference. The preview
 * hands out its basis; the record step compares it with the current one and refuses, naming every
 * change, when they differ. HC then reactivates the action: the dialog previews it again with the
 * latest data and asks for a fresh confirmation.
 *
 * Pure: no database, no clock.
 */
import type { ActionType, DecisionDocumentRef, EmploymentHistory } from "./model.js";

export interface ActionBasis {
  /** `employees.status` of the subject. */
  employeeStatus: string | null;
  /** Every employment of the subject with its optimistic-concurrency version, sorted by id. */
  employments: Array<{ id: string; version: number }>;
  /** The subject's latest recorded action (reversals included), by recording time. */
  latestActionId: string | null;
  /** The destination unit the action names, if any; `name: null` once it no longer exists. */
  unit: { id: string; name: string | null } | null;
  /** The destination position the action names, if any; `name: null` once it no longer exists. */
  position: { id: string; name: string | null } | null;
  /** The basis documents, sorted by id, each with the terms the planner reads from it. */
  documents: Array<{ id: string; terms: string | null }>;
}

export type ActionBasisChangeCode =
  | "EMPLOYEE_STATUS_CHANGED"
  | "EMPLOYMENT_CHANGED"
  | "UNIT_CHANGED"
  | "UNIT_REMOVED"
  | "POSITION_CHANGED"
  | "POSITION_REMOVED"
  | "DOCUMENT_CHANGED";

export interface ActionBasisChange {
  code: ActionBasisChangeCode;
  message: string;
}

const ACTION_LABEL: Record<ActionType, string> = {
  BASELINE: "Data awal kepegawaian",
  HIRE: "Mulai hubungan kerja",
  CONTRACT_EXTENSION: "Perpanjangan kontrak",
  CATEGORY_CHANGE: "Perubahan status kepegawaian",
  PLACEMENT: "Penempatan",
  TRANSFER: "Mutasi",
  PROMOTION: "Promosi",
  DEMOTION: "Demosi",
  TERMINATION: "Pengakhiran hubungan kerja",
  REVERSAL: "Pembatalan tindakan",
};

const STATUS_LABEL: Record<string, string> = {
  active: "aktif",
  inactive: "nonaktif",
  resigned: "keluar",
};

function statusLabel(status: string | null): string {
  if (status === null) return "tidak diketahui";
  return STATUS_LABEL[status] ?? status;
}

/** What the planner reads from a basis document; any change in it can change the plan. */
function documentTerms(document: DecisionDocumentRef): string {
  return [
    document.kind,
    document.pkType ?? "",
    document.skType ?? "",
    document.employeeId ?? "",
    document.contractFrom ?? "",
    document.contractTo ?? "",
    document.category ?? "",
  ].join("|");
}

const MONTHS = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

/** `2027-03-01` → `1 Maret 2027`, as the rest of the dialog shows dates. */
function longDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  return `${day} ${MONTHS[(month ?? 1) - 1]} ${year}`;
}

/** Case and spacing only: an import that re-types a name the same way is not a change. */
function sameName(left: string | null, right: string | null): boolean {
  const normal = (name: string | null) => (name === null ? null : name.trim().replace(/\s+/g, " ").toLowerCase());
  return normal(left) === normal(right);
}

function byRecording(left: { id: string; recordedAt: string }, right: { id: string; recordedAt: string }): number {
  return left.recordedAt === right.recordedAt ? left.id.localeCompare(right.id) : left.recordedAt.localeCompare(right.recordedAt);
}

export function buildActionBasis(input: {
  employeeStatus: string | null;
  history: EmploymentHistory;
  unit: { id: string; name: string | null } | null;
  position: { id: string; name: string | null } | null;
  /** The documents the request names; an id that is not found gets `terms: null`. */
  documentIds: string[];
  documents: DecisionDocumentRef[];
}): ActionBasis {
  const latest = [...input.history.actions].sort(byRecording).at(-1);
  const found = new Map(input.documents.map((document) => [document.id, documentTerms(document)]));
  return {
    employeeStatus: input.employeeStatus,
    employments: input.history.employments
      .map((employment) => ({ id: employment.id, version: employment.version }))
      .sort((left, right) => left.id.localeCompare(right.id)),
    latestActionId: latest?.id ?? null,
    unit: input.unit,
    position: input.position,
    documents: [...new Set(input.documentIds)].sort().map((id) => ({ id, terms: found.get(id) ?? null })),
  };
}

/** Actions recorded after `sinceActionId`, oldest first; all of them when it is unknown. */
function actionsAfter(history: EmploymentHistory, sinceActionId: string | null) {
  const sorted = [...history.actions].sort(byRecording);
  if (sinceActionId === null) return sorted;
  const index = sorted.findIndex((action) => action.id === sinceActionId);
  return index === -1 ? sorted : sorted.slice(index + 1);
}

function sameEmployments(left: ActionBasis["employments"], right: ActionBasis["employments"]): boolean {
  return (
    left.length === right.length &&
    left.every((employment, index) => employment.id === right[index]!.id && employment.version === right[index]!.version)
  );
}

function referenceChange(
  label: "Unit" | "Jabatan",
  codes: { changed: ActionBasisChangeCode; removed: ActionBasisChangeCode },
  previewed: { id: string; name: string | null } | null,
  current: { id: string; name: string | null } | null,
): ActionBasisChange | null {
  // A different id means a different request, not a change in the data; the request decides.
  if (!previewed || !current || previewed.id !== current.id || sameName(previewed.name, current.name)) return null;
  if (current.name === null) {
    return {
      code: codes.removed,
      message: previewed.name ? `${label} tujuan ${previewed.name} sudah tidak ada.` : `${label} tujuan sudah tidak ada.`,
    };
  }
  return {
    code: codes.changed,
    message: previewed.name
      ? `${label} tujuan berubah nama dari ${previewed.name} menjadi ${current.name}.`
      : `${label} tujuan sekarang tercatat sebagai ${current.name}.`,
  };
}

/**
 * What changed between the basis HC previewed and the current one, in words HC can act on.
 * Empty when the action may be recorded as previewed.
 */
export function diffActionBasis(
  previewed: ActionBasis,
  current: ActionBasis,
  history: EmploymentHistory,
): ActionBasisChange[] {
  const changes: ActionBasisChange[] = [];

  if (previewed.employeeStatus !== current.employeeStatus) {
    changes.push({
      code: "EMPLOYEE_STATUS_CHANGED",
      message: `Status pegawai berubah dari ${statusLabel(previewed.employeeStatus)} menjadi ${statusLabel(current.employeeStatus)}.`,
    });
  }

  const newAction = previewed.latestActionId !== current.latestActionId;
  if (newAction || !sameEmployments(previewed.employments, current.employments)) {
    const recorded = newAction
      ? actionsAfter(history, previewed.latestActionId).map((action) =>
          action.effectiveOn
            ? `${ACTION_LABEL[action.actionType]} per ${longDate(action.effectiveOn)}`
            : ACTION_LABEL[action.actionType],
        )
      : [];
    changes.push({
      code: "EMPLOYMENT_CHANGED",
      message: recorded.length > 0
        ? `Riwayat kepegawaian berubah sejak pratinjau: ${recorded.join(", ")}.`
        : "Riwayat kepegawaian berubah sejak pratinjau.",
    });
  }

  const unit = referenceChange("Unit", { changed: "UNIT_CHANGED", removed: "UNIT_REMOVED" }, previewed.unit, current.unit);
  if (unit) changes.push(unit);
  const position = referenceChange(
    "Jabatan",
    { changed: "POSITION_CHANGED", removed: "POSITION_REMOVED" },
    previewed.position,
    current.position,
  );
  if (position) changes.push(position);

  const before = new Map(previewed.documents.map((document) => [document.id, document.terms]));
  if (current.documents.some((document) => before.has(document.id) && before.get(document.id) !== document.terms)) {
    changes.push({
      code: "DOCUMENT_CHANGED",
      message: "Dokumen dasar (PK/SK) dikoreksi sejak pratinjau; periksa ulang jenis, periode, atau status yang tercantum.",
    });
  }

  return changes;
}
