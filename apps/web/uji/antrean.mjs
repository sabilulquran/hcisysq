/**
 * Antrean audit desain untuk seluruh halaman kedalaman 2-5 (105 rute).
 *
 * Satu proses = satu kelompok prioritas pada satu lebar. Browser dibuka sekali,
 * tiap rute dibuka berurutan, hasilnya DITULIS SEGERA ke ledger JSONL supaya
 * batch yang terputus tidak kehilangan bukti.
 *
 *   node apps/web/uji/antrean.mjs --kelompok=perangkat --lebar=320,375,1440
 *   node apps/web/uji/antrean.mjs --rute=/admin/payroll --lebar=375
 *   node apps/web/uji/antrean.mjs --daftar            (lihat isi tiap kelompok)
 *
 * Tidak pernah mengirim pengajuan: hanya membuka, mengukur, menekan "Berikutnya",
 * dan memilih tab. Semua terhadap API uji loopback dengan data sintetis.
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";
import { readInventory } from "./inventaris.mjs";
import { siap, ukur } from "./ukur.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const CSV = "C:/Users/sabilulquran/Documents/Codex/2026-11-20/aksed-claude-code-pelajari-chat-terkait/inventaris-rute-hcis-2026-11-30.csv";
const LEDGER = join(DIR, "bukti", "ledger.jsonl");

const arg = (nama, bawaan) => {
  const t = process.argv.find((a) => a.startsWith(`--${nama}=`));
  return t ? t.slice(nama.length + 3) : bawaan;
};

const id = JSON.parse(readFileSync(join(DIR, "id-uji.json"), "utf8"));
const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();

/** Mengganti segmen $param dengan ID fixture; null bila tidak ada fixture-nya. */
function isiParam(rute) {
  const peta = {
    $deviceId: id.deviceId,
    $employeeId: id.employeeId,
    $periodId: id.periodId,
    $code: rute.includes("penghargaan") ? id.rewardCode : id.code,
    $serviceKey: rute.startsWith("/admin/") ? id.adminServiceKey : id.employeeServiceKey,
    $cardId: id.cardId,
  };
  let hilang = null;
  const jadi = rute.split("/").map((s) => {
    if (!s.startsWith("$")) return s;
    const v = peta[s];
    if (!v) hilang = s;
    return v ?? s;
  }).join("/");
  return { url: jadi, hilang };
}

const kedalaman = (r) => r.split("/").filter(Boolean).length || 1;

