/**
 * Bukti perilaku navigasi bagian (SectionNav) pada layar ponsel.
 *
 * Jumlah baris saja tidak membuktikan menu ini layak pakai. Yang diperiksa di sini:
 *  1. strip hanya satu baris dan halaman tidak meluap mendatar;
 *  2. bagian yang sedang aktif benar-benar terlihat di dalam strip, termasuk saat
 *     halaman dibuka langsung pada bagian paling kanan;
 *  3. semua tujuan ada di DOM dan dapat difokus dengan keyboard;
 *  4. memilih sebuah bagian mengubah URL ke tujuan yang benar;
 *  5. tombol kembali browser mengembalikan ke bagian sebelumnya.
 *
 *   node apps/web/uji/periksa-navigasi-bagian.mjs 375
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
const id = JSON.parse(readFileSync(join(DIR, "id-uji.json"), "utf8"));
const BASIS = `/admin/attendance/devices/${id.deviceId}`;

const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

function potretStrip() {
  const nav = document.querySelector('nav[aria-label="Bagian mesin fingerprint"]');
  if (!nav) return { ada: false };
  const item = [...nav.querySelectorAll("a")];
  const barisY = new Set(item.map((a) => Math.round(a.getBoundingClientRect().top)));
  const aktif = nav.querySelector('[aria-current="page"]');
  const rNav = nav.getBoundingClientRect();
  const rAktif = aktif?.getBoundingClientRect();
  return {
    ada: true,
    jumlahItem: item.length,
    jumlahBaris: barisY.size,
    tinggiStrip: Math.round(rNav.height),
    dapatDigeser: nav.scrollWidth > nav.clientWidth + 1,
    label: item.map((a) => a.innerText.replace(/\s+/g, " ").trim()),
    // Semua tautan punya href sungguhan, jadi dapat dibuka keyboard dan tab-order.
    semuaPunyaHref: item.every((a) => Boolean(a.getAttribute("href"))),
    adaYangTersembunyi: item.some((a) => !a.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true })),
    aktifLabel: aktif ? aktif.innerText.replace(/\s+/g, " ").trim() : null,
    // "Terlihat" = kotak item aktif berada di dalam kotak strip yang tampak.
    aktifTerlihat: rAktif ? rAktif.left >= rNav.left - 1 && rAktif.right <= rNav.right + 1 : null,
    halamanMeluap: document.documentElement.scrollWidth > window.innerWidth + 1,
  };
}

const { halaman, tutup } = await bukaBrowser({ lebar, tinggi, port: 9350 });
const hasil = { lebar, langkah: [] };

/**
 * Menunggu strip benar-benar terpasang DAN posisinya berhenti berubah.
 *
 * Menunggu judul saja tidak cukup: pada muat penuh 375 px, judul muncul lebih dulu
 * dan strip baru ada sekitar 1,2 detik kemudian. Mengukur di sela itu membuat
 * komponen yang benar terbaca gagal — itu yang terjadi pada pengukuran pertama.
 */
async function tungguStripTenang(batas = 20000) {
  const akhir = Date.now() + batas;
  let sebelum = null;
  let samaBerturut = 0;
  while (Date.now() < akhir) {
    await tunggu(300);
    const kini = await halaman.evaluasi(() => {
      const nav = document.querySelector('nav[aria-label="Bagian mesin fingerprint"]');
      if (!nav || nav.clientWidth === 0) return null;
      return `${Math.round(nav.scrollLeft)}:${nav.scrollWidth}:${nav.clientWidth}`;
    });
    if (!kini) { samaBerturut = 0; continue; }
    samaBerturut = kini === sebelum ? samaBerturut + 1 : 0;
    sebelum = kini;
    if (samaBerturut >= 2) return true;
  }
  return false;
}
const tungguJudul = tungguStripTenang;

try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });

  // 1-3: dibuka langsung pada bagian paling kanan, tempat strip harus menggulir sendiri.
  await halaman.kirim("Page.navigate", { url: `${ASAL}${BASIS}/maintenance` });
  await tungguJudul();
  await tunggu(600);
  hasil.langkah.push({ nama: "buka-maintenance-langsung", ...(await halaman.evaluasi(potretStrip)) });

  // 4: memilih bagian lain harus mengubah URL ke tujuan yang benar.
  const urlSebelum = await halaman.evaluasi(() => window.location.pathname);
  const diklik = await halaman.evaluasi(() => {
    const nav = document.querySelector('nav[aria-label="Bagian mesin fingerprint"]');
    const sasaran = [...nav.querySelectorAll("a")].find((a) => /Transaksi/.test(a.innerText));
    if (!sasaran) return null;
    sasaran.click();
    return sasaran.getAttribute("href");
  });
  await tungguJudul();
  await tunggu(600);
  const sesudahKlik = await halaman.evaluasi(() => window.location.pathname);
  hasil.langkah.push({
    nama: "pilih-transaksi",
    hrefDiklik: diklik,
    urlSebelum,
    urlSesudah: sesudahKlik,
    urlSesuai: sesudahKlik === diklik,
    ...(await halaman.evaluasi(potretStrip)),
  });

  // 5: tombol kembali browser harus mengembalikan ke bagian sebelumnya.
  await halaman.evaluasi(() => { window.history.back(); });
  await tungguJudul();
  await tunggu(900);
  const sesudahKembali = await halaman.evaluasi(() => window.location.pathname);
  hasil.langkah.push({
    nama: "tombol-kembali",
    urlSesudahKembali: sesudahKembali,
    kembaliBenar: sesudahKembali === urlSebelum,
    ...(await halaman.evaluasi(potretStrip)),
  });

  // 3b: urutan fokus keyboard menjangkau seluruh tujuan tanpa jebakan.
  const fokus = await halaman.evaluasi(() => {
    const nav = document.querySelector('nav[aria-label="Bagian mesin fingerprint"]');
    const item = [...nav.querySelectorAll("a")];
    const terjangkau = item.filter((a) => a.tabIndex >= 0).length;
    item[item.length - 1].focus();
    const r = item[item.length - 1].getBoundingClientRect();
    const rNav = nav.getBoundingClientRect();
    return {
      jumlah: item.length,
      dapatDifokus: terjangkau,
      // Memfokus item terakhir harus membawanya ke dalam pandangan, bukan menyembunyikannya.
      terakhirTerlihatSetelahFokus: r.left >= rNav.left - 1 && r.right <= rNav.right + 1,
    };
  });
  hasil.langkah.push({ nama: "jangkauan-keyboard", ...fokus });
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", `navigasi-bagian-${lebar}px.json`);
writeFileSync(berkas, JSON.stringify(hasil, null, 1));
for (const l of hasil.langkah) console.log(JSON.stringify(l));
console.log("bukti:", berkas);
