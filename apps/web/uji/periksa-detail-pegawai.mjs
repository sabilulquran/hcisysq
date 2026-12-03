/**
 * Memeriksa /admin/employees/$employeeId pada satu lebar layar:
 * navigasi bagian, tab melekat di URL melewati reload, tombol kembali,
 * dan apakah ada yang meluber keluar layar.
 *
 *   node apps/web/uji/periksa-detail-pegawai.mjs 375
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const lebar = Number(process.argv[2] ?? 1440);

const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();
const ids = JSON.parse(readFileSync(join(DIR, "id-uji.json"), "utf8"));
const rute = `/admin/employees/${ids.employeeId}`;

const { halaman, konsol, tutup } = await bukaBrowser({ lebar, tinggi: lebar < 700 ? 820 : 900 });
const catatan = [];

try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });

  const tunggu = async (ms = 2500) => new Promise((r) => setTimeout(r, ms));

  await halaman.kirim("Page.navigate", { url: ASAL + rute });
  await tunggu(4000);

  const ringkasan = await halaman.evaluasi((lebarLayar) => {
    // AdminShell punya tablist sendiri; yang diperiksa hanya navigasi bagian halaman ini.
    const tablist = document.querySelector("[role='tablist'][aria-label='Bagian detail pegawai']");
    const tabs = [...(tablist?.querySelectorAll("[role='tab']") ?? [])];
    const judulKartu = [...document.querySelectorAll("main h2")].map((h) => h.innerText.trim());
    const meluber = [...document.querySelectorAll("main *")]
      .filter((el) => el.getBoundingClientRect().right > lebarLayar + 1)
      .slice(0, 5)
      .map((el) => el.tagName + "." + String(el.className).split(" ")[0]);
    return {
      jumlahTab: tabs.length,
      labelTab: tabs.map((t) => t.innerText.trim()),
      namaAksesibelTab: tabs.map((t) => t.getAttribute("aria-label")),
      tabMenggulirMendatar: tablist ? tablist.scrollWidth > tablist.clientWidth + 1 : null,
      barisTab: tablist ? Math.round(tablist.getBoundingClientRect().height / 40) : null,
      judulKartu,
      adaTombolKembali: [...document.querySelectorAll("a")].some((a) => /Kembali ke daftar pegawai/.test(a.innerText)),
      pelipat: [...document.querySelectorAll("main details summary")].map((s) => s.innerText.trim()),
      tinggiHalaman: document.documentElement.scrollHeight,
      meluber,
    };
  }, lebar);
  catatan.push({ langkah: "muat ringkasan", ...ringkasan });

  // Tab melekat di URL dan bertahan melewati reload.
  await halaman.evaluasi(() => {
    const t = [...document.querySelectorAll("[role='tab']")].find((x) => /Kepegawaian/.test(x.innerText));
    t?.click();
  });
  await tunggu(1500);
  const setelahKlik = await halaman.evaluasi(() => location.search);
  await halaman.kirim("Page.reload", {});
  await tunggu(4000);
  const setelahMuatUlang = await halaman.evaluasi(() => ({
    search: location.search,
    tabAktif: document.querySelector("[role='tablist'][aria-label='Bagian detail pegawai'] [role='tab'][aria-selected='true']")?.innerText.trim() ?? null,
  }));
  catatan.push({ langkah: "tab melekat", setelahKlik, ...setelahMuatUlang });

  // Pencarian atasan langsung masih bekerja di dalam pelipat.
  await halaman.kirim("Page.navigate", { url: ASAL + rute });
  await tunggu(4000);
  const pencarian = await halaman.evaluasi(() => {
    const ringkas = [...document.querySelectorAll("main details summary")]
      .find((s) => /Ubah atasan langsung/.test(s.innerText));
    if (!ringkas) return { ada: false };
    ringkas.click();
    const select = document.querySelector("select[aria-label='Atasan langsung']");
    const input = [...document.querySelectorAll("main input")].find((i) => i.placeholder === "Nama atau NIP");
    return {
      ada: true,
      adaInputCari: Boolean(input),
      opsiSebelum: select ? select.options.length : null,
      adaTombolSimpan: [...document.querySelectorAll("main button")].some((b) => /Simpan atasan langsung/.test(b.innerText)),
    };
  });
  catatan.push({ langkah: "pemilih atasan", ...pencarian });

  catatan.push({ langkah: "konsol", galat: konsol.filter((k) => k.jenis !== "warning").slice(0, 5) });
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", `detail-pegawai-${lebar}px.json`);
writeFileSync(berkas, JSON.stringify({ rute, lebar, catatan }, null, 1));
console.log(JSON.stringify(catatan, null, 1));
console.log("bukti:", berkas);
