// PAY-005 readiness screen: a finding links to where it is fixed only when the account
// may open that page. Static render, as this repo tests pages. Synthetic data only.

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { ReadinessFinding, ReadinessRow } from "@/lib/payrollReadiness";
import { ReadinessFindingItem } from "@/pages/AdminPayrollReadinessPage";
import type { AuthSession } from "@/types/hcis";

function session(permissions: string[]): AuthSession {
  return {
    principal: { id: "synthetic", email: "synthetic@example.invalid", principalType: "EMPLOYEE" },
    expiresAt: "2099-01-01T00:00:00Z",
    authorization: { organizationPermissions: permissions },
  };
}

const ROW: ReadinessRow = {
  employmentId: "60000000-0000-4000-8000-000000000001",
  employeeId: "70000000-0000-4000-8000-000000000001",
  employeeNumber: "UJI-0001",
  fullName: "Pegawai Uji",
  unitId: null,
  unitName: null,
  termCategory: "TETAP",
  inPayroll: true,
  status: "BLOCKING",
  findings: [],
};

function render(finding: ReadinessFinding, permissions: string[]) {
  return renderToStaticMarkup(
    <ul><ReadinessFindingItem finding={finding} row={ROW} periodId={null} session={session(permissions)} /></ul>,
  );
}

const PTKP: ReadinessFinding = {
  code: "PTKP_MISSING",
  severity: "BLOCKING",
  message: "Status PTKP belum terisi.",
  fix: "PROFILE",
};
const TERM: ReadinessFinding = {
  code: "TERM_LAPSED",
  severity: "BLOCKING",
  message: "Masa kontrak berakhir.",
  fix: "EMPLOYMENT",
};

describe("PAY-005 finding links", () => {
  it("links a profile finding for someone who keeps the profiles", () => {
    const markup = render(PTKP, ["payroll.profiles.manage"]);
    expect(markup).toContain("Menghalangi");
    expect(markup).toContain("Status PTKP belum terisi.");
    expect(markup).toContain(`href="/admin/payroll/reference?tab=profiles&amp;employment=${ROW.employmentId}"`);
  });

  it("names where the fix lives but offers no link the account would be refused", () => {
    // Opening a period does not let one edit the employment record.
    const markup = render(TERM, ["payroll.periods.manage"]);
    expect(markup).toContain("Kepegawaian &amp; kontrak");
    expect(markup).not.toContain("Perbaiki");
    // Opening the employee page is not enough either: the term is written with employment.manage.
    expect(render(TERM, ["payroll.periods.manage", "employees.manage"])).not.toContain("Perbaiki");
    expect(render(TERM, ["payroll.periods.manage", "employees.manage", "employment.manage"])).toContain(
      `href="/admin/employees/${ROW.employeeId}?tab=kepegawaian"`,
    );
  });

  it("offers no profile link to someone the reference page opens for only through the loan register", () => {
    expect(render(PTKP, ["payroll.loans.manage", "payroll.periods.manage"])).not.toContain("Perbaiki");
  });

  it("keeps two findings with one code apart", () => {
    const twice: ReadinessFinding = { code: "POSITION_NOT_MAPPED", severity: "BLOCKING", message: "Jabatan.", fix: "PROFILE" };
    const markup = renderToStaticMarkup(
      <ul>
        {[twice, twice].map((finding, index) => (
          <ReadinessFindingItem key={`${finding.code}-${index}`} finding={finding} row={ROW} periodId={null} session={session([])} />
        ))}
      </ul>,
    );
    expect(markup.match(/Jabatan\./g)).toHaveLength(2);
  });
});
