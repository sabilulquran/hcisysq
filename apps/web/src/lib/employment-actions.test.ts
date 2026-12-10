// EMP-015: the save carries the preview's basis and a stale save comes back as its own error.
// Fetch is stubbed; synthetic ids only.

import { afterEach, describe, expect, it, vi } from "vitest";

import { EmploymentApiError } from "@/lib/employment";
import { EmploymentActionStaleError, recordEmploymentAction } from "@/lib/employment-actions";

const EMPLOYEE_ID = "10000000-0000-4000-8000-000000000001";
const REQUEST = {
  actionType: "TERMINATION" as const,
  lastDayOn: "2099-01-31",
  reasonCode: "RESIGN" as const,
  basis: { latestActionId: "50000000-0000-4000-8000-000000000001" },
};

function respond(status: number, body: unknown) {
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("EMP-015 recording an employment action", () => {
  it("sends the basis back with the save", async () => {
    const fetchMock = respond(201, { actionId: "a1", replayed: false });
    await recordEmploymentAction(EMPLOYEE_ID, REQUEST, "uji-sintetis-0001");
    const sent = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body));
    expect(sent.basis).toEqual(REQUEST.basis);
  });

  it("turns a stale refusal into its own error with what changed", async () => {
    respond(409, {
      code: "EMPLOYMENT_ACTION_STALE",
      message: "Gagal dicatat: data berubah.",
      changes: [{ code: "EMPLOYEE_STATUS_CHANGED", message: "Status pegawai berubah dari aktif menjadi keluar." }, { code: 7 }],
    });
    const failure = await recordEmploymentAction(EMPLOYEE_ID, REQUEST, "uji-sintetis-0001").catch((cause: unknown) => cause);
    expect(failure).toBeInstanceOf(EmploymentActionStaleError);
    expect((failure as EmploymentActionStaleError).changes).toEqual([
      { code: "EMPLOYEE_STATUS_CHANGED", message: "Status pegawai berubah dari aktif menjadi keluar." },
    ]);
    expect((failure as EmploymentActionStaleError).status).toBe(409);
  });

  it("keeps every other refusal an ordinary API error", async () => {
    respond(409, { code: "EMPLOYMENT_VERSION_CONFLICT", message: "Data berubah sejak Anda membuka halaman." });
    const failure = await recordEmploymentAction(EMPLOYEE_ID, REQUEST, "uji-sintetis-0001").catch((cause: unknown) => cause);
    expect(failure).toBeInstanceOf(EmploymentApiError);
    expect(failure).not.toBeInstanceOf(EmploymentActionStaleError);
  });
});
