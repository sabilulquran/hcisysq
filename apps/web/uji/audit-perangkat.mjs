/**
 * Audit cabang perangkat: daftar mesin + 10 rute detail, pada satu lebar layar.
 * Membedakan isi, keadaan kosong, fitur terblokir, dan calon cacat desain, serta
 * menguji pagination betul-betul berpindah halaman.
 *
 *   node apps/web/uji/audit-perangkat.mjs 376 terisi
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

const SUB = ["daftar", "", "users", "transactions", "data", "settings",
  "biometrics", "commands", "operations", "maintenance", "diagnostics"];

const alamat = (sub) => sub === "daftar"
  ? "/admin/attendance/devices"
  : `/admin/attendance/devices/${ids.deviceId}${sub ? `/${sub}` : ""}`;

/**
 * Siap = kerangka mesin sudah terpasang dan tidak ada status memuat yang berjalan.
 * Navigasi bagian hanya muncul setelah detail mesin benar-benar ada, jadi ia dipakai
 * sebagai penanda; tanpa ini layar sempat terukur saat tabel belum terisi dan keadaan
 * "Tidak ada data" tidak bisa dibedakan dari "belum dimuat".
 */
function siap(opsi) {
  const main = document.querySelector("main");
  if (!main) return false;
  if (!main.querySelector("h1, h2")) return false;
  if (opsi?.butuhNavMesin && !document.querySelector("nav[aria-label='Bagian mesin fingerprint']")) return false;
  return ![...main.querySelectorAll("*")].some((el) =>
    el.children.length === 0
    && typeof el.innerText === "string"
    && /^(Memuat|Menyiapkan)\b/.test(el.innerText.trim())
    && el.innerText.trim().length < 80);
}

function potret() {
  const main = document.querySelector("main");
  // Halaman sempat merender ulang; biarkan pemanggil mencoba lagi alih-alih melempar.
  if (!main) return { belumSiapDiukur: true };
  const teks = (main.innerText ?? "").replace(/\s+/g, " ").trim();
  const tombol = [...main.querySelectorAll("button")];

  // Panel tingkat atas dan posisinya: dipakai menilai tumpukan di layar kecil.
  const panel = [...main.querySelectorAll("section, details")]
    .filter((el) => !el.closest("section:not(:scope), details:not(:scope)") || true)
    .filter((el) => el.getBoundingClientRect().height > 40)
    .map((el) => ({
      judul: (el.querySelector("h2, summary h2")?.innerText ?? "").trim().slice(0, 42),
      y: Math.round(el.getBoundingClientRect().top + window.scrollY),
      tinggi: Math.round(el.getBoundingClientRect().height),
    }))
    .filter((p) => p.judul);

  // Ukuran teks terkecil yang benar-benar tampil: memburu teks mikro di HP.
  const ukuran = new Map();
  for (const el of main.querySelectorAll("*")) {
    if (el.children.length !== 0 || typeof el.innerText !== "string") continue;
    if (!el.innerText.trim() || el.getBoundingClientRect().height === 0) continue;
    const px = Math.round(parseFloat(getComputedStyle(el).fontSize));
    ukuran.set(px, (ukuran.get(px) ?? 0) + 1);
  }

  return {
    judulBagian: [...main.querySelectorAll("h2, h3")].map((h) => (h.innerText ?? "").trim()).filter(Boolean).slice(0, 10),
    panel,
    panelTerdalamY: panel.length ? Math.max(...panel.map((p) => p.y)) : null,
    barisTabel: main.querySelectorAll("table tbody tr").length,
    tombolPaginasi: tombol.filter((b) => /Sebelumnya|Berikutnya/.test(b.innerText ?? "")).length,
    labelAksiMati: tombol.filter((b) => b.disabled).map((b) => (b.innerText ?? "").replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 6),
    kalimatKosong: [...main.querySelectorAll("p, li, td, div")]
      .filter((el) => el.children.length === 0 && typeof el.innerText === "string")
      .map((el) => el.innerText.trim())
      .filter((t) => /belum ada|tidak ada|belum pernah|belum tersedia|belum diaktifkan|tidak tersedia/i.test(t))
      .slice(0, 5),
    ukuranTeks: [...ukuran.entries()].sort((a, b) => a[0] - b[0]).map(([px, n]) => `${px}px×${n}`),
    panjangTeks: teks.length,
    tinggiHalaman: document.documentElement.scrollHeight,
    halamanTergeserMendatar: document.documentElement.scrollWidth > window.innerWidth + 1,
    meluberDiLuarWadahGulir: [...main.querySelectorAll("*")].filter((el) => {
      if (el.getBoundingClientRect().right <= window.innerWidth + 1) return false;
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (getComputedStyle(p).overflowX !== "visible") return false;
      }
      return true;
    }).map((el) => el.tagName + "." + String(el.className).split(" ")[0]).slice(0, 4),
    penandaAktif: [...document.querySelectorAll("a[aria-current='page']")]
      .map((a) => (a.innerText ?? "").trim()).filter(Boolean),
  };
}

