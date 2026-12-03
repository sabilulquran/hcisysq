/**
 * ATT-006 foto presensi HP: pemeriksaan server atas foto sebelum apa pun disentuh di database.
 *
 * Klien web mengirim JPEG persegi hasil kamera (720×720, ±100–200 KB sejak ATT-006-UX2), tetapi
 * server tidak memercayai klien: tipe, ukuran berkas, dan dimensi diperiksa di sini. Batasnya
 * sengaja longgar agar klien lama (bingkai 16:9 960×540) tetap diterima:
 *
 * - hanya JPEG (SOI `FF D8 FF`), karena endpoint foto menyajikan `image/jpeg`;
 * - 1 byte .. 5 MiB setelah base64 didekode (batas lama `restricted-media-crypto.ts`);
 * - lebar dan tinggi dari penanda SOF masing-masing 240..4096 px (DRAFT, ATT-006-UX2 §Foto).
 *
 * Base64 diperiksa ketat: `Buffer.from(x, "base64")` diam-diam membuang karakter asing, sehingga
 * teks sembarang dahulu bisa lolos sampai ke enkripsi dan berakhir sebagai HTTP 500.
 */

export const MOBILE_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const MOBILE_PHOTO_MIN_SIDE = 240;
export const MOBILE_PHOTO_MAX_SIDE = 4096;

export type MobilePhotoRejection =
  | { status: 400; code: "INVALID_ATTENDANCE_PHOTO"; message: string }
  | { status: 413; code: "ATTENDANCE_PHOTO_TOO_LARGE"; message: string }
  | { status: 415; code: "ATTENDANCE_PHOTO_TYPE"; message: string }
  | { status: 422; code: "ATTENDANCE_PHOTO_DIMENSIONS"; message: string };

export type MobilePhotoCheck =
  | { ok: true; photo: Buffer; width: number; height: number }
  | { ok: false; rejection: MobilePhotoRejection };

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** Start-of-frame markers that carry the image size (baseline, extended, progressive, lossless...). */
const SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** Width and height from the first SOF segment, or null when the JPEG carries none or is malformed. */
export function jpegDimensions(data: Buffer): { width: number; height: number } | null {
  try {
    return readJpegDimensions(data);
  } catch {
    // Any out-of-range read on a crafted file means "no usable frame header", never a 500.
    return null;
  }
}

function readJpegDimensions(data: Buffer): { width: number; height: number } | null {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 <= data.length) {
    if (data[offset] !== 0xff) return null;
    let marker = data[offset + 1]!;
    // Fill bytes (FF FF ...) may precede a marker.
    while (marker === 0xff && offset + 2 < data.length) {
      offset += 1;
      marker = data[offset + 1]!;
    }
    // The fill bytes moved the cursor: re-check that a marker and its length still fit.
    if (offset + 4 > data.length) return null;
    // Markers without a length: TEM and RST0-7. SOS/EOI before a SOF means no size is declared.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = data.readUInt16BE(offset + 2);
    if (length < 2 || offset + 2 + length > data.length) return null;
    if (SOF_MARKERS.has(marker)) {
      if (length < 7) return null;
      const height = data.readUInt16BE(offset + 5);
      const width = data.readUInt16BE(offset + 7);
      return { width, height };
    }
    offset += 2 + length;
  }
  return null;
}

export function checkMobileAttendancePhoto(photoBase64: string): MobilePhotoCheck {
  const text = photoBase64.trim();
  if (text.length === 0 || text.length % 4 !== 0 || !BASE64.test(text)) {
    return { ok: false, rejection: { status: 400, code: "INVALID_ATTENDANCE_PHOTO", message: "Foto kehadiran tidak valid." } };
  }
  // Size from the encoded length first, so an oversized body is refused before it is decoded.
  const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  const decodedLength = (text.length / 4) * 3 - padding;
  if (decodedLength > MOBILE_PHOTO_MAX_BYTES) {
    return { ok: false, rejection: { status: 413, code: "ATTENDANCE_PHOTO_TOO_LARGE", message: "Ukuran foto kehadiran melebihi 5 MB." } };
  }
  const photo = Buffer.from(text, "base64");
  if (photo.length < 1) {
    return { ok: false, rejection: { status: 400, code: "INVALID_ATTENDANCE_PHOTO", message: "Foto kehadiran tidak valid." } };
  }
  if (photo.length < 3 || photo[0] !== 0xff || photo[1] !== 0xd8 || photo[2] !== 0xff) {
    return { ok: false, rejection: { status: 415, code: "ATTENDANCE_PHOTO_TYPE", message: "Foto kehadiran harus berformat JPEG dari kamera." } };
  }
  const size = jpegDimensions(photo);
  if (!size) {
    return { ok: false, rejection: { status: 415, code: "ATTENDANCE_PHOTO_TYPE", message: "Foto kehadiran harus berformat JPEG dari kamera." } };
  }
  const within = (value: number) => value >= MOBILE_PHOTO_MIN_SIDE && value <= MOBILE_PHOTO_MAX_SIDE;
  if (!within(size.width) || !within(size.height)) {
    return {
      ok: false,
      rejection: {
        status: 422,
        code: "ATTENDANCE_PHOTO_DIMENSIONS",
        message: `Dimensi foto kehadiran harus ${MOBILE_PHOTO_MIN_SIDE}–${MOBILE_PHOTO_MAX_SIDE} piksel per sisi.`,
      },
    };
  }
  return { ok: true, photo, width: size.width, height: size.height };
}
