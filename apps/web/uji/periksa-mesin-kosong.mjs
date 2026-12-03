/**
 * Keadaan kosong transaksi dan pengguna diuji pada mesin kedua yang memang belum
 * pernah mengirim apa pun — tabel fakta ADMS append-only, jadi fakta mesin pertama
 * tidak boleh dan tidak perlu dihapus.
 *
 *   node apps/web/uji/periksa-mesin-kosong.mjs 376
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import pg from "pg";

import { bukaBrowser } from "./cdp.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const ASAL = "http://127.0.0.1:5180";
const lebar = Number(process.argv[2] ?? 376);
const sesi = readFileSync(join(DIR, ".sesi"), "utf8").trim();

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const { rows: [mesin] } = await pool.query(
  "SELECT id FROM attendance_adms_devices WHERE serial_number = 'UJI-ADMS-0002'",
);
await pool.end();
if (!mesin) throw new Error("Mesin kosong UJI-ADMS-0002 belum ada; jalankan benih-perangkat.mjs.");

const { halaman, konsol, gagalJaringan, tutup } = await bukaBrowser({ lebar, tinggi: lebar < 700 ? 820 : 900 });
const hasil = [];

try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });

  for (const sub of ["transactions", "users", "data"]) {
    await halaman.kirim("Page.navigate", { url: `${ASAL}/admin/attendance/devices/${mesin.id}/${sub}` });
    const batas = Date.now() + 40000;
    let siap = false;
    while (Date.now() < batas && !siap) {
      await new Promise((r) => setTimeout(r, 400));
      try {
        siap = await halaman.evaluasi(() =>
          Boolean(document.querySelector("nav[aria-label='Bagian mesin fingerprint']"))
          && ![...document.querySelectorAll("main *")].some((el) =>
            el.children.length === 0 && typeof el.innerText === "string"
            && /^Memuat\b/.test(el.innerText.trim()) && el.innerText.trim().length < 80));
      } catch { /* render ulang */ }
    }
    const p = await halaman.evaluasi(() => {
      const main = document.querySelector("main");
      return {
        barisTabel: main.querySelectorAll("table tbody tr").length,
        kalimatKosong: [...main.querySelectorAll("p, td, div")]
          .filter((el) => el.children.length === 0 && typeof el.innerText === "string")
          .map((el) => el.innerText.trim())
          .filter((t) => /belum ada|tidak ada|belum pernah/i.test(t)).slice(0, 4),
        tinggiHalaman: document.documentElement.scrollHeight,
        halamanTergeserMendatar: document.documentElement.scrollWidth > window.innerWidth + 1,
      };
    });
    hasil.push({ sub, siap, ...p, galat: konsol.filter((k) => k.jenis !== "warning").length });
    console.log(`${sub.padEnd(14)} siap=${siap ? "y" : "n"} baris=${p.barisTabel} geser=${p.halamanTergeserMendatar ? "YA" : "tidak"} kosong=${JSON.stringify(p.kalimatKosong.map((s) => s.slice(0, 44)))}`);
  }
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", `mesin-kosong-${lebar}px.json`);
writeFileSync(berkas, JSON.stringify({ serial: "UJI-ADMS-0002", lebar, hasil }, null, 1));
console.log("bukti:", berkas);
console.log("jaringan gagal:", gagalJaringan.length);