/** Kelompok prioritas; urutannya adalah urutan kerja yang diminta owner. */
function kelompokDari(rute) {
  if (/^\/admin\/attendance\/devices\//.test(rute)) return "perangkat";
  if (/^\/admin\/employees\//.test(rute)) return "pegawai";
  if (/^\/app\//.test(rute) && kedalaman(rute) >= 3) return "pegawai";
  if (/^\/admin\/payroll/.test(rute) || /cetak|print|slip|payslip/i.test(rute)) return "payroll";
  if (/services|hcm|attendance|leave|training|performance/i.test(rute)) return "layanan";
  return "sisa";
}

const semua = readInventory(CSV)
  .filter((i) => i.kind.toLowerCase().startsWith("halaman"))
  .filter((i) => kedalaman(i.route) >= 2 && kedalaman(i.route) <= 5)
  .map((i) => ({ ...i, kelompok: kelompokDari(i.route), d: kedalaman(i.route) }));

if (process.argv.includes("--daftar")) {
  const per = new Map();
  for (const r of semua) per.set(r.kelompok, (per.get(r.kelompok) ?? 0) + 1);
  console.log("total kedalaman 2-5:", semua.length);
  for (const [k, n] of [...per].sort((a, b) => b[1] - a[1])) console.log(` ${k.padEnd(10)} ${n}`);
  for (const r of semua) console.log(`${String(r.d)} ${r.kelompok.padEnd(10)} ${r.route}`);
  process.exit(0);
}

const kelompok = arg("kelompok", null);
const ruteArg = arg("rute", null);
const lebarList = (arg("lebar", "375")).split(",").map(Number);
/** Penanda babak pengukuran, misalnya "sebelum" / "sesudah-sectionnav". */
const label = arg("label", "dasar");
/** Port CDP dasar; beda per proses supaya dua batch boleh jalan berbarengan. */
const portDasar = Number(arg("port", "9333"));

let antre = semua;
if (kelompok) antre = antre.filter((r) => r.kelompok === kelompok);
if (ruteArg) {
  const set = new Set(ruteArg.split(","));
  antre = antre.filter((r) => set.has(r.route));
}
// Yang paling dalam lebih dulu: di sanalah tumpukan navigasi paling mungkin pecah.
antre.sort((a, b) => b.d - a.d || a.route.localeCompare(b.route));

if (!antre.length) {
  console.error("Antrean kosong. Pakai --daftar untuk melihat kelompok yang ada.");
  process.exit(1);
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Pagination sungguhan: tekan Berikutnya lalu buktikan halaman benar-benar pindah.
 *
 * Buktinya adalah rentang "Menampilkan 26-30 dari 30" pada ringkasan aria-live dan
 * identitas baris pertama. Membandingkan cuplikan teks teratas tidak sahih: pada tabel
 * panjang, 400 karakter pertama berisi tajuk yang sama di tiap halaman, sehingga
 * halaman yang berpindah dengan benar pun terbaca "macet".
 */
function potretDaftar() {
  const m = document.querySelector("main");
  if (!m) return null;
  const terlihat = (el) => el.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true });
  const ringkas = [...m.querySelectorAll("[aria-live='polite']")]
    .map((p) => (p.textContent ?? "").trim()).find((t) => /^Menampilkan/.test(t)) ?? null;
  const baris = [...m.querySelectorAll("table tbody tr, ul li, ol li")].filter(terlihat);
  return {
    ringkas,
    jumlahBaris: baris.length,
    barisPertama: baris.length ? (baris[0].innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 120) : null,
    barisTerakhir: baris.length ? (baris[baris.length - 1].innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 120) : null,
  };
}

async function ujiPaginasi(halaman) {
  const tombol = await halaman.evaluasi(() => {
    const m = document.querySelector("main");
    if (!m) return null;
    const b = [...m.querySelectorAll("button")].find((x) => /Berikutnya/.test(x.innerText ?? ""));
    return b ? { mati: b.disabled } : null;
  });
  if (!tombol) return { ada: false };
  const sebelum = await halaman.evaluasi(potretDaftar);
  if (tombol.mati) return { ada: true, aktif: false, sebelum };

  await halaman.evaluasi(() => {
    [...document.querySelectorAll("main button")].find((x) => /Berikutnya/.test(x.innerText ?? ""))?.click();
  });
  const batas = Date.now() + 10000;
  let kini = sebelum;
  while (Date.now() < batas) {
    await tunggu(300);
    kini = await halaman.evaluasi(potretDaftar);
    const rentangBeda = kini?.ringkas && sebelum?.ringkas && kini.ringkas !== sebelum.ringkas;
    const barisBeda = kini?.barisPertama && kini.barisPertama !== sebelum?.barisPertama;
    if (rentangBeda || barisBeda) {
      return { ada: true, aktif: true, berpindah: true, buktiRentang: Boolean(rentangBeda), buktiBaris: Boolean(barisBeda), sebelum, sesudah: kini };
    }
  }
  return { ada: true, aktif: true, berpindah: false, sebelum, sesudah: kini };
}

/** Memilih tab kedua, bila ada, untuk membuktikan menu sekunder benar-benar bekerja. */
async function ujiTab(halaman) {
  const hasil = await halaman.evaluasi(() => {
    const m = document.querySelector("main");
    if (!m) return { ada: false };
    const tab = [...m.querySelectorAll("[role='tab'], nav a")].filter((t) =>
      t.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true }));
    if (tab.length < 2) return { ada: false };
    const sasaran = tab.find((t) => t.getAttribute("aria-selected") !== "true" && !t.hasAttribute("aria-current")) ?? tab[1];
    const nama = (sasaran.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 30);
    const capAwal = (m.innerText ?? "").slice(0, 300);
    sasaran.click();
    return { ada: true, nama, capAwal };
  });
  if (!hasil.ada) return { ada: false };
  await tunggu(1200);
  const sesudah = await halaman.evaluasi(() => ({
    cap: (document.querySelector("main")?.innerText ?? "").slice(0, 300),
    url: window.location.pathname + window.location.search,
  }));
  return { ada: true, nama: hasil.nama, berubah: sesudah.cap !== hasil.capAwal, url: sesudah.url };
}

async function tungguSiap(halaman, batasMs = 25000) {
  const mulai = Date.now();
  const batas = mulai + batasMs;
  let berturut = 0;
  while (Date.now() < batas) {
    await tunggu(300);
    try { berturut = (await halaman.evaluasi(siap)) ? berturut + 1 : 0; } catch { berturut = 0; }
    if (berturut >= 2) return { siap: true, msSiap: Date.now() - mulai };
  }
  return { siap: false, msSiap: null };
}

/**
 * Buka rute lalu tunggu siap; sekali muat ulang bila gagal.
 * Satu kali gagal setelah navigasi beruntun belum tentu cacat halaman, jadi
 * percobaan kedua yang menentukan — dan dicatat, supaya tidak hilang dari bukti.
 */
