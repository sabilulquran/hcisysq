import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AppShell, EmployeeHumanCapitalNavigation, attendanceNavState, isAttendancePath } from "@/layouts/AppShell";
import { AdminDeviceAccessNote, AdminNavigation } from "@/layouts/AdminShell";
import { EmployeeAttendanceNavigation } from "@/components/attendance/EmployeeAttendanceNavigation";
import { AttendanceAdvancedLinks, AttendanceAdvancedNotice, AttendanceSectionTabs } from "@/components/attendance/workforce/AttendanceWorkforceShell";
import { DeviceDetailNavigation } from "@/components/attendance/device-admin/DeviceDetailShell";
import { SavedFilterBar } from "@/components/attendance/device-admin/SavedFilterBar";
import { employeeServices, getEmployeeService } from "@/lib/employeeServices";
import { getAdminService, lockedNote } from "@/lib/adminServices";
import { AdminServiceTile } from "@/pages/AdminServicesPage";
import { canOpenAvailableAdminService } from "@/pages/AdminComingSoonPage";
import type { AuthSession } from "@/types/hcis";

const employee = { name: "Synthetic Employee", initials: "SE", position: "Staff", unit: "Synthetic Unit" };
const session = (permissions: string[]): AuthSession => ({
  principal: { id: "synthetic", email: "synthetic@example.invalid", principalType: "EMPLOYEE" },
  expiresAt: "2099-01-01T00:00:00Z", authorization: { organizationPermissions: permissions },
});

