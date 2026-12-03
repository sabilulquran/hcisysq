/**
 * Memeriksa /admin/attendance/devices/$deviceId/users pada satu lebar layar:
 * posisi judul daftar, pencarian, pagination, buka/tutup antrean, dan overflow.
 *
 *   node apps/web/uji/periksa-pengguna-mesin.mjs 376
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
const rute = `/admin/attendance/devices/${ids.deviceId}/users`;

/** Predikat isi: layar dianggap siap saat panel daftar dan antrean sudah selesai memuat. */
function siap() {
  const main = document.querySelector("main");
  if (!main) return false;
  const teks = main.innerText;
  if (!teks.includes("Pengguna mesin") || !teks.includes("Antrean review mapping")) return false;
  // Tidak boleh ada status memuat yang masih berjalan.
  return ![...main.querySelectorAll("*")].some((el) =>
    el.children.length === 0
    && typeof el.innerText === "string"
    && /^Memuat\b/.test(el.innerText.trim())
    && el.innerText.trim().length < 80);
}

function ukur() {
  const atas = (sel, teks) => {
    const el = [...document.querySelectorAll(sel)]
      .find((e) => typeof e.innerText === "string" && e.innerText.trim().startsWith(teks));
    return el ? Math.round(el.getBoundingClientRect().top + window.scrollY) : null;
  };
  const antrean = document.querySelector("#antrean-review-mapping");
  const cari = document.querySelector("input[placeholder^='Cari PIN']");
  const tabel = document.querySelector("main table");
  return {
    yJudulPenggunaMesin: atas("main h2", "Pengguna mesin"),
    yAntreanReview: atas("main h2", "Antrean review mapping"),
    yKotakCari: cari ? Math.round(cari.getBoundingClientRect().top + window.scrollY) : null,
    yTabel: tabel ? Math.round(tabel.getBoundingClientRect().top + window.scrollY) : null,
    antreanTerbuka: antrean ? antrean.hasAttribute("open") : null,
    ringkasanAntrean: antrean?.querySelector("summary p")?.innerText.trim() ?? null,
    adaPintasAntrean: [...document.querySelectorAll("main a")]
      .some((a) => a.getAttribute("href") === "#antrean-review-mapping"),
    barisTabel: document.querySelectorAll("main table tbody tr").length,
    tombolPaginasi: [...document.querySelectorAll("main button")]
      .filter((b) => /Sebelumnya|Berikutnya/.test(b.innerText ?? "")).length,
    tinggiHalaman: document.documentElement.scrollHeight,
    // Overflow yang berarti adalah yang membuat seluruh halaman tergeser mendatar.
    // Tabel lebar di dalam wadah `overflow-x-auto` memang digulir sendiri dan tidak dihitung.
    halamanTergeserMendatar: document.documentElement.scrollWidth > window.innerWidth + 1,
    meluberDiLuarWadahGulir: [...document.querySelectorAll("main *")]
      .filter((el) => {
        if (el.getBoundingClientRect().right <= window.innerWidth + 1) return false;
        for (let p = el.parentElement; p; p = p.parentElement) {
          if (getComputedStyle(p).overflowX !== "visible") return false;
        }
        return true;
      })
      .map((el) => el.tagName + "." + String(el.className).split(" ")[0]).slice(0, 5),
  };
}

const { halaman, konsol, gagalJaringan, tutup } = await bukaBrowser({ lebar, tinggi: lebar < 700 ? 820 : 900 });
const catatan = [];

async function tungguSiap(batasMs = 30000) {
  const batas = Date.now() + batasMs;
  while (Date.now() < batas) {
    await new Promise((r) => setTimeout(r, 300));
    try {
      if (await halaman.evaluasi(siap)) return true;
    } catch { /* konteks belum siap */ }
  }
  return false;
}

try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });
  await halaman.kirim("Page.navigate", { url: ASAL + rute });
  const siapAwal = await tungguSiap();
  catatan.push({ langkah: "muat (antrean tertutup)", siap: siapAwal, ...(await halaman.evaluasi(ukur)) });

  // Buka antrean lewat summary, seperti pengguna mengkliknya.
  await halaman.evaluasi(() => {
    document.querySelector("#antrean-review-mapping summary")?.click();
  });
  await new Promise((r) => setTimeout(r, 1200));
  catatan.push({ langkah: "antrean dibuka", ...(await halaman.evaluasi(ukur)) });

  const isiAntrean = await halaman.evaluasi(() => {
    const d = document.querySelector("#antrean-review-mapping");
    return {
      barisPrioritas: d.querySelectorAll("[class*='divide-y'] > div").length,
      adaPaginasiAntrean: [...d.querySelectorAll("button")].some((b) => /Berikutnya/.test(b.innerText ?? "")),
      ubinStatistik: [...d.querySelectorAll("div")]
        .filter((e) => /^(Belum terhubung|Rekomendasi nama sama|Rekomendasi nama mirip|Tanpa rekomendasi)$/.test(e.innerText.trim())).length,
      tautanTinjau: [...d.querySelectorAll("a")].filter((a) => a.getAttribute("href") === "#device-user-list").length,
    };
  });
  catatan.push({ langkah: "isi antrean", ...isiAntrean });

  // Tutup lagi.
  await halaman.evaluasi(() => {
    document.querySelector("#antrean-review-mapping summary")?.click();
  });
  await new Promise((r) => setTimeout(r, 800));
  catatan.push({ langkah: "antrean ditutup lagi", ...(await halaman.evaluasi(ukur)) });

  // Urutan fokus keyboard harus mengikuti urutan visual.
  const urutanFokus = await halaman.evaluasi(() => {
    const fokusabel = [...document.querySelectorAll("main a[href], main button, main input, main select, main summary")]
      .filter((el) => el.getBoundingClientRect().height > 0);
    const posisi = fokusabel.map((el) => Math.round(el.getBoundingClientRect().top + window.scrollY));
    // Toleransi satu baris: elemen pada baris yang sama boleh berbeda beberapa piksel.
    const rincian = [];
    for (let i = 1; i < posisi.length; i += 1) {
      if (posisi[i] < posisi[i - 1] - 24) {
        rincian.push({
          dari: `${fokusabel[i - 1].tagName} ${(fokusabel[i - 1].innerText ?? "").trim().slice(0, 28)} @${posisi[i - 1]}`,
          ke: `${fokusabel[i].tagName} ${(fokusabel[i].innerText ?? "").trim().slice(0, 28)} @${posisi[i]}`,
        });
      }
    }
    return { jumlahFokusabel: fokusabel.length, lompatanMundur: rincian.length, rincian: rincian.slice(0, 5) };
  });
  catatan.push({ langkah: "urutan fokus", ...urutanFokus });

  catatan.push({
    langkah: "konsol",
    galat: konsol.filter((k) => k.jenis !== "warning").map((k) => k.teks).slice(0, 5),
    jaringanGagal: gagalJaringan.filter((g) => !/\/api\/auth\//.test(g.url)).slice(0, 5),
  });
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", `pengguna-mesin-${lebar}px-${label}.json`);
writeFileSync(berkas, JSON.stringify({ rute, lebar, label, catatan }, null, 1));
console.log(JSON.stringify(catatan, null, 1));
console.log("bukti:", berkas);
