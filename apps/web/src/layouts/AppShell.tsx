import { useEffect, useState } from "react";
import { getCurrentSession } from "@/lib/auth";
import { canAccessAdminPath, canAccessEmployeeHcPath } from "@/lib/authorization";
import { getMyNotifications } from "@/lib/notifications";
import type { ReactNode } from "react";
import type { AuthSession } from "@/types/hcis";
import {
  BookOpen,
  CalendarDays,
  CalendarRange,
  Camera,
  ClipboardCheck,
  Clock3,
  Grid2X2,
  Home,
  IdCard,
  LifeBuoy,
  Network,
  ShieldCheck,
  TimerReset,
  UserRoundCog,
  WalletCards,
} from "lucide-react";

import { EmployeeAttendanceNavigation } from "@/components/attendance/EmployeeAttendanceNavigation";
import { boardNavigationFor } from "@/layouts/boardNavigation";
import { CoreShell, type ShellNavGroup, type ShellNavItem, type ShellPreviewMode } from "@/layouts/CoreShell";
import { categoryTileClass, type ServiceCategoryTone } from "@/lib/serviceCategory";
import { QURAN_APP_URL } from "@/lib/sqCore";
import { cn } from "@/lib/utils";
import { getTeamOvertimeStatus } from "@/lib/workforceAttendance";

interface AppShellUser {
  name: string;
  initials: string;
  position: string;
  unit: string;
  additionalRole?: string;
}

interface AppShellProps {
  children: ReactNode;
  user: AppShellUser;
  activeItem?: string;
  previewMode?: ShellPreviewMode;
}

// `category` paints the icon marker with the service category accent (SQ Core direction C).
const employeeNavigation: { label: string; href: string; icon: typeof Home; category?: ServiceCategoryTone }[] = [
  { label: "Beranda", href: "/app", icon: Home },
  // ATT-006-UX3: dua baris kehadiran, bukan tiga. Tukar Shift adalah tindakan sesekali dan sudah
  // punya tombolnya sendiri di /app/attendance serta kartunya di Semua Layanan, jadi mengulangnya
  // di sidebar hanya menambah baris; tidak ada tujuan yang menjadi tak terjangkau.
  { label: "Kehadiran", href: "/app/attendance", icon: Clock3, category: "attendance" },
  { label: "Clock In/Out", href: "/app/attendance/clock", icon: Camera, category: "attendance" },
  { label: "Cuti & Izin", href: "/app/leave", icon: CalendarDays, category: "leave" },
  { label: "Kalender", href: "/app/calendar", icon: CalendarRange, category: "service" },
  { label: "Slip Gaji", href: "/app/payslips", icon: WalletCards, category: "pay" },
  // EMP-013: the full employment profile (was "Data Saya").
  { label: "Profil Saya", href: "/app/profile", icon: UserRoundCog, category: "service" },
  // ORG-017: kedudukan pegawai pada bagan, tepat di bawah Profil Saya.
  { label: "Jabatan Saya", href: "/app/my-position", icon: Network, category: "service" },
  // EMP-012: every employee session sees its own card.
  { label: "Kartu Pegawai", href: "/app/employee-card", icon: IdCard, category: "service" },
  { label: "Semua Layanan", href: "/app/services", icon: Grid2X2, category: "service" },
  // REWARD-001 / QURAN-001 K-01: opens the Al-Qur'an application; a link, never its data.
  { label: "Al-Qur'an", href: QURAN_APP_URL, icon: BookOpen, category: "service" },
  // HELP-001: every employee session reads the help center.
  { label: "Bantuan", href: "/app/help", icon: LifeBuoy, category: "service" },
];

const managementNavigation = [
  { label: "Persetujuan", href: "/app/approvals", icon: ClipboardCheck, category: "task" },
  // ATT-011-6b-2: supervisors approve and order overtime for their direct reports.
  { label: "Lembur Tim", href: "/app/attendance/team-overtime", icon: TimerReset, category: "task" },
] as const;

const humanCapitalNavigation = [
  { label: "Validasi Cuti", href: "/app/hc/leave", icon: ShieldCheck, category: "task" },
  { label: "Cuti Terencana", href: "/app/hc/planned-leave", icon: CalendarDays, category: "task" },
  { label: "Penyelesaian Kehadiran", href: "/app/hc/attendance-resolution", icon: Clock3, category: "task" },
] as const;

// Phone bottom navigation: four destinations, then "Lainnya" with everything else.
const mobileShortLabels: Record<string, string> = {
  "/app": "Beranda",
  "/app/attendance": "Hadir",
  "/app/leave": "Cuti",
  "/app/approvals": "Persetujuan",
};

/**
 * Which attendance screen a page means when the browser path is not readable (server rendering and
 * the unit tests). Keyed by the `activeItem` each page passes.
 */
