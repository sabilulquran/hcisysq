/**
 * Membuktikan kode terhadap inventaris: membaca path rute langsung dari router.tsx
 * lalu membandingkannya dengan CSV inventaris, dan menghitung kedalaman.
 *
 *   node apps/web/uji/cocokkan-manifest.mjs <csv>
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { readInventory } from "./inventaris.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const csv = process.argv[2]
  ?? "C:/Users/sabilulquran/Documents/Codex/2026-11-20/aksed-claude-code-pelajari-chat-terkait/inventaris-rute-hcis-2026-11-30.csv";

const router = readFileSync(join(DIR, "..", "src", "router.tsx"), "utf8");
const dariKode = [...router.matchAll(/^\s*path:\s*"([^"]+)"/gm)].map((m) => m[1]).filter((p) => p.startsWith("/"));
const unikKode = [...new Set(dariKode)].sort();

const inventaris = readInventory(csv);
const halaman = inventaris.filter((i) => i.kind.toLowerCase().startsWith("halaman"));
const pengalihan = inventaris.filter((i) => !i.kind.toLowerCase().startsWith("halaman"));

/** Kedalaman = jumlah segmen setelah garis miring pertama; "/" dihitung 1. */
const kedalaman = (rute) => rute.split("/").filter(Boolean).length || 1;

const perKedalaman = new Map();
for (const h of halaman) {
  const d = kedalaman(h.route);
  perKedalaman.set(d, (perKedalaman.get(d) ?? 0) + 1);
}

const setKode = new Set(unikKode);
const setInventaris = new Set(inventaris.map((i) => i.route));
const adaDiKodeSaja = unikKode.filter((p) => !setInventaris.has(p));
const adaDiInventarisSaja = [...setInventaris].filter((p) => !setKode.has(p)).sort();

const hasil = {
  jumlahPathDiRouter: unikKode.length,
  jumlahBarisInventaris: inventaris.length,
  halaman: halaman.length,
  pengalihan: pengalihan.length,
  halamanPerKedalaman: Object.fromEntries([...perKedalaman.entries()].sort((a, b) => a[0] - b[0])),
  halamanKedalaman2: halaman.filter((h) => kedalaman(h.route) === 2).length,
  halamanKedalaman3: halaman.filter((h) => kedalaman(h.route) === 3).length,
  halamanKedalaman4: halaman.filter((h) => kedalaman(h.route) === 4).length,
  halamanKedalaman5plus: halaman.filter((h) => kedalaman(h.route) >= 5).length,
  adaDiKodeSaja,
  adaDiInventarisSaja,
};

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", "cocok-manifest.json");
writeFileSync(berkas, JSON.stringify(hasil, null, 1));
console.log(JSON.stringify(hasil, null, 1));
console.log("bukti:", berkas);
