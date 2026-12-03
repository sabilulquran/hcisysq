/**
 * Pemeriksa khusus dua halaman cetak.
 *
 * Halaman cetak bukan layar aplikasi: tidak ada shell, tidak ada <h1> di dalam
 * <main>, dan tata letaknya diatur `@media print`. Pemeriksa rute biasa menilainya
 * "tidak siap" hanya karena mencari judul utama. Di sini kesiapan diukur dari
 * lembarnya sendiri, dan medianya diemulasikan sebagai `print` supaya yang diukur
 * benar-benar yang keluar di kertas.
 *
 * Tanpa parameter, kedua halaman memang kosong sesuai rancangannya. Parameter
 * diisi dari fixture lokal supaya yang diuji adalah lembar yang berisi.
 *
 *   node apps/web/uji/periksa-cetak.mjs 1440
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const lebar = Number(process.argv[2] ?? 1440);
const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();
const id = JSON.parse(readFileSync(join(DIR, "id-uji.json"), "utf8"));
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

const hariIni = new Date();
const akhir = hariIni.toISOString().slice(0, 10);
const awal = new Date(hariIni.getTime() - 13 * 86400000).toISOString().slice(0, 10);

const HALAMAN = [
  {
    rute: "/admin/attendance/reports/print",
    kosong: "/admin/attendance/reports/print",
    terisi: `/admin/attendance/reports/print?model=employee_summary&from=${awal}&to=${akhir}`,
    pemilihLembar: ".report-sheet",
  },
  {
    rute: "/admin/employee-cards/print",
    kosong: "/admin/employee-cards/print",
    terisi: `/admin/employee-cards/print?cardIds=${id.cardId}`,
    // Satu "lembar" kartu adalah satu sisi yang dicetak (.card-page), bukan wadahnya.
    pemilihLembar: ".card-page",
  },
];

/** Diukur dari lembar, bukan dari judul halaman. */
function ukurLembar(pemilih) {
  const badan = document.body;
  const lembar = [...document.querySelectorAll(pemilih)];
  const terlihat = (el) => el.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true });
  const teks = (badan.innerText ?? "").replace(/\s+/g, " ").trim();

  const ukuranFont = new Map();
  for (const el of badan.querySelectorAll("*")) {
    if (el.children.length !== 0 || typeof el.innerText !== "string") continue;
    if (!el.innerText.trim() || !terlihat(el)) continue;
    const px = Math.round(parseFloat(getComputedStyle(el).fontSize));
    ukuranFont.set(px, (ukuranFont.get(px) ?? 0) + 1);
  }

  return {
    jumlahLembar: lembar.length,
    adaIsi: teks.length > 40,
    cuplikan: teks.slice(0, 120),
    // Keadaan kosong harus berupa kalimat, bukan layar hampa.
    pesanKosong: lembar.length === 0 ? teks.slice(0, 160) : null,
    lebarLembar: lembar.length ? Math.round(lembar[0].getBoundingClientRect().width) : null,
    tinggiLembar: lembar.length ? Math.round(lembar[0].getBoundingClientRect().height) : null,
    barisTabel: document.querySelectorAll("table tbody tr").length,
    // Pada kertas, yang penting tidak ada yang terpotong di sisi kanan lembar.
    meluarLembar: lembar.length
      ? [...lembar[0].querySelectorAll("*")].filter((el) => {
        const r = el.getBoundingClientRect();
        const rL = lembar[0].getBoundingClientRect();
        return r.width > 0 && r.right > rL.right + 1;
      }).length
      : null,
    halamanTergeserMendatar: document.documentElement.scrollWidth > window.innerWidth + 1,
    ukuranFontTerkecil: [...ukuranFont.keys()].sort((a, b) => a - b)[0] ?? null,
    fontDibawahLantai: [...ukuranFont.entries()].filter(([px]) => px < 11).reduce((n, [, c]) => n + c, 0),
    adaKop: Boolean(document.querySelector(".kop, header img")),
  };
}

const { halaman, konsol, gagalJaringan, tutup } = await bukaBrowser({ lebar, tinggi: lebar < 700 ? 740 : 900, port: 9390 });
const hasil = { lebar, halaman: [] };
try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });
  for (const h of HALAMAN) {
    // Keadaan kosong diukur di media LAYAR: penjelasannya memang ditujukan ke orang
    // yang membuka halaman, dan pada sebagian halaman ia berada di toolbar yang
    // sengaja disembunyikan saat mencetak. Lembar berisi diukur di media CETAK.
    for (const [keadaan, url, media] of [["kosong", h.kosong, "screen"], ["terisi", h.terisi, "print"]]) {
      konsol.length = 0;
      gagalJaringan.length = 0;
      await halaman.kirim("Emulation.setEmulatedMedia", { media });
      await halaman.kirim("Page.navigate", { url: ASAL + url });
      await tunggu(5000);
      const m = await halaman.evaluasi(ukurLembar, h.pemilihLembar);
      const baris = {
        rute: h.rute, keadaan, media, url, ...m,
        galatKonsol: konsol.filter((k) => k.jenis !== "warning").map((k) => k.teks).slice(0, 2),
        jaringanGagal: gagalJaringan.map((g) => `${g.status} ${g.url.replace(ASAL, "")}`).slice(0, 3),
      };
      hasil.halaman.push(baris);
      console.log(`${h.rute} [${keadaan}] lembar=${m.jumlahLembar} isi=${m.adaIsi} baris=${m.barisTabel} meluar=${m.meluarLembar} font=${m.ukuranFontTerkecil} net=${baris.jaringanGagal.length ? baris.jaringanGagal[0] : "-"}`);
      if (!m.adaIsi && m.pesanKosong) console.log(`   kosong: ${m.pesanKosong}`);
    }
  }
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", `cetak-${lebar}px.json`);
writeFileSync(berkas, JSON.stringify(hasil, null, 1));
console.log("bukti:", berkas);
