/**
 * Audit tampilan dan interaksi rute turunan (lapis 3) untuk pegawai.
 *
 * Mengukur yang dilihat owner: baris pill/menu sekunder, posisi kontrol utama di
 * layar awal, kartu bersarang, panel terpanjang, ukuran font, overflow, dan
 * pagination setelah benar-benar diklik. Tidak pernah mengirim pengajuan.
 *
 *   node apps/web/uji/audit-turunan.mjs 375 [label]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const lebar = Number(process.argv[2] ?? 375);
const label = process.argv[3] ?? "awal";
const tinggiLayar = lebar < 700 ? 740 : 900;
const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();

const RUTE = [
  "/app/attendance/arrangements",
  "/app/attendance/shift-swap",
  "/app/attendance/team-overtime",
  "/app/leave/annual",
  "/app/leave/planned",
  "/app/leave/special",
];

function siap() {
  const main = document.querySelector("main");
  if (!main) return false;
  const teks = main.innerText ?? "";
  if (!teks.trim() || !main.querySelector("h1, h2")) return false;
  return ![...main.querySelectorAll("*")].some((el) =>
    el.children.length === 0 && typeof el.innerText === "string"
    && /^(Memuat|Menyiapkan)\b/.test(el.innerText.trim()) && el.innerText.trim().length < 80);
}

function ukur(tinggiViewport) {
  const main = document.querySelector("main");
  const terlihat = (el) => el.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true });
  const atas = (el) => Math.round(el.getBoundingClientRect().top + window.scrollY);

  // Baris menu sekunder: nav atau tablist di dalam main, beserta jumlah barisnya.
  const barisMenu = [...main.querySelectorAll("nav, [role='tablist']")].filter(terlihat).map((n) => {
    const anak = [...n.querySelectorAll("a, button, [role='tab']")].filter(terlihat);
    const barisY = new Set(anak.map((a) => Math.round(a.getBoundingClientRect().top)));
    return {
      label: n.getAttribute("aria-label") ?? n.getAttribute("role") ?? n.tagName,
      jumlahItem: anak.length,
      jumlahBaris: barisY.size,
      tinggi: Math.round(n.getBoundingClientRect().height),
      y: atas(n),
    };
  });

  // Kontrol utama: tombol aksi pertama yang bukan navigasi, muat ulang, atau filter.
  const tombol = [...main.querySelectorAll("button")].filter(terlihat);
  const utama = tombol.find((b) => /Ajukan|Buat|Tambah|Kirim|Mulai|Baca GPS|Tukar|Catat/.test((b.innerText ?? "").replace(/\s+/g, " ")));

  // Kedalaman kartu: berapa lapis wadah berbingkai bersarang.
  let kedalamanKartu = 0;
  for (const el of main.querySelectorAll("*")) {
    if (!terlihat(el)) continue;
    const g = getComputedStyle(el);
    if (g.borderTopWidth === "0px" && g.boxShadow === "none") continue;
    let lapis = 0;
    for (let p = el; p && p !== main; p = p.parentElement) {
      const gp = getComputedStyle(p);
      if (gp.borderTopWidth !== "0px" || gp.boxShadow !== "none") lapis += 1;
    }
    kedalamanKartu = Math.max(kedalamanKartu, lapis);
  }

  const panel = [...main.querySelectorAll("section, article")].filter(terlihat)
    .map((s) => ({ judul: (s.querySelector("h2, h3")?.innerText ?? "").trim().slice(0, 38), tinggi: Math.round(s.getBoundingClientRect().height) }))
    .filter((p) => p.tinggi > 40);

  const ukuranFont = new Map();
  for (const el of main.querySelectorAll("*")) {
    if (el.children.length !== 0 || typeof el.innerText !== "string") continue;
    if (!el.innerText.trim() || !terlihat(el)) continue;
    const px = Math.round(parseFloat(getComputedStyle(el).fontSize));
    ukuranFont.set(px, (ukuranFont.get(px) ?? 0) + 1);
  }

  return {
    judul: main.querySelector("h1")?.innerText.trim() ?? null,
    barisMenu,
    totalBarisMenu: barisMenu.reduce((n, b) => n + b.jumlahBaris, 0),
    tinggiMenu: barisMenu.reduce((n, b) => n + b.tinggi, 0),
    kontrolUtama: utama ? (utama.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 40) : null,
    yKontrolUtama: utama ? atas(utama) : null,
    kontrolUtamaDiLayarAwal: utama ? atas(utama) + utama.getBoundingClientRect().height <= tinggiViewport : null,
    kedalamanKartu,
    panelTerpanjang: panel.length ? panel.reduce((a, b) => (b.tinggi > a.tinggi ? b : a)) : null,
    jumlahPanel: panel.length,
    ukuranFontTerkecil: [...ukuranFont.keys()].sort((a, b) => a - b)[0] ?? null,
    fontDibawah12: [...ukuranFont.entries()].filter(([px]) => px < 12).reduce((n, [, c]) => n + c, 0),
    barisTabel: [...main.querySelectorAll("table tbody tr")].filter(terlihat).length,
    adaPaginasi: tombol.some((b) => /Berikutnya/.test(b.innerText ?? "")),
    tinggiHalaman: document.documentElement.scrollHeight,
    lebarLayout: window.innerWidth,
    halamanTergeserMendatar: document.documentElement.scrollWidth > window.innerWidth + 1,
    meluberTerlihat: [...main.querySelectorAll("*")].filter((el) => {
      if (!terlihat(el)) return false;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.right <= window.innerWidth + 1) return false;
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (getComputedStyle(p).overflowX !== "visible") return false;
      }
      return true;
    }).map((el) => ({ tag: el.tagName, teks: (el.innerText ?? "").trim().slice(0, 28), kanan: Math.round(el.getBoundingClientRect().right) })).slice(0, 4),
  };
}

const { halaman, konsol, gagalJaringan, tutup } = await bukaBrowser({ lebar, tinggi: tinggiLayar });
const hasil = [];
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

async function tungguSiap(batasMs = 40000) {
  const batas = Date.now() + batasMs;
  let berturut = 0;
  while (Date.now() < batas) {
    await tunggu(300);
    try { berturut = (await halaman.evaluasi(siap)) ? berturut + 1 : 0; } catch { berturut = 0; }
    if (berturut >= 2) return true;
  }
  return false;
}

/** Pagination sungguhan: klik Berikutnya lalu pastikan isinya berubah. */
async function ujiPaginasi() {
  const sebelum = await halaman.evaluasi(() => {
    const m = document.querySelector("main");
    const b = [...m.querySelectorAll("button")].find((x) => /Berikutnya/.test(x.innerText ?? ""));
    if (!b) return null;
    return { mati: b.disabled, cap: (m.innerText ?? "").slice(0, 400) };
  });
  if (!sebelum) return { ada: false };
  if (sebelum.mati) return { ada: true, aktif: false };
  await halaman.evaluasi(() => {
    [...document.querySelectorAll("main button")].find((x) => /Berikutnya/.test(x.innerText ?? ""))?.click();
  });
  const batas = Date.now() + 10000;
  while (Date.now() < batas) {
    await tunggu(300);
    const kini = await halaman.evaluasi(() => (document.querySelector("main").innerText ?? "").slice(0, 400));
    if (kini !== sebelum.cap) return { ada: true, aktif: true, berpindah: true };
  }
  return { ada: true, aktif: true, berpindah: false };
}

