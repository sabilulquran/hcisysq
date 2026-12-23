import { describe, expect, it } from "vitest";

import { approvalSourcesLabel } from "./approvalSources";

describe("approvalSourcesLabel", () => {
  it("names the academic supervisor beside the administrative rungs, in chain order", () => {
    expect(approvalSourcesLabel(["UNIT_APPROVER", "DIRECT_MANAGER"])).toBe("Atasan langsung + Penyetuju unit");
    expect(approvalSourcesLabel(["ACADEMIC_SUPERVISOR"])).toBe("Atasan akademik");
    expect(approvalSourcesLabel(["DIRECT_MANAGER", "ACADEMIC_SUPERVISOR"])).toBe("Atasan langsung + Atasan akademik");
    expect(approvalSourcesLabel(["SOMETHING_ELSE"])).toBe("");
  });
});
