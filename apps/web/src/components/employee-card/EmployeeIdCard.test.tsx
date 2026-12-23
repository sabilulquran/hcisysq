// EMP-012 D-12/D-15: page sizes of the printed card. Synthetic values only.

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CARD_BLEED_HEIGHT_MM, CARD_BLEED_WIDTH_MM, EmployeeIdCardBack, EmployeeIdCardFront } from "./EmployeeIdCard";

const card = {
  fullName: "Pegawai Contoh", employeeNumber: "0000", positionTitle: "Guru", unitName: "Unit Contoh",
  validUntil: "2028-12-31", verifyCode: "7Q2M9XPA4K", cardNumber: "KP-2612-0001", edition: 1,
  issuedAt: "2026-12-23T02:00:00Z", signerName: "Ketua Contoh", signerTitle: "Ketua Yayasan",
};
const origin = "https://hcis.example.test";
const sides = (bleed: boolean) => [
  renderToStaticMarkup(<EmployeeIdCardFront card={card} origin={origin} bleed={bleed} />),
  renderToStaticMarkup(<EmployeeIdCardBack card={card} bleed={bleed} />),
];
const outer = (html: string) => /<section[^>]*>/.exec(html)![0];

describe("EMP-012 printed card", () => {
  it("D-12: without bleed each side is exactly the card", () => {
    for (const html of sides(false)) {
      expect(outer(html)).toContain("width:calc(var(--card-u) * 54);height:calc(var(--card-u) * 85.6)");
    }
  });

  it("D-15: with bleed each side is 58 × 90 mm with the whole card centred in it", () => {
    expect([CARD_BLEED_WIDTH_MM, Math.round(CARD_BLEED_HEIGHT_MM * 10) / 10]).toEqual([58, 90]);
    for (const html of sides(true)) {
      expect(outer(html)).toContain("width:calc(var(--card-u) * 58);height:calc(var(--card-u) * 90)");
      expect(html).toContain("left:calc(var(--card-u) * 2);top:calc(var(--card-u) * 2.2)");
    }
  });
});
