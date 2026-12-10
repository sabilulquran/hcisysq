// PAY-005 client: where each finding is fixed, and how the check is asked for.
// Synthetic identifiers only.

import { afterEach, describe, expect, it, vi } from "vitest";

import { PayrollApiError } from "@/lib/payroll";
import { canFollowFix, currentMonth, fixHref, getPayrollReadiness, payrollReadinessCsvUrl } from "@/lib/payrollReadiness";
import type { AuthSession } from "@/types/hcis";

function session(permissions: string[]): AuthSession {
  return {
    principal: { id: "synthetic", email: "synthetic@example.invalid", principalType: "EMPLOYEE" },
    expiresAt: "2099-01-01T00:00:00Z",
    authorization: { organizationPermissions: permissions },
  };
}

const ROW = {
  employeeId: "70000000-0000-4000-8000-000000000001",
  employmentId: "60000000-0000-4000-8000-000000000001",
};
const PERIOD_ID = "50000000-0000-4000-8000-000000000001";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PAY-005 fix links", () => {
  it("sends a profile finding to that employment's compensation profiles", () => {
    expect(fixHref("PROFILE", ROW, null)).toBe(
      `/admin/payroll/reference?tab=profiles&employment=${ROW.employmentId}`,
    );
  });

  it("sends employment and placement findings to the employee's own tabs", () => {
    expect(fixHref("EMPLOYMENT", ROW, null)).toBe(`/admin/employees/${ROW.employeeId}?tab=kepegawaian`);
    expect(fixHref("PLACEMENT", ROW, null)).toBe(`/admin/employees/${ROW.employeeId}?tab=penempatan`);
  });

  it("sends tax identity and policy findings to their screens", () => {
    expect(fixHref("TAX_IDENTITY", ROW, null)).toBe("/admin/payroll/pph21-annual");
    expect(fixHref("POLICY", null, null)).toBe("/admin/payroll/reference?tab=policies");
  });

  it("links a period input only once the period exists", () => {
    expect(fixHref("PERIOD_INPUT", ROW, PERIOD_ID)).toBe(`/admin/payroll/${PERIOD_ID}`);
    expect(fixHref("PERIOD_INPUT", ROW, null)).toBeNull();
  });

  it("has no profile page for someone without an employment record", () => {
    expect(fixHref("PROFILE", { employeeId: ROW.employeeId, employmentId: null }, null)).toBeNull();
    expect(fixHref("EMPLOYMENT", { employeeId: ROW.employeeId, employmentId: null }, null)).toBe(
      `/admin/employees/${ROW.employeeId}?tab=kepegawaian`,
    );
  });
});

describe("PAY-005 fix link permissions", () => {
  it("offers the NIK link only to someone who may record a NIK", () => {
    const href = fixHref("TAX_IDENTITY", ROW, null);
    // payroll.calculate opens the PPh21 page but cannot write the tax identity.
    expect(canFollowFix(session(["payroll.calculate"]), "TAX_IDENTITY", href)).toBe(false);
    expect(canFollowFix(session(["payroll.calculate", "payroll.profiles.manage"]), "TAX_IDENTITY", href)).toBe(true);
  });

  it("offers the policy link only to the policy owner", () => {
    const href = fixHref("POLICY", null, null);
    expect(canFollowFix(session(["payroll.profiles.manage"]), "POLICY", href)).toBe(false);
    expect(canFollowFix(session(["payroll.policies.manage"]), "POLICY", href)).toBe(true);
  });

  it("offers nothing when there is no page", () => {
    expect(canFollowFix(session(["payroll.inputs.manage", "payroll.periods.manage"]), "PERIOD_INPUT", null)).toBe(false);
  });
});

describe("PAY-005 requests", () => {
  it("asks for a month or a period, and the CSV of either", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response(JSON.stringify({ scope: {}, report: {} }), { status: 200 });
    }));
    await getPayrollReadiness({ month: "2027-01" });
    await getPayrollReadiness({ periodId: PERIOD_ID });
    expect(urls).toEqual([
      "/api/payroll/readiness?month=2027-01",
      `/api/payroll/readiness?periodId=${PERIOD_ID}`,
    ]);
    expect(payrollReadinessCsvUrl({ month: "2027-01" })).toBe("/api/payroll/readiness?month=2027-01&format=csv");
  });

  it("passes the server's refusal through with its code", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      JSON.stringify({ code: "PAYROLL_READINESS_NOT_APPLICABLE", message: "THR tidak diperiksa." }),
      { status: 409 },
    )));
    const failure = await getPayrollReadiness({ periodId: PERIOD_ID }).catch((cause: unknown) => cause);
    expect(failure).toBeInstanceOf(PayrollApiError);
    expect((failure as PayrollApiError).code).toBe("PAYROLL_READINESS_NOT_APPLICABLE");
    expect((failure as PayrollApiError).message).toBe("THR tidak diperiksa.");
  });

  it("starts a fresh visit at the current month", () => {
    expect(currentMonth(new Date(2027, 0, 15))).toBe("2027-01");
    expect(currentMonth(new Date(2026, 11, 1))).toBe("2026-12");
  });
});
