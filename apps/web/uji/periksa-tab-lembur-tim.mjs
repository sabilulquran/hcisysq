/**
 * Bukti tab Lembur Tim pada layar sempit.
 *
 * Syaratnya bukan sekadar "satu baris": ketiga pilihan harus benar-benar TERLIHAT
 * utuh (tidak digeser keluar, tidak terpotong), nama aksesibelnya tetap memuat label
 * yang terlihat (WCAG 2.5.3), target sentuh >= 44 px, dan memilih tab benar-benar
 * mengganti isi.
 *
 *   node apps/web/uji/periksa-tab-lembur-tim.mjs 320
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const lebar = Number(process.argv[2] ?? 320);
const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

function potret() {
  const nav = document.querySelector('nav[role="tablist"][aria-label="Lembur tim"]');
  if (!nav) return { ada: false };
  const tab = [...nav.querySelectorAll('[role="tab"]')];
  const rNav = nav.getBoundingClientRect();
  const barisY = new Set(tab.map((t) => Math.round(t.getBoundingClientRect().top)));
  return {
    ada: true,
    jumlah: tab.length,
    jumlahBaris: barisY.size,
    tinggiStrip: Math.round(rNav.height),
    aktif: tab.find((t) => t.getAttribute("aria-selected") === "true")?.innerText.trim() ?? null,
    butir: tab.map((t) => {
      const r = t.getBoundingClientRect();
      return {
        label: t.innerText.replace(/\s+/g, " ").trim(),
        lebar: Math.round(r.width),
        tinggi: Math.round(r.height),
        // Terlihat utuh di dalam viewport dan di dalam strip.
        utuh: r.left >= rNav.left - 1 && r.right <= rNav.right + 1 && r.left >= -1 && r.right <= window.innerWidth + 1,
        // WCAG 2.5.3: nama aksesibel harus memuat teks yang terlihat.
        namaMemuatLabel: (t.getAttribute("aria-label") ?? t.innerText).replace(/\s+/g, " ").trim()
          .includes(t.innerText.replace(/\s+/g, " ").trim()),
        // Teks tidak boleh terpotong ellipsis.
        terpotong: t.scrollWidth > t.clientWidth + 1,
      };
    }),
    navDigeser: nav.scrollWidth > nav.clientWidth + 1,
    halamanMeluap: document.documentElement.scrollWidth > window.innerWidth + 1,
  };
}

const { halaman, tutup } = await bukaBrowser({ lebar, tinggi: lebar < 700 ? 740 : 900, port: 9370 });
const hasil = { lebar, langkah: [] };
try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });
  await halaman.kirim("Page.navigate", { url: `${ASAL}/app/attendance/team-overtime` });
  for (let i = 0; i < 20; i += 1) {
    await tunggu(400);
    const ada = await halaman.evaluasi(() => Boolean(document.querySelector('nav[role="tablist"][aria-label="Lembur tim"]')));
    if (ada) break;
  }
  await tunggu(800);
  hasil.langkah.push({ nama: "awal", ...(await halaman.evaluasi(potret)) });

  // Memilih tab Riwayat harus benar-benar mengganti isi dan menandai tab aktif.
  const sebelum = await halaman.evaluasi(() => (document.querySelector("main")?.innerText ?? "").slice(-400));
  await halaman.evaluasi(() => {
    [...document.querySelectorAll('nav[role="tablist"][aria-label="Lembur tim"] [role="tab"]')]
      .find((t) => /Riwayat/.test(t.innerText))?.click();
  });
  await tunggu(2000);
  const sesudah = await halaman.evaluasi(() => (document.querySelector("main")?.innerText ?? "").slice(-400));
  hasil.langkah.push({ nama: "pilih-riwayat", isiBerubah: sebelum !== sesudah, ...(await halaman.evaluasi(potret)) });
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", `tab-lembur-tim-${lebar}px.json`);
writeFileSync(berkas, JSON.stringify(hasil, null, 1));
for (const l of hasil.langkah) console.log(JSON.stringify(l));
console.log("bukti:", berkas);
