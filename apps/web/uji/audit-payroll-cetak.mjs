/**
 * Audit kelompok Payroll dan Cetak pada satu lebar layar.
 *
 * Hanya membaca tampilan: tidak ada payrun, approve, submit, atau kirim ke printer.
 * Pratinjau cetak dibuat dengan emulasi media `print` di browser.
 *
 *   node apps/web/uji/audit-payroll-cetak.mjs 376 [label]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const lebar = Number(process.argv[2] ?? 376);
const label = process.argv[3] ?? "terisi";

const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();
const ids = JSON.parse(readFileSync(join(DIR, "id-uji.json"), "utf8"));

const RUTE = [
  { nama: "/admin/payroll", jalur: "/admin/payroll" },
  { nama: "/admin/payroll/$periodId", jalur: `/admin/payroll/${ids.periodId}` },
  { nama: "/admin/payroll/reference", jalur: "/admin/payroll/reference" },
  { nama: "/admin/payroll/pph21-annual", jalur: "/admin/payroll/pph21-annual" },
  // Dua rute cetak diperiksa dua kali: tanpa parameter (penjagaan) dan dengan
  // parameter sintetis (jalur isi).
  { nama: "/admin/attendance/reports/print (tanpa parameter)", jalur: "/admin/attendance/reports/print", cetak: true, bolehTanpaJudul: true },
  { nama: "/admin/attendance/reports/print", jalur: "/admin/attendance/reports/print?from=2026-10-01&to=2026-10-31&model=daily_grid", cetak: true, bolehTanpaJudul: true },
  { nama: "/admin/employee-cards/print (tanpa parameter)", jalur: "/admin/employee-cards/print", cetak: true, bolehTanpaJudul: true },
  { nama: "/admin/employee-cards/print", jalur: `/admin/employee-cards/print?cardIds=${ids.cardId ?? ""}`, cetak: true, bolehTanpaJudul: true },
];

function siap(opsi) {
  const main = document.querySelector("main");
  if (!main) return false;
  // Lembar cetak sengaja tanpa judul halaman; penanda siapnya teks apa pun di dalamnya.
  if (opsi?.bolehTanpaJudul) {
    if (!(main.innerText ?? "").trim()) return false;
  } else if (!main.querySelector("h1, h2")) {
    return false;
  }
  return ![...main.querySelectorAll("*")].some((el) =>
    el.children.length === 0 && typeof el.innerText === "string"
    && /^(Memuat|Menyiapkan)\b/.test(el.innerText.trim()) && el.innerText.trim().length < 80);
}

function potret() {
  const main = document.querySelector("main") ?? document.body;
  const terlihat = (el) => el.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true });
  const tombol = [...main.querySelectorAll("button")].filter(terlihat);

  const ukuran = new Map();
  for (const el of main.querySelectorAll("*")) {
    if (el.children.length !== 0 || typeof el.innerText !== "string") continue;
    if (!el.innerText.trim() || !terlihat(el)) continue;
    const px = Math.round(parseFloat(getComputedStyle(el).fontSize));
    ukuran.set(px, (ukuran.get(px) ?? 0) + 1);
  }

  const judul = [...main.querySelectorAll("h1, h2, h3")].filter(terlihat).map((h) => (h.innerText ?? "").trim()).filter(Boolean);
  const hitung = new Map();
  for (const j of judul) hitung.set(j, (hitung.get(j) ?? 0) + 1);

  return {
    judulUtama: document.querySelector("h1")?.innerText.trim() ?? null,
    judulTampil: judul.slice(0, 12),
    judulGanda: [...hitung.entries()].filter(([, n]) => n > 1).map(([j, n]) => `${j} ×${n}`),
    tab: [...main.querySelectorAll("[role='tab'], [role='tablist'] a")].filter(terlihat)
      .map((t) => ({ label: (t.innerText ?? "").trim(), aktif: t.getAttribute("aria-selected") === "true" || t.getAttribute("aria-current") !== null })),
    barisTabel: [...main.querySelectorAll("table tbody tr")].filter(terlihat).length,
    adaTabel: Boolean(main.querySelector("table")),
    jumlahTombol: tombol.length,
    tombolPaginasi: tombol.filter((b) => /Sebelumnya|Berikutnya/.test(b.innerText ?? "")).length,
    labelAksiMati: tombol.filter((b) => b.disabled).map((b) => (b.innerText ?? "").replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 6),
    kalimatKosong: [...main.querySelectorAll("p, td, div, li")]
      .filter((el) => el.children.length === 0 && typeof el.innerText === "string" && terlihat(el))
      .map((el) => el.innerText.trim())
      .filter((t) => /belum ada|tidak ada|belum tersedia|kosong|belum dipublikasikan/i.test(t)).slice(0, 5),
    ukuranTeks: [...ukuran.entries()].sort((a, b) => a[0] - b[0]).map(([px, n]) => `${px}px×${n}`),
    tinggiHalaman: document.documentElement.scrollHeight,
    lebarLayout: window.innerWidth,
    halamanTergeserMendatar: document.documentElement.scrollWidth > window.innerWidth + 1,
    meluberTerlihat: [...main.querySelectorAll("*")].filter((el) => {
      if (!terlihat(el)) return false;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.right <= window.innerWidth + 1) return false;
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (getComputedStyle(p).overflowX !== "visible") return false;
      }
      return true;
    }).map((el) => ({
      tag: el.tagName,
      label: (el.getAttribute("aria-label") ?? (el.innerText ?? "")).trim().slice(0, 40),
      kanan: Math.round(el.getBoundingClientRect().right),
    })).slice(0, 5),
  };
}

const { halaman, konsol, gagalJaringan, tutup } = await bukaBrowser({ lebar, tinggi: lebar < 700 ? 820 : 900 });
const hasil = [];

async function tungguSiap(opsi, batasMs = 40000) {
  const batas = Date.now() + batasMs;
  let berturut = 0;
  while (Date.now() < batas) {
    await new Promise((r) => setTimeout(r, 350));
    try { berturut = (await halaman.evaluasi(siap, opsi)) ? berturut + 1 : 0; } catch { berturut = 0; }
    if (berturut >= 2) return true;
  }
  return false;
}

try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });

  for (const r of RUTE) {
    konsol.length = 0;
    gagalJaringan.length = 0;
    await halaman.kirim("Emulation.setEmulatedMedia", { media: "screen" });
    await halaman.kirim("Page.navigate", { url: ASAL + r.jalur });
    const ok = await tungguSiap({ bolehTanpaJudul: Boolean(r.bolehTanpaJudul) });
    const layar = await halaman.evaluasi(potret);

    let cetak = null;
    if (r.cetak) {
      // Pratinjau cetak: hanya mengubah media yang diemulasi, tidak mengirim ke printer.
      await halaman.kirim("Emulation.setEmulatedMedia", { media: "print" });
      await new Promise((rr) => setTimeout(rr, 1200));
      cetak = await halaman.evaluasi(potret);
      await halaman.kirim("Emulation.setEmulatedMedia", { media: "screen" });
    }

    hasil.push({
      rute: r.nama,
      siap: ok,
      layar,
      ...(cetak ? { cetak } : {}),
      galatKonsol: konsol.filter((k) => k.jenis !== "warning").map((k) => k.teks).slice(0, 3),
      jaringanGagal: gagalJaringan.filter((g) => !/\/api\/auth\//.test(g.url)).slice(0, 3),
    });
    console.log(`${r.nama.padEnd(34)} siap=${ok ? "y" : "n"} judul="${layar.judulUtama ?? "-"}" tab=${layar.tab.length} baris=${layar.barisTabel} pag=${layar.tombolPaginasi} geser=${layar.halamanTergeserMendatar ? "YA" : "tidak"} meluber=${layar.meluberTerlihat.length}${cetak ? ` | cetak: tinggi=${cetak.tinggiHalaman} meluber=${cetak.meluberTerlihat.length}` : ""}`);
  }
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", `payroll-cetak-${lebar}px-${label}.json`);
writeFileSync(berkas, JSON.stringify(hasil, null, 1));
console.log("bukti:", berkas);
