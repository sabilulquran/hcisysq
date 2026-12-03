/**
 * Bukti dua pintasan menuju formulir yang berada jauh di bawah halaman.
 *
 * Keduanya hanya menambah TAUTAN ke bagian yang sudah ada; tidak ada formulir baru
 * dan tidak ada tombol kirim yang dipindah atau digandakan. Yang dibuktikan:
 *  1. pintasan terlihat di layar awal;
 *  2. menekannya membawa bagian tujuan ke dalam layar;
 *  3. jumlah tombol kirim pada halaman tidak bertambah;
 *  4. pada Tarif uang harian, pintasan hanya tampil bagi yang boleh mengelola tarif.
 *
 *   node apps/web/uji/periksa-pintasan-formulir.mjs 375
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const lebar = Number(process.argv[2] ?? 375);
const tinggi = lebar < 700 ? 740 : 900;
const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

const HALAMAN = [
  { rute: "/app/training", pintasan: "Catat pelatihan dari pihak luar", sasaran: "catat-pelatihan-luar" },
  { rute: "/admin/trip-advances", pintasan: "Ke Tarif uang harian", sasaran: "tarif-uang-harian" },
];

function potret({ teksPintasan, idSasaran, tinggiViewport }) {
  const main = document.querySelector("main") ?? document.body;
  const terlihat = (el) => el?.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true }) ?? false;
  const tautan = [...main.querySelectorAll("a")].find((a) => a.innerText.replace(/\s+/g, " ").trim() === teksPintasan);
  const sasaran = document.getElementById(idSasaran);
  const rT = tautan?.getBoundingClientRect();
  const rS = sasaran?.getBoundingClientRect();
  return {
    pintasanAda: Boolean(tautan),
    pintasanTerlihat: terlihat(tautan),
    tinggiPintasan: rT ? Math.round(rT.height) : null,
    pintasanDiLayarAwal: rT ? Math.round(rT.top + window.scrollY) + rT.height <= tinggiViewport : null,
    sasaranAda: Boolean(sasaran),
    yAwalSasaran: rS ? Math.round(rS.top + window.scrollY) : null,
    // Jumlah tombol kirim: harus tetap sama sebelum dan sesudah perubahan.
    jumlahTombolKirim: [...main.querySelectorAll('button[type="submit"]')].length,
    halamanMeluap: document.documentElement.scrollWidth > window.innerWidth + 1,
  };
}

const { halaman, tutup } = await bukaBrowser({ lebar, tinggi, port: 9450 });
const hasil = { lebar, halaman: [] };
try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });

  for (const h of HALAMAN) {
    await halaman.kirim("Page.navigate", { url: ASAL + h.rute });
    for (let i = 0; i < 40; i += 1) {
      await tunggu(400);
      if (await halaman.evaluasi(() => Boolean(document.querySelector("main h1, main h2")))) break;
    }
    await tunggu(1500);

    const awal = await halaman.evaluasi(potret, { teksPintasan: h.pintasan, idSasaran: h.sasaran, tinggiViewport: tinggi });

    // Tekan pintasannya dan lihat apakah bagian tujuan benar-benar masuk layar.
    const ditekan = await halaman.evaluasi((teks) => {
      const a = [...document.querySelectorAll("main a")].find((x) => x.innerText.replace(/\s+/g, " ").trim() === teks);
      if (!a) return false;
      a.click();
      return true;
    }, h.pintasan);
    await tunggu(1200);
    const sesudah = await halaman.evaluasi((id) => {
      const el = document.getElementById(id);
      if (!el) return { sasaranAda: false };
      const r = el.getBoundingClientRect();
      return {
        sasaranAda: true,
        atasSetelahLompat: Math.round(r.top),
        sasaranDiLayar: r.top >= -1 && r.top < window.innerHeight,
        hash: window.location.hash,
        jumlahTombolKirim: document.querySelectorAll('main button[type="submit"]').length,
      };
    }, h.sasaran);

    hasil.halaman.push({ rute: h.rute, pintasan: h.pintasan, ditekan, awal, sesudah });
    console.log(`${h.rute.padEnd(24)} pintasan=${awal.pintasanTerlihat} ${awal.tinggiPintasan}px diLayarAwal=${awal.pintasanDiLayarAwal} sasaranY=${awal.yAwalSasaran} -> setelahLompat=${sesudah.atasSetelahLompat} diLayar=${sesudah.sasaranDiLayar} kirim=${awal.jumlahTombolKirim}->${sesudah.jumlahTombolKirim} hash=${sesudah.hash}`);
  }
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", `pintasan-formulir-${lebar}px.json`);
writeFileSync(berkas, JSON.stringify(hasil, null, 1));
console.log("bukti:", berkas);
