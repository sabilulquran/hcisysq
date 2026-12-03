/**
 * Reproduksi aksi persis pada satu wizard: menunggu pilihan benar-benar ada, mengklik
 * pilihan bernama, lalu membuktikan langkah aktif, alamat ?langkah=, dan label utuh.
 * Tidak pernah mengirim pengajuan.
 *
 *   node apps/web/uji/periksa-wizard-pilihan.mjs 321 app/leave/special "Cuti Sakit"
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const lebar = Number(process.argv[2] ?? 321);
const rute = `/${(process.argv[3] ?? "app/leave/special").replace(/^.*?(app\/|admin\/)/, "$1").replace(/^\/+/, "")}`;
const pilihan = process.argv[4] ?? "Cuti Sakit";
const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();

function ukurWizard() {
  const ol = document.querySelector("ol[aria-label='Langkah pengajuan']");
  if (!ol) return { ada: false };
  const terlihat = (el) => el.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true });
  const item = [...ol.querySelectorAll("li")];
  const aktif = item.find((li) => li.getAttribute("aria-current") === "step") ?? null;
  const labelAktif = aktif ? [...aktif.querySelectorAll("span")].find((s) => terlihat(s) && (s.innerText ?? "").trim().length > 1) : null;
  return {
    ada: true,
    jumlahLangkah: item.length,
    indeksAktif: aktif ? item.indexOf(aktif) : null,
    adaAriaCurrent: Boolean(aktif),
    teksLabelAktif: labelAktif ? (labelAktif.innerText ?? "").trim() : null,
    lebarTampil: labelAktif ? Math.round(labelAktif.clientWidth) : null,
    lebarIsi: labelAktif ? Math.round(labelAktif.scrollWidth) : null,
    terpotong: labelAktif ? labelAktif.scrollWidth > labelAktif.clientWidth + 1 : null,
    langkahDiUrl: new URLSearchParams(window.location.search).get("langkah"),
    judulLangkah: document.querySelector("main h2")?.innerText.trim().slice(0, 50) ?? null,
  };
}

const { halaman, konsol, tutup } = await bukaBrowser({ lebar, tinggi: lebar < 700 ? 740 : 900 });
const catatan = [];
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });
  await halaman.kirim("Page.navigate", { url: ASAL + rute });

  // Tunggu sampai pilihan yang dicari benar-benar ada, bukan sekadar jeda.
  let siap = false;
  const batas = Date.now() + 30000;
  while (Date.now() < batas && !siap) {
    await tunggu(300);
    siap = await halaman.evaluasi((teks) => [...document.querySelectorAll("main button")]
      .some((b) => (b.innerText ?? "").includes(teks) && !b.disabled), pilihan).catch(() => false);
  }
  catatan.push({ langkah: "sebelum klik", pilihanTersedia: siap, ...(await halaman.evaluasi(ukurWizard)) });

  const diklik = await halaman.evaluasi((teks) => {
    const b = [...document.querySelectorAll("main button")].find((x) => (x.innerText ?? "").includes(teks) && !x.disabled);
    if (!b) return null;
    b.click();
    return (b.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
  }, pilihan);
  await tunggu(2000);
  catatan.push({ langkah: `setelah klik "${pilihan}"`, diklik, ...(await halaman.evaluasi(ukurWizard)) });

  catatan.push({ langkah: "konsol", galat: konsol.filter((k) => k.jenis !== "warning").map((k) => k.teks).slice(0, 3) });
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const nama = `wizard-pilihan-${lebar}px-${rute.replace(/\W+/g, "-").replace(/^-|-$/g, "")}`;
const berkas = join(DIR, "bukti", `${nama}.json`);
writeFileSync(berkas, JSON.stringify({ rute, lebar, pilihan, catatan }, null, 1));
console.log(JSON.stringify(catatan, null, 1));
console.log("bukti:", berkas);