async function bukaRute(halaman, url) {
  await halaman.kirim("Page.navigate", { url });
  let hasil = await tungguSiap(halaman);
  if (hasil.siap) return { ...hasil, perluUlang: false };
  await halaman.kirim("Page.navigate", { url });
  hasil = await tungguSiap(halaman);
  return { ...hasil, perluUlang: true };
}

for (const [urutan, lebar] of lebarList.entries()) {
  const tinggi = lebar < 700 ? 740 : 900;
  // Port berbeda per lebar: Chrome sebelumnya belum tentu melepas portnya saat
  // browser berikutnya dibuka, dan kegagalannya menghentikan seluruh batch.
  const { halaman, konsol, gagalJaringan, tutup } = await bukaBrowser({ lebar, tinggi, port: portDasar + urutan });
  console.log(`\n===== ${lebar}px (${antre.length} rute) =====`);
  try {
    await halaman.kirim("Network.setCookie", {
      name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
    });

    for (const item of antre) {
      const { url: jalur, hilang } = isiParam(item.route);
      if (hilang) {
        const baris = { waktu: new Date().toISOString(), rute: item.route, lebar, lewat: `tidak ada fixture untuk ${hilang}` };
        appendFileSync(LEDGER, JSON.stringify(baris) + "\n");
        console.log(`${item.route.padEnd(46)} LEWAT (${hilang})`);
        continue;
      }
      konsol.length = 0;
      gagalJaringan.length = 0;
      let baris;
      try {
        const muat = await bukaRute(halaman, ASAL + jalur);
        const ok = muat.siap;
        const m = await halaman.evaluasi(ukur, tinggi);
        const urlAkhir = await halaman.evaluasi(() => window.location.pathname + window.location.search);
        const paginasi = await ujiPaginasi(halaman);
        const tab = await ujiTab(halaman);
        baris = {
          waktu: new Date().toISOString(), label,
          rute: item.route, jalurDiuji: jalur, kedalaman: item.d, kelompok: item.kelompok,
          akses: item.access, lebar, siap: ok, msSiap: muat.msSiap, perluUlang: muat.perluUlang, urlAkhir,
          dialihkanKeMasuk: m.tandaMasuk || /^\/\?returnTo/.test(urlAkhir),
          ditolak: m.tandaDitolak,
          ...m, paginasi, tab,
          galatKonsol: konsol.filter((k) => k.jenis !== "warning").map((k) => k.teks).slice(0, 3),
          jaringanGagal: gagalJaringan.filter((g) => !/\/api\/auth\//.test(g.url))
            .map((g) => `${g.status} ${g.url.replace(ASAL, "")}`).slice(0, 3),
        };
      } catch (e) {
        baris = { waktu: new Date().toISOString(), rute: item.route, jalurDiuji: jalur, lebar, galat: String(e.message ?? e).slice(0, 200) };
      }
      appendFileSync(LEDGER, JSON.stringify(baris) + "\n");

      if (baris.galat) {
        console.log(`${item.route.padEnd(46)} GALAT ${baris.galat}`);
      } else {
        const tanda = [];
        if (baris.dialihkanKeMasuk) tanda.push("MASUK");
        if (baris.ditolak) tanda.push("DITOLAK");
        if (!baris.siap) tanda.push("tidak-siap");
        else if (baris.perluUlang) tanda.push("perlu-muat-ulang");
        if (baris.halamanTergeserMendatar) tanda.push("GESER");
        if (baris.meluberTerlihat.length) tanda.push(`luber${baris.meluberTerlihat.length}`);
        if (baris.teksTerpotong.length) tanda.push(`potong${baris.teksTerpotong.length}`);
        if (baris.fontDibawahLantai) tanda.push(`font<11=${baris.fontDibawahLantai}`);
        if (baris.targetSentuhKecil) tanda.push(`sentuh${baris.targetSentuhKecil}`);
        if (baris.totalBarisMenu > 1) tanda.push(`menu${baris.totalBarisMenu}baris`);
        if (baris.kontrolUtamaDiLayarAwal === false) tanda.push(`aksi-y${baris.yKontrolUtama}`);
        if (baris.galatKonsol.length) tanda.push("konsol");
        if (baris.jaringanGagal.length) tanda.push(`net:${baris.jaringanGagal[0].split(" ")[0]}`);
        const pag = baris.paginasi.ada ? (baris.paginasi.berpindah ? "pindah" : baris.paginasi.aktif ? "MACET" : "mati") : "-";
        console.log(`${item.route.padEnd(46)} pag=${pag.padEnd(6)} tab=${baris.tab.ada ? (baris.tab.berubah ? "ubah" : "DIAM") : "-"} ${tanda.join(" ") || "bersih"}`);
      }
    }
  } finally {
    tutup();
  }
}

console.log("\nledger:", LEDGER);