describe("employee attendance discoverability", () => {
  // The transaction screens carry one way back to Kehadiran, where Riwayat, Jadwal, Pengajuan,
  // Clock In/Out and Tukar Shift all live. The five-pill row they used to carry wrapped to three
  // rows on a 342 px phone and pushed the screen's own action below the fold.
  it.each(["Clock In/Out", "Tukar Shift"])("offers one way back to Kehadiran from %s, with the mobile destinations intact", (activeItem) => {
    const html = renderToStaticMarkup(<AppShell user={employee} activeItem={activeItem}><p>Synthetic content</p></AppShell>);
    expect(html).toContain('aria-label="Kembali ke kehadiran"');
    expect(html).not.toContain('aria-label="Layanan kehadiran pegawai"');
    expect(html).toContain('href="/app/attendance"');
    const mobile = html.split('aria-label="Navigasi mobile pegawai"')[1]?.split("</nav>")[0] ?? "";
    expect(mobile.match(/href=/g)).toHaveLength(4);
    expect(mobile).toContain(">Lainnya<");
  });

  // The attendance page carries these destinations itself (one primary Clock In/Out, Tukar Shift
  // and Tugas Luar beside it, and tabs for Riwayat, Jadwal and Pengajuan), so repeating the service
  // row above its heading put a second Clock In/Out on the screen and crowded out the summary.
  it("drops the service row on /app/attendance without losing the destinations", () => {
    const html = renderToStaticMarkup(<AppShell user={employee} activeItem="Kehadiran"><p>Synthetic content</p></AppShell>);
    expect(html).not.toContain('aria-label="Layanan kehadiran pegawai"');
    expect(html).toContain('href="/app/attendance/clock"');
    const mobile = html.split('aria-label="Navigasi mobile pegawai"')[1]?.split("</nav>")[0] ?? "";
    expect(mobile.match(/href=/g)).toHaveLength(4);
  });

  // ATT-006-UX3: three attendance rows in the sidebar repeated what /app/attendance already shows
  // as buttons. Tukar Shift leaves the sidebar; it stays reachable from Kehadiran and Semua Layanan.
  it("keeps one attendance pair in the sidebar and Tukar Shift out of it", () => {
    const html = renderToStaticMarkup(<AppShell user={employee} activeItem="Kehadiran"><p>Synthetic content</p></AppShell>);
    const sidebar = html.split('aria-label="Navigasi utama pegawai"')[1]?.split("</aside>")[0] ?? "";
    expect(sidebar).toContain('href="/app/attendance"');
    expect(sidebar).toContain('href="/app/attendance/clock"');
    expect(sidebar).not.toContain('href="/app/attendance/shift-swap"');
    expect(getEmployeeService("shift-swap")?.href).toBe("/app/attendance/shift-swap");
  });

  // ATT-006-UX3: a page under /app/attendance with a label of its own (Tukar Shift, Tugas Luar &
  // WFH) used to leave no menu marked and no way back. These renders run without `window`, so they
  // exercise the `activeItem` fallback; the path rule itself is covered by `attendanceNavState`
  // below, which is where the interesting cases live.
  it.each([
    ["Tukar Shift", "/app/attendance/shift-swap"],
    ["Tugas Luar & WFH", "/app/attendance/arrangements"],
  ])("marks Kehadiran and offers the way back on %s", (activeItem) => {
    const html = renderToStaticMarkup(<AppShell user={employee} activeItem={activeItem}><p>Synthetic content</p></AppShell>);
    expect(html).toContain('aria-label="Kembali ke kehadiran"');
    expect(html).toMatch(/href="\/app\/attendance" title="Kehadiran" aria-current="page"/);
    const mobile = html.split('aria-label="Navigasi mobile pegawai"')[1]?.split("</nav>")[0] ?? "";
    expect(mobile).toMatch(/href="\/app\/attendance" aria-current="page"/);
  });

  // Lembur Tim is a supervisor screen that lives in Tugas, not an employee attendance screen,
  // even though its path sits under /app/attendance.
  it("leaves Lembur Tim out of the Kehadiran group", () => {
    const html = renderToStaticMarkup(<AppShell user={employee} activeItem="Lembur Tim"><p>Synthetic content</p></AppShell>);
    expect(html).not.toContain('aria-label="Kembali ke kehadiran"');
    expect(html).not.toMatch(/href="\/app\/attendance" title="Kehadiran" aria-current="page"/);
  });

  /**
   * ATT-006-UX3: the rule the shell really runs in a browser. The component renders here without
   * `window`, so these go at the function directly — otherwise the path branch ships untested, and
   * the first version of it read `/app/attendance-resolution` as an attendance screen.
   */
  describe("attendanceNavState", () => {
    it("treats /app/attendance and its children as the Kehadiran section", () => {
      expect(attendanceNavState("/app/attendance", "Kehadiran")).toEqual({ currentPath: "/app/attendance", attendanceActive: true });
      expect(attendanceNavState("/app/attendance/clock", "Clock In/Out")).toEqual({ currentPath: "/app/attendance/clock", attendanceActive: true });
      expect(attendanceNavState("/app/attendance/shift-swap", "Tukar Shift")).toEqual({ currentPath: "/app/attendance/shift-swap", attendanceActive: true });
      expect(attendanceNavState("/app/attendance/arrangements", "Tugas Luar & WFH")).toEqual({ currentPath: "/app/attendance/arrangements", attendanceActive: true });
    });

    // A sibling route, not a child: without the "/" boundary it matched the prefix and lit two
    // menu rows at once while injecting a back link the reader never asked for.
    it("does not claim /app/attendance-resolution, a route of its own", () => {
      expect(attendanceNavState("/app/attendance-resolution", "Cuti & Izin")).toEqual({ currentPath: null, attendanceActive: false });
      expect(isAttendancePath("/app/attendance-resolution")).toBe(false);
      expect(isAttendancePath("/app/attendance")).toBe(true);
      expect(isAttendancePath("/app/attendance/clock")).toBe(true);
    });

    it("reads a trailing slash as the section's own screen, not a child", () => {
      expect(attendanceNavState("/app/attendance/", "Kehadiran")).toEqual({ currentPath: "/app/attendance", attendanceActive: true });
    });

    it("keeps Lembur Tim out, by path and by label", () => {
      expect(attendanceNavState("/app/attendance/team-overtime", "Lembur Tim")).toEqual({ currentPath: "/app/attendance/team-overtime", attendanceActive: false });
      expect(attendanceNavState(null, "Lembur Tim")).toEqual({ currentPath: null, attendanceActive: false });
    });

    // Without a readable path (server rendering) the screen's own label decides, and a label that
    // names no attendance screen must not fall through to Kehadiran.
    it("falls back to the screen label, and to nothing when it names no attendance screen", () => {
      expect(attendanceNavState(null, "Tukar Shift")).toEqual({ currentPath: "/app/attendance/shift-swap", attendanceActive: true });
      expect(attendanceNavState(null, "Beranda")).toEqual({ currentPath: null, attendanceActive: false });
      expect(attendanceNavState("/app/leave", "Cuti & Izin")).toEqual({ currentPath: null, attendanceActive: false });
    });
  });
  it("keeps the way back reachable, without a horizontal scroll strip", () => {
    const html = renderToStaticMarkup(<EmployeeAttendanceNavigation />);
    expect(html).toContain('href="/app/attendance"');
    // No pill repeats the screen the reader is already on.
    expect(html).not.toContain("aria-current");
    expect(html).not.toContain("overflow-x-auto");
    expect(html).toContain("min-h-11");
  });
  it("keeps Persetujuan discoverable in the desktop shell without page-specific role hints", () => {
    const html = renderToStaticMarkup(
      <AppShell user={employee} activeItem="Beranda"><p>Synthetic content</p></AppShell>,
    );
    const desktop = html.split('aria-label="Navigasi mobile pegawai"')[0] ?? html;
    expect(desktop).toContain('href="/app/approvals"');
  });

  it("keeps Human Capital tasks discoverable on mobile from backend-derived permissions", () => {
    const actor = session(["leave.validate", "attendance.resolution.manage"]);
    const html = renderToStaticMarkup(
      <EmployeeHumanCapitalNavigation session={actor} activeItem="Validasi Cuti" mobile />,
    );
    expect(html).toContain('aria-label="Tugas Human Capital"');
    expect(html).toContain('href="/app/hc/leave"');
    expect(html).toContain('href="/app/hc/planned-leave"');
    expect(html).toContain('href="/app/hc/attendance-resolution"');
    expect(html).toContain("lg:hidden");
  });

  it("links implemented services to real routes, reminders included (NOTIF-003)", () => {
    expect(getEmployeeService("overtime")?.stage).toBe("available");
    expect(getEmployeeService("overtime")?.href).toBe("/app/attendance#overtime");
    expect(getEmployeeService("attendance-clarification")?.href).toBe("/app/attendance#clarifications");
    expect(getEmployeeService("shift-swap")?.href).toBe("/app/attendance/shift-swap");
    expect(getEmployeeService("notifications")?.stage).toBe("available");
    expect(getEmployeeService("notifications")?.href).toBe("/app/notifications");
    expect(getEmployeeService("reminders")?.stage).toBe("available");
    expect(getEmployeeService("clock-in")?.details ?? []).not.toContain("Face recognition");
  });

  // ATT-006-UX3: "Kehadiran", "Jadwal & Shift" and "Keterlambatan" were three cards opening the
  // same page. One card now, with the old keys still resolving to it so links keep working.
  it("offers one Kehadiran Saya card and keeps the retired keys resolvable", () => {
    const attendanceCards = employeeServices.filter((service) => service.href === "/app/attendance");
    expect(attendanceCards).toHaveLength(1);
    expect(attendanceCards[0]!.key).toBe("attendance");
    expect(attendanceCards[0]!.label).toBe("Kehadiran Saya");
    expect(attendanceCards[0]!.featureIds).toEqual(expect.arrayContaining(["ATT-001", "ATT-003", "ATT-007"]));
    for (const retired of ["work-schedule", "lateness"]) {
      expect(getEmployeeService(retired)?.key).toBe("attendance");
      expect(getEmployeeService(retired)?.href).toBe("/app/attendance");
    }
  });

  // ATT-006-UX3: swapping with a colleague and changing one's own schedule are different asks;
  // the labels have to say which is which, and each screen has to point at the other.
  it("separates Tukar Shift from Ubah Jadwal in the catalogue", () => {
    expect(getEmployeeService("shift-swap")?.label).toBe("Tukar Shift dengan Rekan");
    expect(getEmployeeService("work-arrangements")?.label).toBe("Tugas Luar, WFH & Ubah Jadwal");
    expect(getEmployeeService("work-arrangements")?.href).toBe("/app/attendance/arrangements");
    // Personal overtime, not the supervisor's queue, which keeps its own route.
    expect(getEmployeeService("overtime")?.label).toBe("Lembur Saya");
    expect(getEmployeeService("overtime")?.href).toBe("/app/attendance#overtime");
  });
});

