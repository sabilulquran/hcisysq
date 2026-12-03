import Fastify from "fastify";
import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ApiConfig } from "../src/config/env.js";
import {
  checkMobileAttendancePhoto,
  jpegDimensions,
  MOBILE_PHOTO_MAX_BYTES,
} from "../src/modules/attendance/mobile-photo.js";
import { syntheticJpeg } from "./synthetic-jpeg.js";

// ATT-006-UX2: the server checks the clock photo's type, byte size and dimensions itself, before
// any SQL runs. Synthetic JPEG headers only: SOI, an optional APP0, one SOF0 with the size, EOI.

describe("ATT-006-UX2 jpegDimensions", () => {
  it("reads width and height from baseline and progressive SOF segments after APP0", () => {
    expect(jpegDimensions(syntheticJpeg(720, 720))).toEqual({ width: 720, height: 720 });
    expect(jpegDimensions(syntheticJpeg(960, 540, 0, 0xc2))).toEqual({ width: 960, height: 540 });
  });
  it("returns null, never throws, for fill bytes that run off the end (review finding)", () => {
    for (const bytes of [[0xff, 0xd8, 0xff, 0xff, 0xff, 0xff], [0xff, 0xd8, 0xff, 0xff, 0xff, 0xc0], [0xff, 0xd8, 0xff, 0xff, 0xff, 0xff, 0xff, 0xc0], [0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08]]) {
      expect(() => jpegDimensions(Buffer.from(bytes))).not.toThrow();
      expect(jpegDimensions(Buffer.from(bytes))).toBeNull();
      const check = checkMobileAttendancePhoto(Buffer.from(bytes).toString("base64"));
      expect(check.ok).toBe(false);
      if (!check.ok) expect(check.rejection.status).toBe(415);
    }
  });
  it("returns null for a JPEG that declares no frame size or is truncated", () => {
    expect(jpegDimensions(Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x43, 0xff, 0xd9]))).toBeNull();
    expect(jpegDimensions(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))).toBeNull();
    expect(jpegDimensions(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
  });
});

describe("ATT-006-UX2 checkMobileAttendancePhoto", () => {
  it("accepts the new square 720x720 photo and the legacy 960x540 frame", () => {
    for (const [w, h] of [[720, 720], [960, 540], [240, 240], [4096, 4096]] as const) {
      const check = checkMobileAttendancePhoto(syntheticJpeg(w, h).toString("base64"));
      expect(check.ok, `${w}x${h}`).toBe(true);
      if (check.ok) expect([check.width, check.height]).toEqual([w, h]);
    }
  });
  it("refuses text that is not strict base64 (400)", () => {
    for (const bad of ["", "not base64!", "abc", "####"]) {
      const check = checkMobileAttendancePhoto(bad);
      expect(check.ok).toBe(false);
      if (!check.ok) expect(check.rejection).toMatchObject({ status: 400, code: "INVALID_ATTENDANCE_PHOTO" });
    }
  });
  it("refuses PNG, WebP and a JPEG without a frame header (415)", () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const webp = Buffer.from("RIFF\u0000\u0000\u0000\u0000WEBPVP8 ", "latin1");
    const headless = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x43, 0xff, 0xd9]);
    for (const bytes of [png, webp, headless]) {
      const check = checkMobileAttendancePhoto(bytes.toString("base64"));
      expect(check.ok).toBe(false);
      if (!check.ok) expect(check.rejection).toMatchObject({ status: 415, code: "ATTENDANCE_PHOTO_TYPE" });
    }
  });
  it("refuses a frame side below 240 or above 4096 pixels (422)", () => {
    for (const [w, h] of [[239, 720], [720, 100], [4097, 720], [720, 5000]] as const) {
      const check = checkMobileAttendancePhoto(syntheticJpeg(w, h).toString("base64"));
      expect(check.ok, `${w}x${h}`).toBe(false);
      if (!check.ok) expect(check.rejection).toMatchObject({ status: 422, code: "ATTENDANCE_PHOTO_DIMENSIONS" });
    }
  });
  it("refuses a photo over 5 MiB (413) and accepts one exactly at the limit", () => {
    const over = checkMobileAttendancePhoto(syntheticJpeg(720, 720, MOBILE_PHOTO_MAX_BYTES + 1).toString("base64"));
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.rejection).toMatchObject({ status: 413, code: "ATTENDANCE_PHOTO_TOO_LARGE" });
    expect(checkMobileAttendancePhoto(syntheticJpeg(720, 720, MOBILE_PHOTO_MAX_BYTES).toString("base64")).ok).toBe(true);
  });
});

