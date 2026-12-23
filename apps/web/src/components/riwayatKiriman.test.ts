import { describe, expect, it } from "vitest";

import { kalimatKiriman, nadaKiriman, type KirimanSurel } from "./riwayatKiriman";

/** HUB-IMPL-028 §5: kalimatnya harus jujur tentang apa yang benar-benar diketahui. */

const dasar: KirimanSurel = {
  id: "1",
  kind: "activation",
  toMasked: "pe•••@co•••.test",
  transport: "smtp",
  status: "sent",
  serverReply: "250 OK",
  errorCode: "250",
  occurredAt: "2026-12-19T05:00:00.000Z",
};

describe("kalimatKiriman", () => {
  it("tidak pernah menyebut penyerahan ke Akun SQ sebagai 'terkirim'", () => {
    const kalimat = kalimatKiriman({ ...dasar, transport: "keycloak", status: "handed_to_keycloak" });
    expect(kalimat).toContain("Diserahkan");
    expect(kalimat).not.toContain("terkirim");
    expect(kalimat).toContain("tidak terlihat dari sini");
  });

  it("membedakan diterima server surat kita dari sampai ke kotak masuk pegawai", () => {
    // Keluhan owner 22 Des 2026: satu surel dijawab 250 OK dan tetap tidak pernah sampai.
    const kalimat = kalimatKiriman(dasar);
    expect(kalimat).toContain("Server surat kita menerima");
    expect(kalimat).toContain("belum berarti sampai");
    expect(kalimat).toContain("spam");
  });

  it("menyebut kodenya ketika server menolak", () => {
    const kalimat = kalimatKiriman({ ...dasar, status: "rejected", errorCode: "550" });
    expect(kalimat).toContain("(550)");
    expect(kalimat).toContain("kirim ulang");
  });

  it("menandai penolakan dan kegagalan sebagai buruk", () => {
    expect(nadaKiriman({ ...dasar, status: "rejected" })).toBe("buruk");
    expect(nadaKiriman({ ...dasar, status: "failed" })).toBe("buruk");
    expect(nadaKiriman({ ...dasar, transport: "keycloak", status: "handed_to_keycloak" })).toBe("belum-pasti");
  });

  it("tidak menghijaukan surel yang baru diterima server surat kita", () => {
    // Hijau terbaca "sampai", dan itulah yang membuat HC berhenti mencari. Yang diketahui hanya
    // bahwa server surat kita menerimanya; sisanya tidak tercatat di mana pun.
    expect(nadaKiriman(dasar)).toBe("belum-pasti");
  });
});
