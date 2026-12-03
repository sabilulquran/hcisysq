/**
 * Memeriksa /admin/attendance/devices/$deviceId/diagnostics pada satu lebar layar:
 * tinggi awal, judul ganda, ukuran teks, panel teknis yang dapat dibuka dengan
 * keyboard, tautan langsung ke kendali pengiriman fisik, dan overflow.
 *
 *   node apps/web/uji/periksa-diagnostik.mjs 376 [terisi|kosong] [deviceId]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const lebar = Number(process.argv[2] ?? 376);
const label = process.argv[3] ?? "terisi";

const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();
const ids = JSON.parse(readFileSync(join(DIR, "id-uji.json"), "utf8"));
const deviceId = process.argv[4] ?? ids.deviceId;
const rute = `/admin/attendance/devices/${deviceId}/diagnostics`;

function siap() {
  if (!document.querySelector("nav[aria-label='Bagian mesin fingerprint']")) return false;
  const main = document.querySelector("main");
  if (!main || !main.querySelector("h2")) return false;
  return ![...main.querySelectorAll("*")].some((el) =>
    el.children.length === 0 && typeof el.innerText === "string"
    && /^(Memuat|Menyiapkan)\b/.test(el.innerText.trim()) && el.innerText.trim().length < 80);
}

function potret() {
  const main = document.querySelector("main");
  if (!main) return { belumSiap: true };
  const judul = [...main.querySelectorAll("h2, h3")]
    .filter((h) => h.getBoundingClientRect().height > 0)
    .map((h) => (h.innerText ?? "").trim()).filter(Boolean);
  const hitung = new Map();
  for (const j of judul) hitung.set(j, (hitung.get(j) ?? 0) + 1);

  const ukuran = new Map();
  for (const el of main.querySelectorAll("*")) {
    if (el.children.length !== 0 || typeof el.innerText !== "string") continue;
    if (!el.innerText.trim() || el.getBoundingClientRect().height === 0) continue;
    const px = Math.round(parseFloat(getComputedStyle(el).fontSize));
    ukuran.set(px, (ukuran.get(px) ?? 0) + 1);
  }

  const panel = [...main.querySelectorAll("details")].map((d) => ({
    judul: (d.querySelector("summary h2, summary")?.innerText ?? "").trim().split("\n")[0].slice(0, 46),
    terbuka: d.hasAttribute("open"),
  }));

  return {
    tinggiHalaman: document.documentElement.scrollHeight,
    judulTampil: judul,
    judulGanda: [...hitung.entries()].filter(([, n]) => n > 1).map(([j, n]) => `${j} ×${n}`),
    ukuranTeks: [...ukuran.entries()].sort((a, b) => a[0] - b[0]).map(([px, n]) => `${px}px×${n}`),
    jumlahElemen11px: ukuran.get(11) ?? 0,
    panel,
    halamanTergeserMendatar: document.documentElement.scrollWidth > window.innerWidth + 1,
    // Hanya elemen yang benar-benar dirender yang dinilai: isi <details> tertutup
    // memang tidak tampil, jadi rect-nya tidak boleh dipakai menyimpulkan overflow.
    meluberDiLuarWadahGulir: [...main.querySelectorAll("*")].filter((el) => {
      // `<details>` tertutup di Chrome memakai content-visibility, sehingga isinya
      // tetap punya rect lama walau tidak dirender. `checkVisibility` yang menentukan.
      if (!el.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true })) return false;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      if (r.right <= window.innerWidth + 1) return false;
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (getComputedStyle(p).overflowX !== "visible") return false;
      }
      return true;
    }).map((el) => ({
      tag: el.tagName,
      label: (el.getAttribute("aria-label") ?? el.getAttribute("placeholder") ?? (el.innerText ?? "")).trim().slice(0, 44),
      lebar: Math.round(el.getBoundingClientRect().width),
      kanan: Math.round(el.getBoundingClientRect().right),
      tampak: true,
    })).slice(0, 6),
    // Khusus pasangan host/port yang dilaporkan: keadaan sebenarnya, apa pun hasilnya.
    hostPort: ["Approved ADMS server host", "Approved ADMS server port"].map((label) => {
      const el = main.querySelector(`[aria-label="${label}"]`);
      if (!el) return { label, ada: false };
      const r = el.getBoundingClientRect();
      const tampak = el.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true });
      return {
        label,
        ada: true,
        tampak,
        lebar: Math.round(r.width),
        kanan: Math.round(r.right),
        lebarLayar: window.innerWidth,
        meluber: tampak && r.width > 0 && r.right > window.innerWidth + 1,
      };
    }),
  };
}

const { halaman, konsol, gagalJaringan, tutup } = await bukaBrowser({ lebar, tinggi: lebar < 700 ? 820 : 900 });
const catatan = [];

async function tungguSiap(batasMs = 50000) {
  const batas = Date.now() + batasMs;
  let berturut = 0;
  while (Date.now() < batas) {
    await new Promise((r) => setTimeout(r, 350));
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
  catatan.push({ langkah: "muat awal (panel tertutup)", siap: ok, ...(await halaman.evaluasi(potret)) });

  // Buka seluruh panel teknis lewat keyboard: fokus summary lalu tekan Enter.
  const hasilKeyboard = [];
  const jumlahPanel = await halaman.evaluasi(() => document.querySelectorAll("main details").length);
  for (let i = 0; i < jumlahPanel; i += 1) {
    const sebelum = await halaman.evaluasi((idx) => {
      const d = document.querySelectorAll("main details")[idx];
      d.querySelector("summary").focus();
      return {
        judul: (d.querySelector("summary h2, summary")?.innerText ?? "").trim().split("\n")[0].slice(0, 46),
        terfokus: document.activeElement === d.querySelector("summary"),
        terbuka: d.hasAttribute("open"),
      };
    }, i);
    // `rawKeyDown` + `char` + `keyUp`: tanpa `char`, Chrome headless tidak menjalankan
    // aksi bawaan Enter pada <summary>.
    await halaman.kirim("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await halaman.kirim("Input.dispatchKeyEvent", { type: "char", key: "Enter", text: "\r", unmodifiedText: "\r" });
    await halaman.kirim("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await new Promise((r) => setTimeout(r, 400));
    const sesudah = await halaman.evaluasi((idx) => {
      const d = document.querySelectorAll("main details")[idx];
      return { terbuka: d.hasAttribute("open") };
    }, i);
    hasilKeyboard.push({ ...sebelum, terbukaSesudahEnter: sesudah.terbuka });
  }
  catatan.push({ langkah: "buka tiap panel dengan Enter", hasilKeyboard });

  await new Promise((r) => setTimeout(r, 1500));
  catatan.push({ langkah: "semua panel terbuka", ...(await halaman.evaluasi(potret)) });

  // Tutup kembali panel pertama dengan Spasi.
  await halaman.evaluasi(() => document.querySelector("main details summary").focus());
  await halaman.kirim("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 });
  await halaman.kirim("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 });
  await new Promise((r) => setTimeout(r, 500));
  catatan.push({
    langkah: "tutup panel pertama dengan Spasi",
    panelPertamaTerbuka: await halaman.evaluasi(() => document.querySelector("main details").hasAttribute("open")),
  });

  // Tautan langsung ke kendali pengiriman fisik: apakah targetnya tercapai?
  await halaman.kirim("Page.navigate", { url: `${ASAL}${rute}#physical-delivery-controls` });
  await tungguSiap();
  await new Promise((r) => setTimeout(r, 1500));
  catatan.push({
    langkah: "tautan langsung #physical-delivery-controls",
    ...(await halaman.evaluasi(() => {
      const t = document.getElementById("physical-delivery-controls");
      const d = t?.closest("details");
      return {
        targetAda: Boolean(t),
        panelPembungkusTerbuka: d ? d.hasAttribute("open") : null,
        targetTerlihat: t ? t.getBoundingClientRect().height > 0 : false,
      };
    })),
  });

  catatan.push({
    langkah: "konsol",
    galat: konsol.filter((k) => k.jenis !== "warning").map((k) => k.teks).slice(0, 5),
    jaringanGagal: gagalJaringan.filter((g) => !/\/api\/auth\//.test(g.url)).slice(0, 5),
  });
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", `diagnostik-${lebar}px-${label}.json`);
writeFileSync(berkas, JSON.stringify({ rute, lebar, label, catatan }, null, 1));
const awal = catatan[0];
console.log(`${lebar}px ${label}: tinggi awal=${awal.tinggiHalaman} judulGanda=${JSON.stringify(awal.judulGanda)} 11px=${awal.jumlahElemen11px} geser=${awal.halamanTergeserMendatar} panel=${awal.panel.length}`);
console.log("bukti:", berkas);
