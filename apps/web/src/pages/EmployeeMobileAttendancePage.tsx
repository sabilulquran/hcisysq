import { AlertTriangle, CheckCircle2, Loader2, LogIn, LogOut } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { AppShell } from "@/layouts/AppShell";
import { ClockFlow, type ClockAction, type ClockStep } from "@/components/attendance/ClockFlow";
import { clarificationHref } from "@/lib/attendanceClarification";
import { CLOCK_ACTION_LABEL, clockActionFor, clockLocationView } from "@/lib/clockAction";
import { helpTopicHref } from "@/lib/help";
import { useWizardStep } from "@/lib/useWizardStep";
import { getMyWorkforceAttendance, type WorkforceSnapshot } from "@/lib/workforceAttendance";
import { getOutstandingClockAttempt, mobileLoadError, subscribeOutstandingClockAttempt } from "@/lib/mobileCapture";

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
  return value ? labels[value] ?? value : "Belum dihitung";
}

/**
 * Pesan untuk pegawai, bukan untuk operator: sebabnya cukup disebut sekali, dan
 * langkah pembetulannya ada di tangan pengelola, bukan pembaca layar ini.
 */
function mobileReadinessMessage(reason: WorkforceSnapshot["mobileReadiness"]["captureReason"]) {
  if (reason === "runtime_disabled") return "Presensi HP belum diaktifkan. Hubungi pengelola HCIS.";
  if (reason === "restricted_media_not_ready") return "Penyimpanan foto presensi belum siap. Hubungi pengelola HCIS.";
  return "Presensi HP siap dipakai.";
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

  /**
   * ATT-006-UX3: klarifikasi tidak lagi punya formulir kedua di sini. Layar ini adalah layar
   * presensi; pintu masuk klarifikasi satu-satunya ada di Kehadiran › Pengajuan. Tautan lama
   * `/app/attendance/clock#clarification` dan `?klarifikasi=` tetap hidup: keduanya dialihkan ke
   * pintu masuk itu dengan tanggal yang sama, jadi penanda halaman dan tautan notifikasi lama
   * tetap sampai pada formulir yang benar.
   */
  useEffect(() => {
    const alihkan = () => {
      const url = new URL(window.location.href);
      const diminta = url.searchParams.get("klarifikasi");
      if (url.hash !== "#clarification" && diminta === null) return;
      // `hari-ini` dibiarkan apa adanya: Kehadiran yang memetakannya ke hari kerja hari ini,
      // karena layar ini belum tentu sudah memuat snapshot saat tautan dibuka.
      window.location.replace(clarificationHref(diminta || "hari-ini"));
    };
    alihkan();
    window.addEventListener("hashchange", alihkan);
    return () => window.removeEventListener("hashchange", alihkan);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await getMyWorkforceAttendance();
      if (mountedRef.current) { setSnapshot(result); setError(null); }
    } catch (cause) {
      if (mountedRef.current) setError("Data presensi belum dapat dimuat. " + mobileLoadError(cause));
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
  const place = snapshot ? clockLocationView(snapshot) : null;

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
          {/* ATT-006-UX3: saat alur presensi berjalan, layar ini hanya berisi alur itu.
              Ringkasan hari ini sebelumnya tetap berdiri di atas setiap langkah — kartu ketiga
              yang mengulang Beranda dan Kehadiran, dan mendorong aksi langkah ke bawah lipatan.
              Tidak ada kemampuan yang hilang: ringkasan penuh ada di Kehadiran, ringkas di Beranda. */}
          {flowStep && (action || outstanding) ? (
            <section className="mt-4 rounded-2xl border border-border/80 bg-surface-raised p-4">
              <ClockFlow
                snapshot={snapshot}
                action={action ?? outstanding!.action}
                step={flowStep}
                onStepChange={goTo}
                onSent={async (message) => { setNotice(message); await load(); }}
                onFinish={() => { setAction(null); goTo("mulai", { replace: true }); }}
                finishLabel="Selesai"
              />
            </section>
          ) : (
            <>
              {/* Satu baris keadaan hari ini, bukan kartu: cukup untuk tahu apakah sudah telat
                  atau sudah clock in, lalu aksinya langsung di bawahnya. Rincian jadwal, lokasi
                  dan kesiapan server tetap ada, dilipat. */}
              <section aria-label="Hari ini" className="mt-4 rounded-2xl border border-border/80 bg-surface-raised p-4">
                <p className="text-sm text-foreground">
                  <span className="font-semibold text-brand-heading">{statusLabel(snapshot.result?.status ?? snapshot.schedule.state)}</span>
                  <span className="sq-nums text-muted-foreground">
                    {" · "}Jadwal {formatTime(snapshot.schedule.scheduledStartAt)}–{formatTime(snapshot.schedule.scheduledEndAt)}
                    {snapshot.result ? ` · aktual ${formatTime(snapshot.result.firstCheckInAt)}–${formatTime(snapshot.result.lastCheckOutAt)}` : ""}
                    {snapshot.result && snapshot.result.lateMinutes > 0 ? ` · telat ${snapshot.result.lateMinutes} menit` : ""}
                    {snapshot.result?.justified ? " · justifikasi disetujui" : ""}
                  </span>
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
                    <p>Hari kerja {snapshot.workDate}</p>
                    <p>Lokasi pemeriksaan: {place?.label}</p>
                    {place?.needsReview ? (
                      <p>Lokasi kerja Anda belum terhubung, baik pada shift maupun pada unit, jadi presensi HP akan ditandai perlu ditinjau HC. Sampaikan kepada HC agar lokasinya dipasang.</p>
                    ) : null}
                    <p>
                      Kesiapan presensi HP: {mobileReadinessMessage(snapshot.mobileReadiness.captureReason)}
                      {" "}Jadwal hari ini: {statusLabel(snapshot.mobileReadiness.scheduleState)}.
                    </p>
                    <p>Tombol presensi tetap dapat dipakai apa pun jadwal dan lokasi Anda. Keduanya diperiksa setelah presensi dikirim.</p>
                  </div>
                </details>
              </section>

              {/* Satu aksi utama dari status hari ini; formulirnya adalah ClockFlow yang sama
                  dengan pop-up Beranda, satu langkah per layar. */}
              {today ? (
                <section className="mt-4 rounded-2xl border border-border/80 bg-surface-raised p-4">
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
                      {today.secondaryLabel}
                    </button>
                  ) : null}
                </section>
              ) : null}

              {/* Riwayat dan klarifikasi menuju Kehadiran; Panduan membuka topik Kehadiran di Pusat Bantuan. */}
              <nav aria-label="Tautan presensi" className="mt-4 flex flex-wrap gap-x-4 text-sm">
                <a href="/app/attendance" className="inline-flex min-h-11 items-center font-semibold text-brand-primary-deep hover:underline">Riwayat kehadiran</a>
                {/* ATT-011 §10.2a: hari libur atau tanpa jadwal tidak dapat diklarifikasi. */}
                {snapshot.schedule.state !== "off" ? (
                  <a href={clarificationHref("hari-ini")} className="inline-flex min-h-11 items-center font-semibold text-brand-primary-deep hover:underline">Ajukan klarifikasi hari ini</a>
                ) : null}
                <a href={helpTopicHref("ATTENDANCE")} className="inline-flex min-h-11 items-center font-semibold text-brand-primary-deep hover:underline">Panduan presensi</a>
              </nav>
            </>
          )}
        </>
      )}
    </AppShell>
  );
}
