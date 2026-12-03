/**
 * Bukti pemilih "Jenis surat" pada register dokumen (DocumentRegister).
 *
 * Yang dijaga: pemilih di ponsel hanya mengubah penyajian kontrol. Perpindahan
 * jenis harus tetap lewat `change()` yang sudah ada, sehingga URL dan tombol
 * Kembali browser berperilaku persis seperti deret tab di layar lebar.
 *
 *   node apps/web/uji/periksa-jenis-surat.mjs 320
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const lebar = Number(process.argv[2] ?? 320);
const ponsel = lebar < 640;
const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

function potret() {
  const main = document.querySelector("main");
  const ringkas = document.querySelector('details summary[aria-label^="Jenis surat"]');
  const nav = document.querySelector('[role="tablist"][aria-label="Jenis surat"]');
  const terlihat = (el) => el?.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true }) ?? false;
  const chip = nav ? [...nav.querySelectorAll("button")] : [];
  const baris = [...main.querySelectorAll("table tbody tr")];
  return {
    url: window.location.pathname + window.location.search,
    pemilihTerlihat: terlihat(ringkas),
    tinggiPemilih: ringkas ? Math.round(ringkas.getBoundingClientRect().height) : null,
    teksPemilih: ringkas ? ringkas.innerText.replace(/\s+/g, " ").trim() : null,
    navTerlihat: terlihat(nav),
    jumlahBarisChip: chip.length ? new Set(chip.map((c) => Math.round(c.getBoundingClientRect().top))).size : null,
    aktifChip: chip.find((c) => c.getAttribute("aria-selected") === "true")?.innerText.trim() ?? null,
    jumlahBaris: baris.length,
    barisPertama: baris.length ? baris[0].innerText.replace(/\s+/g, " ").trim().slice(0, 80) : null,
    halamanMeluap: document.documentElement.scrollWidth > window.innerWidth + 1,
  };
}

async function pilihJenis(halaman, label) {
  return halaman.evaluasi(({ label: l, ponsel: hp }) => {
    if (hp) {
      const ringkas = document.querySelector('details summary[aria-label^="Jenis surat"]');
      const det = ringkas?.closest("details");
      if (!det) return false;
      det.open = true;
      const b = [...det.querySelectorAll("button")].find((x) => x.textContent.trim() === l);
      if (!b) return false;
      b.click();
      return true;
    }
    const b = [...document.querySelectorAll('[role="tablist"][aria-label="Jenis surat"] button')]
      .find((x) => x.textContent.trim() === l);
    if (!b) return false;
    b.click();
    return true;
  }, { label, ponsel });
}

const { halaman, tutup } = await bukaBrowser({ lebar, tinggi: ponsel ? 740 : 900, port: 9440 });
const hasil = { lebar, ponsel, langkah: [] };
try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });
  await halaman.kirim("Page.navigate", { url: `${ASAL}/admin/documents` });
  for (let i = 0; i < 40; i += 1) {
    await tunggu(400);
    if (await halaman.evaluasi(() => Boolean(document.querySelector('[role="tablist"][aria-label="Jenis surat"], details summary[aria-label^="Jenis surat"]')))) break;
  }
  await tunggu(1200);

  const awal = await halaman.evaluasi(potret);
  hasil.langkah.push({ nama: "awal", ...awal });

  // Daftar label yang tersedia, dibaca dari kontrol itu sendiri.
  const label = await halaman.evaluasi(() => {
    const nav = document.querySelector('[role="tablist"][aria-label="Jenis surat"]');
    return nav ? [...nav.querySelectorAll("button")].map((b) => b.textContent.trim()) : [];
  });

  const lain = label.find((l) => l !== awal.aktifChip) ?? label[1];
  const ditekan = await pilihJenis(halaman, lain);
  await tunggu(2200);
  const sesudah = await halaman.evaluasi(potret);
  hasil.langkah.push({
    nama: `pilih:${lain}`, ditekan,
    urlBerubah: sesudah.url !== awal.url,
    ...sesudah,
  });

  // Tombol Kembali harus memulihkan jenis dan hasil sebelumnya.
  await halaman.evaluasi(() => { window.history.back(); });
  await tunggu(2500);
  const kembali = await halaman.evaluasi(potret);
  hasil.langkah.push({
    nama: "tombol-kembali",
    urlPulih: kembali.url === awal.url,
    jenisPulih: kembali.aktifChip === awal.aktifChip,
    hasilPulih: kembali.jumlahBaris === awal.jumlahBaris && kembali.barisPertama === awal.barisPertama,
    ...kembali,
  });
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", `jenis-surat-${lebar}px.json`);
writeFileSync(berkas, JSON.stringify(hasil, null, 1));
for (const l of hasil.langkah) console.log(JSON.stringify(l));
console.log("bukti:", berkas);
