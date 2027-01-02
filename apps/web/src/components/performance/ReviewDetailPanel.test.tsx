// PERF-001: one review rendered as markup. Synthetic data.

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ReviewDetailPanel, ScoreForm } from "@/components/performance/ReviewDetailPanel";
import type { ReviewDetail } from "@/lib/performance";

const rubric = {
  indicators: [
    { code: "TASK_RESULT", label: "Hasil kerja", description: "Mutu tugas pokok.", weight: 60 },
    { code: "AKHLAK", label: "Akhlak dan adab", description: "", weight: 40 },
  ],
  predicates: [
    { code: "A", label: "Sangat baik", minScore: 3.5 },
    { code: "D", label: "Kurang", minScore: 1 },
  ],
};

function review(overrides: Partial<ReviewDetail> = {}): ReviewDetail {
  return {
    id: "30000000-0000-4000-8000-000000000001",
    status: "MANAGER_REVIEW",
    cycleId: "30000000-0000-4000-8000-000000000002",
    cycleName: "Penilaian kinerja November 2026",
    cycleKind: "MONTHLY",
    cycleStatus: "OPEN",
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    selfDueOn: "2026-11-25",
    reviewDueOn: "2026-11-30",
    employeeId: "30000000-0000-4000-8000-000000000003",
    employeeName: "Pegawai Sintetis",
    employeeNumber: "SYN-001",
    unitName: "Unit Sintetis",
    raterEmployeeId: "30000000-0000-4000-8000-000000000004",
    raterName: "Atasan Sintetis",
    raterSource: "DIRECT_MANAGER",
    raterAccountReady: true,
    rubricVersion: 1,
    objectionDueOn: null,
    objectionStatus: null,
    objection: null,
    selfSubmittedAt: "2026-11-20T02:00:00.000Z",
    ratedAt: null,
    finalizedAt: null,
    acknowledgedAt: null,
    trend: null,
    finalScore: null,
    predicateCode: null,
    predicateLabel: null,
    rubric,
    selfAssessment: { scores: { TASK_RESULT: 3, AKHLAK: 4 }, note: "Capaian sintetis" },
    rating: null,
    acknowledgementComment: null,
    removedReason: null,
    allowedActions: [],
    events: [{ id: "e1", eventType: "performance.review.self_submitted", occurredAt: "2026-11-20T02:00:00.000Z", note: null, metadata: {}, actorName: "Pegawai Sintetis" }],
    ...overrides,
  };
}

describe("PERF-001 review panel", () => {
  it("D-21: lists the committees of the period as context, and says the score does not move", () => {
    const html = renderToStaticMarkup(<ReviewDetailPanel review={review({
      committeeParticipation: {
        total: 2, asChair: 1, asCore: 2,
        items: [
          { name: "Panitia Ujian Sintetis", category: "EXAM", role: "CHAIR", section: null, startOn: "2026-11-03", endOn: "2026-11-28", status: "COMPLETED", ongoing: false },
          { name: "Panitia Wisuda Sintetis", category: "GRADUATION", role: "SECRETARY", section: null, startOn: "2026-11-20", endOn: "2027-01-15", status: "ACTIVE", ongoing: true },
          // Still running, but this employee's duty there has ended: not "sedang berjalan".
          { name: "Panitia Ramadan Sintetis", category: "RAMADAN", role: "MEMBER", section: null, startOn: "2026-11-10", endOn: "2027-03-30", status: "ACTIVE", ongoing: false },
        ],
      },
    })} />);
    expect(html).toContain("Kepanitiaan pada periode ini");
    expect(html).toContain("2 kepanitiaan, 1 sebagai Ketua, 1 sebagai pengurus inti lainnya.");
    expect(html).toContain("Panitia Ujian Sintetis");
    expect(html).toMatch(/Sekretaris[^<]*sedang berjalan/);
    expect(html.match(/sedang berjalan/g)).toHaveLength(1);
    expect(html).toContain("Nilai tidak berubah karenanya");
  });

  it("D-21: someone on no committee, or an API older than D-21, shows no committee block at all", () => {
    const none = renderToStaticMarkup(<ReviewDetailPanel review={review({ committeeParticipation: { total: 0, asChair: 0, asCore: 0, items: [] } })} />);
    expect(none).not.toContain("Kepanitiaan");
    expect(renderToStaticMarkup(<ReviewDetailPanel review={review()} />)).not.toContain("Kepanitiaan");
  });

  it("shows the self-assessment and no result while the rater has not scored", () => {
    const html = renderToStaticMarkup(<ReviewDetailPanel review={review()} />);
    expect(html).toContain("Menunggu penilai");
    expect(html).toContain("Atasan Sintetis (Atasan langsung)");
    expect(html).toContain("Capaian sintetis");
    expect(html).toContain("Penilaian diri dikirim");
    expect(html).not.toContain("Nilai akhir");
  });

  it("shows the server's result and predicate, and that it still waits for HC", () => {
    const html = renderToStaticMarkup(<ReviewDetailPanel review={review({
      status: "HC_VALIDATION", finalScore: 3.6, predicateCode: "A", predicateLabel: "Sangat baik",
      rating: { scores: { TASK_RESULT: 4, AKHLAK: 3 }, strengths: "Teliti", improvements: null, note: null },
    })} />);
    expect(html).toContain("3,60");
    expect(html).toContain("A Sangat baik");
    expect(html).toContain("Belum disahkan Human Capital.");
    expect(html).toContain("Teliti");
  });

  it("warns when the rater cannot sign in yet or is missing", () => {
    expect(renderToStaticMarkup(<ReviewDetailPanel review={review({ raterAccountReady: false })} />))
      .toContain("Akun penilai belum aktif");
    expect(renderToStaticMarkup(<ReviewDetailPanel review={review({ raterName: null, raterEmployeeId: null, raterSource: null })} />))
      .toContain("belum ada (Belum ada penilai)");
  });

  it("offers one 1-4 choice per indicator and keeps the submit disabled until all are scored", () => {
    const html = renderToStaticMarkup(<ScoreForm kind="rating" rubric={rubric} busy={false} onSubmit={() => undefined} />);
    expect(html.match(/<select/g)).toHaveLength(2);
    expect(html).toContain("4 · Sangat baik");
    expect(html).toContain("Area perbaikan");
    expect(html).toMatch(/<button type="submit" disabled=""/);
    const prefilled = renderToStaticMarkup(<ScoreForm kind="self" rubric={rubric} initial={{ TASK_RESULT: 3, AKHLAK: 2 }} busy={false} onSubmit={() => undefined} />);
    expect(prefilled).not.toMatch(/<button type="submit" disabled=""/);
    expect(prefilled).not.toContain("Area perbaikan");
    const returned = renderToStaticMarkup(<ScoreForm kind="rating" rubric={rubric} initial={{ TASK_RESULT: 3, AKHLAK: 2 }}
      initialText={{ strengths: "Teliti sekali", improvements: null, note: null }} busy={false} onSubmit={() => undefined} />);
    expect(returned).toContain("Teliti sekali");
  });
});
