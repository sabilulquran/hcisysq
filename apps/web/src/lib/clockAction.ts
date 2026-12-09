import type { WorkforceSnapshot } from "@/lib/workforceAttendance";

/**
 * ATT-006-UX2: what today's attendance asks of the employee, as one primary action.
 *
 * Only reads the snapshot the server already evaluated; it decides nothing about lateness,
 * absence or validity. Off days and leave keep a secondary way to clock in because the server
 * accepts it (the result is then reviewed by HC), matching /app/attendance/clock.
 */
export type ClockState =
  | "not_checked_in"
  | "checked_in"
  | "checked_out"
  | "off"
  | "leave"
  | "unavailable";

export interface ClockActionView {
  state: ClockState;
  /** One-line status shown next to the action. */
  status: string;
  /** The single primary action, or null when today asks for none. */
  primary: "check_in" | "check_out" | null;
  /**
   * A quieter way to send the other action, or null. The server accepts either action at any time
   * (forgotten clock in, a scan not yet calculated, a new session); this screen only suggests.
   */
  secondary: "check_in" | "check_out" | null;
  /** Label for the secondary action. */
  secondaryLabel: string | null;
  /** Short explanation under the status, or null. */
  note: string | null;
}

export const CLOCK_ACTION_LABEL: Record<"check_in" | "check_out", string> = {
  check_in: "Clock in",
  check_out: "Clock out",
};

function hhmm(value: string | null | undefined) {
  if (!value) return null;
  return new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Jakarta",
  }).format(new Date(value));
}

/** An open session: a check-in with no check-out after it. */
function hasOpenSession(snapshot: WorkforceSnapshot): boolean {
  const result = snapshot.result;
  if (!result) return false;
  if (result.sessions && result.sessions.length > 0) {
    return result.sessions.some((session) => session.checkOutAt === null);
  }
  if (!result.firstCheckInAt) return false;
  return !result.lastCheckOutAt || new Date(result.lastCheckOutAt) < new Date(result.firstCheckInAt);
}

export function clockActionFor(snapshot: WorkforceSnapshot): ClockActionView {
  const result = snapshot.result;
  const open = hasOpenSession(snapshot);
  const inAt = hhmm(result?.sessions?.find((session) => session.checkOutAt === null)?.checkInAt ?? result?.firstCheckInAt);
  const outAt = hhmm(result?.lastCheckOutAt);

  if (!snapshot.mobileEnabled) {
    return {
      state: "unavailable",
      status: open ? `Sudah clock in ${inAt}` : outAt ? `Sudah clock out ${outAt}` : "Presensi HP belum tersedia",
      primary: null,
      secondary: null,
      secondaryLabel: null,
      note: "Presensi HP belum siap untuk akun ini. Gunakan mesin absensi atau hubungi pengelola HCIS.",
    };
  }
  if (open) {
    return { state: "checked_in", status: `Sudah clock in ${inAt ?? ""}`.trim(), primary: "check_out", secondary: "check_in", secondaryLabel: "Clock in sesi baru", note: null };
  }
  if (result?.status === "leave") {
    return {
      state: "leave", status: "Cuti / izin hari ini", primary: null, secondary: "check_in", secondaryLabel: "Tetap clock in",
      note: "Anda tercatat cuti atau izin. Clock in tetap bisa dikirim dan akan diperiksa HC.",
    };
  }
  if (result?.firstCheckInAt && result.lastCheckOutAt) {
    return {
      state: "checked_out", status: `Sudah clock out ${outAt}`, primary: null, secondary: "check_in", secondaryLabel: "Clock in lagi",
      note: "Presensi hari ini lengkap.",
    };
  }
  if (snapshot.schedule.state === "off" && !result?.firstCheckInAt) {
    return {
      state: "off", status: "Libur / tanpa jadwal", primary: null, secondary: "check_in", secondaryLabel: "Tetap clock in",
      note: "Hari ini belum terbaca sebagai hari kerja Anda. Clock in tetap bisa dikirim dan akan diperiksa HC.",
    };
  }
  // configuration_error is an HC setup problem on what is usually a real workday (DRAFT): Clock in
  // stays the primary action, with a warning, as on the old /app/attendance/clock.
  const misconfigured = snapshot.schedule.state === "configuration_error";
  return {
    state: "not_checked_in", status: "Belum clock in", primary: "check_in",
    secondary: "check_out", secondaryLabel: "Clock out (belum ada clock in)",
    note: misconfigured ? "Jadwal Anda hari ini perlu diperiksa HC. Presensi tetap bisa dikirim dan akan ditinjau." : null,
  };
}

const GEOFENCE_LABELS: Record<string, string> = {
  inside: "di dalam area kerja",
  outside: "di luar area kerja; HC akan meninjau",
  uncertain_accuracy: "akurasi GPS perlu ditinjau HC",
  unassigned_location: "lokasi kerja belum ditetapkan; HC akan meninjau",
};

export function sentMessage(action: "check_in" | "check_out", result: { duplicate: boolean; geofenceStatus?: string }): string {
  if (result.duplicate) return "Pengiriman ini sudah tercatat sebelumnya; tidak dibuat presensi kedua.";
  return `${CLOCK_ACTION_LABEL[action]} tersimpan — ${GEOFENCE_LABELS[result.geofenceStatus ?? ""] ?? "bukti diterima"}.`;
}

/**
 * Which place an HP clock is checked against, as the server already resolved it (ORG-005-3): the
 * shift's active work location, or — when the shift names none — the employee's unit location.
 * Only reads the snapshot's readiness; the check itself stays on the server. `needsReview` is true
 * when neither exists, so an HP clock that day is stored as `unassigned_location` for HC to review.
 *
 * Before this, the screens read only `schedule.workLocation` and told an employee whose unit has a
 * location that their clock would need review, which the server does not do.
 */
export function clockLocationView(snapshot: Pick<WorkforceSnapshot, "schedule" | "mobileReadiness">): {
  label: string;
  needsReview: boolean;
} {
  const readiness = snapshot.mobileReadiness;
  const shift = snapshot.schedule.workLocation;
  if (!readiness.hasWorkLocation) return { label: "belum terhubung", needsReview: true };
  const source = readiness.workLocationSource ?? (shift ? "shift" : "unit");
  if (source === "shift" && shift) {
    return { label: `${shift.name} · radius ${shift.radiusMeters} m (dari shift)`, needsReview: false };
  }
  return { label: "lokasi unit Anda pada struktur organisasi", needsReview: false };
}
