/**
 * Mengukur /app/attendance/clock: posisi aksi utama di layar awal, navigasi,
 * kamera, akses klarifikasi, urutan fokus, dan overflow.
 *
 * Tidak pernah menekan Clock in/Clock out maupun mengirim klarifikasi.
 *
 *   node apps/web/uji/periksa-clock.mjs 342 sebelum [rute]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const lebar = Number(process.argv[2] ?? 342);
const label = process.argv[3] ?? "sebelum";
// Git Bash mengubah argumen berawalan "/" menjadi path Windows, jadi garis miringnya ditambahkan di sini.
const rute = `/${(process.argv[4] ?? "app/attendance/clock").replace(/^.*?(app\/attendance.*)$/, "$1").replace(/^\/+/, "")}`;
const tinggiLayar = lebar < 700 ? 740 : 900;

const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();

function siap() {
  const main = document.querySelector("main");
  if (!main) return false;
  const teks = main.innerText ?? "";
  if (!teks.trim()) return false;
  return !/Memuat jadwal/.test(teks);
}

function ukur(tinggiViewport) {
  const main = document.querySelector("main");
  const terlihat = (el) => el.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true });
  const atas = (el) => Math.round(el.getBoundingClientRect().top + window.scrollY);

  const nav = document.querySelector("nav[aria-label='Layanan kehadiran pegawai'], nav[aria-label='Kembali ke kehadiran']");
  const tombol = [...main.querySelectorAll("button")].filter(terlihat);
  const cariTombol = (re) => tombol.find((b) => re.test((b.innerText ?? "").replace(/\s+/g, " ")));

  const gps = cariTombol(/Baca GPS|GPS ±/);
  const h1 = main.querySelector("h1");
  const video = main.querySelector("video");
  const formKlarifikasi = [...main.querySelectorAll("form")].filter(terlihat)
    .filter((f) => /[Kk]larifikasi|[Jj]ustifikasi|[Kk]oreksi/.test(f.innerText ?? ""));

  const fokusabel = [...main.querySelectorAll("a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary")]
    .filter((el) => terlihat(el) && el.getBoundingClientRect().height > 0);
  const posisi = fokusabel.map(atas);
  let mundur = 0;
  for (let i = 1; i < posisi.length; i += 1) if (posisi[i] < posisi[i - 1] - 24) mundur += 1;

  return {
    navAda: Boolean(nav),
    navLabel: nav?.getAttribute("aria-label") ?? null,
    navTinggi: nav ? Math.round(nav.getBoundingClientRect().height) : null,
    navTautan: nav ? [...nav.querySelectorAll("a")].map((a) => (a.innerText ?? "").trim()) : [],
    yH1: h1 ? atas(h1) : null,
    teksH1: h1?.innerText.trim() ?? null,
    yTombolGps: gps ? atas(gps) : null,
    labelTombolGps: gps ? (gps.innerText ?? "").replace(/\s+/g, " ").trim() : null,
    gpsDiLayarAwal: gps ? atas(gps) + gps.getBoundingClientRect().height <= tinggiViewport : null,
    videoAda: Boolean(video),
    videoTerlihat: video ? terlihat(video) : false,
    videoTinggi: video && terlihat(video) ? Math.round(video.getBoundingClientRect().height) : 0,
    formKlarifikasiPermanen: formKlarifikasi.length,
    yFormKlarifikasi: formKlarifikasi.length ? atas(formKlarifikasi[0]) : null,
    tautanKlarifikasi: [...main.querySelectorAll("a, button")].filter(terlihat)
      .filter((el) => /[Kk]larifikasi/.test((el.innerText ?? "").trim()))
      .map((el) => ({ teks: (el.innerText ?? "").trim().slice(0, 44), href: el.getAttribute("href") ?? null })),
    tombolUtama: tombol.map((b) => ({ teks: (b.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 34), mati: b.disabled })).slice(0, 12),
    dialogTerbuka: document.querySelectorAll('[role="dialog"][aria-modal="true"]').length,
    jumlahFokusabel: fokusabel.length,
    lompatanFokusMundur: mundur,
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
    }).map((el) => ({ tag: el.tagName, teks: (el.innerText ?? "").trim().slice(0, 30), kanan: Math.round(el.getBoundingClientRect().right) })).slice(0, 5),
  };
}

const { halaman, konsol, gagalJaringan, tutup } = await bukaBrowser({ lebar, tinggi: tinggiLayar });
const catatan = [];

async function tungguSiap(batasMs = 40000) {
  const batas = Date.now() + batasMs;
  let berturut = 0;
  while (Date.now() < batas) {
    await new Promise((r) => setTimeout(r, 300));
    try { berturut = (await halaman.evaluasi(siap)) ? berturut + 1 : 0; } catch { berturut = 0; }
    if (berturut >= 2) return true;
  }
  return false;
}

try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });
  await halaman.kirim("Page.navigate", { url: ASAL + rute });
  const ok = await tungguSiap();
  catatan.push({ langkah: "muat", siap: ok, ...(await halaman.evaluasi(ukur, tinggiLayar)) });

  // Tautan hash lama: harus tetap membuka akses klarifikasi.
  await halaman.kirim("Page.navigate", { url: `${ASAL}${rute}#clarification` });
  await tungguSiap();
  await new Promise((r) => setTimeout(r, 1500));
  catatan.push({ langkah: "hash #clarification", ...(await halaman.evaluasi(ukur, tinggiLayar)) });

  // Buka klarifikasi lewat tautan/tombol yang tersedia, tanpa mengirim apa pun.
  const dibuka = await halaman.evaluasi(() => {
    const el = [...document.querySelectorAll("main a, main button")]
      .find((x) => /[Kk]larifikasi/.test((x.innerText ?? "").trim()) && !/[Rr]iwayat/.test((x.innerText ?? "").trim()));
    if (!el) return { ada: false };
    el.click();
    return { ada: true, teks: (el.innerText ?? "").trim().slice(0, 40), href: el.getAttribute("href") };
  });
  await new Promise((r) => setTimeout(r, 1500));
  catatan.push({ langkah: "klik akses klarifikasi", dibuka, ...(await halaman.evaluasi(ukur, tinggiLayar)) });

  catatan.push({
    langkah: "konsol",
    galat: konsol.filter((k) => k.jenis !== "warning").map((k) => k.teks).slice(0, 5),
    jaringanGagal: gagalJaringan.filter((g) => !/\/api\/auth\//.test(g.url)).slice(0, 5),
  });
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const nama = `clock-${lebar}px-${label}${rute.includes("shift-swap") ? "-shiftswap" : ""}`;
const berkas = join(DIR, "bukti", `${nama}.json`);
writeFileSync(berkas, JSON.stringify({ rute, lebar, tinggiLayar, label, catatan }, null, 1));
const a = catatan[0];
console.log(`${lebar}px ${label} ${rute}: nav=${a.navTinggi ?? "-"}px h1=y${a.yH1} gps=y${a.yTombolGps} diLayarAwal=${a.gpsDiLayarAwal} video=${a.videoTinggi}px formKlarifikasi=${a.formKlarifikasiPermanen} tinggi=${a.tinggiHalaman} geser=${a.halamanTergeserMendatar}`);
console.log("bukti:", berkas);
