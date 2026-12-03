import { describe, expect, it, vi } from "vitest";
import { cameraErrorMessage, locationErrorMessage, mobileRequestError, prepareMobileClockAttempt } from "@/lib/mobileCapture";

const input = { action: "check_in" as const, latitude: -6.7, longitude: 108.55, accuracyMeters: 12, photoBase64: "synthetic-photo" };

describe("mobile capture attempt identity", () => {
  it("reuses the exact key and payload after an ambiguous failure", () => {
    const createKey = vi.fn(() => "stable-synthetic-attempt");
    const attempt = prepareMobileClockAttempt(input, null, createKey);
    expect(Object.isFrozen(attempt)).toBe(true);
    const retry = prepareMobileClockAttempt({ ...input }, attempt, createKey);
    expect(retry).toBe(attempt);
    expect(retry.idempotencyKey).toBe("stable-synthetic-attempt");
    expect(createKey).toHaveBeenCalledTimes(1);
  });
  it("does not silently reuse or replace an outstanding attempt for changed evidence", () => {
    const attempt = prepareMobileClockAttempt(input, null, () => "first");
    for (const changed of [{ ...input, action: "check_out" as const }, { ...input, photoBase64: "other-photo" }, { ...input, latitude: -6.8 }]) {
      expect(() => prepareMobileClockAttempt(changed, attempt)).toThrow("Selesaikan pengiriman sebelumnya");
    }
    expect(prepareMobileClockAttempt(input, null, () => "explicit-new").idempotencyKey).toBe("explicit-new");
  });
});

describe("capture failures are actionable and preserve diagnostic codes", () => {
  it("distinguishes denied, unavailable and timed-out location", () => {
    expect(locationErrorMessage(1)).toContain("Izin lokasi ditolak");
    expect(locationErrorMessage(2)).toContain("belum dapat ditemukan");
    expect(locationErrorMessage(3)).toContain("batas waktu");
  });
  it("distinguishes a missing webcam from permission denial", () => {
    expect(cameraErrorMessage({ name: "NotFoundError" })).toContain("tidak memiliki kamera");
    expect(cameraErrorMessage({ name: "NotAllowedError" })).toContain("Izin kamera ditolak");
    expect(cameraErrorMessage({ name: "NotReadableError" })).toContain("aplikasi lain");
  });
  it("keeps the server error code without rendering SQL/internal error messages", () => {
    const cause = Object.assign(new Error("sensitive internal SQL detail"), { status: 500, code: "42703" });
    const message = mobileRequestError(cause);
    expect(message).toContain("HTTP 500 / 42703");
    expect(message).not.toContain("sensitive internal");
    expect(mobileRequestError(new TypeError("Failed to fetch"))).toContain("belum pasti");
  });
});

describe("ATT-006-UX2 clock submitter shared by Beranda and /app/attendance/clock", () => {
  // Imported lazily so the module-level outstanding attempt starts clean per test.
  const load = async () => {
    vi.resetModules();
    return import("@/lib/mobileCapture");
  };

  it("a double tap sends one request", async () => {
    const mod = await load();
    let release: (value: string) => void = () => undefined;
    const send = vi.fn(() => new Promise<string>((resolve) => { release = resolve; }));
    const submitter = mod.createClockSubmitter(send, () => "synthetic-key-0000001");
    const first = submitter.submit(input);
    const second = await submitter.submit(input);
    expect(second).toEqual({ kind: "busy" });
    release("ok");
    expect((await first).kind).toBe("sent");
    expect(send).toHaveBeenCalledTimes(1);
    expect(mod.getOutstandingClockAttempt()).toBeNull();
  });

  it("a network failure keeps the attempt; the retry resends the same key and bytes", async () => {
    const mod = await load();
    const send = vi.fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce("stored");
    const keys = vi.fn(() => "synthetic-key-0000002");
    const submitter = mod.createClockSubmitter(send, keys);
    const failed = await submitter.submit(input);
    expect(failed).toMatchObject({ kind: "failed", retryable: true });
    expect(mod.getOutstandingClockAttempt()?.idempotencyKey).toBe("synthetic-key-0000002");
    // A second submitter (the other screen) sees the same outstanding attempt.
    const other = mod.createClockSubmitter(send, () => "must-not-be-used");
    const retried = await other.submit(null);
    expect(retried.kind).toBe("sent");
    expect(send.mock.calls[0]![0]).toBe(send.mock.calls[1]![0]);
    expect(send.mock.calls[1]![0]).toMatchObject({ idempotencyKey: "synthetic-key-0000002", photoBase64: input.photoBase64 });
    expect(keys).toHaveBeenCalledTimes(1);
    expect(mod.getOutstandingClockAttempt()).toBeNull();
  });

  it("a server error (5xx) is ambiguous and keeps the attempt too", async () => {
    const mod = await load();
    const submitter = mod.createClockSubmitter(vi.fn().mockRejectedValue({ status: 503, code: "UNAVAILABLE" }), () => "synthetic-key-0000003");
    expect(await submitter.submit(input)).toMatchObject({ kind: "failed", retryable: true });
    expect(mod.getOutstandingClockAttempt()).not.toBeNull();
  });

  it.each([400, 403, 409, 413, 415, 422])("a definitive %i refusal clears the attempt for a fresh capture", async (status) => {
    const mod = await load();
    const submitter = mod.createClockSubmitter(vi.fn().mockRejectedValue({ status, code: "REFUSED" }), () => "synthetic-key-0000004");
    expect(await submitter.submit(input)).toMatchObject({ kind: "failed", retryable: false });
    expect(mod.getOutstandingClockAttempt()).toBeNull();
  });

  it("notifies listeners so both screens show the pending state", async () => {
    const mod = await load();
    const listener = vi.fn();
    const stop = mod.subscribeOutstandingClockAttempt(listener);
    await mod.createClockSubmitter(vi.fn().mockRejectedValue(new TypeError("offline")), () => "synthetic-key-0000005").submit(input);
    expect(listener).toHaveBeenCalled();
    stop();
  });
});
