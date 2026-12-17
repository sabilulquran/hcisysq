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
    if (!same) throw new Error("Selesaikan pengiriman sebelumnya atau mulai pengambilan foto baru.");
    return previous;
  }
  return Object.freeze({ ...input, idempotencyKey: createKey() });
}

export function locationErrorMessage(code: number): string {
  if (code === 1) return "Izin lokasi ditolak. Pada pengaturan situs di sebelah alamat HCIS, izinkan Lokasi. Periksa juga layanan lokasi perangkat.";
  if (code === 2) return "Lokasi belum dapat ditemukan. Aktifkan layanan lokasi perangkat, lalu tekan Coba baca lokasi lagi.";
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
    if (status === 401) return `Waktu masuk Anda sudah habis. Masuk kembali. (Kode ${status} / ${code})`;
    if (status === 403) return `Akun tidak diizinkan untuk tindakan ini. Hubungi pengelola HCIS. (Kode ${status} / ${code})`;
    if (status === 413) return `Ukuran foto terlalu besar. Mulai pengambilan baru dan ambil ulang foto. (Kode ${status} / ${code})`;
    if (status >= 500) return `HCIS belum memastikan presensi Anda tersimpan. Jangan langsung membuat presensi kedua; coba ulang pengiriman yang sama atau periksa riwayat. (Kode ${status} / ${code})`;
    const message = cause instanceof Error ? cause.message : "Permintaan tidak dapat diproses.";
    return `${message} (Kode ${status} / ${code})`;
  }
  return "Sambungan terputus, jadi belum pasti presensi Anda terkirim. Gunakan Coba ulang pengiriman yang sama.";
}

/** The page only reads: nothing was sent, so these words never mention a submission. */
export function mobileLoadError(cause: unknown): string {
  if (cause && typeof cause === "object" && "status" in cause && "code" in cause) {
    const status = Number(cause.status);
    if (status < 500) return mobileRequestError(cause);
    return `HCIS sedang bermasalah. Muat ulang halaman beberapa saat lagi. (Kode ${status})`;
  }
  return "Periksa sambungan, lalu muat ulang halaman.";
}

/**
 * ATT-006-UX2: the clock attempt of this browser tab, in memory only, shared by every screen.
 *
 * The clock form lives both on /app/attendance/clock and in the Beranda pop-up. One module-level
 * record means: a second send while one is in flight is refused on any screen; an ambiguous result
 * survives closing the pop-up, so the next open offers "Coba ulang pengiriman yang sama" with the
 * same Idempotency-Key; and a screen can follow a send it did not start. Nothing touches
 * localStorage/sessionStorage: a reload forgets it, as the page always did.
 */
type ClockSendState = Readonly<{ attempt: MobileClockAttempt; sending: boolean }> | null;
let sendState: ClockSendState = null;
let settledCount = 0;
const listeners = new Set<() => void>();

function setSendState(next: ClockSendState) {
  if (sendState?.sending && !next?.sending) settledCount += 1;
  sendState = next;
  for (const listener of listeners) listener();
}

/** The attempt whose result is unknown (an ambiguous failure), or null. Not set while sending. */
export function getOutstandingClockAttempt(): MobileClockAttempt | null {
  return sendState && !sendState.sending ? sendState.attempt : null;
}

/** True while a clock request of this tab is in flight, whichever screen sent it. */
export function getClockSending(): boolean {
  return sendState?.sending ?? false;
}

/** Increments each time a send settles (success or failure); screens reload on change. */
export function getClockSettledCount(): number {
  return settledCount;
}

/** Explicit "Mulai pengambilan baru": forget an unconfirmed attempt. Never while sending. */
export function discardOutstandingClockAttempt() {
  if (sendState && !sendState.sending) setSendState(null);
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
 * Sends one clock attempt. A second call while any send of this tab is in flight answers `busy`
 * without a request (double tap, Enter + click, the other screen). An ambiguous failure keeps the
 * attempt for an identical retry; a definitive refusal clears it so the employee starts a fresh
 * capture. `input === null` resends the unconfirmed attempt. Never throws.
 */
export function createClockSubmitter<R>(
  send: (attempt: MobileClockAttempt) => Promise<R>,
  createKey?: () => string,
) {
  return {
    get inFlight() { return getClockSending(); },
    async submit(input: MobileCaptureInput | null): Promise<ClockSubmitOutcome<R>> {
      if (getClockSending()) return { kind: "busy" };
      let attempt: MobileClockAttempt;
      try {
        const previous = getOutstandingClockAttempt();
        if (input === null) {
          if (!previous) throw new Error("Tidak ada pengiriman yang bisa diulang.");
          attempt = previous;
        } else {
          attempt = prepareMobileClockAttempt(input, previous, createKey);
        }
      } catch (cause) {
        return { kind: "failed", cause, retryable: false };
      }
      setSendState(Object.freeze({ attempt, sending: true }));
      // Only the record of this very attempt is ever replaced or cleared here.
      const settle = (next: ClockSendState) => { if (sendState?.attempt === attempt) setSendState(next); };
      try {
        const result = await send(attempt);
        settle(null);
        return { kind: "sent", result, attempt };
      } catch (cause) {
        const retryable = !isDefinitiveRefusal(cause);
        settle(retryable ? Object.freeze({ attempt, sending: false }) : null);
        return { kind: "failed", cause, retryable };
      }
    },
  };
}
