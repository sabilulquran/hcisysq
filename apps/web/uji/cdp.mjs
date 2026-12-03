/**
 * Klien Chrome DevTools Protocol minimal untuk uji rute.
 * Memakai WebSocket bawaan Node, tanpa dependensi tambahan.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";

async function ambilJson(url, percobaan = 60) {
  for (let i = 0; i < percobaan; i += 1) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch {
      /* belum siap */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Tidak bisa menghubungi ${url}`);
}

class Sesi {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.menunggu = new Map();
    this.pendengar = new Map();
    ws.addEventListener("message", (ev) => {
      const pesan = JSON.parse(ev.data);
      if (pesan.id && this.menunggu.has(pesan.id)) {
        const { resolve, reject } = this.menunggu.get(pesan.id);
        this.menunggu.delete(pesan.id);
        if (pesan.error) reject(new Error(pesan.error.message));
        else resolve(pesan.result);
        return;
      }
      const daftar = this.pendengar.get(pesan.method);
      if (daftar) for (const f of daftar) f(pesan.params);
    });
  }

  on(metode, f) {
    if (!this.pendengar.has(metode)) this.pendengar.set(metode, []);
    this.pendengar.get(metode).push(f);
  }

  kirim(metode, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method: metode, params }));
    return new Promise((resolve, reject) => {
      this.menunggu.set(id, { resolve, reject });
      setTimeout(() => {
        if (this.menunggu.has(id)) {
          this.menunggu.delete(id);
          reject(new Error(`CDP timeout: ${metode}`));
        }
      }, 60000);
    });
  }

  /** Menjalankan fungsi di halaman dan mengembalikan nilainya (JSON). */
  async evaluasi(fn, arg) {
    const ekspresi = `(${fn.toString()})(${JSON.stringify(arg ?? null)})`;
    const r = await this.kirim("Runtime.evaluate", {
      expression: ekspresi,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error(`${d.text ?? "evaluasi gagal"} :: ${d.exception?.description ?? d.exception?.value ?? ""}`);
    }
    return r.result.value;
  }
}

export async function bukaBrowser({ lebar = 1440, tinggi = 900, port = 9333, mediaPalsu = false } = {}) {
  const profil = mkdtempSync(join(tmpdir(), "hcis-uji-chrome-"));
  const anak = spawn(CHROME, [
    "--headless=new",
    // Kamera palsu bawaan Chrome: aliran uji, tanpa perangkat atau wajah sungguhan.
    ...(mediaPalsu ? ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] : []),
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profil}`,
    `--window-size=${lebar},${tinggi}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--disable-extensions",
    "--disable-background-networking",
    "--hide-scrollbars",
  ], { stdio: "ignore" });

  const versi = await ambilJson(`http://127.0.0.1:${port}/json/version`);
  const wsBrowser = new WebSocket(versi.webSocketDebuggerUrl);
  await new Promise((r, j) => {
    wsBrowser.addEventListener("open", r, { once: true });
    wsBrowser.addEventListener("error", j, { once: true });
  });
  const browser = new Sesi(wsBrowser);

  const { targetId } = await browser.kirim("Target.createTarget", { url: "about:blank" });
  const daftar = await ambilJson(`http://127.0.0.1:${port}/json/list`);
  const target = daftar.find((t) => t.id === targetId);
  const wsHalaman = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => {
    wsHalaman.addEventListener("open", r, { once: true });
    wsHalaman.addEventListener("error", j, { once: true });
  });
  const halaman = new Sesi(wsHalaman);

  await halaman.kirim("Page.enable");
  await halaman.kirim("Runtime.enable");
  await halaman.kirim("Network.enable");
  await halaman.kirim("Emulation.setDeviceMetricsOverride", {
    width: lebar, height: tinggi, deviceScaleFactor: 1, mobile: lebar < 700,
  });

  const konsol = [];
  halaman.on("Runtime.consoleAPICalled", (p) => {
    if (p.type === "error" || p.type === "warning") {
      konsol.push({ jenis: p.type, teks: (p.args ?? []).map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 300) });
    }
  });
  halaman.on("Runtime.exceptionThrown", (p) => {
    konsol.push({ jenis: "exception", teks: String(p.exceptionDetails?.text ?? "").slice(0, 300) });
  });
  const gagalJaringan = [];
  halaman.on("Network.responseReceived", (p) => {
    if (p.response.status >= 400) gagalJaringan.push({ status: p.response.status, url: p.response.url.slice(0, 200) });
  });

  return {
    halaman,
    konsol,
    gagalJaringan,
    tutup() {
      try { wsHalaman.close(); wsBrowser.close(); } catch { /* abaikan */ }
      anak.kill();
      try { rmSync(profil, { recursive: true, force: true }); } catch { /* abaikan */ }
    },
  };
}
