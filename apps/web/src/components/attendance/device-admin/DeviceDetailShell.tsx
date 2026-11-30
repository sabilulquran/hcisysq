import { ArrowLeft, RefreshCw, Wrench } from "lucide-react";
import { type ReactNode } from "react";

import { AdminShell } from "@/layouts/AdminShell";
import { canAccessAdminPath } from "@/lib/authorization";
import type { AuthSession } from "@/types/hcis";
import { connectivityLabel, type AdmsConnectivityStatus } from "@/lib/admsAdmin";
import { cn } from "@/lib/utils";

import { useDeviceAdmin } from "./DeviceAdminContext";

export type DeviceAdminSection =
  | "overview"
  | "users"
  | "biometrics"
  | "data"
  | "transactions"
  | "commands"
  | "operations"
  | "settings"
  | "maintenance"
  | "diagnostics";

const tabs: Array<{ key: Exclude<DeviceAdminSection, "diagnostics" | "operations" | "commands">; label: string; suffix: string }> = [
  { key: "overview", label: "Ringkasan", suffix: "" },
  { key: "users", label: "Pengguna", suffix: "/users" },
  { key: "biometrics", label: "Biometrik", suffix: "/biometrics" },
  { key: "data", label: "Data Mesin", suffix: "/data" },
  { key: "transactions", label: "Transaksi", suffix: "/transactions" },
  { key: "settings", label: "Konfigurasi", suffix: "/settings" },
  { key: "maintenance", label: "Maintenance", suffix: "/maintenance" },
];

function fmt(value: string | null) {
  if (!value) return "Belum pernah";
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Asia/Jakarta",
  }).format(new Date(value));
}

function lifecycleLabel(value: string | undefined) {
  if (value === "active") return "Aktif";
  if (value === "disabled") return "Dinonaktifkan";
  if (value === "quarantined") return "Karantina";
  if (value === "retired") return "Dipensiunkan";
  return value ?? "Belum diketahui";
}

function connectivityClass(status: AdmsConnectivityStatus | undefined) {
  if (status === "online") return "bg-success-soft text-success-ink border-success-line";
  if (status === "offline") return "bg-danger-soft text-danger-ink border-danger-line";
  return "bg-muted text-muted-foreground border-border";
}

/**
 * `commands` dan `operations` menampilkan layar Maintenance yang sama dan tidak
 * punya tab sendiri. Tanpa pemetaan ini tidak ada tab yang ditandai aktif, jadi
 * pembaca kehilangan petunjuk sedang berada di bagian mana.
 */
const TAB_BAGIAN: Partial<Record<DeviceAdminSection, DeviceAdminSection>> = {
  commands: "maintenance",
  operations: "maintenance",
};

export function DeviceDetailNavigation({
  baseHref,
  section,
  session,
}: {
  baseHref: string;
  section: DeviceAdminSection;
  session: AuthSession | null;
}) {
  const visibleTabs = tabs.filter((tab) => canAccessAdminPath(session, `${baseHref}${tab.suffix}`));
  const canOpenDiagnostics = canAccessAdminPath(session, `${baseHref}/diagnostics`);
  const bagianTab = TAB_BAGIAN[section] ?? section;

  return (
    <div className="mb-6 flex flex-col gap-3 border-b border-border/80 sm:flex-row sm:items-end sm:justify-between">
      <nav className="flex flex-wrap gap-1" aria-label="Bagian mesin fingerprint">
        {visibleTabs.map((tab) => {
          const selected = bagianTab === tab.key;
          return (
            <a
              key={tab.key}
              href={`${baseHref}${tab.suffix}`}
              aria-current={selected ? "page" : undefined}
              className={cn(
                "shrink-0 border-b-2 px-3 py-3 text-sm font-semibold transition-colors",
                selected
                  ? "border-brand-primary text-brand-primary-deep"
                  : "border-transparent text-muted-foreground hover:text-brand-heading",
              )}
            >
              {tab.label}
            </a>
          );
        })}
      </nav>
      {canOpenDiagnostics ? (
        <a
          href={`${baseHref}/diagnostics`}
          aria-current={section === "diagnostics" ? "page" : undefined}
          className={cn(
            "mb-2 inline-flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold",
            section === "diagnostics"
              ? "bg-foreground text-background"
              : "text-muted-foreground hover:bg-surface hover:text-brand-heading",
          )}
        >
          <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
          Diagnostik teknis
        </a>
      ) : null}
    </div>
  );
}

export function DeviceDetailShell({ section, children }: { section: DeviceAdminSection; children: ReactNode }) {
  const { deviceId, detail, health, loading, refreshing, error, refresh, session } = useDeviceAdmin();
  const device = detail?.item ?? null;
  const baseHref = `/admin/attendance/devices/${deviceId}`;
  const title = device?.displayName?.trim() || device?.serialNumber || "Detail mesin fingerprint";
  const description = device
    ? `${connectivityLabel(health?.connectivityStatus ?? "unknown")} · ${device.serialNumber} · Terakhir terhubung ${fmt(health?.lastSuccessfulRequestAt ?? device.lastSuccessfulRequestAt)}`
    : "Memuat informasi mesin fingerprint.";

  return (
    <AdminShell active="attendance-adms" title={title} description={description}>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <a
          href="/admin/attendance/devices"
          className="inline-flex items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-brand-primary-deep"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Semua mesin
        </a>
        <div className="flex items-center gap-2">
          {device ? (
            <span className="hidden rounded-full border border-border bg-surface-raised px-3 py-1.5 text-xs font-semibold text-muted-foreground sm:inline-flex">
              {lifecycleLabel(device.lifecycle)}
            </span>
          ) : null}
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={refreshing || loading}
            className="inline-flex h-9 items-center gap-2 rounded-xl border border-border bg-surface-raised px-3 text-xs font-semibold text-brand-heading hover:bg-surface disabled:opacity-60"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} aria-hidden="true" />
            {refreshing ? "Memuat..." : "Muat ulang"}
          </button>
        </div>
      </div>

      <DeviceDetailNavigation baseHref={baseHref} section={section} session={session} />

      {error ? (
        <div className="mb-5 rounded-xl border border-danger-line bg-danger-soft px-4 py-3 text-sm text-danger-ink" role="alert">
          {error}
        </div>
      ) : null}

      {loading && !detail ? (
        <div className="rounded-2xl border border-border/70 bg-surface-raised p-6 text-sm text-muted-foreground shadow-[var(--shadow-soft)]">
          Memuat detail mesin...
        </div>
      ) : (
        children
      )}
    </AdminShell>
  );
}

export { connectivityClass, fmt };
