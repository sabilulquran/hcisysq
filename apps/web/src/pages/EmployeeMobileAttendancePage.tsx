import { AlertTriangle, Camera, CheckCircle2, Loader2, LocateFixed, LogIn, LogOut } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { AppShell } from "@/layouts/AppShell";
import { ClarificationForm } from "@/components/attendance/ClarificationForm";
import { DetailDialog, useDialogParam } from "@/components/DetailDialog";
import { clockMobileAttendance, getMyWorkforceAttendance, type WorkforceSnapshot } from "@/lib/workforceAttendance";
import { cameraErrorMessage, locationErrorMessage, mobileRequestError, prepareMobileClockAttempt, type MobileClockAttempt } from "@/lib/mobileCapture";

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("");
}
function formatTime(value: string | null | undefined) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Jakarta" }).format(new Date(value));
}
function statusLabel(value: string | undefined) {
  const labels: Record<string, string> = {
    scheduled: "Terjadwal", pending: "Berjalan", present: "Hadir", late: "Terlambat",
    incomplete: "Belum lengkap", leave: "Cuti / Izin", absent: "Tidak hadir", off: "Libur / tanpa jadwal aktif",
    configuration_error: "Jadwal perlu diperiksa", field_assignment: "Tugas luar", remote_work: "WFH/WFA",
    business_trip: "Dinas",
  };
  return value ? labels[value] ?? value : "Belum dievaluasi";
}

/**
 * Pesan untuk pegawai, bukan untuk operator: sebabnya cukup disebut sekali, dan
 * langkah pembetulannya ada di tangan pengelola, bukan pembaca layar ini.
 */
function mobileReadinessMessage(reason: WorkforceSnapshot["mobileReadiness"]["captureReason"]) {
  if (reason === "runtime_disabled") return "Presensi HP belum diaktifkan untuk lingkungan ini. Hubungi pengelola HCIS.";
  if (reason === "restricted_media_not_ready") return "Penyimpanan foto presensi belum siap. Hubungi pengelola HCIS.";
  return "Server siap menerima presensi HP.";
}

