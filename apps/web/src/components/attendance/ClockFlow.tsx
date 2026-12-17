import { AlertTriangle, Camera, CheckCircle2, Loader2, LocateFixed, LogIn, LogOut, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";

import { WizardSteps } from "@/components/wizard/WizardSteps";
import {
  compressSquarePhoto,
  drawSquareCrop,
  formatPhotoSize,
  INITIAL_CROP,
  outputSide,
  panCrop,
  photoFromBlob,
  PHOTO_MAX_ZOOM,
  PhotoEncodeError,
  zoomCrop,
  type PreparedPhoto,
  type SquareCrop,
} from "@/lib/attendancePhoto";
import { CLOCK_ACTION_LABEL, sentMessage } from "@/lib/clockAction";
import {
  cameraErrorMessage,
  createClockSubmitter,
  discardOutstandingClockAttempt,
  getClockSending,
  getOutstandingClockAttempt,
  locationErrorMessage,
  mobileRequestError,
  subscribeOutstandingClockAttempt,
  type MobileClockAttempt,
} from "@/lib/mobileCapture";
import { clockMobileAttendance, type WorkforceSnapshot } from "@/lib/workforceAttendance";

/**
 * ATT-006-UX2 — satu alur presensi HP untuk /app/attendance/clock dan pop-up di Beranda.
 *
 * Langkah (UX-FLOW-001, satu langkah per layar): `foto` (kamera langsung dalam bingkai persegi)
 * → `atur` (geser/perbesar potongan, atau ambil ulang) → `kirim` (pratinjau Blob final yang sama
 * persis dengan yang diunggah, lokasi, tombol kirim) → `selesai`. Di halaman penuh langkah
 * disimpan di `?langkah=` oleh pemanggil; di dalam pop-up cukup di state.
 *
 * Kamera hanya lewat getUserMedia; tidak ada pemilih berkas/galeri (ATT-006 capture contract).
 */
export type ClockStep = "foto" | "atur" | "kirim" | "selesai";
const STEP_LABELS = ["Ambil foto", "Atur foto", "Kirim"] as const;

export type ClockAction = "check_in" | "check_out";
type ClockResult = Awaited<ReturnType<typeof clockMobileAttendance>>;

interface CapturedFrame {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

/** Pratinjau final: merender Blob yang diunggah (object URL), bukan gambar lain. */
export function FinalPhotoPreview({ photo }: { photo: Pick<PreparedPhoto, "url" | "side" | "bytes"> }) {
  return (
    <figure className="mx-auto w-full max-w-[360px]">
      <img
        src={photo.url}
        alt="Foto yang akan dikirim untuk presensi"
        width={photo.side}
        height={photo.side}
        data-uji="foto-final"
        className="aspect-square w-full rounded-2xl border border-border bg-black object-cover"
      />
      <figcaption className="mt-2 text-center text-xs tabular-nums text-muted-foreground">
        {photo.side}×{photo.side} px · {formatPhotoSize(photo.bytes)}
      </figcaption>
    </figure>
  );
}

function ErrorBox({ message }: { message: string }) {
  return (
    <div role="alert" className="mt-4 flex gap-3 rounded-xl border border-danger-line bg-danger-soft p-3 text-sm text-danger-ink">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

const primaryClass = "inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-primary px-4 text-sm font-bold text-brand-foreground disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const secondaryClass = "inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-border px-4 text-sm font-semibold text-brand-heading disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function ClockFlow({
  snapshot,
  action,
  step: controlledStep,
  onStepChange,
  onSent,
  onFinish,
  finishLabel,
  autoStartCamera = true,
}: {
  snapshot: WorkforceSnapshot;
  action: ClockAction;
  /** Controlled step (page: from `?langkah=`). Omit inside a dialog to keep the step in state. */
  step?: ClockStep;
  onStepChange?: (step: ClockStep, options?: { replace?: boolean }) => void;
  /** Called once the server confirmed the clock; the caller reloads its snapshot. */
  onSent?: (message: string, result: ClockResult) => void | Promise<void>;
  /** The done screen's button (close the dialog, back to the page). */
  onFinish: () => void;
  finishLabel: string;
  autoStartCamera?: boolean;
}) {
  const [innerStep, setInnerStep] = useState<ClockStep>("foto");
  const step = controlledStep ?? innerStep;
  const goTo = useCallback((next: ClockStep, options?: { replace?: boolean }) => {
    if (onStepChange) onStepChange(next, options);
    else setInnerStep(next);
  }, [onStepChange]);

  const [frame, setFrame] = useState<CapturedFrame | null>(null);
  const [crop, setCrop] = useState<SquareCrop>(INITIAL_CROP);
  const [photo, setPhoto] = useState<PreparedPhoto | null>(null);
  const [location, setLocation] = useState<GeolocationPosition | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [cameraState, setCameraState] = useState<"idle" | "opening" | "live">("idle");
  const [error, setError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);

  const outstanding = useSyncExternalStore(subscribeOutstandingClockAttempt, getOutstandingClockAttempt, () => null);
  // A send of this tab in flight, possibly started by the other screen (Beranda vs. halaman Clock).
  const sendingAnywhere = useSyncExternalStore(subscribeOutstandingClockAttempt, getClockSending, () => false);
  const [retrying, setRetrying] = useState(false);
  const lastRetryRef = useRef<MobileClockAttempt | null>(null);
  const doneShownRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cropCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const mountedRef = useRef(true);
  const submitter = useMemo(() => createClockSubmitter(clockMobileAttendance), []);

  // Every camera start gets a generation; a start that was overtaken (step left, StrictMode
  // re-run, a second tap) stops its own stream and never touches the current one.
  const cameraGenerationRef = useRef(0);
  const stopCamera = useCallback(() => {
    cameraGenerationRef.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraState("idle");
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  // Object URLs of a replaced or abandoned photo are released.
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);

  // UX-FLOW-001 rule 7: a later step without its data goes back to the first step.
  useEffect(() => {
    // A confirmed send owns the flow: wait for the done step (the page's router may commit the
    // step one render after the cleared evidence), and leave the flow on Back from it
    // (UX-FLOW-001 rule 6). Never send the employee back to a capture step from here.
    if (doneMessage) {
      if (step === "selesai") doneShownRef.current = true;
      else if (doneShownRef.current) onFinish();
      return;
    }
    if (sendingAnywhere || outstanding) return;
    if (step === "atur" && !frame) goTo("foto", { replace: true });
    else if (step === "kirim" && !photo) goTo("foto", { replace: true });
    else if (step === "selesai" && !doneMessage) goTo("foto", { replace: true });
  }, [step, frame, photo, outstanding, sendingAnywhere, doneMessage, goTo, onFinish]);

  // Each step change moves focus to the new step's heading (keyboard and screen reader users).
  // Not on first mount: a dialog records the focused element as its opener in its own effect,
  // which runs after this one, and must get the real opener (the Clock in button) to return to.
  const shownStepRef = useRef<ClockStep | null>(null);
  useEffect(() => {
    if (shownStepRef.current !== null && shownStepRef.current !== step) headingRef.current?.focus();
    shownStepRef.current = step;
  }, [step]);

  const readLocation = useCallback(() => {
    setLocationError(null);
    setLocation(null);
    if (!window.isSecureContext) { setLocationError("GPS memerlukan halaman HTTPS. Buka HCIS melalui alamat HTTPS resminya."); return; }
    if (!navigator.geolocation) { setLocationError("Browser ini tidak mendukung pembacaan lokasi."); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => { if (mountedRef.current) { setLocation(position); setLocating(false); } },
      (cause) => { if (mountedRef.current) { setLocationError(locationErrorMessage(cause.code)); setLocating(false); } },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }, []);

  // Location is read once when this clock action starts (the employee pressed Clock in/out),
  // never in the background; "Baca ulang lokasi" reads it again.
  useEffect(() => {
    if (!outstanding) readLocation();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per started action
  }, []);

  const startCamera = useCallback(async () => {
    setError(null);
    if (!window.isSecureContext) { setError("Kamera memerlukan halaman HTTPS. Buka HCIS melalui alamat HTTPS resminya."); return; }
    if (!navigator.mediaDevices?.getUserMedia) { setError("Kamera tidak didukung atau diblokir browser ini. Periksa izin kamera atau gunakan HP."); return; }
    const generation = ++cameraGenerationRef.current;
    const current = () => mountedRef.current && generation === cameraGenerationRef.current;
    setCameraState("opening");
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false,
      });
      if (!current()) { stream.getTracks().forEach((track) => track.stop()); return; }
      streamRef.current = stream;
      if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play(); }
      if (current()) setCameraState("live");
    } catch (cause) {
      if (!current()) { stream?.getTracks().forEach((track) => track.stop()); return; }
      stream?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setCameraState("idle");
      setError(cameraErrorMessage(cause));
    }
  }, []);

  // The camera runs only on the photo step; leaving it always releases the device.
  useEffect(() => {
    if (step === "foto" && !outstanding && !sendingAnywhere && autoStartCamera) void startCamera();
    return () => { if (step === "foto") stopCamera(); };
  }, [step, outstanding, sendingAnywhere, autoStartCamera, startCamera, stopCamera]);

  const capture = () => {
    const video = videoRef.current;
    if (!video || cameraState !== "live" || !video.videoWidth || !video.videoHeight) {
      setError("Gambar kamera belum siap. Tunggu pratinjau kamera muncul.");
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) { setError("Browser belum dapat memproses foto kamera."); return; }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    setFrame({ canvas, width: canvas.width, height: canvas.height });
    setCrop(INITIAL_CROP);
    setPhoto(null);
    setError(null);
    stopCamera();
    goTo("atur");
  };

  // The adjust frame is drawn by the same function that draws the uploaded photo.
  useEffect(() => {
    const canvas = cropCanvasRef.current;
    if (step !== "atur" || !frame || !canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    drawSquareCrop(context, frame.canvas, frame.width, frame.height, crop, canvas.width);
  }, [step, frame, crop]);

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = { x: event.clientX, y: event.clientY };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current || !frame) return;
    const dx = event.clientX - dragRef.current.x;
    const dy = event.clientY - dragRef.current.y;
    dragRef.current = { x: event.clientX, y: event.clientY };
    const displaySize = event.currentTarget.getBoundingClientRect().width;
    setCrop((current) => panCrop(frame.width, frame.height, current, dx, dy, displaySize));
  };
  const onPointerUp = () => { dragRef.current = null; };
  const onCropKey = (event: ReactKeyboardEvent<HTMLCanvasElement>) => {
    if (!frame) return;
    const moves: Record<string, [number, number]> = { ArrowLeft: [12, 0], ArrowRight: [-12, 0], ArrowUp: [0, 12], ArrowDown: [0, -12] };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    const displaySize = event.currentTarget.getBoundingClientRect().width || 300;
    setCrop((current) => panCrop(frame.width, frame.height, current, move[0], move[1], displaySize));
  };

  const confirmPhoto = async () => {
    if (!frame || preparing) return;
    setPreparing(true);
    setError(null);
    try {
      const canvas = document.createElement("canvas");
      const encode = (side: number, quality: number) => new Promise<Blob>((resolve, reject) => {
        canvas.width = side;
        canvas.height = side;
        const context = canvas.getContext("2d");
        if (!context) { reject(new PhotoEncodeError("Browser belum dapat memproses foto kamera.")); return; }
        drawSquareCrop(context, frame.canvas, frame.width, frame.height, crop, side);
        canvas.toBlob((blob) => blob ? resolve(blob) : reject(new PhotoEncodeError("Browser gagal membuat foto JPEG.")), "image/jpeg", quality);
      });
      const compressed = await compressSquarePhoto(encode, outputSide(frame.width, frame.height, crop));
      const prepared = await photoFromBlob(compressed.blob, { side: compressed.side, quality: compressed.quality });
      if (!mountedRef.current) { URL.revokeObjectURL(prepared.url); return; }
      setPhoto(prepared);
      goTo("kirim");
    } catch (cause) {
      setError(cause instanceof PhotoEncodeError ? cause.message : "Foto belum dapat disiapkan. Ambil ulang foto.");
    } finally {
      if (mountedRef.current) setPreparing(false);
    }
  };

  const retake = () => {
    setPhoto(null);
    setFrame(null);
    setError(null);
    goTo("foto", { replace: true });
  };

  const send = async (retrySame: boolean) => {
    if (busy || submitter.inFlight) return;
    if (!retrySame && (!photo || !location)) return;
    setBusy(true);
    setRetrying(retrySame);
    if (retrySame) lastRetryRef.current = outstanding;
    setError(null);
    const input = retrySame ? null : {
      action,
      latitude: location!.coords.latitude,
      longitude: location!.coords.longitude,
      accuracyMeters: location!.coords.accuracy,
      photoBase64: photo!.base64,
    };
    const outcome = await submitter.submit(input);
    // Unmounted mid-send: the shared store already recorded the outcome, and the screen that is
    // still open reloads on the settle count, so nothing is lost here.
    if (!mountedRef.current) return;
    setBusy(false);
    setRetrying(false);
    if (outcome.kind === "busy") return;
    if (outcome.kind === "failed") {
      // A local refusal (nothing was sent) has its own message; server/network outcomes keep the
      // HTTP code and the "belum pasti" guidance.
      const local = !outcome.retryable && outcome.cause instanceof Error && !("status" in outcome.cause);
      setError(local ? (outcome.cause as Error).message : mobileRequestError(outcome.cause));
      return;
    }
    const message = sentMessage(outcome.attempt.action, outcome.result);
    // The sent evidence is done with: Back cannot resend it with a new key.
    setPhoto(null);
    setFrame(null);
    setLocation(null);
    setDoneMessage(message);
    goTo("selesai", { replace: true });
    await onSent?.(message, outcome.result);
  };

  const startOver = () => {
    if (busy) return;
    if (!window.confirm("Hasil pengiriman sebelumnya belum pasti. Periksa riwayat kehadiran dahulu agar tidak membuat presensi kedua. Tetap mulai pengambilan baru?")) return;
    discardOutstandingClockAttempt();
    retake();
    readLocation();
  };

  const label = CLOCK_ACTION_LABEL[action];
  const ActionIcon = action === "check_in" ? LogIn : LogOut;
  const stepIndex = step === "foto" ? 0 : step === "atur" ? 1 : 2;

  // An attempt whose result is unknown takes over the flow until it is resolved (also while its
  // retry is in flight, so the screen does not jump).
  const unconfirmed = outstanding ?? (retrying ? lastRetryRef.current : null);
  if (unconfirmed && step !== "selesai") {
    return <RetryOutstanding attempt={unconfirmed} busy={busy} error={error} onRetry={() => void send(true)} onStartOver={startOver} headingRef={headingRef} />;
  }

  // A send started on the other screen is still running: wait for it, offer nothing to send.
  if (sendingAnywhere && !busy && step !== "selesai") {
    return (
      <section className="py-6 text-center" aria-live="polite">
        <Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground" aria-hidden="true" />
        <h3 ref={headingRef} tabIndex={-1} className="mt-3 text-base font-bold text-brand-heading outline-none">Presensi sedang dikirim</h3>
        <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">Tunggu sebentar. Jangan mengirim presensi lagi.</p>
      </section>
    );
  }

  if (step === "selesai" && doneMessage) {
    return (
      <section className="py-4 text-center" aria-live="polite">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-success-soft text-success-ink">
          <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
        </span>
        <h3 ref={headingRef} tabIndex={-1} className="mt-4 text-lg font-bold text-brand-heading outline-none">Presensi terkirim</h3>
        <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted-foreground">{doneMessage}</p>
        <div className="mx-auto mt-6 grid max-w-sm gap-2">
          <button type="button" onClick={onFinish} className={primaryClass}>{finishLabel}</button>
          <a href="/app/attendance" className={secondaryClass}>Lihat riwayat kehadiran</a>
        </div>
      </section>
    );
  }

  return (
    <div>
      <WizardSteps steps={STEP_LABELS} current={stepIndex} />
      {error ? <ErrorBox message={error} /> : null}

      {step === "foto" ? (
        <section className="mt-4">
          <h3 ref={headingRef} tabIndex={-1} className="text-base font-bold text-brand-heading outline-none">Ambil foto untuk {label.toLowerCase()}</h3>
          <p className="mt-1 text-sm text-muted-foreground">Posisikan wajah di dalam bingkai. Bingkai ini persis area foto yang dikirim.</p>
          <div className="relative mx-auto mt-3 aspect-square w-full max-w-[360px] overflow-hidden rounded-2xl border border-border bg-black">
            {/* Not mirrored: the live frame, the adjust frame and the uploaded photo all show the camera image as is. */}
            <video ref={videoRef} playsInline muted aria-label="Pratinjau kamera" className="h-full w-full object-cover" />
            {cameraState !== "live" ? (
              <div className="absolute inset-0 flex items-center justify-center text-sm text-white/85">
                {cameraState === "opening" ? <span className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Membuka kamera...</span> : <Camera className="h-8 w-8" aria-hidden="true" />}
              </div>
            ) : null}
          </div>
          <div className="mx-auto mt-4 grid max-w-[360px] gap-2">
            {cameraState === "live" ? (
              <button type="button" onClick={capture} className={primaryClass}><Camera className="h-4 w-4" aria-hidden="true" />Ambil foto</button>
            ) : (
              <button type="button" onClick={() => void startCamera()} disabled={cameraState === "opening"} className={primaryClass}>
                <Camera className="h-4 w-4" aria-hidden="true" />{cameraState === "opening" ? "Membuka kamera..." : "Buka kamera"}
              </button>
            )}
          </div>
        </section>
      ) : null}

      {step === "atur" && frame ? (
        <section className="mt-4">
          <h3 ref={headingRef} tabIndex={-1} className="text-base font-bold text-brand-heading outline-none">Atur posisi foto</h3>
          <p className="mt-1 text-sm text-muted-foreground">Geser foto di dalam bingkai, atau perbesar. Yang terlihat di bingkai adalah yang dikirim.</p>
          <canvas
            ref={cropCanvasRef}
            width={480}
            height={480}
            tabIndex={0}
            role="img"
            aria-label="Potongan foto persegi. Seret atau gunakan tombol panah untuk menggeser."
            data-uji="potongan"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onKeyDown={onCropKey}
            className="mx-auto mt-3 block aspect-square w-full max-w-[360px] cursor-grab touch-none rounded-2xl border border-border bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
          />
          <label className="mx-auto mt-3 block max-w-[360px] text-xs font-semibold text-muted-foreground">
            Perbesar
            <input
              type="range"
              min={1}
              max={PHOTO_MAX_ZOOM}
              step={0.05}
              value={crop.zoom}
              onChange={(event) => setCrop((current) => zoomCrop(frame.width, frame.height, current, Number(event.target.value)))}
              className="mt-1 block w-full accent-[var(--brand-primary)]"
            />
          </label>
          <div className="mx-auto mt-4 grid max-w-[360px] gap-2">
            <button type="button" onClick={() => void confirmPhoto()} disabled={preparing} className={primaryClass}>
              {preparing ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}{preparing ? "Menyiapkan foto..." : "Gunakan foto ini"}
            </button>
            <button type="button" onClick={retake} disabled={preparing} className={secondaryClass}><RotateCcw className="h-4 w-4" aria-hidden="true" />Ambil ulang</button>
          </div>
        </section>
      ) : null}

      {step === "kirim" && photo ? (
        <section className="mt-4">
          <h3 ref={headingRef} tabIndex={-1} className="text-base font-bold text-brand-heading outline-none">Periksa lalu kirim</h3>
          <div className="mt-3"><FinalPhotoPreview photo={photo} /></div>
          <div className="mx-auto mt-3 max-w-[360px] rounded-xl bg-surface p-3 text-sm">
            {locating ? (
              <span className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Membaca lokasi...</span>
            ) : location ? (
              <span className="flex items-center gap-2 tabular-nums text-brand-heading"><LocateFixed className="h-4 w-4" aria-hidden="true" />Lokasi terbaca · ±{Math.round(location.coords.accuracy)} m</span>
            ) : (
              <span className="text-danger-ink">{locationError ?? "Lokasi belum terbaca."}</span>
            )}
            {!locating ? (
              <button type="button" onClick={readLocation} disabled={busy} className="mt-1 min-h-11 text-xs font-semibold text-brand-primary-deep hover:underline disabled:opacity-50">
                {location ? "Baca ulang lokasi" : "Coba baca lokasi lagi"}
              </button>
            ) : null}
            {snapshot.schedule.state !== "scheduled" ? (
              <p className="mt-1 text-xs leading-5 text-warning-ink">Hari ini belum terbaca sebagai hari kerja Anda; hasilnya akan diperiksa HC.</p>
            ) : null}
          </div>
          <div className="mx-auto mt-4 grid max-w-[360px] gap-2">
            <button type="button" onClick={() => void send(false)} disabled={busy || !location} className={primaryClass}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ActionIcon className="h-4 w-4" aria-hidden="true" />}
              {busy ? "Mengirim..." : `Kirim ${label.toLowerCase()}`}
            </button>
            <button type="button" onClick={() => goTo("atur")} disabled={busy} className={secondaryClass}>Atur ulang foto</button>
          </div>
        </section>
      ) : null}
    </div>
  );
}

