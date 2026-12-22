import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CalendarDays,
  CheckCircle2,
  Clock3,
  ExternalLink,
  Loader2,
  ShieldCheck,
  UserRoundCheck,
  UsersRound,
  WalletCards,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { BoardApprovalsSection } from "@/components/board/BoardApprovalsSection";
import { BrandLockup } from "@/components/BrandLockup";
import { AccountMenu } from "@/components/hcis/AccountMenu";
import { AppLauncher } from "@/components/shell/AppLauncher";
import { getSessionIdentity, type SessionIdentity } from "@/lib/auth";
import { loadBoardPage, type BoardDashboardData } from "@/lib/boardDashboard";

function percent(value: number, total: number) {
  if (total <= 0) return 0;
  return Math.round((value / total) * 100);
}

function generatedLabel(value: string) {
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  }).format(new Date(value));
}

/** ORG-010 amendment 2026-11-13: /board for an organ account once the Portal Organ Yayasan holds the rest. */
export function OrganApprovalsOnly({ organPortalUrl }: { organPortalUrl: string | null }) {
  return (
    <>
      <section>
        <p className="sq-eyebrow text-muted-foreground">Organ Yayasan</p>
        <h1 className="mt-1 text-2xl font-bold tracking-[-0.02em] text-brand-heading sm:text-3xl">Persetujuan Organ Yayasan</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
          Putuskan pengajuan cuti yang menunggu persetujuan Anda.
        </p>
      </section>
      <BoardApprovalsSection />
      <p className="mt-6 text-xs leading-5 text-muted-foreground">
        {organPortalUrl ? (
          <a
            href={organPortalUrl}
            className="inline-flex items-center gap-1.5 font-semibold text-brand-primary-deep underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Ringkasan dan data pegawai ada di Portal Organ Yayasan
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        ) : (
          "Ringkasan dan data pegawai ada di Portal Organ Yayasan."
        )}
      </p>
    </>
  );
}

/** ORGAN-IMPL-002 §8 (K-3): /board is retired for an organ account; it is sent to the portal. */
export function OrganBoardMoved({ organPortalUrl }: { organPortalUrl: string }) {
  return (
    <section>
      <p className="sq-eyebrow text-muted-foreground">Organ Yayasan</p>
      <h1 className="mt-1 text-2xl font-bold tracking-[-0.02em] text-brand-heading sm:text-3xl">Panel ini sudah pindah</h1>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
        Organ Yayasan kini memakai Portal Organ Yayasan. Anda sedang dialihkan.
      </p>
      <a
        href={organPortalUrl}
        className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-brand-primary-deep underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Buka Portal Organ Yayasan
        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
      </a>
    </section>
  );
}

