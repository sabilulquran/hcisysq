/** Membuka satu rute dan menampilkan apa yang benar-benar terlihat. Alat bantu diagnosis. */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const rute = process.argv[2];
const jeda = Number(process.argv[3] ?? 20000);
if (!rute) throw new Error("Sebutkan rutenya, contoh: admin/attendance/shifts");

const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();
const { halaman, konsol, gagalJaringan, tutup } = await bukaBrowser({ lebar: 1440, tinggi: 900 });

try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });
  await halaman.kirim("Page.navigate", { url: `${ASAL}/${rute.replace(/^\//, "")}` });
  await new Promise((r) => setTimeout(r, jeda));
  const v = await halaman.evaluasi(() => ({
    href: location.pathname + location.search,
    judul: document.querySelector("h1")?.innerText.trim() ?? null,
    teks: (document.querySelector("main")?.innerText ?? document.body.innerText ?? "").replace(/\s+/g, " ").slice(0, 400),
  }));
  console.log(JSON.stringify(v, null, 1));
  console.log("konsol:", JSON.stringify(konsol.slice(0, 5)));
  console.log("jaringan gagal:", JSON.stringify(gagalJaringan.slice(0, 5)));
} finally {
  tutup();
}
