/**
 * Menyapu seluruh rute HCIS di dev server uji dan menilai isinya.
 *
 *   node apps/web/uji/sapu-rute.mjs <csv-inventaris> [lebar] [saring]
 *
 * Bukti ditulis ke apps/web/uji/bukti/ (diabaikan git).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";
import { readInventory } from "./inventaris.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const BUKTI = join(DIR, "bukti");

const csv = process.argv[2];
const lebar = Number(process.argv[3] ?? 1440);
const saring = process.argv[4] ?? "";

const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();
const ids = JSON.parse(readFileSync(join(DIR, "id-uji.json"), "utf8"));

/** Beberapa rute memakai nama parameter yang sama untuk data yang berbeda. */
const KHUSUS = {
  "/verifikasi/penghargaan/$code": { code: "rewardCode" },
  "/admin/services/$serviceKey": { serviceKey: "adminServiceKey" },
  "/app/services/$serviceKey": { serviceKey: "employeeServiceKey" },
};

/** Mengganti $param dengan ID sintetis; menandai bila datanya belum ada. */
function isiParam(rute) {
  const kurang = [];
  const peta = KHUSUS[rute] ?? {};
  const jadi = rute.replace(/\$(\w+)/g, (_, nama) => {
    const nilai = ids[peta[nama] ?? nama];
    if (!nilai) kurang.push(nama);
    return nilai ?? `$${nama}`;
  });
  return kurang.length ? { kurang } : { url: jadi };
}

/** Dinilai di dalam halaman: apa yang benar-benar terlihat pengguna. */
function nilaiHalaman() {
  const main = document.querySelector("main");
  const teks = (main?.innerText ?? document.body.innerText ?? "").trim();
  const judul = main?.querySelector("h1")?.innerText?.trim()
    ?? document.querySelector("h1")?.innerText?.trim() ?? "";
  const padat = teks.replace(/\s+/g, " ");
  return {
    path: location.pathname + location.search,
    judul,
    panjangTeks: teks.length,
    jumlahTombol: document.querySelectorAll("button, a[href]").length,
    jumlahBaris: document.querySelectorAll("table tbody tr, [role='row']").length,
    adaTabel: Boolean(document.querySelector("table")),
    tidakTersedia: padat.includes("Halaman tidak tersedia"),
    adaFormLogin: Boolean(document.querySelector("input[type='password']")),
    // Halaman yang masih memuat menampilkan judul lebih dulu, baru teks "Memuat ..."
    // di bawahnya, jadi menilai dari awal teks halaman saja salah. Sebaliknya kata
    // "memuat" juga dipakai di kalimat biasa ("Daftar ini memuat 200 transaksi"),
    // jadi yang dihitung hanya elemen daun pendek yang seluruhnya berupa status.
    // `innerText` tidak ada pada elemen SVG, jadi ikon harus dilewati.
    memuat: [...document.querySelectorAll("main *")].some((el) => {
      if (el.children.length !== 0 || typeof el.innerText !== "string") return false;
      const t = el.innerText.trim();
      return /^(Memuat|Menyiapkan)\b/.test(t) && t.length < 80;
    }) || Boolean(document.querySelector("[aria-busy='true']")),
    gagalAuth: padat.includes("belum dapat memuat konfigurasi autentikasi"),
    cuplikan: padat.slice(0, 220),
  };
}

const items = readInventory(csv).filter((i) => i.kind.toLowerCase().startsWith("halaman"));
const sasaran = items.filter((i) => !saring || i.route.includes(saring));

const { halaman, konsol, gagalJaringan, tutup } = await bukaBrowser({ lebar, tinggi: lebar < 700 ? 820 : 900 });
await halaman.kirim("Network.setCookie", {
  name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
});
const cek = await halaman.kirim("Network.getCookies", { urls: [ASAL] });
if (!cek.cookies.some((c) => c.name === "hcis_session")) throw new Error("Cookie sesi gagal dipasang.");

