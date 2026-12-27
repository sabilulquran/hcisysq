import { attendanceSectionHref, type AttendanceSectionKey } from "@/lib/attendanceNavigation";
import { canAccessAdminPath } from "@/lib/authorization";
import type { ReactNode } from "react";
import {
  BadgeCheck,
  BookOpenText,
  Building2,
  Calculator,
  CalendarDays,
  CalendarRange,
  ClipboardCheck,
  Clock3,
  FileBarChart,
  FileSignature,
  FileText,
  Fingerprint,
  Flag,
  Grid2X2,
  Hash,
  History,
  IdCard,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  Settings2,
  TimerReset,
  Upload,
  UserRoundCheck,
  UsersRound,
  WalletCards,
} from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { CoreShell, type ShellNavGroup, type ShellNavItem, type ShellPreviewMode } from "@/layouts/CoreShell";
import { getCurrentSession } from "@/lib/auth";
import { getMyNotifications } from "@/lib/notifications";
import {
  AKTIVASI_DILIHAT_KEY,
  getActivationBadge,
  lencanaBaruAktif,
  type ActivationBadge,
} from "@/lib/accountActivation";
import { categoryIconClass, type ServiceCategoryTone } from "@/lib/serviceCategory";
import { cn } from "@/lib/utils";
import type { AuthSession } from "@/types/hcis";

export type AdminNavKey =
  | "overview"
  | "employees"
  | "import"
  | "history"
  | "employment-consistency"
  | "checklists"
  | "expiring-certificates"
  | "data-changes"
  | "decision-documents"
  | "documents"
  | "letters"
  | "employee-cards"
  | "employee-documents"
  | "organization"
  | "job-classifications"
  | "organization-information"
  | "committees"
  | "attendance"
  | "attendance-shifts"
  | "attendance-schedules"
  | "attendance-records"
  | "attendance-overtime"
  | "attendance-adms"
  | "attendance-settings"
  | "leave"
  | "leave-calendar"
  | "leave-critical-periods"
  | "payslips"
  | "payroll"
  | "payroll-reference"
  | "payroll-pph21-annual"
  | "payroll-readiness"
  | "payroll-salary-simulation"
  | "reports"
  | "access"
  | "activation"
  | "services";

type AdminNavItem = {
  key: AdminNavKey;
  label: string;
  href: string;
  icon: typeof LayoutDashboard;
  authorizationPath?: string;
  /** ATT-011: the entry opens the first tab of this section the account can load. */
  attendanceSection?: AttendanceSectionKey;
};

type AdminNavGroup = {
  label: string | null;
  /** Service category accent for the group's icon markers (SQ Core direction C). */
  category?: ServiceCategoryTone;
  items: AdminNavItem[];
};

