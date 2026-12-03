import { describe, expect, it } from "vitest";

import {
  CLARIFICATION_TODAY_PARAM,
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

  it("is the same rule the attendance client exports, so there is no second gate", () => {
    expect(reexported).toBe(clarificationWindowOpen);
  });

  it("maps the legacy `hari-ini` link to today and refuses anything that is not a date", () => {
    expect(resolveClarificationDate(CLARIFICATION_TODAY_PARAM, "2026-10-26")).toBe("2026-10-26");
    expect(resolveClarificationDate("2026-10-22", "2026-10-26")).toBe("2026-10-22");
    expect(resolveClarificationDate(null, "2026-10-26")).toBeNull();
    expect(resolveClarificationDate("", "2026-10-26")).toBeNull();
    expect(resolveClarificationDate("kemarin", "2026-10-26")).toBeNull();
  });

  it("points every entry at the one clarification screen", () => {
    expect(clarificationHref("2026-10-22")).toBe("/app/attendance?klarifikasi=2026-10-22#pengajuan");
    expect(clarificationHref(CLARIFICATION_TODAY_PARAM)).toBe("/app/attendance?klarifikasi=hari-ini#pengajuan");
  });
});
