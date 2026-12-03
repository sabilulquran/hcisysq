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
  /** A quieter way to clock anyway (another session, an off day, leave), or null. */
  secondary: "check_in" | null;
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
      note: "Presensi HP belum siap untuk akun ini. Gunakan mesin absensi atau hubungi pengelola HCIS.",
    };
  }
  if (open) {
    return { state: "checked_in", status: `Sudah clock in ${inAt ?? ""}`.trim(), primary: "check_out", secondary: null, note: null };
  }
  if (result?.status === "leave") {
    return {
      state: "leave", status: "Cuti / izin hari ini", primary: null, secondary: "check_in",
      note: "Anda tercatat cuti atau izin. Clock in tetap bisa dikirim dan akan diperiksa HC.",
    };
  }
  if (result?.firstCheckInAt && result.lastCheckOutAt) {
    return {
      state: "checked_out", status: `Sudah clock out ${outAt}`, primary: null, secondary: "check_in",
      note: "Presensi hari ini lengkap.",
    };
  }
  if (snapshot.schedule.state !== "scheduled" && !result?.firstCheckInAt) {
    const offLabel = snapshot.schedule.state === "off" ? "Libur / tanpa jadwal" : "Jadwal perlu diperiksa";
    return {
      state: "off", status: offLabel, primary: null, secondary: "check_in",
      note: "Hari ini belum terbaca sebagai hari kerja Anda. Clock in tetap bisa dikirim dan akan diperiksa HC.",
    };
  }
  return { state: "not_checked_in", status: "Belum clock in", primary: "check_in", secondary: null, note: null };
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
