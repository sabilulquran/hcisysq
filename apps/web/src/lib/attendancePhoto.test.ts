import { describe, expect, it, vi } from "vitest";

import {
  bytesToBase64,
  clampCrop,
  compressSquarePhoto,
  cropRect,
  drawSquareCrop,
  INITIAL_CROP,
  outputSide,
  panCrop,
  photoFromBlob,
  PHOTO_TARGET_MAX_BYTES,
  PhotoEncodeError,
  zoomCrop,
} from "@/lib/attendancePhoto";

// ATT-006-UX2: square crop math, the single draw path, compression search and the
// "preview is the uploaded blob" guarantee. Synthetic frames only; no canvas in Node, so the
// draw target and the encoder are recorded fakes.

describe("crop math", () => {
  it("starts on the centred square of a landscape and a portrait frame", () => {
    expect(cropRect(1280, 720, INITIAL_CROP)).toEqual({ sx: 280, sy: 0, side: 720 });
    expect(cropRect(720, 1280, INITIAL_CROP)).toEqual({ sx: 0, sy: 280, side: 720 });
  });

  it("zoom shrinks the source square around the centre and is clamped to 1..3", () => {
    const zoomed = zoomCrop(1280, 720, INITIAL_CROP, 2);
    expect(cropRect(1280, 720, zoomed)).toEqual({ sx: 460, sy: 180, side: 360 });
    expect(zoomCrop(1280, 720, INITIAL_CROP, 0.2).zoom).toBe(1);
    expect(zoomCrop(1280, 720, INITIAL_CROP, 9).zoom).toBe(3);
  });

  it("never lets the square leave the frame", () => {
    const farLeft = clampCrop(1280, 720, { centerX: -4, centerY: 7, zoom: 1 });
    expect(cropRect(1280, 720, farLeft)).toEqual({ sx: 0, sy: 0, side: 720 });
    const farRight = clampCrop(1280, 720, { centerX: 4, centerY: 0.5, zoom: 1 });
    expect(cropRect(1280, 720, farRight)).toEqual({ sx: 560, sy: 0, side: 720 });
  });

  it("dragging the picture right shows more of the left side; mirrored preview flips it", () => {
    // 360 px on screen shows 720 source px: 1 screen px = 2 source px.
    const plain = panCrop(1280, 720, INITIAL_CROP, 50, 0, 360);
    expect(cropRect(1280, 720, plain).sx).toBe(180);
    const mirrored = panCrop(1280, 720, INITIAL_CROP, 50, 0, 360, true);
    expect(cropRect(1280, 720, mirrored).sx).toBe(380);
    const down = panCrop(720, 1280, INITIAL_CROP, 0, 40, 360);
    expect(cropRect(720, 1280, down).sy).toBe(200);
  });

  it("outputs 720 px, or the camera's short side when the camera is smaller; zoom keeps the size", () => {
    expect(outputSide(1280, 720, INITIAL_CROP)).toBe(720);
    expect(outputSide(1920, 1080, INITIAL_CROP)).toBe(720);
    expect(outputSide(640, 480, INITIAL_CROP)).toBe(480);
    expect(outputSide(1280, 720, { ...INITIAL_CROP, zoom: 2 })).toBe(720);
  });
});

function recordingContext() {
  const calls: Array<[string, ...unknown[]]> = [];
  const record = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]); };
  return {
    calls,
    context: {
      save: record("save"), restore: record("restore"), translate: record("translate"),
      scale: record("scale"), drawImage: record("drawImage"), clearRect: record("clearRect"),
      imageSmoothingEnabled: false, imageSmoothingQuality: "low" as ImageSmoothingQuality,
    },
  };
}

