/**
 * Ringkasan cakupan audit dari ledger, dihitung tanpa tumpang tindih.
 *
 * Satu rute dihitung "terukur" pada satu lebar bila pemeriksa berhasil mengukurnya
 * (bukan galat, bukan dilewati). Rute cetak tidak dihitung di sini karena punya
 * pemeriksa sendiri; keduanya dilaporkan terpisah.
 *
 *   node apps/web/uji/cakupan.mjs            ringkasan
 *   node apps/web/uji/cakupan.mjs --kurang   daftar rute/lebar yang belum terukur
 *   node apps/web/uji/cakupan.mjs --temuan   daftar temuan terukur yang masih terbuka
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { readInventory } from "./inventaris.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const CSV = "C:/Users/sabilulquran/Documents/Codex/2026-11-20/aksed-claude-code-pelajari-chat-terkait/inventaris-rute-hcis-2026-11-30.csv";
const LEDGER = join(DIR, "bukti", "ledger.jsonl");
const LEBAR = [320, 375, 1440];
const CETAK = new Set(["/admin/attendance/reports/print", "/admin/employee-cards/print"]);

const kedalaman = (r) => r.split("/").filter(Boolean).length || 1;
const lingkup = readInventory(CSV)
  .filter((i) => i.kind.toLowerCase().startsWith("halaman"))
  .filter((i) => kedalaman(i.route) >= 2 && kedalaman(i.route) <= 5);

const baris = existsSync(LEDGER)
  ? readFileSync(LEDGER, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l))
  : [];

/** Catatan terbaru per (rute, lebar); babak sesudah menimpa babak sebelumnya. */
const terbaru = new Map();
for (const b of baris) {
  if (!b.rute || !b.lebar) continue;
  terbaru.set(`${b.rute}@${b.lebar}`, b);
}

const terukur = (b) => Boolean(b) && !b.galat && !b.lewat && b.judul !== undefined;

const ringkas = { total: lingkup.length, cetak: 0, perLebar: {}, tigaLebar: 0, satuLebarPlus: 0, nol: 0 };
const kurang = [];
for (const item of lingkup) {
  if (CETAK.has(item.route)) { ringkas.cetak += 1; continue; }
  let ada = 0;
  for (const l of LEBAR) {
    const b = terbaru.get(`${item.route}@${l}`);
    if (terukur(b)) { ada += 1; ringkas.perLebar[l] = (ringkas.perLebar[l] ?? 0) + 1; }
    else kurang.push({ rute: item.route, lebar: l, sebab: b?.galat ?? b?.lewat ?? "belum dijalankan" });
  }
  if (ada === 3) ringkas.tigaLebar += 1;
  else if (ada > 0) ringkas.satuLebarPlus += 1;
  else ringkas.nol += 1;
}

if (process.argv.includes("--kurang")) {
  for (const k of kurang) console.log(`${String(k.lebar).padStart(4)}px ${k.rute.padEnd(46)} ${k.sebab}`);
  console.log(`\nbelum terukur: ${kurang.length} pasangan rute/lebar`);
  process.exit(0);
}

if (process.argv.includes("--temuan")) {
  const temuan = [];
  for (const [kunci, b] of terbaru) {
    if (!terukur(b)) continue;
    const t = [];
    if (b.dialihkanKeMasuk) t.push("dialihkan-ke-masuk");
    if (b.ditolak) t.push("akses-ditolak");
    if (!b.siap) t.push("tidak-siap");
    if (b.halamanTergeserMendatar) t.push("halaman-tergeser");
    if (b.meluberTerlihat?.length) t.push(`meluber:${b.meluberTerlihat.length}`);
    if (b.teksTerpotong?.length) t.push(`terpotong:${b.teksTerpotong.length}`);
    if (b.fontDibawahLantai) t.push(`font<11:${b.fontDibawahLantai}`);
    if (b.totalBarisMenu > 1) t.push(`menu:${b.totalBarisMenu}baris/${b.tinggiMenu}px`);
    if (b.kontrolUtamaDiLayarAwal === false) t.push(`aksi-di-luar-layar:y${b.yKontrolUtama}`);
    if (b.paginasi?.ada && b.paginasi.aktif && !b.paginasi.berpindah) t.push("paginasi-tidak-pindah");
    if (b.galatKonsol?.length) t.push("galat-konsol");
    if (b.jaringanGagal?.length) t.push(`jaringan:${b.jaringanGagal[0]}`);
    if (t.length) temuan.push({ kunci, label: b.label, t });
  }
  temuan.sort((a, b) => a.kunci.localeCompare(b.kunci));
  for (const x of temuan) console.log(`${x.kunci.padEnd(54)} [${x.label}] ${x.t.join(" ")}`);
  console.log(`\nrute/lebar dengan temuan: ${temuan.length}`);
  process.exit(0);
}

console.log(`lingkup kedalaman 2-5      : ${ringkas.total} halaman`);
console.log(`  dengan pemeriksa khusus  : ${ringkas.cetak} (cetak)`);
console.log(`  lewat pemeriksa umum     : ${ringkas.total - ringkas.cetak}`);
console.log(`terukur di tiga lebar      : ${ringkas.tigaLebar}`);
console.log(`terukur sebagian           : ${ringkas.satuLebarPlus}`);
console.log(`belum terukur sama sekali  : ${ringkas.nol}`);
for (const l of LEBAR) console.log(`  ${String(l).padStart(4)}px terukur        : ${ringkas.perLebar[l] ?? 0}`);
console.log(`baris ledger               : ${baris.length}`);
