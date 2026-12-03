/**
 * Mengukur penanda langkah bersama (WizardSteps) pada rute yang memakainya.
 *
 * Membuka langkah kedua dengan mengklik pilihan pertama, lalu mengukur apakah label
 * langkah aktif terpotong (clientWidth < scrollWidth). Tidak pernah mengirim pengajuan.
 *
 *   node apps/web/uji/periksa-wizard.mjs 321 sebelum
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const lebar = Number(process.argv[2] ?? 321);
const label = process.argv[3] ?? "sebelum";
const tinggiLayar = lebar < 700 ? 740 : 900;
const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();

const RUTE = [
  "/app/leave/special",
  "/app/attendance/arrangements",
  "/app/leave/annual",
  "/app/leave/planned",
  "/app/trips",
  "/app/loans",
  "/admin/employees/import",
];

function adaWizard() {
  return Boolean(document.querySelector("ol[aria-label='Langkah pengajuan']"));
}

/** Keadaan penanda langkah: label aktif, lebar nyata vs lebar isi, dan aria-current. */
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
    adaAriaCurrent: Boolean(aktif),
    indeksAktif: aktif ? item.indexOf(aktif) : null,
    teksLabelAktif: labelAktif ? (labelAktif.innerText ?? "").trim() : null,
    lebarTampil: labelAktif ? Math.round(labelAktif.clientWidth) : null,
    lebarIsi: labelAktif ? Math.round(labelAktif.scrollWidth) : null,
    terpotong: labelAktif ? labelAktif.scrollWidth > labelAktif.clientWidth + 1 : null,
    labelTampil: item.map((li) => {
      const s = [...li.querySelectorAll("span")].find((x) => terlihat(x) && (x.innerText ?? "").trim().length > 1);
      return s ? (s.innerText ?? "").trim() : null;
    }),
    langkahDiUrl: new URLSearchParams(window.location.search).get("langkah"),
    tinggiPenanda: Math.round(ol.getBoundingClientRect().height),
  };
}

const { halaman, konsol, tutup } = await bukaBrowser({ lebar, tinggi: tinggiLayar });
const hasil = [];
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

async function tungguIsi(batasMs = 30000) {
  const batas = Date.now() + batasMs;
  while (Date.now() < batas) {
    await tunggu(300);
    const ok = await halaman.evaluasi(() => {
      const m = document.querySelector("main");
      return Boolean(m) && Boolean(m.querySelector("h1")) && !/^Memuat/.test((m.innerText ?? "").trim());
    }).catch(() => false);
    if (ok) return true;
  }
  return false;
}

try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });

  for (const rute of RUTE) {
    konsol.length = 0;
    await halaman.kirim("Page.navigate", { url: ASAL + rute });
    await tungguIsi();
    const awal = await halaman.evaluasi(ukurWizard);

    // Maju satu langkah dengan memilih opsi pertama; tidak ada pengiriman.
    const diklik = await halaman.evaluasi(() => {
      const kandidat = [...document.querySelectorAll("main button")]
        .filter((b) => !b.disabled && b.getBoundingClientRect().height > 56
          && !/Muat ulang|Batal|Kembali|Berikutnya|Sebelumnya/.test(b.innerText ?? ""));
      if (!kandidat.length) return null;
      const b = kandidat[0];
      b.click();
      return (b.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 36);
    });
    await tunggu(1800);
    const sesudahPilih = await halaman.evaluasi(ukurWizard);

    hasil.push({ rute, diklik, awal, sesudahPilih, galat: konsol.filter((k) => k.jenis !== "warning").map((k) => k.teks).slice(0, 2) });
    const w = sesudahPilih.ada ? sesudahPilih : awal;
    console.log(`${rute.padEnd(32)} wizard=${w.ada ? "ya" : "tidak"} langkah=${w.langkahDiUrl ?? "-"} aktif="${w.teksLabelAktif ?? "-"}" lebar=${w.lebarTampil ?? "-"}/${w.lebarIsi ?? "-"} terpotong=${w.terpotong} ariaCurrent=${w.adaAriaCurrent}`);
  }
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", `wizard-${lebar}px-${label}.json`);
writeFileSync(berkas, JSON.stringify(hasil, null, 1));
console.log("bukti:", berkas);
