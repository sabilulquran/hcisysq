/** Alat bantu: elemen status "Memuat" apa yang masih tersisa setelah halaman tenang. */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();
const ids = JSON.parse(readFileSync(join(DIR, "id-uji.json"), "utf8"));
const sub = process.argv[2] ?? "users";

const { halaman, tutup } = await bukaBrowser({});
try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });
  await halaman.kirim("Page.navigate", {
    url: `${ASAL}/admin/attendance/devices/${ids.deviceId}/${sub}`,
  });
  await new Promise((r) => setTimeout(r, 25000));
  const hasil = await halaman.evaluasi(() => {
    const daun = [...document.querySelectorAll("main *")]
      .filter((el) => el.children.length === 0 && typeof el.innerText === "string");
    const cocok = daun.filter((el) => /^(Memuat|Menyiapkan)\b/.test(el.innerText.trim()) && el.innerText.trim().length < 80);
    return {
      panjangMain: document.querySelector("main").innerText.length,
      cocok: cocok.map((el) => ({
        tag: el.tagName,
        teks: el.innerText.trim(),
        tinggi: Math.round(el.getBoundingClientRect().height),
      })),
      ariaBusy: document.querySelectorAll("[aria-busy='true']").length,
    };
  });
  console.log(sub, JSON.stringify(hasil, null, 1));
} finally {
  tutup();
}
