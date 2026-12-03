/**
 * Memeriksa 14 pengalihan lama terhadap route manifest: ke mana benar-benar mendarat
 * setelah login dengan peran yang cocok, dan apakah query serta identifier bertahan.
 *
 * Pengalihan bukan halaman yang diredesain; yang dinilai hanya tujuannya.
 *
 *   node apps/web/uji/periksa-pengalihan.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";
import { readInventory } from "./inventaris.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const csv = process.argv[2]
  ?? "C:/Users/sabilulquran/Documents/Codex/2026-11-20/aksed-claude-code-pelajari-chat-terkait/inventaris-rute-hcis-2026-11-30.csv";

const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();
const pengalihan = readInventory(csv).filter((i) => !i.kind.toLowerCase().startsWith("halaman"));

const { halaman, konsol, tutup } = await bukaBrowser({ lebar: 1440, tinggi: 900 });
const hasil = [];

try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });

  for (const item of pengalihan) {
    // Tambahkan query penanda untuk melihat apakah query asal ikut dipertahankan.
    const asal = `${item.route}?uji=1&halaman=3`;
    konsol.length = 0;
    await halaman.kirim("Page.navigate", { url: ASAL + asal });

    /**
     * Predikat: alamat sudah berpindah dari rute lama DAN halaman tujuan punya judul.
     * Sebagian pengalihan baru terjadi setelah data izin dimuat, jadi perpindahan
     * alamat itu sendiri yang ditunggu, bukan sekadar kestabilan.
     */
    let kini = null;
    const batas = Date.now() + 40000;
    while (Date.now() < batas) {
      await new Promise((r) => setTimeout(r, 300));
      try {
        kini = await halaman.evaluasi((jalurAsal) => ({
          href: location.pathname + location.search,
          berpindah: location.pathname !== jalurAsal,
          judul: document.querySelector("h1")?.innerText.trim() ?? null,
          adaFormLogin: Boolean(document.querySelector("input[type='password']")),
          tidakTersedia: (document.querySelector("main")?.innerText ?? "").includes("Halaman tidak tersedia"),
        }), item.route);
      } catch { continue; }
      if (!kini) continue;
      if (kini.tidakTersedia || kini.adaFormLogin) break;
      if (kini.berpindah && kini.judul) break;
    }

    const tujuanDiharapkan = item.target;
    const jalurHarap = tujuanDiharapkan.split("?")[0];
    const queryHarap = tujuanDiharapkan.includes("?") ? tujuanDiharapkan.split("?")[1] : "";
    const jalurNyata = (kini?.href ?? "").split("?")[0];
    const queryNyata = (kini?.href ?? "").includes("?") ? kini.href.split("?")[1] : "";

    const paramNyata = new URLSearchParams(queryNyata);
    const paramHarap = new URLSearchParams(queryHarap);
    const queryTujuanBertahan = [...paramHarap.entries()].every(([k, v]) => paramNyata.get(k) === v);

    hasil.push({
      asal: item.route,
      tujuanManifest: tujuanDiharapkan,
      mendaratDi: kini?.href ?? null,
      judulTujuan: kini?.judul ?? null,
      jalurCocok: jalurNyata === jalurHarap,
      queryTujuanBertahan,
      queryAsalIkut: paramNyata.get("uji") === "1" || paramNyata.get("halaman") === "3",
      keLogin: Boolean(kini?.adaFormLogin),
      tidakTersedia: Boolean(kini?.tidakTersedia),
      galat: konsol.filter((k) => k.jenis !== "warning").map((k) => k.teks).slice(0, 2),
    });

    const tanda = hasil.at(-1).jalurCocok && hasil.at(-1).queryTujuanBertahan ? "ok" : "PERIKSA";
    console.log(`${tanda.padEnd(8)} ${item.route}\n         -> ${kini?.href ?? "(tidak mendarat)"}  [${kini?.judul ?? "-"}]`);
  }
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", "pengalihan.json");
writeFileSync(berkas, JSON.stringify(hasil, null, 1));
const cocok = hasil.filter((h) => h.jalurCocok && h.queryTujuanBertahan).length;
console.log(`\nRINGKASAN: ${cocok}/${hasil.length} mendarat sesuai manifest`);
console.log("bukti:", berkas);
