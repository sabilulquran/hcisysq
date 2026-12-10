// LEAVE-012: HC sees every version of the term rule, which one is in force, and may remove only
// one that has not started.

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AnnualQuotaRuleVersions } from "@/components/leave/AnnualQuotaRuleVersions";

describe("LEAVE-012 term rule versions", () => {
  it("lists the versions, marks the one in force, and offers removal only for a future one", () => {
    const html = renderToStaticMarkup(
      <AnnualQuotaRuleVersions
        today="2027-02-01"
        currentEffectiveFrom="2027-01-01"
        onChanged={() => undefined}
        rules={[
          { effectiveFrom: "1900-01-01", scheme: "QUARTER", periodLimitDays: 3, note: "Aturan awal", createdAt: "2026-12-11T00:00:00.000Z", removable: false },
          { effectiveFrom: "2027-01-01", scheme: "SEMESTER", periodLimitDays: 6, note: "Keputusan pengurus", createdAt: "2026-12-11T00:00:00.000Z", removable: false },
          { effectiveFrom: "2028-01-01", scheme: "SEMESTER", periodLimitDays: 5, note: "Uji", createdAt: "2026-12-11T00:00:00.000Z", removable: true },
        ]}
      />,
    );
    expect(html).toContain("Sejak awal");
    expect(html).toContain("6 hari kerja per semester (Januari-Juni, Juli-Desember)");
    expect(html).toContain("Berlaku hari ini");
    expect(html.match(/Hapus/g)).toHaveLength(1);
    expect(html).toContain("Tambah aturan");
  });
});
