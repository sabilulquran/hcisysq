import { afterEach, describe, expect, it, vi } from "vitest";

import { swapDialogParam } from "@/components/DetailDialog";

/**
 * ATT-002 / ATT-011 §10.2a. Cacat yang ditemukan 3 Januari 2027: di Riwayat kehadiran, tombol
 * "Ajukan klarifikasi" pada rincian satu hari menutup rincian itu tetapi formulir klarifikasinya
 * tidak pernah terbuka, karena penutupan memakai `history.back()` yang dijalankan browser
 * sesudah entri formulir ditambahkan. Pindah pop-up kini terjadi di dalam satu entri riwayat.
 */
function fakeWindow(href: string, state: Record<string, unknown> | null) {
  const events: string[] = [];
  const history = {
    state,
    back: vi.fn(),
    pushState: vi.fn(),
    replaceState(next: Record<string, unknown> | null, _title: string, url: URL) {
      history.state = next;
      win.location.href = url.toString();
    },
  };
  const win = { location: { href }, history, dispatchEvent: (event: Event) => { events.push(event.type); return true; } };
  vi.stubGlobal("window", win);
  return { win, history, events };
}

describe("swapDialogParam", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("mengganti pop-up rincian hari dengan formulir klarifikasi tanpa history.back()", () => {
    const { win, history, events } = fakeWindow(
      "https://hcis.example/app/attendance?transaksi=2026-12-31",
      { key: "a1", dialog: "transaksi" },
    );

    swapDialogParam("transaksi", "klarifikasi", "2026-12-31");

    const url = new URL(win.location.href);
    expect(url.searchParams.get("transaksi")).toBeNull();
    expect(url.searchParams.get("klarifikasi")).toBe("2026-12-31");
    // Entri yang sama kini milik pop-up baru: tombol Tutup dan Back kembali ke halaman.
    expect(history.state).toEqual({ key: "a1", dialog: "klarifikasi" });
    expect(history.back).not.toHaveBeenCalled();
    expect(history.pushState).not.toHaveBeenCalled();
    expect(events).toEqual(["sq:dialog"]);
  });

  it("tidak mengaku membuka entri riwayat bila pop-up asal dibuka dari tautan", () => {
    const { win, history } = fakeWindow("https://hcis.example/app/attendance?transaksi=2026-12-31&tab=riwayat", { key: "b2" });

    swapDialogParam("transaksi", "klarifikasi", "2026-12-31");

    expect(history.state).toEqual({ key: "b2" });
    expect(new URL(win.location.href).search).toBe("?tab=riwayat&klarifikasi=2026-12-31");
  });
});