const navGroups: AdminNavGroup[] = [
  {
    label: null,
    items: [{ key: "overview", label: "Ringkasan", href: "/admin", icon: LayoutDashboard }],
  },
  {
    label: "Pegawai",
    items: [
      { key: "employees", label: "Daftar Pegawai", href: "/admin/employees", icon: UsersRound },
      { key: "import", label: "Impor Pegawai", href: "/admin/employees/import", icon: Upload },
      { key: "history", label: "Riwayat Impor", href: "/admin/employees/imports", icon: History },
      { key: "employment-consistency", label: "Kecocokan Data", href: "/admin/employment/consistency", icon: ClipboardCheck },
      { key: "expiring-certificates", label: "Sertifikat Akan Berakhir", href: "/admin/employees/certificates/expiring", icon: BadgeCheck },
      { key: "data-changes", label: "Usulan Perubahan Data", href: "/admin/employees/data-changes", icon: FileSignature },
      { key: "decision-documents", label: "Perjanjian Kerja & SK", href: "/admin/decision-documents", icon: FileSignature },
      // EMP-014: onboarding, exit clearance and handover checklists; employment.read opens it.
      { key: "checklists", label: "Checklist Kepegawaian", href: "/admin/checklists", icon: ListChecks },
      { key: "documents", label: "Dokumen Kepegawaian", href: "/admin/documents", icon: FileText },
      // DOC-003: the yayasan outgoing letter book; documents.read opens it.
      { key: "letters", label: "Buku Nomor Surat", href: "/admin/letters", icon: Hash },
      // EMP-012: shown only to employee_cards.manage holders (canAccessAdminPath).
      { key: "employee-cards", label: "Kartu Pegawai", href: "/admin/employee-cards", icon: IdCard },
      // EMP-011: shown only to employee_documents.read holders (canAccessAdminPath).
      { key: "employee-documents", label: "Dokumen Pegawai", href: "/admin/employee-documents", icon: FileText },
    ],
  },
  {
    label: "Organisasi",
    items: [
      { key: "organization", label: "Struktur Organisasi", href: "/admin/organization", icon: Building2 },
      { key: "job-classifications", label: "Klasifikasi Jabatan", href: "/admin/job-classifications", icon: BadgeCheck },
      // ORG-017 Paket 3: hanya untuk pemegang organization_information.manage (canAccessAdminPath).
      { key: "organization-information", label: "Informasi Organisasi", href: "/admin/organization-information", icon: BookOpenText },
      // ORG-012: temporary cross-unit assignments; not part of the structure or its authority.
      { key: "committees", label: "Kepanitiaan", href: "/admin/committees", icon: Flag },
    ],
  },
  {
    label: "Waktu & Kehadiran",
    category: "attendance",
    items: [
      { key: "attendance", label: "Ringkasan", href: "/admin/attendance", icon: LayoutDashboard, attendanceSection: "summary" },
      { key: "attendance-shifts", label: "Shift", href: "/admin/attendance/shifts", icon: Clock3, attendanceSection: "shifts" },
      { key: "attendance-schedules", label: "Jadwal", href: "/admin/attendance/schedules/calendar", icon: CalendarRange, attendanceSection: "schedules" },
      { key: "attendance-records", label: "Kehadiran", href: "/admin/attendance/daily", icon: ClipboardCheck, attendanceSection: "records" },
      { key: "attendance-overtime", label: "Lembur", href: "/admin/attendance/overtime", icon: TimerReset, attendanceSection: "overtime" },
      { key: "attendance-adms", label: "Mesin Fingerprint", href: "/admin/attendance/adms", icon: Fingerprint, attendanceSection: "devices" },
      { key: "attendance-settings", label: "Pengaturan", href: "/admin/attendance/settings/locations", icon: Settings2, attendanceSection: "settings" },
    ],
  },
  {
    label: "Cuti",
    category: "leave",
    items: [
      { key: "leave", label: "Kebijakan Cuti", href: "/admin/leave", icon: CalendarDays },
      { key: "leave-calendar", label: "Kalender Kerja", href: "/admin/leave/calendar", icon: CalendarRange },
      { key: "leave-critical-periods", label: "Masa Kritis", href: "/admin/leave/critical-periods", icon: CalendarRange },
    ],
  },
  {
    label: "Gaji",
    category: "pay",
    items: [
      { key: "payslips", label: "Pengelolaan Slip Gaji", href: "/admin/payslips", icon: WalletCards },
      { key: "payroll", label: "Payroll", href: "/admin/payroll", icon: Calculator },
      // AUTH-015: the kasbon register (Staf Keuangan) and payroll reference data had no menu entry;
      // a loans-only account could reach it only by typing the address. Shown per canAccessAdminPath.
      { key: "payroll-reference", label: "Kasbon & Acuan Payroll", href: "/admin/payroll/reference", icon: Calculator },
      // PAY-003 §7.4: annual PPh21 and 1721-A1, for the per-person payroll readers.
      { key: "payroll-pph21-annual", label: "PPh21 Tahunan & 1721-A1", href: "/admin/payroll/pph21-annual", icon: Calculator },
      // PAY-005: employee data the calculation reads, checked before a monthly period is opened.
      { key: "payroll-readiness", label: "Kesiapan Data Payroll", href: "/admin/payroll/readiness", icon: ClipboardCheck },
      // PAY-007: what a scale change or a percentage raise would cost, per unit and per employee.
      { key: "payroll-salary-simulation", label: "Simulasi Kenaikan Gaji", href: "/admin/payroll/salary-simulation", icon: Calculator },
    ],
  },
  {
    // RPT-001: the report roles' only screen; organization- or unit-scoped.
    label: "Laporan",
    items: [{ key: "reports", label: "Laporan HR", href: "/admin/reports", icon: FileBarChart }],
  },
  {
    label: "Sistem",
    items: [
      { key: "access", label: "Akun & Akses", href: "/admin/access", icon: KeyRound },
      // AUTH-MON-001: butirnya sendiri, bukan hanya tautan di dalam Akun & Akses. Kepala HC tidak
      // memegang access.manage, jadi tanpa ini ia tidak punya satu pun pintu ke pantauan aktivasi
      // -- dan lencana "baru aktif" tidak punya tempat untuk muncul.
      { key: "activation", label: "Pantauan aktivasi", href: "/admin/access/aktivasi", icon: UserRoundCheck },
    ],
  },
  {
    label: "Modul",
    category: "service",
    items: [{ key: "services", label: "Katalog Modul", href: "/admin/services", authorizationPath: "/admin", icon: Grid2X2 }],
  },
];

