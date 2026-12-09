import { describe, expect, it } from "vitest";

import { clockActionFor, clockLocationView, sentMessage } from "@/lib/clockAction";
import type { WorkforceResult, WorkforceSnapshot } from "@/lib/workforceAttendance";

// ATT-006-UX2: today's status -> the one primary action on Beranda and /app/attendance/clock.
// Synthetic snapshot; the times are 2099 Jakarta wall-clock instants.

function snapshot(over: Partial<WorkforceSnapshot> = {}, result: Partial<WorkforceResult> | null = null): WorkforceSnapshot {
  return {
    employee: { id: "uji-1", fullName: "Pegawai Uji", employeeNumber: "000000" },
    workDate: "2099-01-05",
    mobileEnabled: true,
    mobileReadiness: { captureReady: true, captureReason: "ready", scheduleState: "scheduled", scheduleReason: null, hasWorkLocation: true, workLocationId: "loc", workLocationSource: "shift" },
    schedule: { state: "scheduled", scheduleTemplateId: "t", rosterId: null, scheduledStartAt: "2099-01-05T00:00:00Z", scheduledEndAt: "2099-01-05T09:00:00Z", workLocation: null },
    result: result === null ? null : {
      id: "r", workDate: "2099-01-05", version: 1, status: "pending", scheduledStartAt: null, scheduledEndAt: null,
      firstCheckInAt: null, lastCheckOutAt: null, workedMinutes: 0, breakMinutes: 0, lateMinutes: 0, earlyLeaveMinutes: 0,
      incompleteSession: false, justified: false, lateJustified: false, earlyLeaveJustified: false, outsideGeofenceJustified: false,
      overtimeMinutes: 0, ...result,
    },
    clarifications: [],
    overtimeRequests: [],
    ...over,
  } as WorkforceSnapshot;
}

describe("clockActionFor", () => {
  it("belum absen: Clock in is the primary action", () => {
    expect(clockActionFor(snapshot())).toMatchObject({ state: "not_checked_in", primary: "check_in", secondary: "check_out", status: "Belum clock in", note: null });
  });

  it("sudah masuk: Clock out, with the check-in time", () => {
    const view = clockActionFor(snapshot({}, { firstCheckInAt: "2099-01-05T00:04:00Z", incompleteSession: true,
      sessions: [{ sequence: 1, checkInAt: "2099-01-05T00:04:00Z", checkOutAt: null, workedMinutes: null, complete: false, sourceSummary: "mobile" }] }));
    expect(view).toMatchObject({ state: "checked_in", primary: "check_out", secondary: "check_in", status: "Sudah clock in 07.04" });
  });

  it("sudah masuk without session detail still means Clock out", () => {
    expect(clockActionFor(snapshot({}, { firstCheckInAt: "2099-01-05T00:04:00Z" })).primary).toBe("check_out");
  });

  it("sudah keluar: no primary action, a quiet way to start another session", () => {
    const view = clockActionFor(snapshot({}, { status: "present", firstCheckInAt: "2099-01-05T00:04:00Z", lastCheckOutAt: "2099-01-05T09:12:00Z",
      sessions: [{ sequence: 1, checkInAt: "2099-01-05T00:04:00Z", checkOutAt: "2099-01-05T09:12:00Z", workedMinutes: 488, complete: true, sourceSummary: "mobile" }] }));
    expect(view).toMatchObject({ state: "checked_out", primary: null, secondary: "check_in", status: "Sudah clock out 16.12" });
  });

  it("a second open session after a closed one asks for Clock out again", () => {
    const view = clockActionFor(snapshot({}, { firstCheckInAt: "2099-01-05T00:04:00Z", lastCheckOutAt: "2099-01-05T05:00:00Z",
      sessions: [
        { sequence: 1, checkInAt: "2099-01-05T00:04:00Z", checkOutAt: "2099-01-05T05:00:00Z", workedMinutes: 296, complete: true, sourceSummary: "adms" },
        { sequence: 2, checkInAt: "2099-01-05T06:00:00Z", checkOutAt: null, workedMinutes: null, complete: false, sourceSummary: "mobile" },
      ] }));
    expect(view).toMatchObject({ state: "checked_in", primary: "check_out", status: "Sudah clock in 13.00" });
  });

  it("libur / tanpa jadwal: no primary action, clocking anyway stays possible", () => {
    const off = snapshot({ schedule: { state: "off", scheduleTemplateId: null, rosterId: null, scheduledStartAt: null, scheduledEndAt: null, workLocation: null } });
    expect(clockActionFor(off)).toMatchObject({ state: "off", primary: null, secondary: "check_in", status: "Libur / tanpa jadwal" });
  });

  it("configuration_error: Clock in stays primary, with a warning (review finding)", () => {
    const broken = snapshot({ schedule: { state: "configuration_error", scheduleTemplateId: null, rosterId: null, scheduledStartAt: null, scheduledEndAt: null, workLocation: null } });
    const view = clockActionFor(broken);
    expect(view).toMatchObject({ primary: "check_in", secondary: "check_out" });
    expect(view.note).toContain("perlu diperiksa HC");
  });

  it("cuti / izin: no primary action, clocking anyway stays possible", () => {
    expect(clockActionFor(snapshot({}, { status: "leave" }))).toMatchObject({ state: "leave", primary: null, secondary: "check_in" });
  });

  it("presensi HP off for this account: no action at all", () => {
    expect(clockActionFor(snapshot({ mobileEnabled: false }))).toMatchObject({ state: "unavailable", primary: null, secondary: null, secondaryLabel: null });
  });
});

