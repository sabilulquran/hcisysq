import { describe, expect, it } from "vitest";

import {
  CLARIFICATION_TODAY_PARAM,
  clarificationDayOpen,
  clarificationHref,
  clarificationWindowOpen,
  resolveClarificationDate,
} from "@/lib/attendanceClarification";
import { clarificationWindowOpen as reexported } from "@/lib/workforceAttendance";

// ATT-011-7 §8 / ATT-006-UX3: one rule decides whether an employee may clarify a date, and it is
// the server's own (CLARIFICATION_DATE_OUT_OF_RANGE): today and the 7 days before it. Status no
// longer narrows it, because /app/attendance/clock never applied a status rule and the server
// accepts any status inside the window.

describe("ATT-006-UX3 clarification window", () => {
  it("accepts today and the 7 days before it, whatever the status", () => {
    expect(clarificationWindowOpen("2026-10-26", "2026-10-26")).toBe(true);
    expect(clarificationWindowOpen("2026-10-19", "2026-10-26")).toBe(true);
    expect(clarificationWindowOpen("2026-10-18", "2026-10-26")).toBe(false);
    expect(clarificationWindowOpen("2026-10-27", "2026-10-26")).toBe(false);
  });

  // The attendance client re-exports the one rule rather than keeping a copy of it.
  it("is the same function the attendance client exports", () => {
    expect(reexported).toBe(clarificationWindowOpen);
  });

  it("maps the legacy `hari-ini` link to today and refuses anything that is not a date", () => {
    expect(resolveClarificationDate(CLARIFICATION_TODAY_PARAM, "2026-10-26")).toBe("2026-10-26");
    expect(resolveClarificationDate("2026-10-22", "2026-10-26")).toBe("2026-10-22");
    expect(resolveClarificationDate(null, "2026-10-26")).toBeNull();
    expect(resolveClarificationDate("", "2026-10-26")).toBeNull();
    expect(resolveClarificationDate("kemarin", "2026-10-26")).toBeNull();
  });

  /**
   * The window is a string comparison, so a date that only looks right slips through it: without a
   * calendar check `?klarifikasi=2026-11-31` opened the form, the title rolled over to 1 December,
   * and the submission carried 31 November to the server.
   */
  it("refuses a date that does not exist, however well formed", () => {
    expect(resolveClarificationDate("2026-11-31", "2026-12-04")).toBeNull();
    expect(resolveClarificationDate("2026-02-30", "2026-03-01")).toBeNull();
    expect(resolveClarificationDate("2026-13-01", "2026-12-04")).toBeNull();
    expect(resolveClarificationDate("2026-00-10", "2026-12-04")).toBeNull();
    // A real leap day still passes.
    expect(resolveClarificationDate("2028-02-29", "2028-03-01")).toBe("2028-02-29");
  });

  // ATT-011 §10.2a (keputusan owner 2027-01-02): hari libur dan tanggal tanpa jadwal ditutup;
  // hari kerja berstatus apa pun, jadwal bermasalah, dan keadaan yang belum dimuat tetap terbuka.
  it("closes a day off and leaves every other schedule state to the server", () => {
    expect(clarificationDayOpen("off")).toBe(false);
    expect(clarificationDayOpen("scheduled")).toBe(true);
    expect(clarificationDayOpen("configuration_error")).toBe(true);
    expect(clarificationDayOpen(undefined)).toBe(true);
  });

  it("points every entry at the one clarification screen", () => {
    expect(clarificationHref("2026-10-22")).toBe("/app/attendance?klarifikasi=2026-10-22#pengajuan");
    expect(clarificationHref(CLARIFICATION_TODAY_PARAM)).toBe("/app/attendance?klarifikasi=hari-ini#pengajuan");
  });
});
