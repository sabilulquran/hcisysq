/**
 * Bukti pemilih bagian Perangkat di layar sempit, dan strip di layar lebar.
 *
 * Yang dibuktikan, sesuai syarat owner:
 *  1. tidak ada gulir mendatar pada layar;
 *  2. nama bagian yang sedang aktif tampil pada pemilih;
 *  3. pemilih dapat dibuka dengan keyboard (Enter) dan ditutup dengan Escape;
 *  4. setiap tujuan adalah tautan yang masuk urutan Tab;
 *  5. memilih sebuah bagian mengubah URL ke tujuan yang benar;
 *  6. tombol kembali browser memulihkan bagian sebelumnya.
 *
 *   node apps/web/uji/periksa-pemilih-bagian.mjs 375
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const lebar = Number(process.argv[2] ?? 375);
const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();
const id = JSON.parse(readFileSync(join(DIR, "id-uji.json"), "utf8"));
const BASIS = `/admin/attendance/devices/${id.deviceId}`;
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

function potret() {
  const det = document.querySelector("details");
  const strip = document.querySelector('nav[aria-label="Bagian mesin fingerprint"]');
  const terlihat = (el) => el?.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true }) ?? false;
  const ringkas = det?.querySelector("summary");
  const tautan = det ? [...det.querySelectorAll("a")] : [];
  return {
    pemilihAda: Boolean(det),
    pemilihTerlihat: terlihat(det),
    stripTerlihat: terlihat(strip),
    terbuka: det?.open ?? null,
    teksRingkasan: ringkas ? ringkas.innerText.replace(/\s+/g, " ").trim() : null,
    namaAksesibelRingkasan: ringkas?.getAttribute("aria-label") ?? null,
    jumlahTujuan: tautan.length,
    semuaTautanPunyaHref: tautan.every((a) => Boolean(a.getAttribute("href"))),
    tinggiRingkasan: ringkas ? Math.round(ringkas.getBoundingClientRect().height) : null,
    halamanMeluap: document.documentElement.scrollWidth > window.innerWidth + 1,
    url: window.location.pathname,
  };
}

const { halaman, tutup } = await bukaBrowser({ lebar, tinggi: lebar < 700 ? 740 : 900, port: 9380 });
const hasil = { lebar, langkah: [] };

async function tungguPemilih() {
  for (let i = 0; i < 40; i += 1) {
    await tunggu(400);
    const ok = await halaman.evaluasi(() => Boolean(document.querySelector("details summary")));
    if (ok) return true;
  }
  return false;
}

/**
 * Chrome hanya menjalankan aksi bawaan tombol (misalnya Enter membuka <details>)
 * bila urutannya rawKeyDown -> char -> keyUp dengan `text` terisi. Mengirim
 * "keyDown" saja membuat elemen menerima event tetapi tidak melakukan aksinya,
 * sehingga komponen yang benar pun terbaca gagal.
 */
async function tekan(key, code, keyCode) {
  const teks = key === "Enter" ? "\r" : undefined;
  await halaman.kirim("Input.dispatchKeyEvent", {
    type: "rawKeyDown", key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode,
  });
  if (teks) {
    await halaman.kirim("Input.dispatchKeyEvent", { type: "char", key, code, text: teks, unmodifiedText: teks });
  }
  await halaman.kirim("Input.dispatchKeyEvent", {
    type: "keyUp", key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode,
  });
}

try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });
  await halaman.kirim("Page.navigate", { url: `${ASAL}${BASIS}/maintenance` });
  await tungguPemilih();
  await tunggu(700);
  hasil.langkah.push({ nama: "awal-maintenance", ...(await halaman.evaluasi(potret)) });

  // 3: buka dengan keyboard (fokus ke summary lalu Enter), tutup dengan Escape.
  await halaman.evaluasi(() => { document.querySelector("details summary")?.focus(); });
  const fokusAwal = await halaman.evaluasi(() => document.activeElement?.tagName ?? null);
  await tekan("Enter", "Enter", 13);
  await tunggu(400);
  const setelahEnter = await halaman.evaluasi(potret);
  await tekan("Escape", "Escape", 27);
  await tunggu(400);
  const setelahEscape = await halaman.evaluasi(potret);
  hasil.langkah.push({
    nama: "keyboard",
    fokusAwal,
    terbukaSetelahEnter: setelahEnter.terbuka,
    tertutupSetelahEscape: setelahEscape.terbuka === false,
    fokusKembaliKeRingkasan: await halaman.evaluasi(() => document.activeElement?.tagName === "SUMMARY"),
  });

  // 4-5: buka lalu pilih Transaksi.
  const urlSebelum = await halaman.evaluasi(() => window.location.pathname);
  const href = await halaman.evaluasi(() => {
    const det = document.querySelector("details");
    det.open = true;
    const a = [...det.querySelectorAll("a")].find((x) => /Transaksi/.test(x.innerText));
    if (!a) return null;
    a.click();
    return a.getAttribute("href");
  });
  await tungguPemilih();
  await tunggu(900);
  const sesudah = await halaman.evaluasi(potret);
  hasil.langkah.push({
    nama: "pilih-transaksi", hrefDiklik: href, urlSebelum,
    urlSesuai: sesudah.url === href, ...sesudah,
  });

  // 6: tombol kembali.
  await halaman.evaluasi(() => { window.history.back(); });
  await tungguPemilih();
  await tunggu(900);
  const kembali = await halaman.evaluasi(potret);
  hasil.langkah.push({ nama: "tombol-kembali", kembaliBenar: kembali.url === urlSebelum, ...kembali });
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", `pemilih-bagian-${lebar}px.json`);
writeFileSync(berkas, JSON.stringify(hasil, null, 1));
for (const l of hasil.langkah) console.log(JSON.stringify(l));
console.log("bukti:", berkas);