describe("sentMessage", () => {
  it("names the action and the geofence outcome, and says when it was a replay", () => {
    expect(sentMessage("check_in", { duplicate: false, geofenceStatus: "inside" })).toBe("Clock in tersimpan — di dalam area kerja.");
    expect(sentMessage("check_out", { duplicate: false, geofenceStatus: "outside" })).toContain("Clock out tersimpan");
    expect(sentMessage("check_in", { duplicate: true })).toContain("tidak dibuat presensi kedua");
  });
});

describe("clockLocationView (ORG-005-3)", () => {
  const location = { id: "loc", name: "Kantor Uji", latitude: 0, longitude: 0, radiusMeters: 60 };
  const readiness = (over: Partial<WorkforceSnapshot["mobileReadiness"]>) =>
    ({ ...snapshot().mobileReadiness, ...over });

  it("names the shift location when the server checks against it", () => {
    const view = clockLocationView(snapshot({ schedule: { ...snapshot().schedule, workLocation: location } }));
    expect(view).toEqual({ label: "Kantor Uji · radius 60 m (dari shift)", needsReview: false });
  });

  it("a unit location is not 'belum terhubung': the server checks against it", () => {
    const view = clockLocationView(snapshot({ mobileReadiness: readiness({ hasWorkLocation: true, workLocationSource: "unit" }) }));
    expect(view).toEqual({ label: "lokasi unit Anda pada struktur organisasi", needsReview: false });
  });

  it("an inactive shift location with a unit fallback names the unit", () => {
    const view = clockLocationView(snapshot({
      schedule: { ...snapshot().schedule, workLocation: location },
      mobileReadiness: readiness({ hasWorkLocation: true, workLocationSource: "unit" }),
    }));
    expect(view.label).toBe("lokasi unit Anda pada struktur organisasi");
  });

  it("neither shift nor unit: needs review", () => {
    const view = clockLocationView(snapshot({
      schedule: { ...snapshot().schedule, workLocation: location },
      mobileReadiness: readiness({ hasWorkLocation: false, workLocationId: null, workLocationSource: null }),
    }));
    expect(view).toEqual({ label: "belum terhubung", needsReview: true });
  });
});
