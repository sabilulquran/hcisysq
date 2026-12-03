/**
 * Regresi pemilih "Ubah atasan langsung": nilai yang terlihat harus selalu sama
 * dengan nilai yang akan disimpan, termasuk ketika pencarian menyempit sampai nol.
 *
 * Urutan: pilih kandidat → saring sampai tidak ada hasil → hapus kata cari →
 * pilih "Belum ditetapkan" secara eksplisit. Tidak ada perubahan yang dikirim.
 *
 *   node apps/web/uji/periksa-pemilih-atasan.mjs 375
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
const langkah = [];
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

/** Keadaan pemilih: apa yang terlihat vs apa yang akan dikirim Simpan. */
function keadaan() {
  const select = document.querySelector("select[aria-label='Atasan langsung']");
  if (!select) return { ada: false };
  const terpilih = select.options[select.selectedIndex];
  const simpan = [...document.querySelectorAll("button")].find((b) => /Simpan atasan langsung/.test(b.innerText));
  return {
    ada: true,
    nilaiSelect: select.value,
    labelTerlihat: terpilih ? terpilih.innerText.trim() : null,
    jumlahOpsi: select.options.length,
    daftarOpsi: [...select.options].map((o) => o.innerText.trim()),
    tombolSimpanAktif: simpan ? !simpan.disabled : null,
    pesanKosong: [...document.querySelectorAll("details p")]
      .map((p) => p.innerText.trim())
      .find((t) => t.startsWith("Tidak ada pegawai")) ?? null,
  };
}

try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });
  await halaman.kirim("Page.navigate", { url: ASAL + rute });
  await tunggu(4000);

  // Buka pelipat.
  await halaman.evaluasi(() => {
    [...document.querySelectorAll("main details summary")]
      .find((s) => /Ubah atasan langsung/.test(s.innerText))?.click();
  });
  await tunggu(600);
  langkah.push({ langkah: "0 awal", ...(await halaman.evaluasi(keadaan)) });

  // 1. Pilih kandidat sintetis pertama yang bukan "Belum ditetapkan".
  const dipilih = await halaman.evaluasi(() => {
    const select = document.querySelector("select[aria-label='Atasan langsung']");
    const opsi = [...select.options].find((o) => o.value);
    select.value = opsi.value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return { nilai: opsi.value, label: opsi.innerText.trim() };
  });
  await tunggu(600);
  langkah.push({ langkah: "1 pilih kandidat", dipilih, ...(await halaman.evaluasi(keadaan)) });

  // 2. Saring sampai tidak ada hasil.
  await halaman.evaluasi(() => {
    const input = [...document.querySelectorAll("main input")].find((i) => i.placeholder === "Nama atau NIP");
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(input, "zzzzzzzz");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await tunggu(800);
  langkah.push({ langkah: "2 saring nol hasil", ...(await halaman.evaluasi(keadaan)) });

  // 3. Hapus kata cari.
  await halaman.evaluasi(() => {
    const input = [...document.querySelectorAll("main input")].find((i) => i.placeholder === "Nama atau NIP");
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(input, "");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await tunggu(800);
  langkah.push({ langkah: "3 hapus kata cari", ...(await halaman.evaluasi(keadaan)) });

  // 4. Pilih "Belum ditetapkan" secara eksplisit.
  await halaman.evaluasi(() => {
    const select = document.querySelector("select[aria-label='Atasan langsung']");
    select.value = "";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await tunggu(600);
  langkah.push({ langkah: "4 pilih Belum ditetapkan", ...(await halaman.evaluasi(keadaan)) });

  langkah.push({ langkah: "konsol", galat: konsol.filter((k) => k.jenis !== "warning").slice(0, 5) });
} finally {
  tutup();
}

// Vonis: pada setiap langkah, label yang terlihat harus mencerminkan nilai yang akan disimpan.
const vonis = langkah
  .filter((l) => l.ada)
  .map((l) => {
    const kosongTerlihat = l.labelTerlihat === "Belum ditetapkan";
    const kosongTersimpan = l.nilaiSelect === "";
    return { langkah: l.langkah, selaras: kosongTerlihat === kosongTersimpan };
  });

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", `pemilih-atasan-${lebar}px.json`);
writeFileSync(berkas, JSON.stringify({ rute, lebar, langkah, vonis }, null, 1));
console.log(JSON.stringify({ langkah, vonis }, null, 1));
console.log("bukti:", berkas);
console.log(vonis.every((v) => v.selaras) ? "SELARAS: terlihat = tersimpan di semua langkah" : "TIDAK SELARAS");
