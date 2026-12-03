/**
 * Menulis ringkasan checkpoint audit ke CSV inventaris asli.
 *
 * Kolom lama TIDAK pernah diubah atau dihapus; skrip ini hanya menambah (atau
 * menyegarkan isi) satu kolom baru di paling kanan, supaya histori penilaian
 * sebelumnya tetap terbaca apa adanya.
 *
 *   node apps/web/uji/tulis-inventaris.mjs            tulis
 *   node apps/web/uji/tulis-inventaris.mjs --pratinjau  lihat tanpa menulis
 */
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseCsv } from "./inventaris.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const CSV = "C:/Users/sabilulquran/Documents/Codex/2026-11-20/aksed-claude-code-pelajari-chat-terkait/inventaris-rute-hcis-2026-11-30.csv";
const LEDGER = join(DIR, "bukti", "ledger.jsonl");
const KOLOM = "Audit desain 1 Des (antrean)";
const LEBAR = [320, 375, 1440];
const CETAK = new Set(["/admin/attendance/reports/print", "/admin/employee-cards/print"]);

const baris = existsSync(LEDGER)
  ? readFileSync(LEDGER, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l))
  : [];

/** Catatan terbaru per (rute, lebar). */
const terbaru = new Map();
for (const b of baris) {
  if (!b.rute || !b.lebar) continue;
  terbaru.set(`${b.rute}@${b.lebar}`, b);
}

/** Kalimat ringkas per rute: apa yang terbukti dan apa yang masih terbuka. */
function ringkasRute(rute) {
  const diukur = [];
  const temuan = new Set();
  let paginasi = null;
  let tab = null;
  for (const l of LEBAR) {
    const b = terbaru.get(`${rute}@${l}`);
    if (!b || b.galat || b.lewat || b.judul === undefined) continue;
    diukur.push(l);
    if (b.dialihkanKeMasuk) temuan.add("dialihkan ke layar masuk");
    if (b.ditolak) temuan.add("akses ditolak");
    if (!b.siap) temuan.add("tidak pernah siap");
    if (b.halamanTergeserMendatar) temuan.add(`halaman tergeser mendatar di ${l}px`);
    if (b.meluberTerlihat?.length) temuan.add(`elemen meluber di ${l}px`);
    if (b.teksTerpotong?.length) temuan.add(`teks terpotong di ${l}px`);
    if (b.fontDibawahLantai) temuan.add(`huruf di bawah 11px di ${l}px`);
    if (b.totalBarisMenu > 1) temuan.add(`menu ${b.totalBarisMenu} baris (${b.tinggiMenu}px) di ${l}px`);
    if (b.kontrolUtamaDiLayarAwal === false) temuan.add(`aksi utama di luar layar awal (y${b.yKontrolUtama}) di ${l}px`);
    if (b.jaringanGagal?.length) temuan.add(`respons ${b.jaringanGagal[0].split(" ")[0]} dari API`);
    if (b.galatKonsol?.length) temuan.add("galat konsol");
    if (b.paginasi?.ada) {
      paginasi = b.paginasi.berpindah ? "pagination diklik dan halaman berpindah"
        : b.paginasi.aktif ? "pagination aktif tetapi halaman tidak berpindah" : "pagination ada, hanya satu halaman";
    }
    if (b.tab?.ada) tab = b.tab.berubah ? "tab dipilih dan isi berubah" : "tab dipilih tetapi isi tidak berubah";
  }
  if (!diukur.length) return CETAK.has(rute) ? "Pemeriksa cetak tersendiri; lihat bukti/cetak-*.json." : "";
  const bagian = [`Diukur di ${diukur.join("/")}px (URL dan hak akses, cek visual).`];
  if (tab) bagian.push(`${tab}.`);
  if (paginasi) bagian.push(`${paginasi}.`);
  bagian.push(temuan.size ? `Terbuka: ${[...temuan].join("; ")}.` : "Tidak ada temuan terukur.");
  return bagian.join(" ");
}

const teks = readFileSync(CSV, "utf8");
const rows = parseCsv(teks);
const header = rows[0];
let kolom = header.findIndex((h) => h.trim() === KOLOM);
if (kolom === -1) {
  kolom = header.length;
  header.push(KOLOM);
}

let terisi = 0;
for (const r of rows.slice(1)) {
  if (!r[0]) continue;
  while (r.length < header.length) r.push("");
  const ringkas = ringkasRute(r[0].trim());
  if (ringkas) { r[kolom] = ringkas; terisi += 1; }
}

const kutip = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
const keluar = rows.map((r) => r.map(kutip).join(",")).join("\r\n") + "\r\n";

if (process.argv.includes("--pratinjau")) {
  console.log(`kolom "${KOLOM}" pada indeks ${kolom}; ${terisi} baris akan terisi.`);
  for (const r of rows.slice(1, 4)) console.log(` ${r[0]} -> ${r[kolom].slice(0, 110)}`);
  process.exit(0);
}

// Salinan sebelum menulis: CSV ini memuat penilaian manual yang tidak boleh hilang.
const cadangan = CSV.replace(/\.csv$/, `.cadangan-${new Date().toISOString().slice(0, 10)}.csv`);
if (!existsSync(cadangan)) copyFileSync(CSV, cadangan);
writeFileSync(CSV, keluar, "utf8");
console.log(`kolom "${KOLOM}" ditulis untuk ${terisi} rute.`);
console.log("cadangan:", cadangan);
