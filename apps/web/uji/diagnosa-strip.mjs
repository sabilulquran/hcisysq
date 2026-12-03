/**
 * Diagnosa: apakah "bagian aktif tidak terlihat" itu cacat komponen atau cacat harness?
 *
 * Strip diambil potretnya berkali-kali setelah navigasi, supaya terlihat apakah ia
 * tidak pernah menggulir, atau menggulir setelah saat pengukuran sebelumnya.
 *
 *   node apps/web/uji/diagnosa-strip.mjs 375 maintenance
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const lebar = Number(process.argv[2] ?? 375);
const bagian = process.argv[3] ?? "maintenance";
const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();
const id = JSON.parse(readFileSync(join(DIR, "id-uji.json"), "utf8"));

function potret() {
  const nav = document.querySelector('nav[aria-label="Bagian mesin fingerprint"]');
  if (!nav) return { ada: false };
  const a = nav.querySelector('[aria-current="page"]');
  const rN = nav.getBoundingClientRect();
  const rA = a?.getBoundingClientRect();
  return {
    scrollLeft: Math.round(nav.scrollLeft),
    scrollWidth: nav.scrollWidth,
    clientWidth: nav.clientWidth,
    aktif: a ? a.innerText.replace(/\s+/g, " ").trim() : null,
    aKanan: rA ? Math.round(rA.right) : null,
    navKanan: Math.round(rN.right),
    terlihat: rA ? rA.left >= rN.left - 1 && rA.right <= rN.right + 1 : null,
  };
}

const { halaman, tutup } = await bukaBrowser({ lebar, tinggi: lebar < 700 ? 740 : 900, port: 9360 });
try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });
  await halaman.kirim("Page.navigate", { url: `${ASAL}/admin/attendance/devices/${id.deviceId}/${bagian}` });
  const mulai = Date.now();
  for (let i = 0; i < 16; i += 1) {
    await new Promise((r) => setTimeout(r, 500));
    const d = await halaman.evaluasi(potret);
    console.log(String(Date.now() - mulai).padStart(5) + "ms", JSON.stringify(d));
  }
} finally {
  tutup();
}