const ATTENDANCE_FALLBACK_PATH: Record<string, string | undefined> = {
  "Clock In/Out": "/app/attendance/clock",
  "Tukar Shift": "/app/attendance/shift-swap",
  "Tugas Luar & WFH": "/app/attendance/arrangements",
  Kehadiran: "/app/attendance",
};

/** Lembur Tim sits under /app/attendance but belongs to Tugas, so it is never "in Kehadiran". */
const ATTENDANCE_EXCLUDED = new Set(["/app/attendance/team-overtime"]);

/**
 * ATT-006-UX3: "Kehadiran" sebagai bagian, bukan sebagai daftar nama layar.
 *
 * `/app/attendance` sendiri, atau salah satu anaknya. Pembatas `/` wajib: tanpa itu
 * `/app/attendance-resolution` — rute cuti yang berdiri sendiri — ikut terbaca sebagai layar
 * kehadiran, lalu dua menu menyala sekaligus dan muncul tautan "kembali ke Kehadiran" di layar
 * yang pembacanya tidak datang dari sana.
 */
export function isAttendancePath(path: string): boolean {
  return path === "/app/attendance" || path.startsWith("/app/attendance/");
}

/**
 * Keadaan navigasi untuk satu layar: path kehadiran yang sedang dibuka (null bila bukan layar
 * kehadiran) dan apakah bagian Kehadiran sedang aktif. Dipisah dari komponen supaya aturannya
 * dapat diuji langsung dengan path — uji komponen berjalan tanpa `window`, jadi cabang path
 * tidak pernah tersentuh dari sana.
 */
export function attendanceNavState(browserPath: string | null, activeItem: string): {
  currentPath: string | null;
  attendanceActive: boolean;
} {
  // Trailing slash disamakan, agar /app/attendance/ tidak terbaca sebagai layar anak dan
  // menampilkan tautan kembali ke dirinya sendiri.
  const normalized = browserPath && browserPath.length > 1 ? browserPath.replace(/\/+$/, "") : browserPath;
  const currentPath = normalized && isAttendancePath(normalized)
    ? normalized
    : ATTENDANCE_FALLBACK_PATH[activeItem] ?? null;
  return { currentPath, attendanceActive: currentPath !== null && !ATTENDANCE_EXCLUDED.has(currentPath) };
}

/** The attendance paths that have a menu row of their own. */
const attendanceHrefs = new Set(
  employeeNavigation.filter((item) => item.href.startsWith("/app/attendance")).map((item) => item.href),
);

function NavigationLink({
  label,
  href,
  icon: Icon,
  category,
  active = false,
}: {
  label: string;
  href: string;
  icon: typeof Home;
  category?: ServiceCategoryTone;
  active?: boolean;
}) {
  return (
    <a
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active
          ? "bg-brand-primary-pale text-brand-primary-deep"
          : "text-muted-foreground hover:bg-surface-raised hover:text-foreground",
      )}
    >
      <span
        className={cn(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors",
          category
            ? categoryTileClass[category]
            : active
              ? "bg-surface-raised text-brand-primary shadow-[var(--shadow-soft)]"
              : "bg-muted/70 text-muted-foreground group-hover:bg-brand-primary-pale",
        )}
      >
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </a>
  );
}

export function EmployeeHumanCapitalNavigation({
  session,
  activeItem,
  mobile = false,
}: {
  session: AuthSession | null;
  activeItem: string;
  mobile?: boolean;
}) {
  const items = humanCapitalNavigation.filter((item) => canAccessEmployeeHcPath(session, item.href));
  if (!items.length) return null;

  if (mobile) {
    return (
      <nav aria-label="Tugas Human Capital" className="mb-5 rounded-2xl border border-border/80 bg-surface-raised p-3 shadow-[var(--shadow-soft)] lg:hidden">
        <div className="mb-2 flex items-center gap-2 px-1">
          <ShieldCheck className="h-4 w-4 text-brand-primary-deep" aria-hidden="true" />
          <p className="sq-eyebrow text-brand-heading">Human Capital</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {items.map(({ label, href, icon: Icon }) => (
            <a
              key={href}
              href={href}
              aria-current={activeItem === label ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                activeItem === label
                  ? "border-brand-primary/40 bg-brand-primary-pale text-brand-primary-deep"
                  : "border-border bg-surface text-muted-foreground",
              )}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              {label}
            </a>
          ))}
        </div>
      </nav>
    );
  }

  return (
    <>
      {items.map(({ label, href, icon, category }) => (
        <NavigationLink key={href} label={label} href={href} icon={icon} category={category} active={activeItem === label} />
      ))}
    </>
  );
}

