/**
 * Bukti penyaring status Koreksi Kehadiran, ponsel dan desktop.
 *
 * Penyaring ini TIDAK pernah menulis ke URL — baik sebelum maupun sesudah perubahan
 * ini ia hanya keadaan React (`changeFilter`). Jadi yang dibuktikan di sini adalah
 * kontrak yang memang ada: memilih status mengirim parameter `status` yang sama ke
 * API dan daftarnya benar-benar tersaring. Menambah parameter URL baru akan mengubah
 * perilaku, jadi sengaja tidak dilakukan.
 *
 * Di ponsel kelima status menjadi satu pemilih setinggi 44px; di layar lebar deret
 * penyaringnya tidak berubah. Keduanya diuji di sini.
 *
 *   node apps/web/uji/periksa-status-koreksi.mjs 320
 *   node apps/web/uji/periksa-status-koreksi.mjs 1440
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

/** Keadaan kontrol penyaring beserta ukurannya. */
function potretKontrol() {
  const pemilih = document.querySelector('details summary[aria-label^="Status perbaikan absen"]');
  const nav = document.querySelector('nav[aria-label="Status"]');
  const terlihat = (el) => el?.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true }) ?? false;
  const chip = nav ? [...nav.querySelectorAll("button")] : [];
  return {
    pemilihTerlihat: terlihat(pemilih),
    tinggiPemilih: pemilih ? Math.round(pemilih.getBoundingClientRect().height) : null,
    teksPemilih: pemilih ? pemilih.innerText.replace(/\s+/g, " ").trim() : null,
    navTerlihat: terlihat(nav),
    jumlahChip: chip.length,
    tinggiChipMin: chip.length ? Math.min(...chip.map((c) => Math.round(c.getBoundingClientRect().height))) : null,
    jumlahBarisChip: chip.length ? new Set(chip.map((c) => Math.round(c.getBoundingClientRect().top))).size : null,
    halamanMeluap: document.documentElement.scrollWidth > window.innerWidth + 1,
  };
}

/** Ringkasan daftar: jumlah baris dan label status yang muncul pada baris-barisnya. */
function potretDaftar() {
  const main = document.querySelector("main");
  const baris = [...main.querySelectorAll("table tbody tr")];
  const ringkas = [...main.querySelectorAll("[aria-live='polite']")]
    .map((p) => (p.textContent ?? "").trim()).find((t) => /^Menampilkan|^Tidak ada data/.test(t)) ?? null;
  return {
    ringkas,
    jumlahBaris: baris.length,
    teksAwal: baris.length ? baris[0].innerText.replace(/\s+/g, " ").trim().slice(0, 90) : null,
  };
}

const { halaman, tutup } = await bukaBrowser({ lebar, tinggi: ponsel ? 740 : 900, port: 9430 });
const hasil = { lebar, ponsel, langkah: [] };

// Semua permintaan daftar klarifikasi direkam, supaya param `status` dapat dibaca.
const permintaan = [];
halaman.on("Network.requestWillBeSent", (p) => {
  if (/\/api\/admin\/attendance\/clarifications\?/.test(p.request.url)) permintaan.push(p.request.url);
});

async function pilihStatus(nilai, label) {
  permintaan.length = 0;
  const sebelum = await halaman.evaluasi(potretDaftar);
  const ditekan = await halaman.evaluasi(({ nilai: n, ponsel: hp }) => {
    if (hp) {
      // Halaman ini punya dua pemilih (Navigasi Kehadiran dan Status); ambil yang Status.
      const ringkas = document.querySelector('details summary[aria-label^="Status perbaikan absen"]');
      const det = ringkas?.closest("details");
      if (!det) return false;
      det.open = true;
      const b = [...det.querySelectorAll("button")].find((x) => x.textContent.trim().startsWith(n));
      if (!b) return false;
      b.click();
      return true;
    }
    const b = [...document.querySelectorAll('nav[aria-label="Status"] button')]
      .find((x) => x.textContent.trim().startsWith(n));
    if (!b) return false;
    b.click();
    return true;
  }, { nilai: label, ponsel });
  await tunggu(2200);
  const sesudah = await halaman.evaluasi(potretDaftar);
  const url = permintaan[permintaan.length - 1] ?? null;
  return {
    status: nilai,
    ditekan,
    paramStatus: url ? new URL(url, ASAL).searchParams.get("status") : null,
    paramSesuai: url ? new URL(url, ASAL).searchParams.get("status") === nilai : null,
    urlTanpaParamLain: url ? new URL(url, ASAL).pathname : null,
    sebelum,
    sesudah,
    daftarBerubah: JSON.stringify(sebelum) !== JSON.stringify(sesudah),
    kontrol: await halaman.evaluasi(potretKontrol),
  };
}

try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });
  await halaman.kirim("Page.navigate", { url: `${ASAL}/admin/attendance/corrections` });
  for (let i = 0; i < 40; i += 1) {
    await tunggu(400);
    if (await halaman.evaluasi(() => Boolean(document.querySelector("main table, main [aria-live='polite']")))) break;
  }
  await tunggu(1200);
  hasil.langkah.push({ nama: "kontrol-awal", ...(await halaman.evaluasi(potretKontrol)) });

  for (const [nilai, label] of [
    ["approved", "Disetujui"],
    ["rejected", "Ditolak"],
    ["cancelled", "Dibatalkan"],
    ["all", "Semua"],
    ["submitted", "Menunggu keputusan"],
  ]) {
    hasil.langkah.push({ nama: `pilih:${label}`, ...(await pilihStatus(nilai, label)) });
  }
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", `status-koreksi-${lebar}px.json`);
writeFileSync(berkas, JSON.stringify(hasil, null, 1));
for (const l of hasil.langkah) {
  if (l.nama === "kontrol-awal") { console.log(JSON.stringify(l)); continue; }
  console.log(`${l.nama.padEnd(28)} param=${l.paramStatus} sesuai=${l.paramSesuai} baris=${l.sebelum.jumlahBaris}->${l.sesudah.jumlahBaris} ringkas="${l.sesudah.ringkas}" berubah=${l.daftarBerubah}`);
}
console.log("bukti:", berkas);
