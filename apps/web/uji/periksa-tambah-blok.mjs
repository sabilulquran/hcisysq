/**
 * Bukti target sentuh "Tambah blok" di /admin/attendance/shifts pada 320 dan 375:
 * tinggi >= 44px dan satu klik nyata (Input.dispatchMouseEvent) menambah tepat satu
 * blok tanpa mengirim permintaan tulis apa pun.
 *
 *   node apps/web/uji/periksa-tambah-blok.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));
const hasil = [];

for (const [i, lebar] of [320, 375].entries()) {
  const { halaman, konsol, gagalJaringan, tutup } = await bukaBrowser({ lebar, tinggi: 740, port: 9420 + i });
  try {
    await halaman.kirim("Network.setCookie", {
      name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
    });
    await halaman.kirim("Page.navigate", { url: `${ASAL}/admin/attendance/shifts` });
    const akhir = Date.now() + 25000;
    let ada = false;
    while (Date.now() < akhir && !ada) {
      await tunggu(400);
      ada = await halaman.evaluasi(() => [...document.querySelectorAll("button")].some((b) => /Tambah blok/.test(b.innerText ?? "")));
    }
    await tunggu(600);
    // Catat setiap permintaan non-GET supaya klik terbukti tidak mengirim apa pun.
    await halaman.evaluasi(() => {
      window.__tulis = [];
      const asli = window.fetch;
      window.fetch = (input, init) => {
        const metode = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
        if (metode !== "GET") window.__tulis.push(`${metode} ${String(input instanceof Request ? input.url : input)}`);
        return asli(input, init);
      };
    });
    const ukurTombol = () => halaman.evaluasi(() => {
      const b = [...document.querySelectorAll("button")].find((x) => /Tambah blok/.test(x.innerText ?? ""));
      if (!b) return null;
      b.scrollIntoView({ block: "center" });
      const r = b.getBoundingClientRect();
      return {
        tinggi: Math.round(r.height * 10) / 10, lebar: Math.round(r.width * 10) / 10,
        x: r.left + r.width / 2, y: r.top + r.height / 2,
        blok: document.querySelectorAll("button[aria-label^='Hapus blok']").length,
      };
    });
    const sebelum = await ukurTombol();
    await tunggu(300);
    const pos = await ukurTombol();
    for (const type of ["mousePressed", "mouseReleased"]) {
      await halaman.kirim("Input.dispatchMouseEvent", { type, x: pos.x, y: pos.y, button: "left", clickCount: 1 });
    }
    await tunggu(600);
    const sesudah = await halaman.evaluasi(() => ({
      blok: document.querySelectorAll("button[aria-label^='Hapus blok']").length,
      tulis: window.__tulis,
      url: location.pathname + location.search,
      judul: document.title,
      meluap: document.documentElement.scrollWidth > window.innerWidth + 1,
    }));
    hasil.push({
      lebar, tombolDitemukan: ada, tinggiTombol: sebelum?.tinggi, lebarTombol: sebelum?.lebar,
      tinggiLulus: (sebelum?.tinggi ?? 0) >= 44,
      blokSebelum: sebelum?.blok, blokSesudah: sesudah.blok, tambahTepatSatu: sesudah.blok - (sebelum?.blok ?? 0) === 1,
      permintaanTulis: sesudah.tulis, url: sesudah.url, judul: sesudah.judul, meluap: sesudah.meluap,
      galatKonsol: konsol.filter((k) => k.jenis !== "warning").map((k) => k.teks).slice(0, 3),
      jaringanGagal: gagalJaringan.map((g) => `${g.status} ${g.url.replace(ASAL, "")}`).slice(0, 3),
    });
  } finally {
    tutup();
  }
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", "tambah-blok-shift.json");
writeFileSync(berkas, JSON.stringify(hasil, null, 1));
for (const h of hasil) console.log(JSON.stringify(h));
console.log("bukti:", berkas);