/**
 * Diekspor supaya aturan "menu siapa memuat apa" dapat diuji dengan sesi sintetis, tanpa router
 * dan tanpa DOM. Tanpa itu satu-satunya uji yang mungkin adalah membaca berkas ini sebagai teks,
 * yang tetap hijau walau butirnya diletakkan di kelompok yang tidak pernah terlihat.
 */
export function permittedGroups(session: AuthSession | null): AdminNavGroup[] {
  return navGroups
    .map((group) => ({
      ...group,
      items: group.items.flatMap((item) => {
        if (item.attendanceSection) {
          const href = attendanceSectionHref(session, item.attendanceSection);
          return href ? [{ ...item, href }] : [];
        }
        return canAccessAdminPath(session, item.authorizationPath ?? item.href) ? [item] : [];
      }),
    }))
    .filter((group) => group.items.length);
}

/**
 * Shown in page content, never in the sidebar (sidebars hold navigation only):
 * the account can run attendance operations but cannot open the ADMS back office.
 */
export function AdminDeviceAccessNote({ session }: { session: AuthSession | null }) {
  const missingDeviceAccess = canAccessAdminPath(session, "/admin/attendance")
    && !canAccessAdminPath(session, "/admin/attendance/adms");
  if (!missingDeviceAccess) return null;
  return (
    <div className="mb-5 rounded-xl border border-border bg-surface-raised p-3 text-xs leading-5 text-muted-foreground" role="note">
      <p className="font-bold text-brand-heading">Mesin Fingerprint belum dapat dibuka dari akun ini</p>
      <p>Pengelolaan mesin memerlukan izin perangkat. Minta pengelola akses meninjau peran akun ini bila Anda perlu membukanya.</p>
    </div>
  );
}