describe("HC and device-operator navigation", () => {
  it("keeps implemented admin attendance modules out of Coming Soon", () => {
    expect(getAdminService("shift-exchange")?.stage).toBe("available");
    expect(getAdminService("shift-exchange")?.href).toBe("/admin/attendance/schedules/swaps");
    expect(getAdminService("adms")?.stage).toBe("available");
    expect(getAdminService("adms")?.href).toBe("/admin/attendance/adms");
    expect(getAdminService("mobile-attendance")?.details ?? []).not.toContain("Face recognition");
  });

  it("wraps ADMS detail tabs and hides links that the session cannot open", () => {
    const readOnly = renderToStaticMarkup(
      <DeviceDetailNavigation
        baseHref="/admin/attendance/devices/synthetic-device"
        section="overview"
        session={session(["attendance.devices.read"])}
      />,
    );
    expect(readOnly).toContain("flex-wrap");
    expect(readOnly).not.toContain("overflow-x-auto");
    expect(readOnly).not.toContain("/biometrics");
    expect(readOnly).not.toContain("/settings");
    expect(readOnly).not.toContain("/operations");
    expect(readOnly).not.toContain("/diagnostics");

    const hcAdmin = renderToStaticMarkup(
      <DeviceDetailNavigation
        baseHref="/admin/attendance/devices/synthetic-device"
        section="settings"
        session={session([
          "attendance.devices.read",
          "attendance.devices.configure",
          "attendance.devices.operate",
          "attendance.devices.export",
        ])}
      />,
    );
    expect(hcAdmin).toContain("/settings");
    expect(hcAdmin).not.toContain("/operations");
    expect(hcAdmin).not.toContain("/diagnostics");
    expect(hcAdmin).not.toContain("/biometrics");
  });

  it("keeps legacy available-service redirects permission-aware", () => {
    const adms = getAdminService("adms")!;
    expect(canOpenAvailableAdminService(adms, session(["employees.manage"]))).toBe(false);
    expect(canOpenAvailableAdminService(adms, session(["attendance.devices.read"]))).toBe(true);

    const shift = getAdminService("shift-exchange")!;
    expect(canOpenAvailableAdminService(shift, session(["attendance.shift_swap.manage"]))).toBe(true);
    expect(canOpenAvailableAdminService(shift, session(["attendance.schedule.manage"]))).toBe(false);
  });

  it("keeps available admin modules linked to operational GUI and permission-aware", () => {
    const shift = getAdminService("shift-exchange")!;
    const open = renderToStaticMarkup(<AdminServiceTile service={shift} canOpen />);
    expect(open).toContain('href="/admin/attendance/schedules/swaps"');
    expect(open).toContain("Tersedia");
    expect(open).not.toContain("Belum tersedia");

    const locked = renderToStaticMarkup(<AdminServiceTile service={getAdminService("adms")!} canOpen={false} />);
    expect(locked).not.toContain('href="/admin/attendance/adms"');
    expect(locked).toContain("akun ini belum memiliki akses");
  });

  it("names the roles that open a locked module instead of only refusing", () => {
    // PAY-003: payroll is deliberately outside the HC roles, so an HC admin who
    // finds the card locked has to be told which role to ask for.
    const payroll = renderToStaticMarkup(<AdminServiceTile service={getAdminService("payroll")!} canOpen={false} />);
    expect(payroll).toContain("Kepala Human Capital");
    expect(payroll).toContain("Direktur");
    expect(payroll).toContain("Kepala Keuangan");
    expect(payroll).toContain("administrator akses");

    // A module with no role list keeps the short sentence.
    expect(lockedNote(getAdminService("adms")!)).toBe("Tersedia di HCIS · akun ini belum memiliki akses");
  });

  it("keeps read-only ADMS saved filters non-mutating", () => {
    const html = renderToStaticMarkup(
      <SavedFilterBar deviceId="synthetic-device" viewKey="transactions" criteria={{ query: "" }} onApply={() => undefined} canManage={false} />,
    );
    expect(html).toContain("Hanya dapat dilihat");
    expect(html).not.toContain(">Hapus<");
    expect(html).not.toContain(">Simpan<");
    expect(html).toContain(">Terapkan<");
  });

  it.each([false, true])("shows HC shift approval in compact=%s without granting ADMS", (compact) => {
    const html = renderToStaticMarkup(<AdminNavigation active="attendance-schedules" session={session(["attendance.shift_swap.manage"])} compact={compact} />);
    // ATT-011: the Jadwal entry opens the only tab this account can load.
    expect(html).toContain('href="/admin/attendance/schedules/swaps"');
    expect(html).not.toContain('href="/admin/attendance/schedules"');
    // Sidebars hold navigation only; the device note is shown in page content instead.
    expect(html).not.toContain("Mesin Fingerprint belum dapat dibuka");
    expect(renderToStaticMarkup(<AdminDeviceAccessNote session={session(["attendance.shift_swap.manage"])} />)).toContain("Mesin Fingerprint belum dapat dibuka");
    expect(renderToStaticMarkup(<AdminDeviceAccessNote session={session(["attendance.devices.read"])} />)).toBe("");
    expect(html).not.toContain('href="/admin/attendance/devices"');
    expect(html).not.toContain('href="/admin/attendance/adms"');
  });
  it("offers one ADMS management entry to a device reader", () => {
    const html = renderToStaticMarkup(<AdminNavigation active="attendance-adms" session={session(["attendance.devices.read"])} />);
    expect(html).toContain('href="/admin/attendance/adms"');
    expect(html).toContain("Mesin Fingerprint");
    expect(html).not.toContain('href="/admin/attendance/devices"');
    expect(html).not.toContain('href="/admin/attendance/adms/transactions"');
    expect(html).not.toContain('href="/admin/attendance/schedules/swaps"');
    expect(html).not.toContain('href="/admin/attendance"');
  });
  it("wraps permitted workspace links and fails closed before session resolution", () => {
    const unresolved = renderToStaticMarkup(<AttendanceSectionTabs tab="swaps" session={null} />);
    expect(unresolved).not.toContain("href=");
    // A single reachable tab needs no sub-navigation.
    expect(renderToStaticMarkup(<AttendanceSectionTabs tab="swaps" session={session(["attendance.shift_swap.manage"])} />)).toBe("");
    const html = renderToStaticMarkup(<AttendanceSectionTabs tab="swaps" session={session(["attendance.shift_swap.manage", "attendance.schedule.manage"])} />);
    expect(html).toContain("flex-wrap");
    expect(html).not.toContain("overflow-x-auto");
    expect(html).toContain('href="/admin/attendance/schedules/swaps"');
    expect(html).toContain('href="/admin/attendance/schedules/calendar"');
    // ATT-011-8: the old screens are not tabs any more.
    expect(html).not.toContain('href="/admin/attendance/schedules/dates"');
    expect(html).not.toContain('href="/admin/attendance/schedules"');
    expect(html).not.toContain('href="/admin/attendance/settings/locations"');
  });

  it("ATT-011-8: a read-only advanced page marks Kalender as the current Jadwal tab", () => {
    const html = renderToStaticMarkup(<AttendanceSectionTabs tab="dates" session={session(["attendance.shift_swap.manage", "attendance.schedule.manage"])} />);
    expect(html).toMatch(/href="\/admin\/attendance\/schedules\/calendar" aria-current="page"/);
    expect(html).not.toContain('href="/admin/attendance/schedules/dates"');
    expect(renderToStaticMarkup(<AttendanceAdvancedNotice />)).toContain("Tampilan lanjutan — baca saja.");
    const links = renderToStaticMarkup(<AttendanceAdvancedLinks views={[{ key: "patterns", label: "Pola jadwal (lama)", href: "/admin/attendance/schedules" }]} />);
    expect(links).toContain('href="/admin/attendance/schedules"');
    expect(renderToStaticMarkup(<AttendanceAdvancedLinks views={[]} />)).toBe("");
  });
});