/** Satu langkah per layar: apakah kontrol utama membuka pop-up/langkah, atau menumpuk form. */
async function ujiAksiUtama() {
  const sebelum = await halaman.evaluasi(() => ({
    tinggi: document.documentElement.scrollHeight,
    dialog: document.querySelectorAll('[role="dialog"][aria-modal="true"]').length,
  }));
  const diklik = await halaman.evaluasi(() => {
    const b = [...document.querySelectorAll("main button")]
      .find((x) => /Ajukan|Buat|Tambah|Mulai|Tukar|Catat/.test((x.innerText ?? "").replace(/\s+/g, " ")) && !x.disabled);
    if (!b) return null;
    b.click();
    return (b.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
  });
  if (!diklik) return { adaKontrol: false };
  await tunggu(1500);
  const sesudah = await halaman.evaluasi(() => ({
    tinggi: document.documentElement.scrollHeight,
    dialog: document.querySelectorAll('[role="dialog"][aria-modal="true"]').length,
    langkahDiUrl: new URLSearchParams(window.location.search).get("langkah"),
  }));
  return {
    adaKontrol: true, tombol: diklik,
    membukaDialog: sesudah.dialog > sebelum.dialog,
    langkahDiUrl: sesudah.langkahDiUrl,
    tambahTinggi: sesudah.tinggi - sebelum.tinggi,
  };
}

try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });

  for (const rute of RUTE) {
    konsol.length = 0;
    gagalJaringan.length = 0;
    await halaman.kirim("Page.navigate", { url: ASAL + rute });
    const ok = await tungguSiap();
    const awal = await halaman.evaluasi(ukur, tinggiLayar);
    const paginasi = await ujiPaginasi();
    await halaman.kirim("Page.navigate", { url: ASAL + rute });
    await tungguSiap();
    const aksi = await ujiAksiUtama();

    hasil.push({
      rute, siap: ok, ...awal, paginasi, aksiUtama: aksi,
      galatKonsol: konsol.filter((k) => k.jenis !== "warning").map((k) => k.teks).slice(0, 3),
      jaringanGagal: gagalJaringan.filter((g) => !/\/api\/auth\//.test(g.url)).map((g) => `${g.status} ${g.url.replace(ASAL, "")}`).slice(0, 3),
    });
    console.log(`${rute.padEnd(32)} menu=${awal.totalBarisMenu}baris/${awal.tinggiMenu}px utama=y${awal.yKontrolUtama ?? "-"}(${awal.kontrolUtamaDiLayarAwal}) kartu=${awal.kedalamanKartu} panel=${awal.panelTerpanjang?.tinggi ?? "-"} font<12=${awal.fontDibawah12} geser=${awal.halamanTergeserMendatar} pag=${paginasi.berpindah ? "pindah" : paginasi.ada ? (paginasi.aktif ? "aktif" : "mati") : "-"} aksi=${aksi.adaKontrol ? (aksi.membukaDialog ? "dialog" : aksi.langkahDiUrl ? "langkah" : `inline+${aksi.tambahTinggi}`) : "-"}`);
  }
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", `turunan-${lebar}px-${label}.json`);
writeFileSync(berkas, JSON.stringify(hasil, null, 1));
console.log("bukti:", berkas);
