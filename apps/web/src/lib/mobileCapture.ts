export interface MobileCaptureInput {
  action: "check_in" | "check_out";
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  photoBase64: string;
}
export type MobileClockAttempt = Readonly<MobileCaptureInput & { idempotencyKey: string }>;

// An ambiguous network/server response must never create a fresh logical clock.
// Keep the exact payload in memory only; do not persist location/photos to storage.
export function prepareMobileClockAttempt(
  input: MobileCaptureInput,
  previous: MobileClockAttempt | null,
  createKey: () => string = () => crypto.randomUUID(),
): MobileClockAttempt {
  if (previous) {
    const same = previous.action === input.action && previous.photoBase64 === input.photoBase64
      && previous.latitude === input.latitude && previous.longitude === input.longitude
      && previous.accuracyMeters === input.accuracyMeters;
    if (!same) throw new Error("Selesaikan pengiriman sebelumnya atau mulai pengambilan baru secara eksplisit.");
    return previous;
  }
  return Object.freeze({ ...input, idempotencyKey: createKey() });
}

export function locationErrorMessage(code: number): string {
  if (code === 1) return "Izin lokasi ditolak. Pada pengaturan situs di sebelah alamat HCIS, izinkan Lokasi. Periksa juga layanan lokasi perangkat.";
  if (code === 2) return "Lokasi belum dapat ditemukan. Aktifkan layanan lokasi perangkat, lalu coba Baca GPS lagi.";
  if (code === 3) return "Pembacaan GPS melewati batas waktu. Coba lagi di tempat dengan sinyal lokasi lebih baik.";
  return "Lokasi tidak dapat dibaca. Periksa izin lokasi browser dan perangkat.";
}

export function cameraErrorMessage(cause: unknown): string {
  const name = typeof cause === "object" && cause !== null && "name" in cause ? String(cause.name) : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "Izin kamera ditolak. Izinkan Kamera pada pengaturan situs HCIS dan pengaturan privasi perangkat.";
  if (name === "NotFoundError" || name === "DevicesNotFoundError") return "Perangkat ini tidak memiliki kamera yang tersedia. Gunakan HP atau sambungkan kamera; foto langsung tetap diperlukan.";
  if (name === "NotReadableError" || name === "TrackStartError") return "Kamera sedang digunakan aplikasi lain atau tidak dapat dibuka. Tutup aplikasi kamera lain, lalu coba lagi.";
  return "Kamera belum dapat dibuka. Periksa kamera serta izin browser, lalu coba lagi.";
}

export function mobileRequestError(cause: unknown): string {
  if (cause && typeof cause === "object" && "status" in cause && "code" in cause) {
    const status = Number(cause.status);
    const rawCode = String(cause.code);
    const code = /^[a-zA-Z0-9_.-]{1,100}$/.test(rawCode) ? rawCode : "REQUEST_FAILED";
    if (status === 401) return `Sesi login berakhir. Masuk kembali. [HTTP ${status} / ${code}]`;
    if (status === 403) return `Akun tidak diizinkan untuk tindakan ini. Hubungi pengelola HCIS. [HTTP ${status} / ${code}]`;
    if (status === 413) return `Ukuran foto terlalu besar. Mulai pengambilan baru dan ambil ulang foto. [HTTP ${status} / ${code}]`;
    if (status >= 500) return `Server belum mengonfirmasi hasil permintaan. Jangan langsung membuat presensi kedua; coba ulang pengiriman yang sama atau periksa riwayat. [HTTP ${status} / ${code}]`;
    const message = cause instanceof Error ? cause.message : "Permintaan tidak dapat diproses.";
    return `${message} [HTTP ${status} / ${code}]`;
  }
  return "Sambungan ke server terputus atau respons belum dapat dibaca. Hasil pengiriman belum pasti; gunakan Coba ulang pengiriman yang sama.";
}

/**
 * ATT-006-UX2: one outstanding clock attempt for this browser tab, in memory only.
 *
 * The clock form lives both on /app/attendance/clock and in the Beranda dialog. If a send ends
 * ambiguously and the dialog is closed (or the page left), the next open must offer "Coba ulang
 * pengiriman yang sama" with the same Idempotency-Key instead of minting a second clock. Nothing
 * here touches localStorage/sessionStorage: a reload forgets it, like the page always did.
 */
let outstandingAttempt: MobileClockAttempt | null = null;
const listeners = new Set<() => void>();

export function getOutstandingClockAttempt(): MobileClockAttempt | null {
  return outstandingAttempt;
}

export function setOutstandingClockAttempt(attempt: MobileClockAttempt | null) {
  outstandingAttempt = attempt;
  for (const listener of listeners) listener();
}

export function subscribeOutstandingClockAttempt(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A refusal the server made on purpose: nothing was stored, so resending the same is pointless. */
export function isDefinitiveRefusal(cause: unknown): boolean {
  if (!cause || typeof cause !== "object" || !("status" in cause)) return false;
  return [400, 403, 409, 413, 415, 422].includes(Number(cause.status));
}

export type ClockSubmitOutcome<R> =
  | { kind: "sent"; result: R; attempt: MobileClockAttempt }
  | { kind: "busy" }
  | { kind: "failed"; cause: unknown; retryable: boolean };

/**
 * Sends one clock attempt. A second call while one is in flight answers `busy` without a request
 * (double tap, Enter + click). An ambiguous failure keeps the attempt for an identical retry; a
 * definitive refusal clears it so the employee starts a fresh capture.
 */
export function createClockSubmitter<R>(
  send: (attempt: MobileClockAttempt) => Promise<R>,
  createKey?: () => string,
) {
  let inFlight = false;
  return {
    get inFlight() { return inFlight; },
    async submit(input: MobileCaptureInput | null): Promise<ClockSubmitOutcome<R>> {
      if (inFlight) return { kind: "busy" };
      inFlight = true;
      try {
        const previous = getOutstandingClockAttempt();
        const attempt = input === null
          ? previous
          : prepareMobileClockAttempt(input, previous, createKey);
        if (!attempt) throw new Error("Tidak ada pengiriman yang bisa diulang.");
        setOutstandingClockAttempt(attempt);
        try {
          const result = await send(attempt);
          setOutstandingClockAttempt(null);
          return { kind: "sent", result, attempt };
        } catch (cause) {
          const retryable = !isDefinitiveRefusal(cause);
          if (!retryable) setOutstandingClockAttempt(null);
          return { kind: "failed", cause, retryable };
        }
      } finally {
        inFlight = false;
      }
    },
  };
}
