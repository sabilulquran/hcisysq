import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  FileUp,
  Loader2,
  Stethoscope,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { WizardDone } from "@/components/wizard/WizardDone";
import { WizardSteps } from "@/components/wizard/WizardSteps";
import { AppShell } from "@/layouts/AppShell";
import { useWizardStep } from "@/lib/useWizardStep";
import {
  getSpecialLeaveSummary,
  previewSpecialLeave,
  SpecialLeaveApiError,
  submitSpecialLeave,
  type SpecialLeaveEvidenceInput,
  type SpecialLeavePreview,
  type SpecialLeaveSummary,
  type SupportedSpecialLeaveKey,
  uploadSpecialLeaveEvidence,
} from "@/lib/specialLeave";

const STEPS = ["pilih", "isi", "periksa", "selesai"] as const;
const STEP_LABELS = ["Pilih", "Isi data", "Periksa", "Selesai"] as const;

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  }).format(new Date(`${value}T00:00:00+07:00`));
}

function statusLabel(status: string, hcTaskStatus: string | null) {
  if (hcTaskStatus === "needs_correction") return "Perlu dilengkapi";
  if (hcTaskStatus === "pending") return "Menunggu validasi HC";
  if (hcTaskStatus === "validated") return "Administrasi sesuai";
  if (status === "approved") return "Selesai";
  if (status === "rejected") return "Tidak dilanjutkan";
  if (status === "cancelled") return "Dibatalkan";
  return "Sedang diproses";
}

function policyHelper(key: SupportedSpecialLeaveKey) {
  const helpers: Record<SupportedSpecialLeaveKey, string> = {
    sick: "Sedang sakit dan perlu mencatat ketidakhadiran.",
    maternity: "Kehamilan, persalinan, atau masa pemulihan setelah melahirkan.",
    miscarriage: "Mengalami keguguran dan perlu mencatat masa istirahat.",
    menstruation_rest: "Mengalami nyeri haid sehingga tidak dapat bekerja.",
    spouse_childbirth: "Mendampingi istri saat melahirkan.",
    spouse_miscarriage: "Mendampingi istri yang mengalami keguguran.",
    family_bereavement: "Keluarga meninggal dunia dan perlu meninggalkan pekerjaan.",
  };
  return helpers[key];
}

function evidenceHint(requirement: SpecialLeaveSummary["policies"][number]["evidenceRequirement"]) {
  if (requirement === "required") return "Dokumen pendukung wajib dilampirkan sebelum dikirim.";
  if (requirement === "required_deferred_allowed") {
    return "Kalau kondisi mendesak, laporkan dulu. Dokumen dapat dilengkapi setelahnya.";
  }
  if (requirement === "conditional") {
    return "Dokumen tidak selalu wajib. Human Capital dapat meminta kelengkapan sesuai ketentuan.";
  }
  return "Dokumen pendukung tidak diperlukan untuk pencatatan awal.";
}

async function fileToEvidence(file: File): Promise<SpecialLeaveEvidenceInput> {
  if (!["application/pdf", "image/jpeg", "image/png"].includes(file.type)) {
    throw new Error("Gunakan PDF, JPG, atau PNG.");
  }
  if (file.size > 2 * 1024 * 1024) {
    throw new Error("Ukuran file maksimal 2 MB.");
  }
  const contentBase64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("File tidak dapat dibaca."));
    reader.onload = () => {
      const value = String(reader.result ?? "");
      const comma = value.indexOf(",");
      if (comma < 0) reject(new Error("File tidak dapat dibaca."));
      else resolve(value.slice(comma + 1));
    };
    reader.readAsDataURL(file);
  });
  return {
    fileName: file.name,
    contentType: file.type as SpecialLeaveEvidenceInput["contentType"],
    contentBase64,
  };
}

