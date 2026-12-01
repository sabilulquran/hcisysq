// The attendance screen used to stack everything at once: a five-button service row above the
// heading, a second Clock In/Out button, then Ringkasan, the overtime form, 14 days of schedule,
// the clarification list and a 30-day history whose desktop table forced 900 px. This locks the
// shape that replaced it. Synthetic data only.

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AttendancePanel, AttendanceTabList, hashForTab, tabForHash } from "@/components/attendance/AttendanceTabs";
import { EmployeeAttendanceNavigation } from "@/components/attendance/EmployeeAttendanceNavigation";
import { HISTORY_PAGE_SIZE, historyDetailLabel } from "@/pages/EmployeeAttendancePage";
import { paginationView } from "@/components/PaginationBar";

describe("bagian kehadiran: tab dari alamat", () => {
  it("membuka Pengajuan dari tautan layanan yang sudah diterbitkan", () => {
    // ATT-011 published these two; a direct link and Back must keep landing on Pengajuan.
    expect(tabForHash("#overtime")).toBe("pengajuan");
    expect(tabForHash("#clarifications")).toBe("pengajuan");
    expect(tabForHash("#pengajuan")).toBe("pengajuan");
  });

  it("membuka Jadwal dari #jadwal dan Riwayat untuk sisanya", () => {
    expect(tabForHash("#jadwal")).toBe("jadwal");
    expect(tabForHash("")).toBe("riwayat");
    expect(tabForHash("#entah")).toBe("riwayat");
  });

  it("menulis kembali alamat yang sama untuk tiap tab", () => {
    expect(hashForTab("riwayat")).toBe("");
    expect(hashForTab("jadwal")).toBe("#jadwal");
    expect(hashForTab("pengajuan")).toBe("#pengajuan");
  });

  it("memberi tablist yang bisa dijangkau keyboard", () => {
    const html = renderToStaticMarkup(<AttendanceTabList tab="riwayat" onSelect={() => undefined} />);
    expect(html).toContain('role="tablist"');
    expect(html).toContain('role="tab"');
    // Roving tabindex: the selected tab is the one Tab reaches, the arrows move between them.
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('aria-controls="panel-riwayat"');
    expect(html).toContain("focus-visible:ring-2");
    for (const label of ["Riwayat", "Jadwal", "Pengajuan"]) expect(html).toContain(`>${label}<`);
  });

  it("hanya menampilkan panel yang dipilih, dengan nama yang terbaca pembaca layar", () => {
    expect(renderToStaticMarkup(<AttendancePanel tab="riwayat" value="jadwal"><p>x</p></AttendancePanel>)).toBe("");
    const open = renderToStaticMarkup(<AttendancePanel tab="jadwal" value="jadwal"><p>isi</p></AttendancePanel>);
    expect(open).toContain('role="tabpanel"');
    expect(open).toContain('aria-labelledby="tab-jadwal"');
    expect(open).toContain("isi");
  });
});

describe("riwayat 30 hari: daftar ringkas berhalaman", () => {
  it("memakai halaman seminggu, bukan 30 baris sekaligus", () => {
    expect(HISTORY_PAGE_SIZE).toBe(7);
    const view = paginationView(1, HISTORY_PAGE_SIZE, 30);
    expect(view.totalPages).toBe(5);
    expect([view.start, view.end]).toEqual([1, 7]);
    const last = paginationView(5, HISTORY_PAGE_SIZE, 30);
    expect([last.start, last.end]).toEqual([29, 30]);
    expect(last.atLast).toBe(true);
  });
});

describe("tombol rincian pada baris riwayat", () => {
  // Tombolnya sempat berbunyi "Lihat hari ini" pada setiap baris, termasuk tanggal lampau,
  // sehingga namanya menjanjikan hari ini padahal membuka tanggal baris itu.
  it("menyebut tanggal baris, bukan hari ini", () => {
    const label = historyDetailLabel("2026-11-25", 2);
    expect(label).toContain("25 Nov 2026");
    expect(label).not.toContain("hari ini");
  });

  it("menyertakan jumlah scan hanya bila ada", () => {
    expect(historyDetailLabel("2026-11-25", 2)).toContain("2 scan");
    expect(historyDetailLabel("2026-11-22", 0)).not.toContain("scan");
    expect(historyDetailLabel("2026-11-22", null)).not.toContain("scan");
  });

  it("memuat label yang terlihat di dalam nama yang terbaca (WCAG 2.5.3)", () => {
    expect(historyDetailLabel("2026-11-25", 2).startsWith("Lihat rincian")).toBe(true);
  });
});

describe("navigasi layanan kehadiran", () => {
  // Baris lima pill membungkus menjadi tiga baris setinggi 166px di layar 342px dan mendorong
  // judul layar transaksi ke y283, sehingga aksi utamanya jatuh jauh di bawah lipatan. Kelima
  // tujuannya tetap ada di /app/attendance, jadi layar transaksi cukup membawa jalan kembali.
  it("hanya membawa satu jalan kembali ke Kehadiran", () => {
    const html = renderToStaticMarkup(<EmployeeAttendanceNavigation />);
    expect(html).toContain('aria-label="Kembali ke kehadiran"');
    expect(html).toContain('href="/app/attendance"');
    expect(html.match(/href=/g)).toHaveLength(1);
    expect(html).not.toContain("overflow-x-auto");
  });
});