vi.mock("../src/modules/auth/service.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/modules/auth/service.js")>();
  class FakeAuthService {
    async getSession(token: string | null) {
      if (!token) return null;
      return {
        principal: { id: "00000000-0000-4000-8000-000000009201", email: "mobile-photo@example.invalid", principalType: "EMPLOYEE" },
        expiresAt: new Date("2099-01-01T00:00:00.000Z"),
      };
    }
    async getAuthorizationContext() {
      return { organizationPermissions: [] };
    }
  }
  return { ...actual, AuthService: FakeAuthService };
});

const { registerAttendanceWorkforceRoutes } = await import("../src/modules/attendance/workforce-routes.js");

describe("ATT-006-UX2 POST /attendance/mobile/clock refuses a bad photo before any SQL", () => {
  let app: ReturnType<typeof Fastify>;
  let query: ReturnType<typeof vi.fn>;
  const config = {
    NODE_ENV: "test", HOST: "127.0.0.1", PORT: 3001, DATABASE_URL: "postgres://mobile-photo-route-test",
    AUTH_ENCRYPTION_KEY: "11".repeat(32), AUTH_SESSION_TTL_HOURS: 8,
    MOBILE_ATTENDANCE_ENABLED: "1", BIOMETRIC_COLLECTION_ENABLED: "0",
    BIOMETRIC_ACTIVE_KEY_ID: "synthetic", BIOMETRIC_ENCRYPTION_KEYS: JSON.stringify({ synthetic: "22".repeat(32) }),
  } as ApiConfig;

  beforeEach(async () => {
    query = vi.fn(async (sql: string) => { throw new Error(`SQL must not run for a refused photo: ${sql.slice(0, 60)}`); });
    const pool = { query, connect: vi.fn(async () => { throw new Error("no connection expected"); }) } as unknown as Pool;
    app = Fastify({ logger: false });
    await registerAttendanceWorkforceRoutes(app, pool, config);
  });
  afterEach(async () => { await app.close(); });

  const send = (photoBase64: string) => app.inject({
    method: "POST",
    url: "/attendance/mobile/clock",
    headers: { cookie: "hcis_session=synthetic", "idempotency-key": "synthetic-photo-key-0001" },
    payload: { action: "check_in", latitude: -6.7, longitude: 108.55, accuracyMeters: 10, photoBase64 },
  });

  it.each([
    ["png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64"), 415, "ATTENDANCE_PHOTO_TYPE"],
    ["tiny", syntheticJpeg(64, 64).toString("base64"), 422, "ATTENDANCE_PHOTO_DIMENSIONS"],
    ["junk", "@@@@", 400, "INVALID_ATTENDANCE_PHOTO"],
  ])("%s photo is refused before SQL", async (_label, photo, status, code) => {
    const response = await send(photo);
    expect(response.statusCode, response.body).toBe(status);
    expect(response.json().code).toBe(code);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(query).not.toHaveBeenCalled();
  });

  it("an oversized photo is refused with 413 and no SQL", async () => {
    const response = await send(syntheticJpeg(720, 720, MOBILE_PHOTO_MAX_BYTES + 10).toString("base64"));
    expect(response.statusCode, response.body).toBe(413);
    expect(response.json().code).toBe("ATTENDANCE_PHOTO_TOO_LARGE");
    expect(query).not.toHaveBeenCalled();
  });

  it("a valid square photo passes the check and reaches the employee lookup", async () => {
    const response = await send(syntheticJpeg(720, 720).toString("base64"));
    expect(query).toHaveBeenCalled();
    // The stub pool fails the first SQL on purpose; the request got past the photo check.
    expect(response.statusCode).not.toBe(415);
    expect(response.statusCode).not.toBe(422);
  });
});
