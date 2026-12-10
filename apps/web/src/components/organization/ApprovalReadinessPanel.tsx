// ORG-004 D-R8: kesiapan persetujuan per alur, dengan tiga sumbu yang tidak dijumlahkan satu sama
// lain — calon dari bagan terbit, kelayakan calon (akun/izin), dan mode sumber approval. Hanya
// membaca: tidak ada yang diubah di bagan, akun, atau saklar rollout dari layar ini.

import { AlertTriangle, Info, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { PaginationBar } from "@/components/PaginationBar";
import {
  APPROVAL_READINESS_CATEGORY_ORDER,
  APPROVAL_WORKFLOW_KEYS,
  getApprovalReadiness,
  type ApprovalCandidate,
  type ApprovalReadinessCategory,
  type ApprovalReadinessPage,
  type ApprovalReadinessRow,
  type ApprovalRungReadiness,
  type ApprovalWorkflowKey,
  type RolloutMode,
} from "@/lib/organizationReadModel";
import { cn } from "@/lib/utils";

const inputClass =
  "h-11 w-full rounded-xl border border-border bg-surface-raised px-3 text-sm outline-none focus:border-brand-primary focus:ring-2 focus:ring-brand-primary/10";

export const WORKFLOW_LABELS: Record<ApprovalWorkflowKey, string> = {
  "leave.annual": "Cuti Tahunan",
  "leave.employee_marriage": "Cuti Menikah",
  "leave.child_marriage": "Cuti Pernikahan Anak",
  "leave.child_circumcision": "Cuti Khitan Anak",
  "leave.hajj": "Cuti Haji",
  "leave.unpaid": "Cuti Tanpa Gaji",
  LOAN: "Kasbon",
  OVERTIME: "Lembur",
  PERF: "Penilaian Kinerja",
  REIMBURSEMENT: "Reimbursement",
  TRAINING: "Evaluasi Pelatihan",
  TRIP: "Perjalanan Dinas",
  WORK_ARRANGEMENT: "Pengaturan Kerja",
};

export const CATEGORY_LABELS: Record<ApprovalReadinessCategory, string> = {
  NO_PLACEMENT: "Belum punya unit atau penempatan di bagan",
  CHAIN_NOT_MAPPED: "Aturan atau rantai belum terpetakan / bertentangan",
  SEAT_EMPTY: "Kursi atau ikatan atasan di bagan kosong",
  CANDIDATE_ACCOUNT_NOT_ACTIVE: "Atasan di bagan ada, akun HCIS-nya belum aktif",
  CANDIDATE_CAPABILITY_MISSING: "Atasan di bagan ada, izinnya belum cukup",
  READY: "Siap menurut bagan",
};

const CATEGORY_FIX: Record<ApprovalReadinessCategory, string> = {
  NO_PLACEMENT: "Tempatkan pegawainya di bagan.",
  CHAIN_NOT_MAPPED: "Petakan kursi persetujuan atau perbaiki ikatan yang ganda/berputar.",
  SEAT_EMPTY: "Isi kursinya, tunjuk Plt, atau lengkapi ikatan pemimpin/penyetuju unit.",
  CANDIDATE_ACCOUNT_NOT_ACTIVE: "Bagan tidak perlu diubah; akun atasannya yang perlu diaktifkan.",
  CANDIDATE_CAPABILITY_MISSING: "Bagan tidak perlu diubah; berikan izinnya lewat peran akun.",
  READY: "Tidak ada yang perlu dibereskan di bagan.",
};

export const MODE_LABELS: Record<RolloutMode, string> = {
  LEGACY: "Data atasan lama (LEGACY)",
  SHADOW: "Uji banding (SHADOW) — tetap memakai data lama",
  STRUCTURE: "Bagan organisasi (STRUCTURE)",
};

const LEGACY_BLOCKER_LABELS: Record<string, string> = {
  DIRECT_MANAGER_MISSING: "kolom atasan langsung lama kosong",
  UNIT_APPROVER_MISSING: "penyetuju unit lama kosong",
  UNIT_APPROVER_SELF: "penyetuju unit lama adalah pemohon sendiri",
  APPROVER_NOT_ACTIVE: "penyetuju menurut data lama bukan lagi pegawai aktif yang dikelola HCIS",
  APPROVER_ACCOUNT_NOT_READY: "akun penyetuju menurut data lama belum aktif",
};

const SEAT_LABELS: Record<string, string> = {
  SEAT_KEPALA_KEUANGAN: "Kursi Kepala Keuangan",
  SEAT_DIREKTUR: "Kursi Direktur",
  SEAT_KETUA_YAYASAN: "Kursi Ketua Yayasan",
  SEAT_BENDAHARA_YAYASAN: "Kursi Bendahara Yayasan",
  SEAT_PEMBINA: "Kursi Pembina",
};

export function rungLabel(rung: string): string {
  if (rung === "DIRECT_MANAGER") return "Atasan langsung";
  if (rung === "UNIT_APPROVER") return "Penyetuju unit";
  if (rung === "ACADEMIC_SUPERVISOR") return "Atasan akademik";
  if (rung === "GOVERNANCE_APPROVER") return "Penyetuju tata kelola";
  return SEAT_LABELS[rung] ?? rung;
}

export function accountStatusLabel(status: string | null): string {
  if (status === "active") return "akun aktif";
  if (status === "invited") return "akun diundang, belum aktif";
  if (status === "disabled" || status === "inactive") return "akun nonaktif";
  if (status === null) return "belum punya akun HCIS";
  return `akun ${status}`;
}

function formatDate(value: string | null): string | null {
  if (!value) return null;
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

function candidateLine(candidate: ApprovalCandidate): string {
  const seat = [candidate.positionTitle, candidate.unitName].filter(Boolean).join(" · ");
  const kind = candidate.incumbentKind === "ACTING" ? "Plt" : candidate.incumbentKind === "OVERRIDE" ? "pengecualian" : null;
  const from = formatDate(candidate.effectiveFrom);
  const to = formatDate(candidate.effectiveTo);
  const period = from ? (to ? `berlaku ${from}–${to}` : `sejak ${from}`) : null;
  return [candidate.name, seat || null, kind, period].filter(Boolean).join(" · ");
}

function RungCell({ rung }: { rung: ApprovalRungReadiness }) {
  const tone = rung.category === "READY"
    ? "text-success-ink"
    : rung.category === "CANDIDATE_ACCOUNT_NOT_ACTIVE" || rung.category === "CANDIDATE_CAPABILITY_MISSING"
      ? "text-info-ink"
      : "text-warning-ink";
  return (
    <li className="leading-5">
      <span className="font-semibold text-brand-heading">{rungLabel(rung.rung)}</span>
      {rung.conditional ? <span className="text-muted-foreground"> (hanya di atas ambang nominal)</span> : null}
      {": "}
      {rung.droppedAsSelf ? (
        <span className="text-muted-foreground">dipegang pemohon sendiri; langkah ini dilewati sesuai aturan.</span>
      ) : rung.candidate ? (
        <span>{candidateLine(rung.candidate)}</span>
      ) : (
        <span className="text-muted-foreground">bagan tidak menunjuk siapa pun</span>
      )}
      <span className={cn("block text-2xs", tone)}>
        {CATEGORY_LABELS[rung.category]}
        {rung.candidate && rung.category !== "READY" ? ` — ${accountStatusLabel(rung.candidate.accountStatus)}` : ""}
        {rung.code && rung.category !== "CANDIDATE_ACCOUNT_NOT_ACTIVE" ? ` (${rung.code})` : ""}
      </span>
      {rung.skippedSeats.length > 0 ? (
        <span className="block text-2xs text-warning-ink">
          Melewati kursi berpejabat: {rung.skippedSeats.map((seat) => seat.positionTitle).join(", ")}
        </span>
      ) : null}
    </li>
  );
}

function SourceCell({ row }: { row: ApprovalReadinessRow }) {
  return (
    <div className="text-2xs leading-5">
      <span className="block font-semibold text-brand-heading">{MODE_LABELS[row.mode]}</span>
      {row.authoritativeSource === "LEGACY" ? (
        <>
          <span className="block text-muted-foreground">
            Data lama: atasan {row.legacy.directManager.use === "UNUSED" ? "tidak dipakai" : row.legacy.directManager.name ?? "kosong"}
            {" · "}penyetuju unit {row.legacy.unitApprover.use === "UNUSED" ? "tidak dipakai" : row.legacy.unitApprover.name ?? "kosong"}
          </span>
          <span className={cn("block", row.legacy.blocker || row.legacy.assignedByHc ? "text-warning-ink" : "text-success-ink")}>
            {row.legacy.blocker
              ? `Pengajuan hari ini ditolak: ${LEGACY_BLOCKER_LABELS[row.legacy.blocker] ?? row.legacy.blocker}`
              : row.legacy.assignedByHc
                ? "Tidak ditolak: atasan lama kosong, jadi item disimpan tanpa penilai dan HC menugaskannya"
                : "Data lama cukup untuk alur ini"}
          </span>
        </>
      ) : (
        <span className={cn("block", row.readyUnderCurrentSource ? "text-success-ink" : "text-warning-ink")}>
          {row.readyUnderCurrentSource ? "Rantai dari bagan siap" : "Pengajuan hari ini ditolak sampai langkah di samping beres"}
        </span>
      )}
    </div>
  );
}

function Count({ value, label, tone = "neutral" }: { value: number; label: string; tone?: "neutral" | "warning" | "info" | "success" }) {
  return (
    <div
      className={cn(
        "rounded-xl border px-3 py-3",
        tone === "warning" ? "border-warning-line bg-warning-soft text-warning-ink"
          : tone === "info" ? "border-info-line bg-info-soft text-info-ink"
            : tone === "success" ? "border-success-line bg-success-soft text-success-ink"
              : "border-border/70 bg-surface",
      )}
    >
      <p className="text-xl font-bold">{value}</p>
      <p className="mt-0.5 text-2xs leading-4">{label}</p>
    </div>
  );
}

function categoryTone(category: ApprovalReadinessCategory): "warning" | "info" | "success" {
  if (category === "READY") return "success";
  if (category === "CANDIDATE_ACCOUNT_NOT_ACTIVE" || category === "CANDIDATE_CAPABILITY_MISSING") return "info";
  return "warning";
}

export function ApprovalReadinessPanel({ asOf }: { asOf: string }) {
  const [workflowKey, setWorkflowKey] = useState<ApprovalWorkflowKey>("leave.annual");
  const [category, setCategory] = useState<ApprovalReadinessCategory | "NOT_READY" | "">("NOT_READY");
  const [mode, setMode] = useState<RolloutMode | "">("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ApprovalReadinessPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    void getApprovalReadiness({ workflowKey, asOf, category, mode, q: query, page, pageSize: 25 })
      .then(setData)
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Kesiapan persetujuan tidak dapat dihitung."))
      .finally(() => setLoading(false));
  }, [workflowKey, asOf, category, mode, query, page]);

  useEffect(() => { load(); }, [load]);

  return (
    <section className="rounded-2xl border border-border/70 bg-surface-raised p-5 shadow-[var(--shadow-soft)]">
      <h2 className="text-base font-bold text-brand-heading">Kesiapan persetujuan per alur</h2>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        Dibaca dari bagan terbit dengan aturan yang sama seperti persetujuan. Tiga hal dipisah: siapa yang ditunjuk bagan,
        apakah orang itu sudah bisa menyetujui, dan sumber yang dipakai alur ini sekarang. Layar ini tidak mengubah apa pun.
      </p>

      <div className="mt-4 grid gap-2 sm:grid-cols-3">
        <select
          value={workflowKey}
          onChange={(event) => { setWorkflowKey(event.target.value as ApprovalWorkflowKey); setPage(1); }}
          aria-label="Alur persetujuan"
          className={inputClass}
        >
          {APPROVAL_WORKFLOW_KEYS.map((key) => <option key={key} value={key}>{WORKFLOW_LABELS[key]}</option>)}
        </select>
        <select
          value={category}
          onChange={(event) => { setCategory(event.target.value as ApprovalReadinessCategory | "NOT_READY" | ""); setPage(1); }}
          aria-label="Saring kategori"
          className={inputClass}
        >
          <option value="">Semua pegawai</option>
          <option value="NOT_READY">Belum siap menurut bagan</option>
          {APPROVAL_READINESS_CATEGORY_ORDER.map((key) => <option key={key} value={key}>{CATEGORY_LABELS[key]}</option>)}
        </select>
        <select
          value={mode}
          onChange={(event) => { setMode(event.target.value as RolloutMode | ""); setPage(1); }}
          aria-label="Saring sumber approval"
          className={inputClass}
        >
          <option value="">Semua sumber approval</option>
          {(["LEGACY", "SHADOW", "STRUCTURE"] as const).map((key) => <option key={key} value={key}>{MODE_LABELS[key]}</option>)}
        </select>
      </div>
      <input
        type="search"
        value={query}
        onChange={(event) => { setQuery(event.target.value); setPage(1); }}
        placeholder="Cari nama atau NIP..."
        aria-label="Cari pegawai pada kesiapan persetujuan"
        className={`${inputClass} mt-2`}
      />

      {error ? (
        <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-danger-line bg-danger-soft p-4 text-sm text-danger-ink">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={load} className="h-9 rounded-xl border border-danger-line px-3 text-xs font-bold">Coba lagi</button>
        </div>
      ) : null}
      {!error && loading && !data ? (
        <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> Menghitung kesiapan persetujuan...
        </p>
      ) : null}

      {data ? <ApprovalReadinessResult data={data} onPageChange={setPage} /> : null}
    </section>
  );
}

/** Presentational part of the panel, split out so it renders without fetching. */
export function ApprovalReadinessResult({ data, onPageChange }: { data: ApprovalReadinessPage; onPageChange: (page: number) => void }) {
  const summary = data.summary;
  const primaryTotal = APPROVAL_READINESS_CATEGORY_ORDER.reduce((sum, key) => sum + summary.byPrimaryCategory[key], 0);
  return (
        <div className="mt-5 space-y-5">
          <div>
            <h3 className="text-sm font-bold text-brand-heading">Menurut bagan terbit</h3>
            <p className="text-2xs leading-4 text-muted-foreground">
              Setiap pegawai dihitung sekali, menurut masalah yang paling dasar. Jumlahnya {primaryTotal} = {summary.activeEmployees} pegawai aktif.
            </p>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {APPROVAL_READINESS_CATEGORY_ORDER.map((key) => (
                <Count key={key} value={summary.byPrimaryCategory[key]} label={CATEGORY_LABELS[key]} tone={categoryTone(key)} />
              ))}
            </div>
            {summary.candidatesAwaitingAccount > 0 ? (
              <p className="mt-2 flex items-start gap-2 text-xs leading-5 text-info-ink">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {summary.candidatesAwaitingAccount} orang yang ditunjuk bagan sebagai atasan/penyetuju masih menunggu akun HCIS aktif.
                Ini bukan bagan yang kosong.
              </p>
            ) : null}
            {summary.withSkippedSeats > 0 ? (
              <p className="mt-1 flex items-start gap-2 text-xs leading-5 text-warning-ink">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {summary.withSkippedSeats} pegawai rantainya melewati kursi yang berpejabat (pejabat bukan pegawai aktif atau akun organ belum layak).
              </p>
            ) : null}
          </div>

          <div>
            <h3 className="text-sm font-bold text-brand-heading">Langkah yang terdampak</h3>
            <p className="text-2xs leading-4 text-muted-foreground">
              Pegawai yang punya setidaknya satu langkah dalam kategori itu. Satu pegawai bisa muncul di beberapa kotak — jangan dijumlahkan.
            </p>
            <ul className="mt-2 space-y-1 text-xs">
              {APPROVAL_READINESS_CATEGORY_ORDER.filter((key) => key !== "READY" && summary.withAnyRungInCategory[key] > 0).map((key) => (
                <li key={key}>
                  <span className="font-bold">{summary.withAnyRungInCategory[key]}</span> — {CATEGORY_LABELS[key]}. <span className="text-muted-foreground">{CATEGORY_FIX[key]}</span>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="text-sm font-bold text-brand-heading">Sumber approval alur ini sekarang</h3>
            <p className="text-2xs leading-4 text-muted-foreground">
              Diatur saklar rollout per unit, terpisah dari isi bagan. Selama LEGACY atau SHADOW, pengajuan memakai data atasan lama.
            </p>
            <div className="mt-2 grid gap-2 sm:grid-cols-4">
              {(["LEGACY", "SHADOW", "STRUCTURE"] as const).map((key) => (
                <Count key={key} value={summary.byMode[key]} label={MODE_LABELS[key]} />
              ))}
              <Count value={summary.readyUnderCurrentSource} label="siap menurut sumber yang berlaku sekarang" tone={summary.readyUnderCurrentSource === summary.activeEmployees ? "success" : "warning"} />
            </div>
            {Object.keys(summary.legacyBlockers).length > 0 ? (
              <ul className="mt-2 space-y-1 text-xs text-warning-ink">
                {Object.entries(summary.legacyBlockers).map(([code, count]) => (
                  <li key={code}><span className="font-bold">{count}</span> ditolak data lama: {LEGACY_BLOCKER_LABELS[code] ?? code}</li>
                ))}
              </ul>
            ) : null}
            {data.profile.notes.length > 0 ? (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-2xs leading-4 text-muted-foreground">
                {data.profile.notes.map((note) => <li key={note}>{note}</li>)}
              </ul>
            ) : null}
          </div>

          {data.items.length === 0 ? (
            <p className="rounded-xl border border-border/70 bg-surface p-4 text-sm text-muted-foreground">Tidak ada pegawai yang cocok dengan saringan ini.</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[52rem] border-collapse text-left text-sm">
                  <thead>
                    <tr className="sq-eyebrow border-b border-border/70 text-muted-foreground">
                      <th className="py-2 pr-3 font-bold">Pegawai</th>
                      <th className="py-2 pr-3 font-bold">Calon dari bagan, per langkah</th>
                      <th className="py-2 font-bold">Sumber approval</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((row) => (
                      <tr key={row.employeeId} className="border-b border-border/50 align-top">
                        <td className="py-2.5 pr-3">
                          <span className="block font-semibold text-brand-heading">{row.fullName}</span>
                          <span className="text-2xs text-muted-foreground">{row.employeeNumber}{row.unitName ? ` · ${row.unitName}` : ""}</span>
                        </td>
                        <td className="py-2.5 pr-3">
                          <ul className="space-y-1.5 text-xs">{row.rungs.map((rung) => <RungCell key={rung.rung} rung={rung} />)}</ul>
                        </td>
                        <td className="py-2.5"><SourceCell row={row} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-2 overflow-hidden rounded-xl border border-border/70">
                <PaginationBar page={data.pagination.page} pageSize={data.pagination.pageSize} total={data.pagination.total} onPageChange={onPageChange} />
              </div>
            </>
          )}
        </div>
  );
}