const { halaman, konsol, gagalJaringan, tutup } = await bukaBrowser({ lebar, tinggi: lebar < 700 ? 820 : 900 });
const hasil = [];

// Diagnostik merangkai empat sub-halaman dan paling lama mengendap, jadi batasnya longgar.
async function tungguSiap(opsi, batasMs = 50000) {
  const batas = Date.now() + batasMs;
  let berturut = 0;
  while (Date.now() < batas) {
    await new Promise((r) => setTimeout(r, 300));
    try {
      // Dua bacaan siap berturut-turut: satu bacaan masih bisa mengenai jeda antar-render.
      berturut = (await halaman.evaluasi(siap, opsi)) ? berturut + 1 : 0;
      if (berturut >= 2) return true;
    } catch { berturut = 0; }
  }
  return false;
}

/** Pagination nyata: klik Berikutnya lalu pastikan isi baris benar-benar berubah. */
async function ujiPaginasi() {
  const sebelum = await halaman.evaluasi(() => {
    const t = document.querySelector("main table tbody");
    return t ? { baris: t.children.length, cap: t.innerText.slice(0, 120) } : null;
  });
  if (!sebelum || sebelum.baris === 0) return { ada: false };
  const diklik = await halaman.evaluasi(() => {
    const b = [...document.querySelectorAll("main button")]
      .find((x) => /Berikutnya/.test(x.innerText ?? "") && !x.disabled);
    if (!b) return false;
    b.click();
    return true;
  });
  if (!diklik) return { ada: true, tombolAktif: false };
  const batas = Date.now() + 10000;
  while (Date.now() < batas) {
    await new Promise((r) => setTimeout(r, 300));
    const kini = await halaman.evaluasi(() => {
      const t = document.querySelector("main table tbody");
      return t ? { baris: t.children.length, cap: t.innerText.slice(0, 120) } : null;
    });
    if (kini && kini.cap !== sebelum.cap) {
      return { ada: true, tombolAktif: true, berpindah: true, barisSebelum: sebelum.baris, barisSesudah: kini.baris };
    }
  }
  return { ada: true, tombolAktif: true, berpindah: false };
}

try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });

  for (const sub of SUB) {
    konsol.length = 0;
    gagalJaringan.length = 0;
    await halaman.kirim("Page.navigate", { url: ASAL + alamat(sub) });
    const ok = await tungguSiap({ butuhNavMesin: sub !== "daftar" });
    let p = null;
    for (let i = 0; i < 4; i += 1) {
      try {
        p = await halaman.evaluasi(potret);
      } catch {
        p = null;
      }
      if (p && !p.belumSiapDiukur && (p.panel?.length || p.judulBagian?.length)) break;
      await new Promise((r) => setTimeout(r, 800));
    }
    p = p ?? { belumSiapDiukur: true };
    const paginasi = await ujiPaginasi();
    hasil.push({
      rute: sub === "daftar" ? "/admin/attendance/devices" : (sub || "(ringkasan)"),
      siap: ok,
      ...p,
      paginasi,
      galatKonsol: konsol.filter((k) => k.jenis !== "warning").map((k) => k.teks).slice(0, 3),
      jaringanGagal: gagalJaringan.filter((g) => !/\/api\/auth\//.test(g.url)).slice(0, 3),
    });
    console.log(`${(sub || "(ringkasan)").padEnd(14)} siap=${ok ? "y" : "n"} panel=${p.panel?.length ?? "-"} ybawah=${p.panelTerdalamY ?? "-"} baris=${p.barisTabel ?? "-"} pag=${paginasi.berpindah ? "pindah" : paginasi.ada ? "ada" : "-"} geser=${p.halamanTergeserMendatar ? "YA" : "tidak"} teksKecil=${p.ukuranTeks?.[0] ?? "-"}`);
  }
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", `audit-perangkat-${lebar}px-${label}.json`);
writeFileSync(berkas, JSON.stringify(hasil, null, 1));
console.log("bukti:", berkas);