export function EmployeeSpecialLeavePage() {
  const { step, index, goTo } = useWizardStep(STEPS);
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [summary, setSummary] = useState<SpecialLeaveSummary | null>(null);
  const [policyKey, setPolicyKey] = useState<SupportedSpecialLeaveKey | null>(null);
  const [startOn, setStartOn] = useState("");
  const [endOn, setEndOn] = useState("");
  const [reason, setReason] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<SpecialLeavePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [correctionFile, setCorrectionFile] = useState<File | null>(null);
  const [correctionRequestId, setCorrectionRequestId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      setSummary(await getSpecialLeaveSummary());
    } catch (cause) {
      setError(
        cause instanceof SpecialLeaveApiError
          ? cause.message
          : "Data cuti dan izin tidak dapat dimuat.",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const showError = (message: string) => {
    setError(message);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const selectedPolicy = policyKey
    ? summary?.policies.find((policy) => policy.key === policyKey) ?? null
    : null;

  const user = useMemo(() => {
    const employee = summary?.employee;
    return {
      name: employee?.fullName ?? "Pegawai",
      initials: initials(employee?.fullName ?? "P"),
      position: employee?.positionName ?? "Pegawai",
      unit: employee?.unitName ?? "Yayasan Sabilul Qur'an",
    };
  }, [summary]);

  const choosePolicy = (key: SupportedSpecialLeaveKey) => {
    setPolicyKey(key);
    setStartOn("");
    setEndOn("");
    setReason("");
    setFile(null);
    setPreview(null);
    setError(null);
    setSuccess(null);
    goTo("isi");
  };

  const handlePreview = async () => {
    setError(null);
    setSuccess(null);
    setPreview(null);
    if (!policyKey) {
      showError("Pilih kondisi yang sesuai terlebih dahulu.");
      return;
    }
    if (!startOn || !endOn) {
      showError("Pilih tanggal mulai dan selesai.");
      return;
    }
    setBusy(true);
    try {
      setPreview(
        await previewSpecialLeave({
          policyKey,
          startOn,
          endOn,
          hasEvidence: file !== null,
        }),
      );
      goTo("periksa");
    } catch (cause) {
      showError(
        cause instanceof SpecialLeaveApiError
          ? cause.message
          : "Data belum dapat diperiksa. Coba cek kembali tanggal dan dokumen.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async () => {
    if (!preview || !policyKey) return;
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const evidence = file ? await fileToEvidence(file) : null;
      const result = await submitSpecialLeave({
        policyKey,
        startOn,
        endOn,
        reason: reason || null,
        idempotencyKey: crypto.randomUUID(),
        evidence,
      });
      setSubmitted(
        result.hcHandling === "validate"
          ? "Laporan berhasil dikirim. Atasan sudah diberi tahu dan Human Capital akan memeriksa administrasinya."
          : "Laporan berhasil dicatat dan pihak terkait sudah diberi tahu.",
      );
      setPolicyKey(null);
      setStartOn("");
      setEndOn("");
      setReason("");
      setFile(null);
      setPreview(null);
      goTo("selesai", { replace: true });
      await load();
    } catch (cause) {
      showError(
        cause instanceof SpecialLeaveApiError || cause instanceof Error
          ? cause.message
          : "Laporan tidak dapat dikirim.",
      );
    } finally {
      setBusy(false);
    }
  };

  // Langkah lanjutan tidak boleh dibuka tanpa data langkah sebelumnya (mis. setelah refresh).
  useEffect(() => {
    if (step === "isi" && !policyKey) goTo("pilih", { replace: true });
    if (step === "periksa" && !preview) goTo(policyKey ? "isi" : "pilih", { replace: true });
    if (step === "selesai" && !submitted) goTo("pilih", { replace: true });
  }, [step, policyKey, preview, submitted, goTo]);

  const handleCorrectionUpload = async () => {
    if (!correctionRequestId || !correctionFile) return;
    setBusy(true);
    setError(null);
    try {
      await uploadSpecialLeaveEvidence(
        correctionRequestId,
        await fileToEvidence(correctionFile),
      );
      setSuccess("Dokumen tambahan berhasil dikirim. Human Capital akan memeriksanya kembali.");
      setCorrectionFile(null);
      setCorrectionRequestId(null);
      await load();
    } catch (cause) {
      setError(
        cause instanceof SpecialLeaveApiError || cause instanceof Error
          ? cause.message
          : "Dokumen tidak dapat diunggah.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell
      user={user}
      activeItem="Cuti & Izin"
    >
      <section className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="sq-eyebrow text-muted-foreground">Cuti & izin</p>
          <h1 className="mt-1 text-2xl font-bold tracking-[-0.02em] text-brand-heading">Laporkan kondisi khusus</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
            Pilih kondisi yang paling sesuai. Anda hanya akan melihat pertanyaan dan dokumen yang memang diperlukan.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href="/app/leave" className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-surface-raised px-4 text-sm font-semibold">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Semua Cuti & Izin
          </a>
        </div>
      </section>

      <WizardSteps steps={STEP_LABELS} current={index} />

      {error ? <div className="mt-5 rounded-2xl border border-danger-line bg-danger-soft p-4 text-sm text-danger-ink">{error}</div> : null}
      {success && step === "pilih" ? <div className="mt-5 rounded-2xl border border-success-line bg-success-soft p-4 text-sm text-success-ink">{success}</div> : null}

      {step === "pilih" ? (
      <section className="mt-5 rounded-3xl border border-border/70 bg-surface-raised p-5 shadow-[var(--shadow-soft)] sm:p-6">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-primary-pale text-brand-primary-deep">
            <Stethoscope className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-base font-bold text-brand-heading">Apa yang terjadi?</h2>
            <p className="text-xs text-muted-foreground">Pilih satu kondisi. Tidak ada pilihan yang terisi otomatis.</p>
          </div>
        </div>

        {loading ? (
          <div className="mt-5 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Memuat pilihan...
          </div>
        ) : (
          <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {(summary?.policies ?? []).map((policy) => (
              <button
                type="button"
                key={policy.key}
                onClick={() => choosePolicy(policy.key)}
                /* Tujuh pilihan dengan tinggi paksa 112px membuat panel ini 960px di layar
                   375px dan mendorong pilihan pertama ke y456. Tinggi kini mengikuti isinya,
                   dan gerak angkat saat hover dilepas. */
                className={`group flex items-start justify-between gap-3 rounded-2xl border p-3 text-left transition-colors ${
                  policy.key === policyKey
                    ? "border-brand-primary bg-brand-primary-pale/55 shadow-sm"
                    : "border-border/70 bg-surface-raised hover:border-brand-primary/35"
                }`}
              >
                <div>
                  <p className="text-sm font-bold text-brand-heading">{policy.name}</p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">{policyHelper(policy.key)}</p>
                </div>
                <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </button>
            ))}
          </div>
        )}
      </section>
      ) : null}

      {step === "isi" && selectedPolicy ? (
        <section className="mt-5 rounded-3xl border border-border/70 bg-surface-raised p-5 shadow-[var(--shadow-soft)] sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="text-xs font-semibold text-muted-foreground">Pilihan Anda</p>
              <h2 className="mt-1 text-lg font-bold text-brand-heading">{selectedPolicy.name}</h2>
              <p className="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground">{evidenceHint(selectedPolicy.evidenceRequirement)}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setPreview(null);
                goTo("pilih");
              }}
              className="text-left text-xs font-bold text-brand-primary-deep sm:text-right"
            >
              Ganti jenis
            </button>
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-semibold">
              Mulai
              <input
                type="date"
                value={startOn}
                onChange={(event) => {
                  setStartOn(event.target.value);
                  setPreview(null);
                }}
                className="mt-2 h-11 w-full rounded-xl border border-border px-3 font-normal outline-none focus:border-brand-primary"
              />
            </label>
            <label className="text-sm font-semibold">
              Selesai
              <input
                type="date"
                value={endOn}
                onChange={(event) => {
                  setEndOn(event.target.value);
                  setPreview(null);
                }}
                className="mt-2 h-11 w-full rounded-xl border border-border px-3 font-normal outline-none focus:border-brand-primary"
              />
            </label>
          </div>

          <label className="mt-4 block text-sm font-semibold">
            Ceritakan singkat <span className="font-normal text-muted-foreground">(opsional)</span>
            <textarea
              rows={3}
              maxLength={1000}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Contoh: sakit sejak malam tadi, surat dokter akan saya unggah setelah pemeriksaan."
              className="mt-2 w-full rounded-xl border border-border px-3 py-2.5 font-normal outline-none focus:border-brand-primary"
            />
          </label>

          <label className="mt-4 block text-sm font-semibold">
            Dokumen pendukung
            <span className="ml-1 font-normal text-muted-foreground">PDF/JPG/PNG, maks. 2 MB</span>
            {selectedPolicy.evidenceRequirement === "required_deferred_allowed" ? (
              <span className="mt-1 block text-xs font-normal text-brand-primary-deep">Boleh dilengkapi nanti bila kondisi mendesak.</span>
            ) : null}
            <input
              type="file"
              accept="application/pdf,image/jpeg,image/png"
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                setPreview(null);
              }}
              className="mt-2 block w-full text-sm font-normal"
            />
          </label>

          <div className="mt-6 flex justify-end">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handlePreview()}
            className="inline-flex h-11 w-full items-center justify-center gap-2 sm:w-auto rounded-xl bg-brand-primary px-5 text-sm font-bold text-brand-foreground shadow-[var(--shadow-button)] disabled:opacity-50"
          >
            {busy && !preview ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ChevronRight className="h-4 w-4" aria-hidden="true" />}
            Lanjutkan
          </button>
          </div>
        </section>
      ) : null}

      {step === "periksa" && preview && selectedPolicy ? (
            <section className="mt-5 rounded-3xl border border-border/70 bg-surface-raised p-5 shadow-[var(--shadow-soft)] sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-bold text-brand-heading">Periksa sebelum dikirim</p>
                  <p className="mt-1 text-xs text-muted-foreground">{preview.workingDays} hari kerja · {selectedPolicy.name}</p>
                </div>
                <CheckCircle2 className="h-5 w-5 shrink-0 text-brand-primary-deep" aria-hidden="true" />
              </div>

              <div className="mt-3 rounded-xl bg-surface-raised/80 p-3">
                <p className="text-xs font-semibold text-muted-foreground">Setelah dikirim</p>
                <div className="mt-2 space-y-1.5 text-xs leading-5 text-brand-heading">
                  {preview.flow.map((step) => <p key={step}>• {step}</p>)}
                </div>
              </div>

              {preview.warnings.length ? (
                <div className="mt-3 space-y-2">
                  {preview.warnings.map((warning) => (
                    <div key={warning.code} className="flex gap-2 rounded-xl bg-warning-soft p-3 text-xs text-warning-ink">
                      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {warning.message}
                    </div>
                  ))}
                </div>
              ) : null}

              <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => goTo("isi")}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-border bg-surface-raised px-4 text-sm font-semibold disabled:opacity-50"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Ubah data
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSubmit()}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-brand-primary px-5 text-sm font-bold text-brand-foreground shadow-[var(--shadow-button)] disabled:opacity-60"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <FileUp className="h-4 w-4" aria-hidden="true" />}
                  Kirim laporan
                </button>
              </div>
            </section>
      ) : null}

      {step === "selesai" && submitted ? (
        <WizardDone title="Laporan terkirim" message={submitted}>
          <button
            type="button"
            onClick={() => {
              setSubmitted(null);
              goTo("pilih", { replace: true });
            }}
            className="inline-flex h-11 items-center justify-center rounded-xl bg-brand-primary px-5 text-sm font-bold text-brand-foreground"
          >
            Lihat riwayat laporan
          </button>
          <a href="/app/leave" className="inline-flex h-11 items-center justify-center rounded-xl border border-border px-5 text-sm font-semibold">
            Semua Cuti & Izin
          </a>
        </WizardDone>
      ) : null}

      {step === "pilih" ? (
      <section className="mt-5 overflow-hidden rounded-3xl border border-border/70 bg-surface-raised shadow-[var(--shadow-soft)]">
        <div className="border-b border-border/70 px-5 py-4">
          <h2 className="text-base font-bold text-brand-heading">Riwayat kondisi khusus</h2>
        </div>
        <div className="divide-y divide-border/70">
          {(summary?.requests ?? []).length === 0 ? (
            <p className="px-5 py-8 text-sm text-muted-foreground">Belum ada laporan.</p>
          ) : (
            summary?.requests.map((item) => (
              <div key={item.id} className="px-5 py-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <p className="text-sm font-semibold text-brand-heading">{item.policyName}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {formatDate(item.startOn)} – {formatDate(item.endOn)} · {item.workingDays} hari kerja
                    </p>
                    <p className="mt-1 text-2xs text-muted-foreground">
                      {item.evidenceCount > 0 ? `${item.evidenceCount} dokumen terlampir` : "Belum ada dokumen"}
                    </p>
                  </div>
                  <span className="w-fit rounded-full bg-surface px-3 py-1 text-xs font-semibold">{statusLabel(item.status, item.hcTaskStatus)}</span>
                </div>

                {item.hcTaskStatus === "needs_correction" ? (
                  <div className="mt-3 rounded-2xl border border-warning-line bg-warning-soft p-3">
                    <p className="text-xs font-bold text-warning-ink">Ada yang perlu dilengkapi</p>
                    <p className="mt-1 text-xs leading-5 text-warning-ink">{item.hcTaskNote ?? "Human Capital meminta dokumen pendukung tambahan."}</p>
                    <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                      <input
                        type="file"
                        accept="application/pdf,image/jpeg,image/png"
                        onChange={(event) => {
                          setCorrectionRequestId(item.id);
                          setCorrectionFile(event.target.files?.[0] ?? null);
                        }}
                        className="text-xs"
                      />
                      <button
                        type="button"
                        disabled={busy || correctionRequestId !== item.id || !correctionFile}
                        onClick={() => void handleCorrectionUpload()}
                        className="h-9 rounded-xl bg-warning-ink px-3 text-xs font-bold text-surface-raised disabled:opacity-40"
                      >
                        Kirim dokumen
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      </section>
      ) : null}
    </AppShell>
  );
}
