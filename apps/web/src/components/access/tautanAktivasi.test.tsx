import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { KotakTautanAktivasi } from "@/components/access/KotakTautanAktivasi";
import { tandaTautan, type TautanAktivasi } from "@/components/access/tautanAktivasi";

const tautan = (ubah: Partial<TautanAktivasi> = {}): TautanAktivasi => ({
  accountId: "synthetic-account",
  url: "https://hcis.example.invalid/aktivasi/synthetic-token-1",
  expiresAt: "2099-01-01T00:00:00Z",
  message: "Assalamualaikum. Berikut tautan aktivasi akun Anda.",
  maskedPhone: "+62•••••1234",
  ...ubah,
});

/**
 * AUTH-003-WA. Kotak ini berdiri di atas daftar akun, jadi ia menderita cacat yang sama dengan
 * pemberitahuan di puncak halaman: tautannya dibuat, tetapi pemakai tidak tahu ke mana melihat.
 */
describe("AUTH-003-WA tanda tautan membedakan tiap tekanan tombol", () => {
  it("tidak bertanda ketika tidak ada tautan", () => {
    expect(tandaTautan(null)).toBeNull();
  });

  it("memberi tanda lain pada tekanan kedua untuk pegawai yang sama", () => {
    // Tekanan kedua menggugurkan tautan pertama, jadi kotaknya wajib disorot lagi.
    const pertama = tandaTautan(tautan());
    const kedua = tandaTautan(tautan({ url: "https://hcis.example.invalid/aktivasi/synthetic-token-2" }));
    expect(kedua).not.toBe(pertama);
  });

  it("memberi tanda lain ketika pindah ke pegawai lain", () => {
    expect(tandaTautan(tautan({ accountId: "synthetic-account-2" }))).not.toBe(tandaTautan(tautan()));
  });

  it("bertanda sama pada render ulang tautan yang sama", () => {
    // Pencarian, paging, dan muat ulang daftar tidak boleh merenggut pandangan pemakai.
    expect(tandaTautan(tautan())).toBe(tandaTautan(tautan()));
  });
});

describe("AUTH-003-WA kotak tautan bisa menerima fokus", () => {
  const html = renderToStaticMarkup(
    <KotakTautanAktivasi tautan={tautan()} onSalinTautan={() => undefined} onSalinPesan={() => undefined} />,
  );

  it("dapat difokuskan secara program tanpa masuk urutan tab", () => {
    // tabindex="-1": kotaknya bisa diberi fokus setelah tautan dibuat, tetapi tidak menambah
    // satu perhentian tab bagi pemakai papan ketik yang sedang menelusuri daftar.
    expect(html).toMatch(/<section[^>]*tabindex="-1"/);
  });

  it("punya nama yang terbaca ketika fokus berpindah ke sana", () => {
    expect(html).toContain('aria-labelledby="judul-tautan-aktivasi"');
    expect(html).toContain('id="judul-tautan-aktivasi"');
  });

  it("tetap memuat tautan, pesan siap kirim, dan kedua tombol salin", () => {
    expect(html).toContain("https://hcis.example.invalid/aktivasi/synthetic-token-1");
    expect(html).toContain("Assalamualaikum. Berikut tautan aktivasi akun Anda.");
    expect(html).toContain("Salin tautan");
    expect(html).toContain("Salin pesan");
    expect(html).toContain("+62•••••1234");
  });
});
