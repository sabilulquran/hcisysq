// LEAVE-011: the web side of the Cuti Tahunan ledger — which endpoint each view reads, what a
// correction sends, and how an entry's sign is shown.
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  formatLedgerDays,
  getEmployeeAnnualLedger,
  getOwnAnnualLedger,
  LEDGER_ENTRY_LABELS,
  LeaveLedgerApiError,
  postAnnualLedgerAdjustment,
} from "@/lib/leaveLedger";

const EMPLOYEE = "40000000-0000-4000-8000-000000000011";

function respond(status: number, body: unknown) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("LEAVE-011 ledger client", () => {
  it("reads the employee's own ledger, and a chosen year", async () => {
    const fetchMock = respond(200, { year: 2099, balanceDays: 12, periods: [], entries: [], referenceDate: "2099-01-05" });
    await getOwnAnnualLedger();
    await getOwnAnnualLedger(2098);
    expect(fetchMock.mock.calls.map((call) => (call as unknown[])[0])).toEqual([
      "/api/leave/me/annual/ledger",
      "/api/leave/me/annual/ledger?year=2098",
    ]);
  });

  it("reads an employee's ledger on the admin route", async () => {
    const fetchMock = respond(200, { year: 2099, balanceDays: 9, periods: [], entries: [], canAdjust: true });
    const ledger = await getEmployeeAnnualLedger(EMPLOYEE, 2099);
    expect((fetchMock.mock.calls[0] as unknown[])[0]).toBe(`/api/admin/leave/employees/${EMPLOYEE}/annual-ledger?year=2099`);
    expect(ledger.canAdjust).toBe(true);
  });

  it("sends a correction with its idempotency key, and surfaces the API's refusal", async () => {
    const fetchMock = respond(201, { entryId: "e1", idempotentReplay: false, year: 2099, balanceDays: 10, periods: [] });
    const input = { year: 2099, periodKey: "JAN_MAR" as const, days: -2, reason: "Cuti di sistem lama", idempotencyKey: "k-1" };
    await postAnnualLedgerAdjustment(EMPLOYEE, input);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`/api/admin/leave/employees/${EMPLOYEE}/annual-ledger/adjustments`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual(input);

    respond(403, { code: "LEAVE_BALANCE_SELF_ADJUSTMENT", message: "Saldo cuti sendiri tidak dapat disesuaikan sendiri." });
    await expect(postAnnualLedgerAdjustment(EMPLOYEE, input)).rejects.toMatchObject({
      name: "LeaveLedgerApiError",
      status: 403,
      code: "LEAVE_BALANCE_SELF_ADJUSTMENT",
    });
    expect(new LeaveLedgerApiError(400, "X", "m")).toBeInstanceOf(Error);
  });

  it("labels every entry type and shows the sign of a change", () => {
    expect(Object.keys(LEDGER_ENTRY_LABELS).sort()).toEqual(
      ["ACCRUAL", "ADJUSTMENT", "EXPIRY", "OPENING", "USAGE", "USAGE_REVERSAL"],
    );
    expect([formatLedgerDays(3), formatLedgerDays(-2), formatLedgerDays(0)]).toEqual(["+3", "−2", "0"]);
  });
});
