/**
 * ATT-006-UX2 foto presensi persegi: hitungan potong (crop), gambar, dan kompresi di perangkat.
 *
 * Satu fungsi gambar (`drawSquareCrop`) dipakai untuk pratinjau potongan maupun hasil akhir,
 * sehingga yang terlihat di bingkai sama dengan yang diunggah. Hasil akhir dibuat sekali menjadi
 * satu Blob JPEG; pratinjau konfirmasi merender Blob itu (object URL) dan unggahan memakai base64
 * dari byte Blob yang sama (`photoFromBlob`).
 *
 * Orientasi: bingkai diambil dari `<video>` getUserMedia, yang sudah tegak menurut browser. Kanvas
 * tidak menulis EXIF, jadi JPEG hasilnya tampil sama di mana pun. Cermin: kamera depan TIDAK
 * dicerminkan, baik di pratinjau langsung, bingkai potong, maupun hasil (sama seperti alur lama);
 * parameter `mirror` ada agar perilaku itu bisa diuji dan konsisten bila suatu saat diubah.
 */

/** Pusat potongan dalam pecahan 0..1 dari lebar/tinggi sumber, dan zoom ≥ 1 atas sisi pendek. */
export interface SquareCrop {
  centerX: number;
  centerY: number;
  zoom: number;
}

export interface CropRect {
  sx: number;
  sy: number;
  side: number;
}

export const PHOTO_TARGET_SIDE = 720;
export const PHOTO_MAX_ZOOM = 3;
/** Target ukuran berkas di perangkat. Bukan janji: hasil nyata diukur dan ditampilkan. */
export const PHOTO_TARGET_MIN_BYTES = 100 * 1024;
export const PHOTO_TARGET_MAX_BYTES = 200 * 1024;
/** Batas keras klien; server sendiri menolak di atas 5 MiB. */
export const PHOTO_HARD_MAX_BYTES = 1024 * 1024;

export const INITIAL_CROP: SquareCrop = Object.freeze({ centerX: 0.5, centerY: 0.5, zoom: 1 });

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/** Sisi persegi sumber untuk zoom tertentu: zoom 1 = sisi pendek bingkai (persegi tengah). */
export function cropSide(width: number, height: number, zoom: number): number {
  return Math.min(width, height) / clamp(zoom, 1, PHOTO_MAX_ZOOM);
}

/** Persegi sumber yang selalu berada di dalam bingkai, dari pusat dan zoom. */
export function cropRect(width: number, height: number, crop: SquareCrop): CropRect {
  const side = cropSide(width, height, crop.zoom);
  const sx = clamp(crop.centerX * width - side / 2, 0, width - side);
  const sy = clamp(crop.centerY * height - side / 2, 0, height - side);
  return { sx, sy, side };
}

/** Normalises a crop so its square stays inside the frame (the stored centre is the clamped one). */
export function clampCrop(width: number, height: number, crop: SquareCrop): SquareCrop {
  const zoom = clamp(crop.zoom, 1, PHOTO_MAX_ZOOM);
  const rect = cropRect(width, height, { ...crop, zoom });
  return { zoom, centerX: (rect.sx + rect.side / 2) / width, centerY: (rect.sy + rect.side / 2) / height };
}

/**
 * Menggeser potongan dengan gerakan jari/mouse di bingkai tampilan. Menyeret gambar ke kanan
 * memperlihatkan bagian kiri sumber, seperti menggeser foto di bawah bingkai. Pada pratinjau yang
 * dicerminkan arah horizontalnya dibalik agar gambar tetap mengikuti jari.
 */
export function panCrop(
  width: number,
  height: number,
  crop: SquareCrop,
  dxDisplay: number,
  dyDisplay: number,
  displaySize: number,
  mirror = false,
): SquareCrop {
  if (displaySize <= 0) return clampCrop(width, height, crop);
  const perPixel = cropSide(width, height, crop.zoom) / displaySize;
  const dx = (mirror ? dxDisplay : -dxDisplay) * perPixel;
  const dy = -dyDisplay * perPixel;
  return clampCrop(width, height, {
    zoom: crop.zoom,
    centerX: crop.centerX + dx / width,
    centerY: crop.centerY + dy / height,
  });
}

export function zoomCrop(width: number, height: number, crop: SquareCrop, zoom: number): SquareCrop {
  return clampCrop(width, height, { ...crop, zoom });
}

/**
 * Sisi keluaran: 720, atau sisi pendek kamera bila kamera lebih kecil. Zoom tidak mengecilkan
 * keluaran, sehingga semua foto presensi dari kamera yang sama berukuran sama.
 */