export function FoundationBoardPage() {
  const [data, setData] = useState<BoardDashboardData | null>(null);
  // App-shell rule: the account menu names who is signed in, in every state of this screen.
  const [identity, setIdentity] = useState<SessionIdentity | null>(null);
  const [error, setError] = useState<string | null>(null);
  // ORG-010 §1.4: an Employee with board.read keeps /app; offer the way back.
  // ORG-013-3: null until the session answers, so the approvals section never loads for an Employee.
  const [principalType, setPrincipalType] = useState<string | null>(null);
  const isEmployee = principalType === "EMPLOYEE";
  // ORG-010 amendment 2026-11-13: approvals only for an organ account when ORGAN_PORTAL_URL is set.
  const [portalOnly, setPortalOnly] = useState(false);
  const [organPortalUrl, setOrganPortalUrl] = useState<string | null>(null);
  const [movedTo, setMovedTo] = useState<string | null>(null);

  useEffect(() => {
    void getSessionIdentity().then(setIdentity);
    void loadBoardPage().then((state) => {
      setPrincipalType(state.principalType);
      if (state.kind === "moved") {
        setMovedTo(state.organPortalUrl);
        window.location.replace(state.organPortalUrl);
      } else if (state.kind === "approvals-only") {
        setOrganPortalUrl(state.organPortalUrl);
        setPortalOnly(true);
      } else if (state.kind === "dashboard") {
        setData(state.data);
        setError(null);
      } else {
        setError(state.message);
      }
    });
  }, []);

  const managerCoverage = data
    ? percent(data.approvalReadiness.withDirectManager, data.approvalReadiness.activeEmployees)
    : 0;
  const unitApproverCoverage = data
    ? percent(data.approvalReadiness.unitsWithApprover, data.approvalReadiness.activeUnits)
    : 0;
  const entitlementCoverage = data
    ? percent(
        data.entitlementGroups.education + data.entitlementGroups.nonEducation,
        data.employees.active,
      )
    : 0;

  const topUnits = useMemo(() => data?.unitDistribution.slice(0, 8) ?? [], [data]);
  const maxUnitCount = topUnits[0]?.employeeCount ?? 1;

  return (
    <div className="min-h-screen bg-surface text-foreground">
      <header className="sticky top-0 z-20 border-b border-border/70 bg-surface-raised/95 px-4 py-3 backdrop-blur sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <BrandLockup compact />
            <span className="hidden truncate border-l border-border pl-3 text-2xs font-semibold text-muted-foreground sm:inline">Organ Yayasan</span>
          </div>
          {/*
            App-shell rule (SQ-Hub docs/design/sq-core-app-shell.md): the launcher and the
            account menu are the right-hand row of every frame, in that order, and the account
            menu is the only place for Keluar. They are drawn before the dashboard has loaded and
            whether or not it loads at all, so the way back to the other applications never
            disappears on a screen where somebody is stuck.
          */}
          <div className="flex items-center gap-2">
            {isEmployee ? (
              <a
                href="/app"
                aria-label="Kembali ke Beranda HCIS"
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-surface-raised px-3.5 text-xs font-bold text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" /> <span className="hidden sm:inline">Beranda HCIS</span>
              </a>
            ) : null}
            <AppLauncher />
            <AccountMenu
              user={{
                name: identity?.displayName ?? "Akun SQ",
                initials: (identity?.displayName ?? "SQ").slice(0, 2).toUpperCase(),
                detail: identity?.username ?? "Organ Yayasan",
                roles: ["Organ Yayasan"],
                ...(isEmployee ? { profileHref: "/app/profile" } : {}),
              }}
            />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 pb-10 pt-6 sm:px-6 sm:pt-8 lg:px-8">
        {movedTo ? (
          <OrganBoardMoved organPortalUrl={movedTo} />
        ) : portalOnly ? (
          <OrganApprovalsOnly organPortalUrl={organPortalUrl} />
        ) : principalType === null ? (
          <div className="flex items-center gap-2 rounded-3xl border border-border/70 bg-surface-raised p-6 text-sm text-muted-foreground shadow-[var(--shadow-soft)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Memuat...
          </div>
        ) : (
        <>
        <section className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="sq-eyebrow text-muted-foreground">Ringkasan organisasi</p>
            <h1 className="mt-1 text-2xl font-bold tracking-[-0.02em] text-brand-heading sm:text-3xl">Dashboard Organ Yayasan</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
              Ringkasan kepegawaian untuk Organ Yayasan. Halaman ini tidak menampilkan data pribadi pegawai atau dokumen cuti.
            </p>
          </div>
          {data ? (
            <p className="text-xs text-muted-foreground">Diperbarui {generatedLabel(data.generatedAt)}</p>
          ) : null}
        </section>

        {/* ORG-013-3: organ accounts decide their leave steps here; employees use /app. */}
        {principalType === "FOUNDATION_BOARD" ? <BoardApprovalsSection /> : null}

        {error ? (
          <div className="mt-5 flex gap-3 rounded-2xl border border-danger-line bg-danger-soft p-4 text-sm text-danger-ink">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {error}
          </div>
        ) : null}

        {!data ? (
          <div className="mt-6 flex items-center gap-2 rounded-3xl border border-border/70 bg-surface-raised p-6 text-sm text-muted-foreground shadow-[var(--shadow-soft)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Memuat data organisasi...
          </div>
        ) : (
          <>
            <section className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <article className="rounded-3xl border border-border/75 bg-surface-raised p-5 shadow-[var(--shadow-soft)]">
                <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-brand-primary-pale text-brand-primary-deep">
                  <UsersRound className="h-5 w-5" aria-hidden="true" />
                </span>
                <p className="mt-5 text-3xl font-bold text-brand-heading">{data.employees.active}</p>
                <p className="mt-1 text-sm font-bold text-brand-heading">Pegawai aktif</p>
                <p className="mt-1 text-xs text-muted-foreground">{data.employees.total} pegawai tercatat seluruhnya</p>
              </article>

              <article className="rounded-3xl border border-border/75 bg-surface-raised p-5 shadow-[var(--shadow-soft)]">
                <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-brand-cyan/14 text-info-ink">
                  <Building2 className="h-5 w-5" aria-hidden="true" />
                </span>
                <p className="mt-5 text-3xl font-bold text-brand-heading">{data.approvalReadiness.activeUnits}</p>
                <p className="mt-1 text-sm font-bold text-brand-heading">Unit dengan pegawai aktif</p>
                <p className="mt-1 text-xs text-muted-foreground">{data.approvalReadiness.unitsWithApprover} sudah memiliki Penyetuju Unit</p>
              </article>

              <article className="rounded-3xl border border-border/75 bg-surface-raised p-5 shadow-[var(--shadow-soft)]">
                <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-brand-yellow/16 text-warning-ink">
                  <CalendarDays className="h-5 w-5" aria-hidden="true" />
                </span>
                <p className="mt-5 text-3xl font-bold text-brand-heading">{data.workflow.leaveInReview}</p>
                <p className="mt-1 text-sm font-bold text-brand-heading">Cuti dalam proses</p>
                <p className="mt-1 text-xs text-muted-foreground">{data.workflow.hcValidationPending} menunggu validasi HC</p>
              </article>

              <article className={`rounded-3xl border p-5 shadow-[var(--shadow-soft)] ${data.workflow.attendanceResolutionOpen > 0 ? "border-warning-line bg-warning-soft" : "border-border/75 bg-surface-raised"}`}>
                <span className={`flex h-10 w-10 items-center justify-center rounded-2xl ${data.workflow.attendanceResolutionOpen > 0 ? "bg-warning-soft text-warning-ink" : "bg-success-soft text-success-ink"}`}>
                  {data.workflow.attendanceResolutionOpen > 0 ? <Clock3 className="h-5 w-5" aria-hidden="true" /> : <CheckCircle2 className="h-5 w-5" aria-hidden="true" />}
                </span>
                <p className="mt-5 text-3xl font-bold text-brand-heading">{data.workflow.attendanceResolutionOpen}</p>
                <p className="mt-1 text-sm font-bold text-brand-heading">Ketidakhadiran belum selesai</p>
                <p className="mt-1 text-xs text-muted-foreground">Kasus administrasi yang masih perlu penyelesaian</p>
              </article>
            </section>

            <section className="mt-4 grid gap-4 xl:grid-cols-[1.05fr_0.95fr]">
              <article className="rounded-[2rem] border border-border/80 bg-surface-raised p-5 shadow-[var(--shadow-raised)] sm:p-6">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="sq-eyebrow text-muted-foreground">Kesiapan persetujuan</p>
                    <h2 className="mt-1 text-lg font-bold text-brand-heading">Pengaturan organisasi</h2>
                  </div>
                  <ShieldCheck className="h-5 w-5 text-brand-primary-deep" aria-hidden="true" />
                </div>

                <div className="mt-5 space-y-5">
                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-brand-heading">Atasan langsung pegawai aktif</span>
                      <span className="font-bold text-brand-heading">{managerCoverage}%</span>
                    </div>
                    <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-brand-primary" style={{ width: `${managerCoverage}%` }} />
                    </div>
                    <p className="mt-2 text-2xs text-muted-foreground">{data.approvalReadiness.withDirectManager} terisi · {data.approvalReadiness.withoutDirectManager} belum terisi</p>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-brand-heading">Penyetuju Unit</span>
                      <span className="font-bold text-brand-heading">{unitApproverCoverage}%</span>
                    </div>
                    <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-brand-primary" style={{ width: `${unitApproverCoverage}%` }} />
                    </div>
                    <p className="mt-2 text-2xs text-muted-foreground">{data.approvalReadiness.unitsWithApprover} unit terisi · {data.approvalReadiness.unitsWithoutApprover} belum terisi</p>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-brand-heading">Klasifikasi pendidikan/non-pendidikan</span>
                      <span className="font-bold text-brand-heading">{entitlementCoverage}%</span>
                    </div>
                    <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-brand-primary" style={{ width: `${entitlementCoverage}%` }} />
                    </div>
                    <p className="mt-2 text-2xs text-muted-foreground">{data.entitlementGroups.unclassified} pegawai aktif belum diklasifikasikan</p>
                  </div>
                </div>
              </article>

              <article className="rounded-[2rem] border border-border/80 bg-surface-raised p-5 shadow-[var(--shadow-raised)] sm:p-6">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="sq-eyebrow text-muted-foreground">Komposisi hak cuti</p>
                    <h2 className="mt-1 text-lg font-bold text-brand-heading">Kelompok pegawai aktif</h2>
                  </div>
                  <UserRoundCheck className="h-5 w-5 text-brand-primary-deep" aria-hidden="true" />
                </div>
                <div className="mt-5 grid gap-3 sm:grid-cols-3 xl:grid-cols-1">
                  <div className="rounded-2xl bg-surface p-4">
                    <p className="text-2xl font-bold text-brand-heading">{data.entitlementGroups.education}</p>
                    <p className="mt-1 text-xs font-semibold text-muted-foreground">Tenaga pendidikan</p>
                  </div>
                  <div className="rounded-2xl bg-surface p-4">
                    <p className="text-2xl font-bold text-brand-heading">{data.entitlementGroups.nonEducation}</p>
                    <p className="mt-1 text-xs font-semibold text-muted-foreground">Non-pendidikan</p>
                  </div>
                  <div className="rounded-2xl bg-surface p-4">
                    <p className="text-2xl font-bold text-brand-heading">{data.entitlementGroups.unclassified}</p>
                    <p className="mt-1 text-xs font-semibold text-muted-foreground">Belum diklasifikasikan</p>
                  </div>
                </div>
              </article>
            </section>

            <section className="mt-4 grid gap-4 xl:grid-cols-[1.1fr_0.9fr]">
              <article className="rounded-[2rem] border border-border/80 bg-surface-raised p-5 shadow-[var(--shadow-raised)] sm:p-6">
                <div>
                  <p className="sq-eyebrow text-muted-foreground">Distribusi unit</p>
                  <h2 className="mt-1 text-lg font-bold text-brand-heading">Pegawai aktif per unit</h2>
                </div>
                <div className="mt-5 space-y-3">
                  {topUnits.map((unit) => (
                    <div key={unit.unitName}>
                      <div className="flex items-center justify-between gap-3 text-xs">
                        <span className="truncate font-semibold text-brand-heading">{unit.unitName}</span>
                        <span className="shrink-0 font-bold text-brand-heading">{unit.employeeCount}</span>
                      </div>
                      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-brand-primary" style={{ width: `${Math.max(4, Math.round((unit.employeeCount / maxUnitCount) * 100))}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
                {data.unitDistribution.length > topUnits.length ? (
                  <p className="mt-4 text-2xs text-muted-foreground">Menampilkan 8 unit dengan pegawai aktif terbanyak dari {data.unitDistribution.length} unit.</p>
                ) : null}
              </article>

              <article className="rounded-[2rem] border border-border/80 bg-surface-raised p-5 shadow-[var(--shadow-raised)] sm:p-6">
                <p className="sq-eyebrow text-muted-foreground">Status kepegawaian</p>
                <h2 className="mt-1 text-lg font-bold text-brand-heading">Komposisi pegawai aktif</h2>
                <div className="mt-5 divide-y divide-border/70">
                  {data.employmentStatus.map((item) => (
                    <div key={item.employmentStatus} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                      <span className="text-sm font-semibold text-brand-heading">{item.employmentStatus}</span>
                      <span className="rounded-full bg-surface px-3 py-1 text-xs font-bold text-brand-heading">{item.employeeCount}</span>
                    </div>
                  ))}
                </div>
              </article>
            </section>

            <section className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <article className="rounded-3xl border border-border/75 bg-surface-raised p-5 shadow-[var(--shadow-soft)]">
                <p className="sq-eyebrow text-muted-foreground">Pergerakan tahun ini</p>
                <p className="mt-3 text-2xl font-bold text-brand-heading">{data.movements.startedThisYear}</p>
                <p className="mt-1 text-xs text-muted-foreground">Tanggal mulai kerja tercatat tahun ini</p>
              </article>
              <article className="rounded-3xl border border-border/75 bg-surface-raised p-5 shadow-[var(--shadow-soft)]">
                <p className="sq-eyebrow text-muted-foreground">Pergerakan tahun ini</p>
                <p className="mt-3 text-2xl font-bold text-brand-heading">{data.movements.endedThisYear}</p>
                <p className="mt-1 text-xs text-muted-foreground">Tanggal akhir kerja tercatat tahun ini</p>
              </article>
              <article className="rounded-3xl border border-dashed border-border bg-surface-raised p-5">
                <Clock3 className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                <p className="mt-3 text-sm font-bold text-brand-heading">Kehadiran organisasi</p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">Belum terhubung. Tidak ada persentase kehadiran sintetis.</p>
              </article>
              <article className="rounded-3xl border border-dashed border-border bg-surface-raised p-5">
                <WalletCards className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                <p className="mt-3 text-sm font-bold text-brand-heading">Ringkasan payroll</p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">Belum terhubung. Tidak ada nominal payroll sintetis.</p>
              </article>
            </section>
          </>
        )}
        </>
        )}
      </main>
    </div>
  );
}
