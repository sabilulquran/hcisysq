import { describe, expect, it } from "vitest";

import {
  employeeServices,
  employeeServiceStageLabel,
  getEmployeeService,
} from "@/lib/employeeServices";

describe("employee service catalog", () => {
  it("keeps implemented and planned employee services distinguishable", () => {
    expect(getEmployeeService("attendance")?.stage).toBe("available");
    expect(getEmployeeService("reimbursement")?.stage).toBe("available");
    expect(getEmployeeService("reimbursement")?.href).toBe("/app/reimbursements");
    expect(getEmployeeService("trip-advances")?.href).toBe("/app/trip-advances");
    // PERF-001 Package 1 ships self-assessment, rating, validation and history.
    expect(getEmployeeService("performance")?.stage).toBe("available");
    expect(getEmployeeService("performance")?.href).toBe("/app/performance");
    expect(getEmployeeService("clock-in")?.stage).toBe("available");
    expect(getEmployeeService("work-schedule")?.stage).toBe("available");
    expect(getEmployeeService("attendance-clarification")?.stage).toBe("available");
    expect(getEmployeeService("shift-swap")?.stage).toBe("available");
    expect(getEmployeeService("shift-swap")?.href).toBe("/app/attendance/shift-swap");
    expect(getEmployeeService("notifications")?.stage).toBe("available");
    expect(getEmployeeService("notifications")?.href).toBe("/app/notifications");
    // NOTIF-003 Package 1: reminders arrive in Notifikasi, where WhatsApp is set per rule.
    expect(getEmployeeService("reminders")?.stage).toBe("available");
    expect(getEmployeeService("reminders")?.href).toBe("/app/notifications");
    expect(getEmployeeService("documents")?.stage).toBe("available");
    expect(getEmployeeService("documents")?.href).toBe("/app/documents");
    // DOC-003 left HCIS on 2027-01-02 (the letter book belongs to Sekretariat SQ).
    expect(getEmployeeService("letters")).toBeNull();
    expect(getEmployeeService("announcements")?.stage).toBe("available");
    expect(getEmployeeService("announcements")?.href).toBe("/app/announcements");
    expect(getEmployeeService("business-travel")?.featureIds).toContain("TRIP-001");
    // ATT-015 Package 1: tugas luar, WFH/WFA and schedule change requests.
    expect(getEmployeeService("work-arrangements")?.href).toBe("/app/attendance/arrangements");
    expect(getEmployeeService("work-arrangements")?.featureIds).toContain("ATT-015");
    // TRIP-001 Package 1 ships request, approval and the surat tugas.
    expect(getEmployeeService("business-travel")?.stage).toBe("available");
    expect(getEmployeeService("business-travel")?.href).toBe("/app/trips");
    // LOAN-001 Package 1 ships request, approval, schedule and repayment records.
    expect(getEmployeeService("loan")?.stage).toBe("available");
    expect(getEmployeeService("loan")?.href).toBe("/app/loans");
    // EMP-012 Package 1: every employee sees their own card.
    expect(getEmployeeService("employee-card")?.stage).toBe("available");
    expect(getEmployeeService("employee-card")?.href).toBe("/app/employee-card");
    // ORG-012 D-21 (2027-01-02): committees have no card of their own; they are the last section
    // of Jabatan Saya, whose card names them.
    expect(getEmployeeService("committees")).toBeNull();
    expect(getEmployeeService("my-position")?.featureIds).toContain("ORG-012");
    expect(getEmployeeService("my-position")?.description).toContain("kepanitiaan");
    // HELP-001 Package 1: every employee reads the help center.
    expect(getEmployeeService("help")?.stage).toBe("available");
    expect(getEmployeeService("help")?.href).toBe("/app/help");
    expect(getEmployeeService("training")?.stage).toBe("available");
    expect(getEmployeeService("training")?.href).toBe("/app/training");
    // EMP-013: employees read their profile and request changes at /app/profile.
    expect(getEmployeeService("profile-change")?.stage).toBe("available");
    expect(getEmployeeService("profile-change")?.href).toBe("/app/profile");
  });

  it("maps every planned service to a real coming-soon route and feature id", () => {
    // REIMB-001 (2026-11-13) was the last planned employee service; any future one still needs
    // a coming-soon route and a feature id.
    const planned = employeeServices.filter((service) => service.stage !== "available");

    for (const service of planned) {
      expect(service.href).toBe(`/app/services/${service.key}`);
      expect(service.featureIds.length).toBeGreaterThan(0);
    }
  });

  it("uses plain-language roadmap labels", () => {
    expect(employeeServiceStageLabel("available")).toBe("Tersedia");
    expect(employeeServiceStageLabel("discovery")).toBe("Dalam perencanaan");
    expect(employeeServiceStageLabel("planned")).toBe("Direncanakan");
    expect(employeeServiceStageLabel("deferred")).toBe("Tahap berikutnya");
  });
});
