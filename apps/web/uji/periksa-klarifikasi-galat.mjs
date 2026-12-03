/**
 * Regresi: pesan kegagalan kirim klarifikasi harus terbaca DI DALAM pop-up, bukan di
 * halaman yang tertutup pop-up layar penuh pada HP.
 *
 * Permintaan POST klarifikasi dicegat dan dijawab mock lokal, jadi tidak ada klarifikasi
 * yang benar-benar dikirim ke server mana pun.
 *
 *   node apps/web/uji/periksa-klarifikasi-galat.mjs 342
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
const PESAN_MOCK = "Klarifikasi untuk tanggal ini sudah pernah diajukan.";

/** Alert mana yang ada, dan apakah ia di dalam dialog atau di halaman belakangnya. */
function alertDiMana() {
  const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
  const terlihat = (el) => el.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true });
  const semua = [...document.querySelectorAll('[role="alert"]')].filter(terlihat);
  return {
    dialogTerbuka: Boolean(dialog),
    diDalamDialog: semua.filter((el) => dialog && dialog.contains(el)).map((el) => (el.innerText ?? "").trim().slice(0, 90)),
    diLuarDialog: semua.filter((el) => !dialog || !dialog.contains(el)).map((el) => (el.innerText ?? "").trim().slice(0, 90)),
    // Isi formulir harus bertahan supaya pengiriman bisa diulang.
    isiAlasan: dialog?.querySelector("textarea")?.value ?? null,
    tombolKirimAda: Boolean([...(dialog?.querySelectorAll("button") ?? [])].find((b) => /Kirim klarifikasi/.test(b.innerText ?? ""))),
  };
}

const { halaman, konsol, tutup } = await bukaBrowser({ lebar, tinggi: tinggiLayar });
const catatan = [];
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  await halaman.kirim("Network.setCookie", {
    name: "hcis_session", value: sesi, url: ASAL, path: "/", httpOnly: true, secure: false, sameSite: "Lax",
  });

  // Mock lokal: POST klarifikasi tidak pernah diteruskan ke server.
  await halaman.kirim("Fetch.enable", {
    patterns: [{ urlPattern: "*/api/attendance/clarifications", requestStage: "Request" }],
  });
  let dicegat = 0;
  halaman.on("Fetch.requestPaused", (p) => {
    if (p.request.method === "POST") {
      dicegat += 1;
      const body = JSON.stringify({ code: "CLARIFICATION_ALREADY_EXISTS", message: PESAN_MOCK });
      void halaman.kirim("Fetch.fulfillRequest", {
        requestId: p.requestId, responseCode: 409,
        responseHeaders: [{ name: "Content-Type", value: "application/json" }],
        body: Buffer.from(body).toString("base64"),
      });
      return;
    }
    void halaman.kirim("Fetch.continueRequest", { requestId: p.requestId });
  });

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

  const buka = async () => halaman.evaluasi(() => {
    const b = [...document.querySelectorAll("main button")].find((x) => /Ajukan klarifikasi hari ini/.test(x.innerText ?? ""));
    if (!b) return false;
    b.click();
    return true;
  });

  console.log("buka pop-up:", await buka());
  await tunggu(1200);
  catatan.push({ langkah: "pop-up dibuka", ...(await halaman.evaluasi(alertDiMana)) });

  // Isi alasan lalu kirim; permintaannya dijawab mock 409.
  await halaman.evaluasi(() => {
    const ta = document.querySelector('[role="dialog"] textarea');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
    setter.call(ta, "Uji sintetis: mesin tidak membaca sidik jari.");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await tunggu(400);
  await halaman.evaluasi(() => {
    [...document.querySelectorAll('[role="dialog"] button')].find((b) => /Kirim klarifikasi/.test(b.innerText ?? ""))?.click();
  });
  await tunggu(2000);
  catatan.push({ langkah: "setelah kirim gagal (mock 409)", dicegat, ...(await halaman.evaluasi(alertDiMana)) });

  // Tutup dengan Escape, lalu buka lagi: galat lama tidak boleh tersisa.
  await halaman.kirim("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  await halaman.kirim("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  await tunggu(1200);
  catatan.push({ langkah: "setelah Escape", ...(await halaman.evaluasi(alertDiMana)) });

  console.log("buka ulang:", await buka());
  await tunggu(1200);
  catatan.push({ langkah: "dibuka ulang", ...(await halaman.evaluasi(alertDiMana)) });

  // Galat GPS harus tetap berada di halaman, bukan ikut pindah ke pop-up.
  await halaman.kirim("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  await halaman.kirim("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  await tunggu(1000);
  await halaman.kirim("Browser.setPermission", {
    origin: ASAL, permission: { name: "geolocation" }, setting: "denied",
  });
  await halaman.evaluasi(() => {
    [...document.querySelectorAll("main button")].find((b) => /Baca GPS/.test(b.innerText ?? ""))?.click();
  });
  await tunggu(3000);
  catatan.push({ langkah: "galat GPS dengan pop-up tertutup", ...(await halaman.evaluasi(alertDiMana)) });

  catatan.push({ langkah: "konsol", galat: konsol.filter((k) => k.jenis !== "warning").map((k) => k.teks).slice(0, 5) });
} finally {
  tutup();
}

mkdirSync(join(DIR, "bukti"), { recursive: true });
const berkas = join(DIR, "bukti", `klarifikasi-galat-${lebar}px.json`);
writeFileSync(berkas, JSON.stringify({ lebar, pesanMock: PESAN_MOCK, catatan }, null, 2));
console.log(JSON.stringify(catatan, null, 1));
console.log("bukti:", berkas);