export function outputSide(width: number, height: number, _crop: SquareCrop, target = PHOTO_TARGET_SIDE): number {
  return Math.max(1, Math.min(target, Math.floor(Math.min(width, height))));
}

type DrawTarget = Pick<CanvasRenderingContext2D, "save" | "restore" | "translate" | "scale" | "drawImage" | "clearRect"> & {
  imageSmoothingEnabled: boolean;
  imageSmoothingQuality?: ImageSmoothingQuality;
};

/** Menggambar potongan persegi ke kanvas persegi `size`×`size`. Satu-satunya jalur gambar. */
export function drawSquareCrop(
  context: DrawTarget,
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  crop: SquareCrop,
  size: number,
  mirror = false,
) {
  const rect = cropRect(sourceWidth, sourceHeight, crop);
  context.save();
  context.clearRect(0, 0, size, size);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  if (mirror) {
    context.translate(size, 0);
    context.scale(-1, 1);
  }
  context.drawImage(source, rect.sx, rect.sy, rect.side, rect.side, 0, 0, size, size);
  context.restore();
}

export interface EncodeAttempt {
  side: number;
  quality: number;
  bytes: number;
}

export interface CompressionResult {
  blob: Blob;
  side: number;
  quality: number;
  attempts: EncodeAttempt[];
}

/** Kualitas JPEG yang dicoba berurutan; mulai cukup tinggi, turun sampai masuk target. */
export const QUALITY_STEPS = [0.85, 0.78, 0.7, 0.62, 0.55] as const;
/** Bila kualitas terendah masih di atas target, sisi diperkecil (tidak di bawah 480). */
export const FALLBACK_SIDES = [600, 480] as const;

/**
 * Mencari JPEG terbesar yang masih ≤ 200 KB. `encode(side, quality)` digambar ulang oleh
 * pemanggil dengan `drawSquareCrop`, sehingga hasil setiap percobaan berasal dari potongan yang
 * sama. Bila sudah di bawah 100 KB pada kualitas awal, satu percobaan 0.92 dipakai bila tetap
 * ≤ 200 KB. Bila tidak ada yang masuk target, hasil terkecil dipakai selama ≤ 1 MiB.
 */
export async function compressSquarePhoto(
  encode: (side: number, quality: number) => Promise<Blob>,
  firstSide: number,
): Promise<CompressionResult> {
  const attempts: EncodeAttempt[] = [];
  const run = async (side: number, quality: number) => {
    const blob = await encode(side, quality);
    if (blob.type && blob.type !== "image/jpeg") throw new PhotoEncodeError("Browser tidak dapat membuat foto JPEG.");
    attempts.push({ side, quality, bytes: blob.size });
    return { blob, side, quality };
  };

  let smallest: { blob: Blob; side: number; quality: number } | null = null;
  const sides = [firstSide, ...FALLBACK_SIDES.filter((side) => side < firstSide)];
  for (const side of sides) {
    for (const quality of QUALITY_STEPS) {
      const result = await run(side, quality);
      if (!smallest || result.blob.size < smallest.blob.size) smallest = result;
      if (result.blob.size <= PHOTO_TARGET_MAX_BYTES) {
        if (quality === QUALITY_STEPS[0] && side === firstSide && result.blob.size < PHOTO_TARGET_MIN_BYTES) {
          const richer = await run(side, 0.92);
          if (richer.blob.size <= PHOTO_TARGET_MAX_BYTES) return { ...richer, attempts };
        }
        return { ...result, attempts };
      }
    }
  }
  if (smallest && smallest.blob.size <= PHOTO_HARD_MAX_BYTES) return { ...smallest, attempts };
  throw new PhotoEncodeError("Foto terlalu besar setelah dikompresi. Ambil ulang foto di tempat yang lebih terang.");
}

export class PhotoEncodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PhotoEncodeError";
  }
}

/** Foto final: satu Blob, base64 dari byte Blob itu, dan object URL untuk pratinjau. */
export interface PreparedPhoto {
  blob: Blob;
  base64: string;
  url: string;
  side: number;
  quality: number;
  bytes: number;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

export async function photoFromBlob(
  blob: Blob,
  meta: { side: number; quality: number },
  createUrl: (blob: Blob) => string = (value) => URL.createObjectURL(value),
): Promise<PreparedPhoto> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return Object.freeze({
    blob,
    base64: bytesToBase64(bytes),
    url: createUrl(blob),
    side: meta.side,
    quality: meta.quality,
    bytes: blob.size,
  });
}

export function formatPhotoSize(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