const hasil = [];
try {
  for (const item of sasaran) {
    const isi = isiParam(item.route);
    if (isi.kurang) {
      hasil.push({ rute: item.route, akses: item.access, vonis: "BUTUH-DATA", catatan: `id belum ada: ${isi.kurang.join(",")}` });
      continue;
    }
    konsol.length = 0;
    gagalJaringan.length = 0;
    await halaman.kirim("Page.navigate", { url: ASAL + isi.url });

    // Beberapa halaman merangkai beberapa panggilan API sebelum isinya lengkap,
    // jadi tunggu sampai teksnya berhenti berubah, bukan sampai sekadar ada teks.
    let nilai = null;
    let sebelumnya = null;
    let stabil = 0;
    const batas = Date.now() + 30000;
    while (Date.now() < batas) {
      await new Promise((r) => setTimeout(r, 400));
      try {
        nilai = await halaman.evaluasi(nilaiHalaman);
      } catch {
        continue;
      }
      if (!nilai) continue;
      if (nilai.tidakTersedia || nilai.gagalAuth || nilai.adaFormLogin) break;
      if (nilai.memuat || nilai.panjangTeks <= 40) { stabil = 0; sebelumnya = null; continue; }
      stabil = nilai.panjangTeks === sebelumnya ? stabil + 1 : 0;
      sebelumnya = nilai.panjangTeks;
      if (stabil >= 2) break;
    }

    let vonis = "OK";
    let catatan = "";
    if (!nilai) { vonis = "GAGAL"; catatan = "halaman tidak bisa dinilai"; }
    else if (nilai.gagalAuth) { vonis = "AUTH-GAGAL"; catatan = "konfigurasi autentikasi tidak termuat"; }
    else if (nilai.adaFormLogin || /Selamat datang kembali/.test(nilai.cuplikan)) { vonis = "LOGIN"; catatan = "dialihkan ke login"; }
    else if (nilai.tidakTersedia) { vonis = "404"; catatan = "Halaman tidak tersedia"; }
    else if (nilai.memuat) { vonis = "MEMUAT"; catatan = "macet di status memuat"; }
    else if (nilai.panjangTeks < 80) { vonis = "KOSONG"; catatan = `teks ${nilai.panjangTeks} karakter`; }
    else if (!nilai.judul) { vonis = "TANPA-JUDUL"; catatan = "tidak ada h1 di main"; }

    const galat = konsol.filter((k) => k.jenis !== "warning").slice(0, 3);
    const jaringan = gagalJaringan.filter((g) => !/\/api\/auth\//.test(g.url)).slice(0, 3);

    hasil.push({
      rute: item.route,
      akses: item.access,
      vonis,
      catatan,
      judul: nilai?.judul ?? "",
      panjangTeks: nilai?.panjangTeks ?? 0,
      baris: nilai?.jumlahBaris ?? 0,
      galat: galat.map((g) => g.teks),
      jaringanGagal: jaringan,
      cuplikan: nilai?.cuplikan ?? "",
    });
    const tanda = vonis === "OK" ? (galat.length || jaringan.length ? "ok*" : "ok") : vonis;
    console.log(`${tanda.padEnd(12)} ${item.route}`);
  }
} finally {
  tutup();
}

mkdirSync(BUKTI, { recursive: true });
const nama = `sapu-${lebar}px${saring ? "-" + saring.replace(/\W+/g, "") : ""}`;
writeFileSync(join(BUKTI, `${nama}.json`), JSON.stringify(hasil, null, 1));

const ringkas = new Map();
for (const r of hasil) ringkas.set(r.vonis, (ringkas.get(r.vonis) ?? 0) + 1);
console.log("\nRINGKASAN", lebar + "px:", [...ringkas].map(([k, n]) => `${k}=${n}`).join(" "));
console.log("bukti:", join(BUKTI, `${nama}.json`));
