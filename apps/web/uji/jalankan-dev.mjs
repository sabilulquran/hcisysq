/**
 * Dev server untuk uji rute: terikat loopback, proxy /api ke API sintetis lokal.
 * Dipakai hanya saat audit rute — bukan jalur dev default, dan tidak mengubah vite.config.ts.
 *
 *   node apps/web/uji/jalankan-dev.mjs [port] [targetApi]
 */
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const akar = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.argv[2] ?? 5180);
const target = process.argv[3] ?? "http://127.0.0.1:3002";

process.env.VITE_API_PROXY_TARGET = target;

const { createServer } = await import("vite");
const server = await createServer({
  root: akar,
  configFile: resolve(akar, "vite.config.ts"),
  server: { host: "127.0.0.1", port, strictPort: true },
});

await server.listen();
server.printUrls();
