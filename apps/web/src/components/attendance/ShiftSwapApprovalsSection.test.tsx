// ATT-008: the direct supervisor decides a shift swap on the Persetujuan page. The API decides who may
// and whether it still can; the screen shows who takes which shift and sends the answer.

import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ShiftSwapApprovalRow } from "@/components/attendance/ShiftSwapApprovalsSection";
import {
  decideShiftSwapAsSupervisor,
  getShiftSwapApprovals,
  hcFallbackLabel,
  isShiftSwapActive,
  type ShiftSwapItem,
} from "@/lib/shiftSwap";

const ITEM = {
  id: "swap-1", workDate: "2099-01-05", status: "awaiting_supervisor",
  requesterName: "Pegawai Satu", requesterUnitName: "Unit Uji", counterpartName: "Pegawai Dua",
  requesterScheduledStartAt: "2099-01-05T00:00:00.000Z", requesterScheduledEndAt: "2099-01-05T05:00:00.000Z",
  counterpartScheduledStartAt: "2099-01-05T06:00:00.000Z", counterpartScheduledEndAt: "2099-01-05T13:00:00.000Z",
  note: "Ada keperluan keluarga", counterpartDecisionNote: null,
} as ShiftSwapItem;

afterEach(() => { vi.unstubAllGlobals(); });

describe("ATT-008 supervisor queue", () => {
  it("shows who takes which shift, the note, and both answers", () => {
    const html = renderToStaticMarkup(<ShiftSwapApprovalRow item={ITEM} acting={null} onDecide={() => undefined} />);
    expect(html).toContain("Pegawai Satu ↔ Pegawai Dua");
    expect(html).toContain("Pegawai Satu: 07.00–12.00 menjadi 13.00–20.00");
    expect(html).toContain("Pegawai Dua: 13.00–20.00 menjadi 07.00–12.00");
    expect(html).toContain("Catatan pemohon: Ada keperluan keluarga");
    expect(html).toContain("Tolak");
    expect(html).toContain("Setujui");
  });

  it("locks every row while one decision is being saved", () => {
    const html = renderToStaticMarkup(<ShiftSwapApprovalRow item={ITEM} acting="another" onDecide={() => undefined} />);
    expect(html.match(/disabled=""/g)).toHaveLength(2);
  });

  it("asks for the queue by page and sends the decision to the supervisor route", async () => {
    const fetchMock = vi.fn(async (...input: [string, RequestInit?]) => {
      void input;
      return new Response(JSON.stringify({ items: [], pagination: { page: 2, pageSize: 25, total: 0, pageCount: 1 } }));
    });
    vi.stubGlobal("fetch", fetchMock);
    await getShiftSwapApprovals(2);
    await decideShiftSwapAsSupervisor("swap-1", "reject", "Kekurangan orang");
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/attendance/shift-swaps/approvals?page=2");
    expect(fetchMock.mock.calls[1]![0]).toBe("/api/attendance/shift-swaps/swap-1/supervisor-decision");
    expect(JSON.parse(String(fetchMock.mock.calls[1]![1]?.body))).toEqual({ decision: "reject", note: "Kekurangan orang" });
  });

  it("tells HC why it decides, and lets a waiting request be cancelled", () => {
    expect(hcFallbackLabel("ACCOUNT_NOT_ACTIVE")).toBe("Akun atasan langsungnya belum aktif.");
    expect(hcFallbackLabel("COUNTERPART")).toContain("rekan tukar shift");
    expect(hcFallbackLabel("STRUCTURE_NOT_CONFIGURED")).toContain("belum menunjuk atasan");
    expect(hcFallbackLabel("AUTHORITY_SELF_RESOLUTION")).toContain("Pemohon adalah atasan");
    expect(hcFallbackLabel(null)).toContain("sebelum keputusan pindah");
    expect(isShiftSwapActive("awaiting_supervisor")).toBe(true);
    expect(isShiftSwapActive("rejected_by_supervisor")).toBe(false);
  });
});
