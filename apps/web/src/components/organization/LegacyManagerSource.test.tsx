import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LegacyManagerSourceNote, legacyManagerEditable } from "./LegacyManagerSource";

const boss = { employeeId: "boss-1", employeeNumber: "SQ-100", fullName: "Kepala Sintetis" };

describe("ORG-004 D-R11 sumber atasan langsung", () => {
  it("tanpa managerSource (API lama) tidak menampilkan apa pun dan form tetap ada", () => {
    expect(renderToStaticMarkup(<LegacyManagerSourceNote source={undefined} />)).toBe("");
    expect(legacyManagerEditable(undefined)).toBe(true);
  });

  it("LEGACY penuh: tidak ada catatan, kolom lama tetap dapat diubah", () => {
    const source = { asOf: "2026-12-04", legacyReadBy: ["leave.annual", "OVERTIME"], superseded: false, structural: null };
    expect(renderToStaticMarkup(<LegacyManagerSourceNote source={source} />)).toBe("");
    expect(legacyManagerEditable(source)).toBe(true);
  });

  it("mode campuran: menyebut atasan dari bagan dan alur yang masih membaca kolom lama", () => {
    const source = {
      asOf: "2026-12-04", legacyReadBy: ["OVERTIME", "TRIP"], superseded: false,
      structural: { manager: boss, unresolvedCode: null },
    };
    const html = renderToStaticMarkup(<LegacyManagerSourceNote source={source} />);
    expect(html).toContain("Cuti Tahunan memakai bagan: Kepala Sintetis · SQ-100");
    expect(html).toContain("Lembur, Perjalanan Dinas");
    expect(legacyManagerEditable(source)).toBe(true);
  });

  it("semua alur STRUCTURE: atasan dari bagan, form lama disembunyikan", () => {
    const source = { asOf: "2026-12-04", legacyReadBy: [], superseded: true, structural: { manager: boss, unresolvedCode: null } };
    const html = renderToStaticMarkup(<LegacyManagerSourceNote source={source} />);
    expect(html).toContain("Dari bagan organisasi: Kepala Sintetis · SQ-100");
    expect(html).toContain("tidak dapat diubah");
    expect(legacyManagerEditable(source)).toBe(false);
  });

  it("bagan belum menunjuk atasan: dikatakan terus terang, tidak jatuh ke kolom lama", () => {
    const source = { asOf: "2026-12-04", legacyReadBy: [], superseded: true, structural: { manager: null, unresolvedCode: "AUTHORITY_NOT_CONFIGURED" } };
    expect(renderToStaticMarkup(<LegacyManagerSourceNote source={source} />)).toContain("Bagan belum menunjuk atasan");
  });
});