describe("drawSquareCrop is the one draw path for the adjust frame and the upload", () => {
  const source = { synthetic: "frame" } as unknown as CanvasImageSource;

  it("draws exactly the crop rectangle onto the full square, unmirrored by default", () => {
    const { calls, context } = recordingContext();
    const crop = panCrop(1280, 720, INITIAL_CROP, 30, 0, 360);
    drawSquareCrop(context, source, 1280, 720, crop, 720);
    const rect = cropRect(1280, 720, crop);
    expect(calls.find(([name]) => name === "drawImage")).toEqual(["drawImage", source, rect.sx, rect.sy, rect.side, rect.side, 0, 0, 720, 720]);
    expect(calls.some(([name]) => name === "scale")).toBe(false);
    expect(context.imageSmoothingQuality).toBe("high");
  });

  it("the 480 px adjust preview and the 720 px upload sample the same source rectangle", () => {
    const crop = zoomCrop(1280, 720, panCrop(1280, 720, INITIAL_CROP, -40, 0, 360), 1.6);
    const preview = recordingContext();
    const upload = recordingContext();
    drawSquareCrop(preview.context, source, 1280, 720, crop, 480);
    drawSquareCrop(upload.context, source, 1280, 720, crop, 720);
    const sourceRect = (calls: Array<[string, ...unknown[]]>) => calls.find(([name]) => name === "drawImage")!.slice(2, 6);
    expect(sourceRect(preview.calls)).toEqual(sourceRect(upload.calls));
  });

  it("mirroring, when asked, flips the output the same way for every size", () => {
    const { calls, context } = recordingContext();
    drawSquareCrop(context, source, 1280, 720, INITIAL_CROP, 720, true);
    expect(calls.filter(([name]) => name === "translate" || name === "scale")).toEqual([["translate", 720, 0], ["scale", -1, 1]]);
  });
});

/** A synthetic encoder: size falls with quality and with the square's area. */
function fakeEncoder(bytesAt: (side: number, quality: number) => number) {
  return vi.fn(async (side: number, quality: number) => new Blob([new Uint8Array(Math.round(bytesAt(side, quality)))], { type: "image/jpeg" }));
}

describe("compressSquarePhoto targets 100–200 KB and reports what it measured", () => {
  it("stops at the first quality that fits under 200 KB", async () => {
    const encode = fakeEncoder((side, q) => (side * side) * q * 0.45); // 720², q .85 => ~198 KB
    const result = await compressSquarePhoto(encode, 720);
    expect(result.side).toBe(720);
    expect(result.blob.size).toBeLessThanOrEqual(PHOTO_TARGET_MAX_BYTES);
    expect(result.blob.size).toBeGreaterThanOrEqual(100 * 1024);
    expect(result.attempts.length).toBe(1);
  });

  it("lowers quality for a busy picture, then side, and records every attempt", async () => {
    const encode = fakeEncoder((side, q) => side * side * q * 0.9); // 720² q .55 => 256 KB, still too big
    const result = await compressSquarePhoto(encode, 720);
    expect(result.side).toBe(600);
    expect(result.blob.size).toBeLessThanOrEqual(PHOTO_TARGET_MAX_BYTES);
    expect(result.attempts.map((attempt) => attempt.side)).toEqual([720, 720, 720, 720, 720, 600, 600, 600, 600]);
  });

  it("raises quality once when the first try is under 100 KB", async () => {
    const encode = fakeEncoder((side, q) => side * side * q * 0.15); // q .85 => ~65 KB, q .92 => ~70 KB
    const result = await compressSquarePhoto(encode, 720);
    expect(result.quality).toBe(0.92);
    expect(result.attempts.map((attempt) => attempt.quality)).toEqual([0.85, 0.92]);
  });

  it("refuses to hand over anything above the 1 MiB client ceiling", async () => {
    const encode = fakeEncoder(() => 2 * 1024 * 1024);
    await expect(compressSquarePhoto(encode, 720)).rejects.toBeInstanceOf(PhotoEncodeError);
  });

  it("refuses a browser that silently produces another format", async () => {
    const encode = vi.fn(async () => new Blob([new Uint8Array(10)], { type: "image/png" }));
    await expect(compressSquarePhoto(encode, 720)).rejects.toThrow("JPEG");
  });
});

describe("the previewed photo is the uploaded photo", () => {
  it("base64 for upload is the exact bytes of the blob whose URL is previewed", async () => {
    const bytes = new Uint8Array(70_000).map((_, index) => (index * 31 + 7) % 256);
    bytes.set([0xff, 0xd8, 0xff], 0);
    const blob = new Blob([bytes], { type: "image/jpeg" });
    const createUrl = vi.fn(() => "blob:synthetic-photo");
    const photo = await photoFromBlob(blob, { side: 720, quality: 0.85 }, createUrl);
    expect(createUrl).toHaveBeenCalledWith(blob);
    expect(photo.blob).toBe(blob);
    expect(photo.url).toBe("blob:synthetic-photo");
    expect(photo.bytes).toBe(blob.size);
    const decoded = Uint8Array.from(atob(photo.base64), (char) => char.charCodeAt(0));
    expect(decoded).toEqual(bytes);
    expect(Object.isFrozen(photo)).toBe(true);
  });

  it("bytesToBase64 handles chunk boundaries", () => {
    const bytes = new Uint8Array(0x8000 * 2 + 5).map((_, index) => index % 251);
    expect(bytesToBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
  });
});
