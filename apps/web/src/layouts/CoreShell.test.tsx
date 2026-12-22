import { Clock3, Home } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CoreShell, type ShellNavGroup, type ShellNavItem } from "@/layouts/CoreShell";

/**
 * UX-NAV-001 (keputusan owner 22 Des 2026): setiap aplikasi staf SQ Suite berdiri di atas
 * navigasinya sendiri — sidebar di desktop, bilah navigasi bawah di ponsel, paling banyak lima
 * tujuan dengan "Lainnya" sebagai yang kelima. Di HCIS keduanya digambar `CoreShell`, satu rangka
 * untuk ruang pegawai dan ruang administrasi, jadi aturannya diuji di sini sekali untuk keduanya.
 *
 * Penjagaan statis atas rangka mana pun ada di `src/app-shell.test.ts`.
 */

const user = { name: "Pengguna Sintetis", initials: "PS", detail: "Staf · Unit Sintetis", roles: ["Staf"] };

function item(key: string, label: string, href: string): ShellNavItem {
  return { key, label, href, icon: key === "home" ? Home : Clock3 };
}

const navigation: ShellNavGroup[] = [
  { label: null, items: [item("home", "Beranda", "/app")] },
  {
    label: "Pekerjaan",
    items: [
      item("a", "Tujuan A", "/app/a"),
      item("b", "Tujuan B", "/app/b"),
      item("c", "Tujuan C", "/app/c"),
      item("d", "Tujuan D", "/app/d"),
      item("e", "Tujuan E", "/app/e"),
    ],
  },
];

function render(space: "admin" | "workspace", mobileItems: ShellNavItem[]) {
  return renderToStaticMarkup(
    <CoreShell
      space={space}
      canSwitchSpace={false}
      user={user}
      unreadNotifications={0}
      navigation={navigation}
      mobileItems={mobileItems}
    >
      <div>Konten</div>
    </CoreShell>,
  );
}

const empatTujuan = [
  item("home", "Beranda", "/app"),
  item("a", "Tujuan A", "/app/a"),
  item("b", "Tujuan B", "/app/b"),
  item("c", "Tujuan C", "/app/c"),
];

describe("UX-NAV-001 sidebar desktop", () => {
  for (const space of ["workspace", "admin"] as const) {
    it(`ruang ${space} menggambar sidebar tetap yang menampung seluruh tujuan`, () => {
      const html = render(space, empatTujuan);
      const label = space === "admin" ? "Navigasi Administrator HCIS" : "Navigasi utama pegawai";

      expect(html).toContain(`aria-label="${label}"`);
      // Tersembunyi di ponsel (bilah bawah yang bekerja di sana), tetap terlihat dari md,
      // dan melebar berlabel di lg — pola yang sama dengan AppShell SQ Hub.
      expect(html).toMatch(/<aside class="[^"]*hidden[^"]*w-14[^"]*md:block[^"]*lg:w-sidebar/);
      // Sidebar memuat setiap tujuan, bukan hanya yang masuk bilah bawah.
      const sidebar = html.split("<aside")[1]?.split("</aside>")[0] ?? "";
      for (const href of ["/app", "/app/a", "/app/b", "/app/c", "/app/d", "/app/e"]) {
        expect(sidebar).toContain(`href="${href}"`);
      }
      // Judul kelompok hanya muncul saat sidebar melebar; ikonnya tetap punya nama terbaca.
      expect(sidebar).toContain("Pekerjaan");
      expect(sidebar).toContain('title="Tujuan E"');
    });
  }
});

describe("UX-NAV-001 bilah navigasi bawah di ponsel", () => {
  for (const space of ["workspace", "admin"] as const) {
    it(`ruang ${space} memberi paling banyak lima slot, "Lainnya" di slot kelima`, () => {
      const html = render(space, empatTujuan);
      const label = space === "admin" ? "Navigasi mobile administrator" : "Navigasi mobile pegawai";
      const bar = html.split(`aria-label="${label}"`)[1]?.split("</nav>")[0] ?? "";

      expect(bar).not.toEqual("");
      expect(bar.match(/href=/g) ?? []).toHaveLength(4);
      expect(bar.match(/<button/g) ?? []).toHaveLength(1);
      expect(bar).toContain(">Lainnya<");
      // Bilahnya milik ponsel saja; dari md sidebar yang bekerja.
      expect(html).toContain('<div class="md:hidden">');
    });
  }

  it("tidak pernah melebihi lima slot meski diberi lebih dari empat tujuan", () => {
    const html = render("workspace", [...empatTujuan, item("d", "Tujuan D", "/app/d")]);
    const bar = html.split('aria-label="Navigasi mobile pegawai"')[1]?.split("</nav>")[0] ?? "";

    expect(bar.match(/href=/g) ?? []).toHaveLength(4);
    expect(bar).not.toContain('href="/app/d"');
  });

  it("menghormati area aman ponsel dan tidak menutupi isi terakhir halaman", () => {
    const html = render("workspace", empatTujuan);

    expect(html).toContain("env(safe-area-inset-bottom)");
    // Ruang bawah konten di ponsel (pb-32 = 8rem) lebih tinggi daripada bilahnya, jadi baris
    // terakhir sebuah daftar tetap terbaca; dari md ruang itu dikembalikan.
    expect(html).toMatch(/<main class="[^"]*pb-32[^"]*md:pb-12/);
  });

  it("tujuan yang tidak masuk bilah tetap terjangkau dari lembar Lainnya", () => {
    const html = renderToStaticMarkup(
      <CoreShell
        space="workspace"
        canSwitchSpace={false}
        user={user}
        unreadNotifications={0}
        navigation={navigation}
        mobileItems={empatTujuan}
        previewMode="more"
      >
        <div>Konten</div>
      </CoreShell>,
    );
    const sheet = html.split('role="dialog"')[1] ?? "";

    expect(sheet).toContain('href="/app/d"');
    expect(sheet).toContain('href="/app/e"');
    // Yang sudah ada di bilah tidak diulang di dalam lembar.
    expect(sheet).not.toContain('href="/app/a"');
  });
});
