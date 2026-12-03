/** Daftar kontrol yang benar-benar terlihat pada satu rute. Alat kalibrasi audit. */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const rute = `/${(process.argv[2] ?? "").replace(/^.*?(app\/|admin\/)/, "$1").replace(/^\/+/, "")}`;
const lebar = Number(process.argv[3] ?? 375);
const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();

const { halaman, tutup } = await bukaBrowser({ lebar, tinggi: lebar < 700 ? 740 : 900 });
try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });
  await halaman.kirim("Page.navigate", { url: ASAL + rute });
  await new Promise((r) => setTimeout(r, 14000));
  const v = await halaman.evaluasi(() => {
    const main = document.querySelector("main");
    const terlihat = (el) => el.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true });
    const baris = (el) => ({
      tag: el.tagName,
      teks: (el.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 44),
      href: el.getAttribute("href"),
      mati: el.disabled ?? false,
      y: Math.round(el.getBoundingClientRect().top + window.scrollY),
    });
    return {
      judul: main.querySelector("h1")?.innerText.trim() ?? null,
      kontrol: [...main.querySelectorAll("button, a[href], summary, [role='tab']")].filter(terlihat).map(baris),
      judulBagian: [...main.querySelectorAll("h2, h3")].filter(terlihat).map((h) => (h.innerText ?? "").trim().slice(0, 40)),
    };
  });
  console.log(rute);
  console.log(" judul:", v.judul);
  console.log(" bagian:", JSON.stringify(v.judulBagian));
  v.kontrol.forEach((k) => console.log(`  y${String(k.y).padStart(5)} ${k.tag.padEnd(7)} ${k.mati ? "[mati] " : ""}${k.teks}${k.href ? "  -> " + k.href : ""}`));
} finally {
  tutup();
}
