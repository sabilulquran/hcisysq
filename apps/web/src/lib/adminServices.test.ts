import { describe, expect, it } from "vitest";

import {
  adminServices,
  adminServiceStageLabel,
  getAdminService,
} from "@/lib/adminServices";

describe("admin module catalog", () => {
  it("covers accepted future HCIS operational modules", () => {
    expect(getAdminService("payroll")?.featureIds).toContain("PAY-003");
    expect(getAdminService("recruitment")?.featureIds).toContain("REC-001");
    // REC-001: Recruitment is a separate SQ Core app (Karir SQ), not an HCIS module.
    expect(getAdminService("recruitment")?.description).toContain("Karir SQ");
    expect(getAdminService("sites")?.featureIds).toContain("ORG-005");
    expect(getAdminService("mobile-attendance")?.featureIds).toContain("ATT-006");
    expect(getAdminService("mobile-attendance")?.stage).toBe("available");
    expect(getAdminService("mobile-attendance")?.href).toBe("/admin/attendance/reports?tab=transactions&source=mobile");
    expect(getAdminService("mobile-attendance")?.details ?? []).not.toContain("Face recognition");
    expect(getAdminService("schedules")?.stage).toBe("available");
    expect(getAdminService("schedules")?.href).toBe("/admin/attendance/schedules/calendar");
    expect(getAdminService("shift-exchange")?.stage).toBe("available");
    expect(getAdminService("shift-exchange")?.href).toBe("/admin/attendance/schedules/swaps");
    expect(getAdminService("adms")?.stage).toBe("available");
    expect(getAdminService("adms")?.href).toBe("/admin/attendance/adms");
    // DOC-001/DOC-002 Package 1 ships a real Human Capital workspace.
    expect(getAdminService("documents")?.stage).toBe("available");
    expect(getAdminService("documents")?.href).toBe("/admin/documents");
    // NOTIF-002 announcements and NOTIF-003 reminders; email stays out (NOTIF-001 D-10).
    expect(getAdminService("communications")?.stage).toBe("available");
    expect(getAdminService("communications")?.href).toBe("/admin/announcements");
    expect(getAdminService("communications")?.featureIds).toContain("NOTIF-003");
    // REIMB-001 Package 1: the register, verification and payment outside payroll.
    expect(getAdminService("reimbursement")?.stage).toBe("available");
    expect(getAdminService("reimbursement")?.href).toBe("/admin/reimbursements");
    // TRIP-002: advances and per diem.
    expect(getAdminService("trip-advances")?.stage).toBe("available");
    expect(getAdminService("trip-advances")?.href).toBe("/admin/trip-advances");
    // TRIP-001 Package 1 ships the register and the surat tugas; trip costs go through REIMB-001.
    expect(getAdminService("business-travel")?.stage).toBe("available");
    expect(getAdminService("business-travel")?.href).toBe("/admin/trips");
    // ATT-015 Package 1: tugas luar, WFH/WFA and schedule change register.
    expect(getAdminService("work-arrangements")?.stage).toBe("available");
    expect(getAdminService("work-arrangements")?.href).toBe("/admin/attendance/arrangements");
    // PERF-001 Package 1 ships cycles, validation and the recap; no payroll link yet.
    expect(getAdminService("performance")?.stage).toBe("available");
    expect(getAdminService("performance")?.href).toBe("/admin/performance");
    // LOAN-001 Package 1: the register, disbursement and repayments; no payroll deduction yet.
    expect(getAdminService("loans")?.stage).toBe("available");
    expect(getAdminService("loans")?.href).toBe("/admin/loans");
    // EMP-012 Package 1: photos, issuing, printing and replacing employee cards.
    expect(getAdminService("employee-cards")?.stage).toBe("available");
    expect(getAdminService("employee-cards")?.href).toBe("/admin/employee-cards");
    // ORG-012 Package 1: committees, decrees and the participation recap for Human Capital.
    expect(getAdminService("committees")?.stage).toBe("available");
    expect(getAdminService("committees")?.href).toBe("/admin/committees");
    // HELP-001 Package 1: articles, contacts and history for Human Capital.
    expect(getAdminService("help-center")?.stage).toBe("available");
    expect(getAdminService("help-center")?.href).toBe("/admin/help");
    // TRAIN-001 Package 1 ships training records; LMS content and evaluation stay later.
    expect(getAdminService("learning")?.stage).toBe("available");
    expect(getAdminService("learning")?.href).toBe("/admin/training");
  });

  it("routes every planned module to the authenticated admin coming-soon surface", () => {
    for (const service of adminServices.filter((item) => item.stage !== "available")) {
      expect(service.href).toBe(`/admin/services/${service.key}`);
      expect(service.featureIds.length).toBeGreaterThan(0);
    }
  });

  it("uses plain-language roadmap labels", () => {
    expect(adminServiceStageLabel("available")).toBe("Tersedia");
    expect(adminServiceStageLabel("planned")).toBe("Direncanakan");
    expect(adminServiceStageLabel("discovery")).toBe("Dalam perencanaan");
    expect(adminServiceStageLabel("deferred")).toBe("Tahap berikutnya");
  });
});
