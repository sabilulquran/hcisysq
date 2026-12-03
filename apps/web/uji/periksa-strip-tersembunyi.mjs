/**
 * Mencari kelompok navigasi yang masih memakai gulir mendatar sehingga tujuannya
 * tersembunyi di luar layar.
 *
 * Detektor "jumlah baris" tidak menangkap pola ini: strip yang menggulir selalu
 * terbaca satu baris, padahal sebagian tujuannya tidak terlihat. Di sini yang
 * dibandingkan adalah scrollWidth terhadap clientWidth, lalu diperiksa apakah
 * tujuan terakhir benar-benar berada di dalam kotak strip.
 *
 * Area tabel yang memang perlu digulir ke samping TIDAK dihitung: hanya elemen
 * yang berperan sebagai navigasi atau kelompok pilihan yang diperiksa.
 *
 *   node apps/web/uji/periksa-strip-tersembunyi.mjs 320
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const lebar = Number(process.argv[2] ?? 320);
const tinggi = lebar < 700 ? 740 : 900;
const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

const KANDIDAT = [
  // AdminHrReportsPage dipasang di /admin/reports (router.tsx:927-932), bukan /admin/hr-reports.
  { rute: "/admin/reports", nama: "Pilih laporan" },
  { rute: "/admin/attendance/reports", nama: "Tabel laporan" },
  { rute: "/admin/committees", nama: "Bagian Kepanitiaan" },
  { rute: "/admin/employee-cards", nama: "Bagian Kartu Pegawai" },
  { rute: "/admin/help", nama: "Bagian Pusat Bantuan" },
  { rute: "/admin/attendance/adms", nama: "Bagian Manajemen ADMS" },
];

/** Semua strip navigasi yang dapat digulir mendatar, beserta tujuan yang tak terlihat. */
function ukurStrip() {
  const terlihat = (el) => el.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true });
  const calon = [...document.querySelectorAll('nav, [role="tablist"], [role="group"]')].filter(terlihat);
  return calon.map((el) => {
    const butir = [...el.querySelectorAll('a[href], button, [role="tab"]')].filter(terlihat);
    const r = el.getBoundingClientRect();
    const diLuar = butir.filter((b) => {
      const rb = b.getBoundingClientRect();
      return rb.right > r.right + 1 || rb.left < r.left - 1;
    });
    const akhir = butir.length ? butir[butir.length - 1].getBoundingClientRect() : null;
    return {
      nama: el.getAttribute("aria-label") ?? el.getAttribute("role") ?? el.tagName,
      peran: el.getAttribute("role") ?? el.tagName.toLowerCase(),
      jumlahButir: butir.length,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      dapatDigulir: el.scrollWidth > el.clientWidth + 1,
      butirTersembunyi: diLuar.length,
      contohTersembunyi: diLuar.slice(0, 3).map((b) => (b.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 28)),
      terakhirTerlihat: akhir ? akhir.right <= r.right + 1 && akhir.left >= r.left - 1 : null,
      labelTerakhir: butir.length ? (butir[butir.length - 1].innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 28) : null,
    };
  }).filter((s) => s.jumlahButir >= 2);
}

const { halaman, tutup } = await bukaBrowser({ lebar, tinggi, port: 9460 });
const hasil = { lebar, kandidat: [] };
try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });

  for (const k of KANDIDAT) {
    await halaman.kirim("Page.navigate", { url: ASAL + k.rute });
    for (let i = 0; i < 40; i += 1) {
      await tunggu(400);
      if (await halaman.evaluasi(() => Boolean(document.querySelector("main h1, main h2")))) break;
    }
    await tunggu(1400);
    const strip = await halaman.evaluasi(ukurStrip);
    // Strip yang hilang dari layar sempit harus digantikan pemilih; kalau tidak, yang
    // terjadi bukan perbaikan melainkan tujuan yang benar-benar lenyap.
    const pemilih = await halaman.evaluasi((nama) => {
      const s = [...document.querySelectorAll("details summary")]
        .find((x) => (x.getAttribute("aria-label") ?? "").startsWith(nama));
      if (!s) return null;
      const det = s.closest("details");
      const r = s.getBoundingClientRect();
      det.open = true;
      const tujuan = [...det.querySelectorAll("a[href], button")];
      det.open = false;
      return {
        ada: true,
        tinggi: Math.round(r.height),
        teks: s.innerText.replace(/\s+/g, " ").trim().slice(0, 48),
        jumlahTujuan: tujuan.length,
      };
    }, k.nama);
    const sasaran = strip.find((s) => s.nama === k.nama) ?? null;
    const bergejala = strip.filter((s) => s.dapatDigulir && s.butirTersembunyi > 0);
    hasil.kandidat.push({ rute: k.rute, nama: k.nama, sasaran, pemilih, bergejala, semuaStrip: strip });
    const t = sasaran
      ? `${sasaran.scrollWidth}/${sasaran.clientWidth} gulir=${sasaran.dapatDigulir} tersembunyi=${sasaran.butirTersembunyi} akhirTerlihat=${sasaran.terakhirTerlihat}`
      : pemilih
        ? `strip disembunyikan; pemilih ${pemilih.tinggi}px, ${pemilih.jumlahTujuan} tujuan, "${pemilih.teks}"`
        : "strip tidak ditemukan dan tidak ada pemilih";
    console.log(`${k.rute.padEnd(30)} ${k.nama.padEnd(24)} ${t}`);
    for (const b of bergejala.filter((s) => s.nama !== k.nama)) {
      console.log(`${"".padEnd(30)} + ${b.nama.padEnd(22)} ${b.scrollWidth}/${b.clientWidth} tersembunyi=${b.butirTersembunyi} ${JSON.stringify(b.contohTersembunyi)}`);
    }
  }
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", `strip-tersembunyi-${lebar}px.json`);
writeFileSync(berkas, JSON.stringify(hasil, null, 1));
console.log("bukti:", berkas);
