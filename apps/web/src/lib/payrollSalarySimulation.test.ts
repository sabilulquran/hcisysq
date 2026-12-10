import { describe, expect, it } from "vitest";

import { canAccessAdminPath } from "@/lib/authorization";
import type { AuthSession } from "@/types/hcis";

import { formatChange, formatDifference, nextMonth, parseScaleText } from "./payrollSalarySimulation";

describe("PAY-007 client helpers", () => {
  it("reads a scale typed one education per line", () => {
    expect(parseScaleText("S1: 2.000.000; 2.100.000\nd3/d4: 1.800.000,50")).toEqual({
      ok: true, scale: { S1: [2_000_000, 2_100_000], D3_D4: [1_800_000.5] },
    });
    expect(parseScaleText("")).toMatchObject({ ok: false });
    expect(parseScaleText("S9: 1")).toMatchObject({ ok: false });
    expect(parseScaleText("S1: 1\nS1: 2")).toMatchObject({ ok: false });
    expect(parseScaleText("S1: -1")).toMatchObject({ ok: false });
  });

  it("formats differences and changes in Indonesian", () => {
    expect(formatDifference(220_000)).toBe("+Rp220.000");
    expect(formatDifference(-5_000)).toBe("-Rp5.000");
    expect(formatChange(0.05)).toBe("+5,00%");
    expect(formatChange(null)).toBe("—");
    expect(nextMonth(new Date(2026, 11, 10))).toBe("2027-01");
  });
});

describe("salary simulation screen access", () => {
  const session = (permissions: string[]): AuthSession => ({
    principal: { id: "synthetic", email: "synthetic@example.invalid", principalType: "EMPLOYEE" },
    expiresAt: "2099-01-01T00:00:00Z",
    authorization: { organizationPermissions: permissions },
  }) as AuthSession;

  it("opens to the per-person payroll readers only", () => {
    for (const permission of ["payroll.results.read.organization", "payroll.calculate", "payroll.inputs.manage"]) {
      expect(canAccessAdminPath(session([permission]), "/admin/payroll/salary-simulation"), permission).toBe(true);
    }
    for (const permission of ["payroll.periods.manage", "payroll.policies.manage", "payroll.reports.read.organization", "payroll.approve"]) {
      expect(canAccessAdminPath(session([permission]), "/admin/payroll/salary-simulation"), permission).toBe(false);
    }
  });
});