export function EmployeeMobileAttendancePage() {
  const [snapshot, setSnapshot] = useState<WorkforceSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [location, setLocation] = useState<GeolocationPosition | null>(null);
  const [locating, setLocating] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [openingCamera, setOpeningCamera] = useState(false);
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [busy, setBusy] = useState<"check_in" | "check_out" | null>(null);
  const [retryPending, setRetryPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const attemptRef = useRef<MobileClockAttempt | null>(null);
  const sendingRef = useRef(false);
  const mountedRef = useRef(true);
  // Klarifikasi hari ini tetap bisa diajukan dari sini, tetapi sebagai pop-up atas
  // permintaan — bukan formulir yang selalu terbuka di bawah layar transaksi.
  const [klarifikasiDibuka, bukaKlarifikasi, tutupKlarifikasi] = useDialogParam("klarifikasi");
  /**
   * Kegagalan kirim klarifikasi punya tempatnya sendiri di dalam pop-up. Bila ia dialirkan
   * ke `error` halaman, pesannya dirender di balik pop-up yang menutup seluruh layar HP,
   * sehingga pengguna tidak pernah melihat sebabnya. State terpisah juga menjaga galat GPS
   * dan Clock tetap berada di halaman.
   */
  const [galatKlarifikasi, setGalatKlarifikasi] = useState<string | null>(null);

  // Dibersihkan setiap kali pop-up dibuka atau ditutup, agar galat lama tidak muncul lagi.
  useEffect(() => {
    setGalatKlarifikasi(null);
  }, [klarifikasiDibuka]);

  // Tautan lama /app/attendance/clock#clarification tetap berfungsi: ia membuka pop-up yang sama.
  useEffect(() => {
    const bukaDariHash = () => {
      if (window.location.hash !== "#clarification") return;
      const url = new URL(window.location.href);
      url.hash = "";
      url.searchParams.set("klarifikasi", "hari-ini");
      window.history.replaceState(window.history.state, "", url);
      window.dispatchEvent(new Event("sq:dialog"));
    };
    bukaDariHash();
    window.addEventListener("hashchange", bukaDariHash);
    return () => window.removeEventListener("hashchange", bukaDariHash);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await getMyWorkforceAttendance();
      if (mountedRef.current) { setSnapshot(result); setError(null); }
    } catch (cause) {
      if (mountedRef.current) setError("Data presensi belum dapat dimuat. " + mobileRequestError(cause));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void load();
    return () => {
      mountedRef.current = false;
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, [load]);

  const user = useMemo(() => ({
    name: snapshot?.employee.fullName ?? "Pegawai",
    initials: initials(snapshot?.employee.fullName ?? "P"), position: "Pegawai", unit: "Yayasan Sabilul Qur'an",
  }), [snapshot?.employee.fullName]);
  const captureLocked = busy !== null || retryPending;

  const readLocation = () => {
    if (captureLocked || locating) return;
    setError(null);
    setLocation(null);
    if (!window.isSecureContext) { setError("GPS memerlukan halaman HTTPS. Buka HCIS melalui alamat HTTPS resminya."); return; }
    if (!navigator.geolocation) { setError("Browser ini tidak mendukung pembacaan lokasi. Gunakan browser dengan layanan lokasi aktif."); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => { if (mountedRef.current) { setLocation(position); setLocating(false); } },
      (cause) => { if (mountedRef.current) { setError(locationErrorMessage(cause.code)); setLocating(false); } },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  };

  const startCamera = async () => {
    if (captureLocked || openingCamera) return;
    setError(null);
    setCameraReady(false);
    setPhotoBase64(null);
    if (!window.isSecureContext) { setError("Kamera memerlukan halaman HTTPS. Buka HCIS melalui alamat HTTPS resminya."); return; }
    if (!navigator.mediaDevices?.getUserMedia) { setError("Kamera tidak didukung atau diblokir browser ini. Periksa izin kamera atau gunakan HP."); return; }
    setOpeningCamera(true);
    try {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false,
      });
      if (!mountedRef.current) { stream.getTracks().forEach((track) => track.stop()); return; }
      streamRef.current = stream;
      if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play(); }
      if (mountedRef.current) setCameraReady(true);
    } catch (cause) {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (mountedRef.current) setError(cameraErrorMessage(cause));
    } finally {
      if (mountedRef.current) setOpeningCamera(false);
    }
  };

  const capturePhoto = () => {
    if (captureLocked) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !video.videoWidth || !video.videoHeight) { setError("Gambar kamera belum siap. Tunggu pratinjau kamera sebelum mengambil foto."); return; }
    const scale = Math.min(1, 960 / video.videoWidth);
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) { setError("Browser belum dapat memproses foto kamera."); return; }
    try {
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      setPhotoBase64(canvas.toDataURL("image/jpeg", 0.82).replace(/^data:image\/jpeg;base64,/, ""));
      setNotice("Foto kamera siap. Periksa pratinjau sebelum mengirim presensi.");
      setCameraReady(false);
      streamRef.current?.getTracks().forEach((track) => track.stop());
    } catch (cause) { setError(cameraErrorMessage(cause)); }
  };

  const clock = async (action: "check_in" | "check_out") => {
    if (sendingRef.current) return;
    if (!snapshot?.mobileEnabled) { setError("Presensi HP belum siap atau belum diizinkan server. Hubungi pengelola HCIS."); return; }
    if (!attemptRef.current && (!location || !photoBase64)) { setError("Lengkapi Baca GPS dan Ambil foto sebelum mengirim presensi."); return; }
    if (attemptRef.current && attemptRef.current.action !== action) { setError("Selesaikan pengiriman sebelumnya sebelum memilih aksi lain."); return; }
    sendingRef.current = true;
    setBusy(action);
    setError(null);
    setNotice(null);
    try {
      const input = attemptRef.current ?? {
        action, latitude: location!.coords.latitude, longitude: location!.coords.longitude,
        accuracyMeters: location!.coords.accuracy, photoBase64: photoBase64!,
      };
      const attempt = prepareMobileClockAttempt(input, attemptRef.current);
      attemptRef.current = attempt;
      const result = await clockMobileAttendance(attempt);
      const locationLabels: Record<string, string> = {
        inside: "di dalam area", outside: "di luar area; perlu ditinjau",
        uncertain_accuracy: "akurasi GPS perlu ditinjau", unassigned_location: "lokasi kerja belum ditetapkan di shift maupun unit; perlu ditinjau",
      };
      setNotice(result.duplicate ? "Pengiriman ini sudah tercatat; tidak dibuat presensi kedua."
        : (action === "check_in" ? "Clock in" : "Clock out") + " tersimpan — " + (locationLabels[result.geofenceStatus] ?? "bukti diterima") + ".");
      attemptRef.current = null;
      setRetryPending(false);
      setPhotoBase64(null);
      setLocation(null);
      await load();
    } catch (cause) {
      setRetryPending(attemptRef.current !== null);
      setError(mobileRequestError(cause));
    } finally {
      sendingRef.current = false;
      if (mountedRef.current) setBusy(null);
    }
  };

  const resetCapture = () => {
    if (busy !== null) return;
    if (retryPending && !window.confirm("Hasil pengiriman sebelumnya belum pasti. Periksa Riwayat & Jadwal dahulu agar tidak membuat presensi kedua. Tetap mulai pengambilan baru?")) return;
    attemptRef.current = null;
    setRetryPending(false);
    setPhotoBase64(null);
    setLocation(null);
    setError(null);
    setNotice(null);
  };

  const ready = snapshot?.mobileEnabled && location !== null && photoBase64 !== null;
  return (
    <AppShell user={user} activeItem="Clock In/Out">
      <section>
        <h1 className="text-xl font-bold text-brand-heading sm:text-2xl">Clock In / Out</h1>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">Baca GPS, ambil foto, lalu kirim. Lokasi hanya dibaca saat Anda menekan tombolnya.</p>
      </section>
      {error ? <div role="alert" className="mt-5 flex gap-3 rounded-2xl border border-danger-line bg-danger-soft p-4 text-sm text-danger-ink"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{error}</div> : null}
      {notice ? <div role="status" className="mt-5 flex gap-3 rounded-2xl border border-success-line bg-success-soft p-4 text-sm text-success-ink"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />{notice}</div> : null}
      {!snapshot ? (
        <div className="mt-6 rounded-3xl border bg-surface-raised p-6 text-sm text-muted-foreground">
          {loading ? <span className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Memuat jadwal...</span>
            : <button type="button" className="min-h-11 rounded-xl border px-4 font-bold" onClick={() => void load()}>Muat ulang data presensi</button>}
        </div>
      ) : (
        <>
          {/* Status hari ini sebagai satu baris: tanggal, keadaan, jadwal dan jam aktual.
              Rincian jadwal, lokasi, dan kesiapan server dilipat agar aksi tetap di atas. */}
          <section className="mt-4 rounded-2xl border border-border/80 bg-surface-raised p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h2 className="text-base font-bold text-brand-heading">{statusLabel(snapshot.result?.status ?? snapshot.schedule.state)}</h2>
              <p className="text-xs text-muted-foreground">Hari kerja {snapshot.workDate}</p>
            </div>
            <p className="mt-2 text-sm tabular-nums text-foreground">
              Jadwal {formatTime(snapshot.schedule.scheduledStartAt)}–{formatTime(snapshot.schedule.scheduledEndAt)}
              {snapshot.result ? ` · aktual ${formatTime(snapshot.result.firstCheckInAt)}–${formatTime(snapshot.result.lastCheckOutAt)}` : ""}
              {snapshot.result && snapshot.result.lateMinutes > 0 ? ` · telat ${snapshot.result.lateMinutes} menit` : ""}
              {snapshot.result?.justified ? " · justifikasi disetujui" : ""}
            </p>
            {snapshot.schedule.state !== "scheduled" ? (
              <p className="mt-3 rounded-xl bg-warning-soft p-3 text-xs leading-5 text-warning-ink">
                Tanggal ini belum terbaca sebagai hari kerja Anda. Presensi tetap dapat dikirim, tetapi hasilnya perlu diperiksa HC.
              </p>
            ) : null}
            <details className="group mt-3">
              <summary className="inline-flex min-h-11 cursor-pointer list-none items-center text-xs font-semibold text-brand-primary-deep focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span className="group-open:hidden">Rincian jadwal dan lokasi</span>
                <span className="hidden group-open:inline">Tutup rincian</span>
              </summary>
              <div className="mt-2 space-y-2 border-t border-border pt-3 text-xs leading-5 text-muted-foreground">
                <p>
                  Lokasi pada jadwal: {snapshot.schedule.workLocation?.name ?? "belum terhubung"}
                  {snapshot.schedule.workLocation ? ` · radius ${snapshot.schedule.workLocation.radiusMeters} m` : ""}
                </p>
                {snapshot.schedule.workLocation ? null : (
                  <p>Lokasi kerja belum dipilih pada jadwal Anda, jadi presensi ini akan ditandai untuk ditinjau.</p>
                )}
                <p>
                  Kesiapan server: {mobileReadinessMessage(snapshot.mobileReadiness.captureReason)}
                  {" "}Evaluasi jadwal: {statusLabel(snapshot.mobileReadiness.scheduleState)}
                  {snapshot.mobileReadiness.scheduleReason ? ` · ${snapshot.mobileReadiness.scheduleReason}` : ""}.
                </p>
                <p>Jadwal dan lokasi tidak mematikan tombol di layar ini; keduanya menentukan hasil evaluasi dan pemeriksaan area.</p>
              </div>
            </details>
          </section>

          {/* Satu area aksi. Urutannya ditandai oleh keadaan tiap langkah, bukan nomor di label. */}
          <section className="mt-4 rounded-2xl border border-border/80 bg-surface-raised p-4">
            <p className="text-xs font-semibold tabular-nums text-muted-foreground">
              GPS {location ? `siap · ±${Math.round(location.coords.accuracy)} m` : "belum dibaca"} · Foto {photoBase64 ? "siap" : "belum diambil"}
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <button type="button" disabled={captureLocked || locating || !snapshot.mobileEnabled} onClick={readLocation} className="min-h-12 rounded-xl border border-border px-4 text-sm font-bold disabled:opacity-50">
                {locating ? <Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> : <LocateFixed className="mr-2 inline h-4 w-4" />}{locating ? "Membaca GPS..." : location ? "GPS ±" + Math.round(location.coords.accuracy) + " m · baca ulang" : "Baca GPS"}
              </button>
              <button type="button" disabled={captureLocked || openingCamera || !snapshot.mobileEnabled} onClick={() => void startCamera()} className="min-h-12 rounded-xl border border-border px-4 text-sm font-bold disabled:opacity-50"><Camera className="mr-2 inline h-4 w-4" />{openingCamera ? "Membuka kamera..." : photoBase64 ? "Ambil ulang foto" : "Buka kamera"}</button>
            </div>
            {/* Elemen video tetap terpasang supaya ref-nya sudah ada saat getUserMedia selesai,
                tetapi kotaknya hanya ditampilkan ketika kamera sedang dibuka, aktif, atau sudah ada foto. */}
            <div className={openingCamera || cameraReady || photoBase64 ? "mt-3 overflow-hidden rounded-xl border border-border bg-black" : "hidden"}>
              <video ref={videoRef} playsInline muted className={photoBase64 ? "hidden" : "aspect-video w-full object-cover"} />
              {photoBase64 ? <img src={"data:image/jpeg;base64," + photoBase64} alt="Pratinjau foto yang akan dikirim untuk presensi" className="aspect-video w-full object-contain" /> : null}
            </div>
            <canvas ref={canvasRef} className="hidden" />
            {cameraReady || photoBase64 ? (
              <button type="button" onClick={capturePhoto} disabled={!cameraReady || captureLocked} className="mt-3 min-h-11 w-full rounded-xl border border-border bg-surface px-4 text-sm font-bold disabled:opacity-50">{photoBase64 ? "Foto sudah siap" : "Ambil foto"}</button>
            ) : null}
            {retryPending ? (
              <div className="mt-4 rounded-xl border border-warning-line bg-warning-soft p-3 text-sm">
                <p>Pengiriman belum terkonfirmasi. Data dan nomor pengiriman sebelumnya dipertahankan.</p>
                <button type="button" disabled={busy !== null} onClick={() => { if (attemptRef.current) void clock(attemptRef.current.action); }} className="mt-3 min-h-11 w-full rounded-xl bg-brand-primary px-3 font-bold text-brand-foreground disabled:opacity-50">Coba ulang pengiriman yang sama</button>
                <button type="button" disabled={busy !== null} onClick={resetCapture} className="mt-2 min-h-11 w-full rounded-xl border px-3 text-xs font-semibold">Mulai pengambilan baru</button>
              </div>
            ) : (
              <div className="mt-4 grid grid-cols-2 gap-3">
                <button type="button" onClick={() => void clock("check_in")} disabled={busy !== null || !ready} className="min-h-12 rounded-xl bg-brand-primary px-4 text-sm font-bold text-brand-foreground disabled:opacity-50">{busy === "check_in" ? <Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> : <LogIn className="mr-2 inline h-4 w-4" />}Clock in</button>
                <button type="button" onClick={() => void clock("check_out")} disabled={busy !== null || !ready} className="min-h-12 rounded-xl border border-brand-primary px-4 text-sm font-bold text-brand-primary-deep disabled:opacity-50">{busy === "check_out" ? <Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> : <LogOut className="mr-2 inline h-4 w-4" />}Clock out</button>
              </div>
            )}
            {!ready && !retryPending ? <p className="mt-2 text-xs text-muted-foreground">Tombol kirim aktif setelah GPS terbaca dan foto diambil.</p> : null}
          </section>

          {/* Klarifikasi tidak lagi menjadi formulir tetap di layar transaksi. Alur utamanya ada di
              Pengajuan pada Kehadiran; tautan kedua membuka formulir hari ini sebagai pop-up, karena
              alur Pengajuan hanya menawarkannya untuk hari berstatus terlambat, belum lengkap, atau
              tidak hadir — menghapusnya dari sini akan menghilangkan tindakan hari ini yang selama
              ini sah. */}
          <section className="mt-4 text-sm leading-6">
            <a href="/app/attendance#pengajuan" className="font-semibold text-brand-primary-deep hover:underline">Riwayat dan pengajuan kehadiran</a>
            <span className="text-muted-foreground"> · </span>
            <button type="button" onClick={() => bukaKlarifikasi("hari-ini")} className="font-semibold text-brand-primary-deep hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Ajukan klarifikasi hari ini
            </button>
          </section>

          {klarifikasiDibuka ? (
            <DetailDialog
              title="Klarifikasi kehadiran hari ini"
              description={`Hari kerja ${snapshot.workDate}. Justifikasi mempertahankan jam aktual; koreksi mengusulkan jam baru tanpa mengubah bukti.`}
              onClose={tutupKlarifikasi}
            >
              {galatKlarifikasi ? (
                <div role="alert" className="mb-4 flex gap-3 rounded-xl border border-danger-line bg-danger-soft p-3 text-sm text-danger-ink">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  {galatKlarifikasi}
                </div>
              ) : null}
              {/* Isi formulir tidak direset saat gagal, jadi pengiriman dapat langsung diulang. */}
              <ClarificationForm workDate={snapshot.workDate} onError={setGalatKlarifikasi}
                onSubmitted={async (message) => { setGalatKlarifikasi(null); setError(null); setNotice(message); tutupKlarifikasi(); await load(); }} />
            </DetailDialog>
          ) : null}
        </>
      )}
    </AppShell>
  );
}
