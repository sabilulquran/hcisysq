import { AlertTriangle, CheckCircle2, Loader2, LogIn, LogOut } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { AppShell } from "@/layouts/AppShell";
import { ClarificationForm } from "@/components/attendance/ClarificationForm";
import { ClockFlow, type ClockAction, type ClockStep } from "@/components/attendance/ClockFlow";
import { DetailDialog, useDialogParam } from "@/components/DetailDialog";
import { CLOCK_ACTION_LABEL, clockActionFor } from "@/lib/clockAction";
import { useWizardStep } from "@/lib/useWizardStep";
import { getMyWorkforceAttendance, type WorkforceSnapshot } from "@/lib/workforceAttendance";
import { getOutstandingClockAttempt, mobileRequestError, subscribeOutstandingClockAttempt } from "@/lib/mobileCapture";

const PAGE_STEPS = ["mulai", "foto", "atur", "kirim", "selesai"] as const;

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
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // ATT-006-UX2: the clock form is the shared ClockFlow; its step lives in `?langkah=` (UX-FLOW-001).
  const { step, goTo } = useWizardStep(PAGE_STEPS);
  const [action, setAction] = useState<ClockAction | null>(null);
  const outstanding = useSyncExternalStore(subscribeOutstandingClockAttempt, getOutstandingClockAttempt, () => null);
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
    };
  }, [load]);

  const user = useMemo(() => ({
    name: snapshot?.employee.fullName ?? "Pegawai",
    initials: initials(snapshot?.employee.fullName ?? "P"), position: "Pegawai", unit: "Yayasan Sabilul Qur'an",
  }), [snapshot?.employee.fullName]);
  // A later step opened without a chosen action (refresh, pasted link) goes back to the start.
  useEffect(() => {
    if (step !== "mulai" && !action && !outstanding) goTo("mulai", { replace: true });
  }, [step, action, outstanding, goTo]);

  const begin = (next: ClockAction) => {
    setError(null);
    setNotice(null);
    setAction(next);
    goTo("foto");
  };
  const flowStep: ClockStep | null = step === "mulai" ? null : step;
  const today = snapshot ? clockActionFor(snapshot) : null;

  return (
    <AppShell user={user} activeItem="Clock In/Out">
      <section>
        <h1 className="text-xl font-bold text-brand-heading sm:text-2xl">Clock In / Out</h1>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">Ambil foto, atur posisinya, lalu kirim. Lokasi hanya dibaca saat Anda menekan Clock in atau Clock out.</p>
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

          {/* ATT-006-UX2: one primary action from today's status; the form itself is the shared
              ClockFlow (also used by the Beranda pop-up), one step per screen. */}
          <section className="mt-4 rounded-2xl border border-border/80 bg-surface-raised p-4">
            {flowStep && (action || outstanding) ? (
              <ClockFlow
                snapshot={snapshot}
                action={action ?? outstanding!.action}
                step={flowStep}
                onStepChange={(next, options) => goTo(next, options)}
                onSent={async (message) => { setNotice(message); await load(); }}
                onFinish={() => { setAction(null); goTo("mulai", { replace: true }); }}
                finishLabel="Selesai"
              />
            ) : today ? (
              <div>
                <p className="text-sm font-bold text-brand-heading">{today.status}</p>
                {today.note ? <p className="mt-1 text-xs leading-5 text-muted-foreground">{today.note}</p> : null}
                {outstanding ? (
                  <button type="button" onClick={() => begin(outstanding.action)} className="mt-3 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-primary px-4 text-sm font-bold text-brand-foreground sm:w-auto">
                    Selesaikan pengiriman yang tertunda
                  </button>
                ) : today.primary ? (
                  <button type="button" onClick={() => begin(today.primary!)} className="mt-3 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-primary px-5 text-sm font-bold text-brand-foreground sm:w-auto">
                    {today.primary === "check_in" ? <LogIn className="h-4 w-4" aria-hidden="true" /> : <LogOut className="h-4 w-4" aria-hidden="true" />}
                    {CLOCK_ACTION_LABEL[today.primary]}
                  </button>
                ) : null}
                {!outstanding && today.secondary ? (
                  <button type="button" onClick={() => begin(today.secondary!)} className="mt-2 block min-h-11 text-sm font-semibold text-brand-primary-deep hover:underline">
                    {today.state === "checked_out" ? "Clock in lagi (sesi berikutnya)" : "Tetap clock in"}
                  </button>
                ) : null}
              </div>
            ) : null}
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