export function AppShell({
  children,
  user,
  activeItem = "Beranda",
  previewMode,
}: AppShellProps) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [canAdminister, setCanAdminister] = useState(false);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  // ATT-011-6b-3 (§7.4): Lembur Tim only for supervisors; the page itself stays reachable by link.
  const [overtimeSupervisor, setOvertimeSupervisor] = useState(activeItem === "Lembur Tim");
  useEffect(() => {
    if (activeItem === "Lembur Tim") return;
    let active = true;
    void getTeamOvertimeStatus()
      .then((value) => { if (active) setOvertimeSupervisor(value.isSupervisor); })
      .catch(() => { if (active) setOvertimeSupervisor(false); });
    return () => { active = false; };
  }, [activeItem]);
  useEffect(() => {
    let active = true;
    const refreshNotifications = () => {
      void getMyNotifications("unread", 1).then((value) => {
        if (active) setUnreadNotifications(value.unreadCount);
      }).catch(() => {
        if (active) setUnreadNotifications(0);
      });
    };
    void Promise.allSettled([getCurrentSession(), getMyNotifications("unread", 1)]).then(([sessionResult, notificationResult]) => {
      if (!active) return;
      const currentSession = sessionResult.status === "fulfilled" ? sessionResult.value : null;
      setSession(currentSession);
      setCanAdminister(canAccessAdminPath(currentSession, "/admin"));
      setUnreadNotifications(notificationResult.status === "fulfilled" ? notificationResult.value.unreadCount : 0);
    });
    window.addEventListener("hcis:notifications-changed", refreshNotifications);
    return () => {
      active = false;
      window.removeEventListener("hcis:notifications-changed", refreshNotifications);
    };
  }, []);

  /**
   * ATT-006-UX3: keadaan "sedang di Kehadiran" dibaca dari path, bukan dari daftar nama layar.
   * Daftar nama itu melewatkan /app/attendance/shift-swap dan /app/attendance/arrangements bila
   * halamannya memakai label lain, sehingga di layar itu tidak ada satu pun menu yang aktif dan
   * jalan kembali tidak muncul. Aturannya ada di `attendanceNavState`, agar dapat diuji.
   */
  const { currentPath, attendanceActive } = attendanceNavState(
    typeof window !== "undefined" ? window.location.pathname : null,
    activeItem,
  );
  const humanCapitalItems = humanCapitalNavigation.filter((item) => canAccessEmployeeHcPath(session, item.href));
  const managementLabel = humanCapitalItems.length ? "Human Capital" : user.additionalRole;

  const employeeItems: ShellNavItem[] = employeeNavigation.map((item) => ({
    key: item.href,
    label: item.label,
    shortLabel: mobileShortLabels[item.href],
    href: item.href,
    icon: item.icon,
    category: item.category,
    // A path under /app/attendance that has no menu row of its own (Tukar Shift, Tugas Luar &
    // WFH) marks Kehadiran, so the reader always sees where they are.
    active: attendanceActive && item.href.startsWith("/app/attendance")
      ? item.href === currentPath || (item.href === "/app/attendance" && !attendanceHrefs.has(currentPath ?? ""))
      : item.label === activeItem || (item.label === "Semua Layanan" && activeItem === "Lainnya"),
  }));
  const managementItems = managementNavigation.filter((item) => item.href !== "/app/attendance/team-overtime" || overtimeSupervisor);
  const taskItems: ShellNavItem[] = [...managementItems, ...humanCapitalItems, ...boardNavigationFor(session)].map((item) => ({
    key: item.href,
    label: item.label,
    shortLabel: mobileShortLabels[item.href],
    href: item.href,
    icon: item.icon,
    category: item.category,
    active: item.label === activeItem,
  }));
  const navigation: ShellNavGroup[] = [
    { label: "Saya", items: employeeItems },
    { label: "Tugas", badge: managementLabel, items: taskItems },
  ];
  const allItems = [...employeeItems, ...taskItems];
  const mobileItems = Object.keys(mobileShortLabels)
    .map((href) => allItems.find((item) => item.href === href))
    .filter((item): item is ShellNavItem => Boolean(item))
    .map((item) => (item.href === "/app/attendance" ? { ...item, active: attendanceActive } : item));

  const roles = [...new Set([user.position, managementLabel, canAdminister ? "Administrator HCIS" : undefined]
    .filter((role): role is string => Boolean(role)))];

  return (
    <CoreShell
      space="workspace"
      canSwitchSpace={canAdminister}
      user={{ name: user.name, initials: user.initials, detail: `${user.position} · ${user.unit}`, roles, profileHref: "/app/profile" }}
      unreadNotifications={unreadNotifications}
      navigation={navigation}
      mobileItems={mobileItems}
      previewMode={previewMode}
    >
      {/* /app/attendance carries these destinations itself — its own primary button, Tukar Shift
          beside it, and tabs for Riwayat, Jadwal and Pengajuan — so the way back is only offered
          from the transaction screens that sit under it. */}
      {attendanceActive && currentPath !== "/app/attendance" ? <EmployeeAttendanceNavigation /> : null}
      {children}
    </CoreShell>
  );
}