export function AdminNavigation({ active, session, compact = false }: { active: AdminNavKey; session: AuthSession | null; compact?: boolean }) {
  return (
    <nav className={compact ? "space-y-4" : "space-y-5"} aria-label="Navigasi Administrator HCIS">
      {permittedGroups(session).map((group, groupIndex) => (
        <div key={group.label ?? `root-${groupIndex}`}>
          {group.label ? <p className="sq-eyebrow mb-1.5 px-3 text-muted-foreground/80">{group.label}</p> : null}
          <div className="space-y-1">
            {group.items.map((item) => {
              const Icon = item.icon;
              const selected = item.key === active;
              return (
                <a key={item.key} href={item.href} aria-current={selected ? "page" : undefined}
                  className={cn("flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    selected ? "bg-brand-primary-pale text-brand-primary-deep" : "text-muted-foreground hover:bg-muted/70 hover:text-foreground")}>
                  <Icon className={cn("h-[18px] w-[18px] shrink-0", group.category ? categoryIconClass[group.category] : null)} aria-hidden="true" />{item.label}
                </a>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}

const attendanceKeys: AdminNavKey[] = [
  "attendance", "attendance-shifts", "attendance-schedules", "attendance-records",
  "attendance-overtime", "attendance-adms", "attendance-settings",
];
// Phone bottom navigation in admin: Ringkasan, Pegawai, Kehadiran, Cuti, then "Lainnya".
const mobileKeys: Array<{ key: AdminNavKey; shortLabel: string }> = [
  { key: "overview", shortLabel: "Ringkasan" },
  { key: "employees", shortLabel: "Pegawai" },
  { key: "attendance", shortLabel: "Kehadiran" },
  { key: "leave", shortLabel: "Cuti" },
];

/**
 * UX-NAV-001 (keputusan owner 22 Des 2026): bilah bawah selalu berusaha penuh, empat tujuan.
 * Keempat di atas adalah pilihan untuk akun HC yang memegang semuanya. Akun yang lebih sempit —
 * Staf Keuangan, Pembaca Laporan, pengelola akses — tidak memegang Pegawai/Kehadiran/Cuti, dan
 * bilahnya dulu menyusut jadi satu tab "Ringkasan" plus "Lainnya": setiap pekerjaan sehari-hari
 * akun itu berada di balik lembar. Slot yang kosong diisi dari menu yang memang boleh dibuka akun
 * ini, menurut urutan sidebar, jadi tidak ada izin yang dilebarkan — hanya tujuan yang sudah
 * tampil di sidebar yang naik ke bilah.
 */
const mobileFallbackShortLabels: Partial<Record<AdminNavKey, string>> = {
  payslips: "Slip Gaji",
  payroll: "Payroll",
  "payroll-reference": "Kasbon",
  "payroll-readiness": "Kesiapan",
  reports: "Laporan",
  access: "Akses",
  activation: "Aktivasi",
  services: "Modul",
  organization: "Organisasi",
  "organization-information": "Informasi",
  documents: "Dokumen",
  "employee-documents": "Dokumen",
  checklists: "Checklist",
  letters: "Surat",
  committees: "Panitia",
};

/**
 * Isi bilah navigasi bawah administrasi: empat tujuan utama yang boleh dibuka akun ini, slot
 * sisanya diisi dari menu yang sudah tampil di sidebarnya. Dipisah dari komponen supaya aturannya
 * dapat diuji dengan daftar menu yang sudah disaring izin, tanpa router dan tanpa sesi.
 */
/**
 * AUTH-MON-001: kelompok mana yang memakai lencana "baru aktif" -- yang memuat butir Pantauan
 * aktivasi, karena di sanalah jawabannya.
 *
 * Diekspor supaya aturannya dapat diuji. Sebelum keputusan owner 22 Des 2026 lencana menempel pada
 * kelompok yang memuat Akun & Akses; butir itu menuntut `access.manage`, yang tidak dipegang
 * Kepala HC, sehingga lencananya tidak akan pernah muncul untuknya.
 */
export function lencanaKelompok(
  group: { items: ReadonlyArray<{ key: string }> },
  lencana: string | null | undefined,
): string | undefined {
  return lencana && group.items.some((item) => item.key === "activation") ? lencana : undefined;
}

export function adminMobileItems(flat: ShellNavItem[], active: AdminNavKey): ShellNavItem[] {
  const items: ShellNavItem[] = mobileKeys.flatMap(({ key, shortLabel }) => {
    const item = flat.find((entry) => entry.key === key);
    if (!item) return [];
    const selected = key === "attendance" ? attendanceKeys.includes(active) : item.active;
    return [{ ...item, shortLabel, active: selected }];
  });
  const taken = new Set(items.map((item) => item.key));
  for (const item of flat) {
    if (items.length >= 4) break;
    if (taken.has(item.key)) continue;
    taken.add(item.key);
    items.push({ ...item, shortLabel: mobileFallbackShortLabels[item.key as AdminNavKey] ?? item.label });
  }
  return items;
}

function adminDisplayName(email: string) {
  return email.split("@")[0] || email;
}

export function AdminShell({ children, active, title, description, previewMode }: {
  children: ReactNode;
  active: AdminNavKey;
  title: string;
  description?: string;
  previewMode?: ShellPreviewMode;
}) {
  const navigate = useNavigate();
  const [session, setSession] = useState<AuthSession | null>(null);
  const [unreadNotifications, setUnreadNotifications] = useState<number | null>(null);
  // AUTH-MON-001 bagian 2: aktivasi yang berhasil muncul sendiri di panel HC, tanpa harus
  // membuka layar mana pun untuk mengetahuinya.
  const [aktivasiBaru, setAktivasiBaru] = useState<ActivationBadge | null>(null);

  useEffect(() => {
    let mounted = true;
    void getCurrentSession().then((current) => {
      if (!mounted) return;
      if (!canAccessAdminPath(current, "/admin")) { void navigate({ to: "/" }); return; }
      setSession(current);
      if (canAccessAdminPath(current, "/admin/access/aktivasi")) {
        void getActivationBadge()
          .then((value) => { if (mounted) setAktivasiBaru(value); })
          .catch(() => { if (mounted) setAktivasiBaru(null); });
      }
      if (current?.principal.principalType === "EMPLOYEE") {
        void getMyNotifications("unread", 1)
          .then((value) => { if (mounted) setUnreadNotifications(value.unreadCount); })
          .catch(() => { if (mounted) setUnreadNotifications(0); });
      }
    });
    return () => { mounted = false; };
  }, [navigate]);

  const groups = permittedGroups(session);
  const dilihat = typeof window === "undefined" ? null : window.localStorage.getItem(AKTIVASI_DILIHAT_KEY);
  const lencana = lencanaBaruAktif(aktivasiBaru, dilihat);
  const navigation: ShellNavGroup[] = groups.map((group) => ({
    label: group.label,
    badge: lencanaKelompok(group, lencana),
    items: group.items.map((item) => ({
      key: item.key,
      label: item.label,
      href: item.href,
      icon: item.icon,
      category: group.category,
      active: item.key === active,
    })),
  }));
  const flat = navigation.flatMap((group) => group.items);
  const mobileItems = adminMobileItems(flat, active);
  const activeGroup = groups.find((group) => group.items.some((item) => item.key === active));
  const email = session?.principal.email ?? "";
  const name = email ? adminDisplayName(email) : "Administrator";

  return (
    <CoreShell
      space="admin"
      canSwitchSpace={session?.principal.principalType === "EMPLOYEE"}
      user={{
        name,
        initials: name.slice(0, 2).toUpperCase(),
        detail: email || "Memuat sesi...",
        roles: ["Administrator HCIS"],
        // EMP-013 P-01: an employee who administers still reaches their own profile.
        ...(session?.principal.principalType === "EMPLOYEE" ? { profileHref: "/app/profile" } : {}),
      }}
      unreadNotifications={unreadNotifications}
      navigation={navigation}
      mobileItems={mobileItems}
      breadcrumb={["Administrasi", activeGroup?.label ?? "Ringkasan"]}
      previewMode={previewMode}
    >
      <header className="mb-6">
        <h1 className="text-2xl font-bold tracking-[-0.02em] text-brand-heading sm:text-3xl">{title}</h1>
        {description ? <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">{description}</p> : null}
      </header>
      {active === "attendance" ? <AdminDeviceAccessNote session={session} /> : null}
      {session ? children : <p>Memuat izin administrasi...</p>}
    </CoreShell>
  );
}
