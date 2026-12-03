/**
 * Menguji siklus GPS dan kamera pada /app/attendance/clock dengan perangkat palsu.
 *
 * Tidak pernah menekan Clock in atau Clock out, dan tidak mengirim klarifikasi:
 * yang diperiksa hanya keadaan tampilan dan tombol.
 *
 *   node apps/web/uji/periksa-clock-kamera.mjs 342
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const lebar = Number(process.argv[2] ?? 342);
const tinggiLayar = lebar < 700 ? 740 : 900;
const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();

function keadaan() {
  const main = document.querySelector("main");
  const terlihat = (el) => el.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true });
  const video = main.querySelector("video");
  const foto = main.querySelector("img[alt^='Pratinjau foto']");
  const tombol = [...main.querySelectorAll("button")].filter(terlihat);
  const cari = (re) => tombol.find((b) => re.test((b.innerText ?? "").replace(/\s+/g, " ")));
  const gps = cari(/Baca GPS|GPS ±|Membaca GPS/);
  const kamera = cari(/Buka kamera|Membuka kamera|Ambil ulang foto/);
  const ambil = cari(/Ambil foto|Foto sudah siap/);
  const masuk = cari(/Clock in/);
  const keluar = cari(/Clock out/);
  return {
    videoTerlihat: video ? terlihat(video) : false,
    videoTinggi: video && terlihat(video) ? Math.round(video.getBoundingClientRect().height) : 0,
    fotoTerlihat: Boolean(foto && terlihat(foto)),
    labelGps: gps ? (gps.innerText ?? "").replace(/\s+/g, " ").trim() : null,
    labelKamera: kamera ? (kamera.innerText ?? "").replace(/\s+/g, " ").trim() : null,
    tombolAmbilFotoAda: Boolean(ambil),
    tombolAmbilFotoMati: ambil ? ambil.disabled : null,
    clockInMati: masuk ? masuk.disabled : null,
    clockOutMati: keluar ? keluar.disabled : null,
    catatanSiap: [...main.querySelectorAll("p")].map((p) => (p.innerText ?? "").trim())
      .find((t) => /Tombol kirim aktif/.test(t)) ?? null,
    galatTampil: [...main.querySelectorAll("[role='alert']")].filter(terlihat).map((el) => (el.innerText ?? "").trim().slice(0, 90)),
  };
}

const { halaman, konsol, tutup } = await bukaBrowser({ lebar, tinggi: tinggiLayar, mediaPalsu: true });
const catatan = [];
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });
  // Izin dan posisi palsu: tidak ada lokasi sungguhan yang dibaca.
  await halaman.kirim("Browser.grantPermissions", {
    origin: ASAL, permissions: ["geolocation", "videoCapture"],
  });
  await halaman.kirim("Emulation.setGeolocationOverride", { latitude: -6.9, longitude: 107.6, accuracy: 12 });

  await halaman.kirim("Page.navigate", { url: `${ASAL}/app/attendance/clock` });
  const batas = Date.now() + 40000;
  while (Date.now() < batas) {
    await tunggu(300);
    const siap = await halaman.evaluasi(() => {
      const m = document.querySelector("main");
      return Boolean(m) && !/Memuat jadwal/.test(m.innerText ?? "") && Boolean(m.querySelector("button"));
    }).catch(() => false);
    if (siap) break;
  }
  catatan.push({ langkah: "awal", ...(await halaman.evaluasi(keadaan)) });

  const klik = async (re) => halaman.evaluasi((pola) => {
    const b = [...document.querySelectorAll("main button")]
      .find((x) => new RegExp(pola).test((x.innerText ?? "").replace(/\s+/g, " ")) && !x.disabled);
    if (!b) return false;
    b.click();
    return true;
  }, re);

  console.log("klik Baca GPS:", await klik("Baca GPS"));
  await tunggu(2500);
  catatan.push({ langkah: "setelah Baca GPS", ...(await halaman.evaluasi(keadaan)) });

  console.log("klik Buka kamera:", await klik("Buka kamera"));
  await tunggu(3500);
  catatan.push({ langkah: "kamera terbuka", ...(await halaman.evaluasi(keadaan)) });

  console.log("klik Ambil foto:", await klik("Ambil foto"));
  await tunggu(1500);
  catatan.push({ langkah: "setelah Ambil foto", ...(await halaman.evaluasi(keadaan)) });

  console.log("klik Ambil ulang foto:", await klik("Ambil ulang foto"));
  await tunggu(3000);
  catatan.push({ langkah: "ambil ulang", ...(await halaman.evaluasi(keadaan)) });

  catatan.push({ langkah: "konsol", galat: konsol.filter((k) => k.jenis !== "warning").map((k) => k.teks).slice(0, 5) });
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", `clock-kamera-${lebar}px.json`);
writeFileSync(berkas, JSON.stringify({ lebar, catatan }, null, 2));
console.log(JSON.stringify(catatan, null, 1));
console.log("bukti:", berkas);
