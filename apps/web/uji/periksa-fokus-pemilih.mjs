/**
 * Bukti urutan fokus pemilih bagian dan jangkauan daftarnya di layar pendek.
 *
 * Tiga jalur yang diperiksa:
 *  1. pilih (Enter pada opsi keadaan) — daftar tertutup, fokus kembali ke tombol;
 *  2. Tab — fokus keluar dari daftar tanpa singgah di elemen tersembunyi;
 *  3. Escape — daftar tertutup, fokus kembali ke tombol.
 *
 * Lalu, pada 360x640, butir terakhir daftar harus benar-benar dapat dijangkau,
 * termasuk di halaman yang punya dua pemilih sekaligus.
 *
 *   node apps/web/uji/periksa-fokus-pemilih.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

const { halaman, tutup } = await bukaBrowser({ lebar: 360, tinggi: 640, port: 9410 });
const hasil = { viewport: "360x640", langkah: [] };

async function tekan(key, code, keyCode) {
  const teks = key === "Enter" ? "\r" : undefined;
  await halaman.kirim("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
  if (teks) await halaman.kirim("Input.dispatchKeyEvent", { type: "char", key, code, text: teks, unmodifiedText: teks });
  await halaman.kirim("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
}

const fokusKini = () => halaman.evaluasi(() => {
  const el = document.activeElement;
  if (!el) return null;
  const terlihat = el.checkVisibility?.({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true }) ?? true;
  return {
    tag: el.tagName,
    teks: (el.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 40),
    terlihat,
    diDalamPemilihTertutup: Boolean(el.closest("details:not([open])")),
  };
});

async function tungguPemilih(batas = 20000) {
  const akhir = Date.now() + batas;
  while (Date.now() < akhir) {
    await tunggu(400);
    const n = await halaman.evaluasi(() => document.querySelectorAll("details summary").length);
    if (n > 0) return n;
  }
  return 0;
}

try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });

  // --- Pemilih berbasis keadaan: Struktur Organisasi (8 bagian).
  await halaman.kirim("Page.navigate", { url: `${ASAL}/admin/organization` });
  await tungguPemilih();
  await tunggu(900);

  // 1. Pilih lewat keyboard.
  await halaman.evaluasi(() => { document.querySelector("details summary")?.focus(); });
  await tekan("Enter", "Enter", 13);
  await tunggu(400);
  const terbuka = await halaman.evaluasi(() => document.querySelector("details")?.open ?? null);
  // Tab dari summary harus mendarat di opsi pertama daftar yang terbuka.
  await tekan("Tab", "Tab", 9);
  await tunggu(200);
  const fokusOpsi = await fokusKini();
  await tekan("Enter", "Enter", 13);
  await tunggu(900);
  const setelahPilih = {
    terbukaSebelumPilih: terbuka,
    fokusSebelumPilih: fokusOpsi,
    daftarTertutup: (await halaman.evaluasi(() => document.querySelector("details")?.open ?? null)) === false,
    fokus: await fokusKini(),
  };
  hasil.langkah.push({ nama: "pilih-keadaan", ...setelahPilih });

  // 2. Tab keluar: tidak boleh ada fokus pada elemen di dalam details tertutup.
  const jejak = [];
  for (let i = 0; i < 6; i += 1) {
    await tekan("Tab", "Tab", 9);
    await tunggu(120);
    jejak.push(await fokusKini());
  }
  hasil.langkah.push({
    nama: "tab-keluar",
    adaFokusTersembunyi: jejak.some((f) => f && (f.diDalamPemilihTertutup || f.terlihat === false)),
    jejak: jejak.map((f) => `${f?.tag}:${f?.teks}`),
  });

  // 3. Escape.
  await halaman.evaluasi(() => { document.querySelector("details summary")?.focus(); });
  await tekan("Enter", "Enter", 13);
  await tunggu(300);
  await tekan("Escape", "Escape", 27);
  await tunggu(300);
  hasil.langkah.push({
    nama: "escape",
    daftarTertutup: (await halaman.evaluasi(() => document.querySelector("details")?.open ?? null)) === false,
    fokus: await fokusKini(),
  });

  // 4. Jangkauan butir terakhir pada daftar terpanjang (8 bagian) di layar 640 tinggi.
  await halaman.evaluasi(() => { const d = document.querySelector("details"); if (d) d.open = true; });
  await tunggu(400);
  hasil.langkah.push({
    nama: "jangkauan-butir-terakhir",
    ...(await halaman.evaluasi(() => {
      const d = document.querySelector("details");
      const ul = d.querySelector("ul");
      const butir = [...ul.querySelectorAll("a,button")];
      const akhir = butir[butir.length - 1];
      ul.scrollTop = ul.scrollHeight;
      const r = akhir.getBoundingClientRect();
      return {
        jumlahButir: butir.length,
        daftarDapatDigulir: ul.scrollHeight > ul.clientHeight + 1,
        tinggiDaftar: Math.round(ul.getBoundingClientRect().height),
        tinggiLayar: window.innerHeight,
        terakhirDiLayarSetelahGulir: r.top >= 0 && r.bottom <= window.innerHeight + 1,
      };
    })),
  });

  // --- Halaman dengan dua pemilih: Koreksi Kehadiran.
  await halaman.kirim("Page.navigate", { url: `${ASAL}/admin/attendance/corrections` });
  const jumlah = await tungguPemilih();
  await tunggu(900);
  hasil.langkah.push({
    nama: "dua-pemilih",
    jumlahPemilih: jumlah,
    ...(await halaman.evaluasi(() => {
      const semua = [...document.querySelectorAll("details")];
      for (const d of semua) d.open = true;
      const kotak = semua.map((d) => {
        const ul = d.querySelector("ul");
        const r = ul?.getBoundingClientRect();
        const butir = ul ? [...ul.querySelectorAll("a,button")] : [];
        if (ul) ul.scrollTop = ul.scrollHeight;
        const akhir = butir.length ? butir[butir.length - 1].getBoundingClientRect() : null;
        return {
          label: d.querySelector("summary")?.innerText.replace(/\s+/g, " ").trim().slice(0, 40),
          atas: r ? Math.round(r.top) : null,
          bawah: r ? Math.round(r.bottom) : null,
          butir: butir.length,
          terakhirTerjangkau: akhir ? akhir.top >= 0 && akhir.bottom <= window.innerHeight + 1 : null,
        };
      });
      // Dua daftar terbuka sekaligus tidak boleh saling menimpa.
      let tumpang = false;
      for (let i = 0; i < kotak.length; i += 1) {
        for (let j = i + 1; j < kotak.length; j += 1) {
          if (kotak[i].bawah === null || kotak[j].atas === null) continue;
          if (kotak[i].atas < kotak[j].bawah && kotak[j].atas < kotak[i].bawah) tumpang = true;
        }
      }
      return { kotak, salingTumpuk: tumpang, halamanMeluap: document.documentElement.scrollWidth > window.innerWidth + 1 };
    })),
  });
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", "fokus-pemilih-360x640.json");
writeFileSync(berkas, JSON.stringify(hasil, null, 1));
for (const l of hasil.langkah) console.log(JSON.stringify(l));
console.log("bukti:", berkas);
