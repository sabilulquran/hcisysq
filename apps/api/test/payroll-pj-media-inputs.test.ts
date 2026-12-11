/**
 * PAY-003 section 5.6: the period inputs the Pj. Media calculation reads.
 *
 * Pure; no database. inputsOf is the one place where a missing row becomes a value the engine
 * sees, and for the content count the difference between "no row" and "a row saying 0" decides
 * whether the period is held or paid.
 */

import { describe, expect, it } from "vitest";

import { inputsOf } from "../src/modules/payroll/calculation.js";

const row = (inputKey: string, value: string) => ({ employmentId: "employment-1", inputKey, value });

describe("PAY-003 Pj. Media period inputs", () => {
  it("reads the content count as a count, not as rupiah", () => {
    expect(inputsOf([row("PJ_MEDIA_CONTENT_COUNT", "12")]).pjMediaContentCount).toBe(12);
    expect(inputsOf([row("PJ_MEDIA_CONTENT_COUNT", "12")]).pjMediaIncentive).toBe(0);
  });

  it("keeps a typed zero apart from a count nobody typed", () => {
    expect(inputsOf([row("PJ_MEDIA_CONTENT_COUNT", "0")]).pjMediaContentCount).toBe(0);
    expect(inputsOf([]).pjMediaContentCount).toBeNull();
  });

  it("still reads the rupiah incentive, for someone with no rate per content", () => {
    expect(inputsOf([row("PJ_MEDIA", "120000")]).pjMediaIncentive).toBe(120_000);
    expect(inputsOf([row("PJ_MEDIA", "120000")]).pjMediaContentCount).toBeNull();
  });

  it("carries both to the engine when both are stored, which the engine then refuses", () => {
    const inputs = inputsOf([row("PJ_MEDIA", "480000"), row("PJ_MEDIA_CONTENT_COUNT", "12")]);
    expect(inputs.pjMediaIncentive).toBe(480_000);
    expect(inputs.pjMediaContentCount).toBe(12);
  });
});