function RetryOutstanding({
  attempt, busy, error, onRetry, onStartOver, headingRef,
}: {
  attempt: MobileClockAttempt;
  busy: boolean;
  error: string | null;
  onRetry: () => void;
  onStartOver: () => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  return (
    <section>
      <h3 ref={headingRef} tabIndex={-1} className="text-base font-bold text-brand-heading outline-none">Pengiriman belum terkonfirmasi</h3>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        {CLOCK_ACTION_LABEL[attempt.action]} sebelumnya belum mendapat jawaban dari HCIS. Kirim ulang data yang sama; presensi tidak akan tercatat dua kali.
      </p>
      {error ? <ErrorBox message={error} /> : null}
      <img
        src={`data:image/jpeg;base64,${attempt.photoBase64}`}
        alt="Foto pada pengiriman yang belum terkonfirmasi"
        className="mx-auto mt-3 aspect-square w-full max-w-[240px] rounded-2xl border border-border object-cover"
      />
      <div className="mx-auto mt-4 grid max-w-[360px] gap-2">
        <button type="button" onClick={onRetry} disabled={busy} className={primaryClass}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}{busy ? "Mengirim..." : "Coba ulang pengiriman yang sama"}
        </button>
        <button type="button" onClick={onStartOver} disabled={busy} className={secondaryClass}>Mulai pengambilan baru</button>
      </div>
    </section>
  );
}
