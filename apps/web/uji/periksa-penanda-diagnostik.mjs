/** Memastikan tautan "Diagnostik teknis" menandai dirinya aktif saat dibuka. */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();
const ids = JSON.parse(readFileSync(join(DIR, "id-uji.json"), "utf8"));

const { halaman, tutup } = await bukaBrowser({});
try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });
  for (const sub of ["diagnostics", "maintenance"]) {
    await halaman.kirim("Page.navigate", { url: `${ASAL}/admin/attendance/devices/${ids.deviceId}/${sub}` });
    await new Promise((r) => setTimeout(r, 12000));
    const hasil = await halaman.evaluasi(() => {
      const semua = [...document.querySelectorAll("a[aria-current='page']")]
        .map((a) => (a.innerText ?? "").trim());
      return { bertandaAktif: semua };
    });
    console.log(sub, JSON.stringify(hasil));
  }
} finally {
  tutup();
}
