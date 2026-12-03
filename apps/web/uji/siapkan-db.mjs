/**
 * Menyiapkan cluster PostgreSQL privat untuk uji rute (sintetis, loopback saja).
 * Tidak menyentuh database production maupun service PostgreSQL mesin ini.
 *
 *   node apps/web/uji/siapkan-db.mjs
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BIN = "C:/Program Files/PostgreSQL/16/bin";
const DATA = join(tmpdir(), "hcis-uji-pg", "data");
const LOG = join(tmpdir(), "hcis-uji-pg", "server.log");
const PORT = "55432";
const USER = "hcis";
const DB = "hcis_uji";

function jalankan(exe, args, opts = {}) {
  return new Promise((resolve) => {
    // `lepas`: postgres yang dilepas pg_ctl tidak boleh mewarisi pipe kita, agar ia tetap
    // hidup setelah skrip ini selesai dan tidak ikut mati saat task latar dihentikan.
    const { lepas, ...sisa } = opts;
    const anak = spawn(join(BIN, exe), args, {
      ...sisa,
      detached: Boolean(lepas),
      stdio: lepas ? "ignore" : ["ignore", "pipe", "pipe"],
    });
    if (lepas) {
      anak.on("error", (e) => resolve({ kode: -1, out: String(e) }));
      anak.on("exit", (kode) => resolve({ kode, out: "" }));
      return;
    }
    let out = "";
    anak.stdout.on("data", (d) => (out += d));
    anak.stderr.on("data", (d) => (out += d));
    anak.on("error", (e) => resolve({ kode: -1, out: String(e) }));
    // `exit`, bukan `close`: postgres yang dilepas pg_ctl mewarisi pipe dan menahan `close`.
    anak.on("exit", (kode) => resolve({ kode, out }));
  });
}

const segar = process.argv.includes("--segar");
if (segar && existsSync(DATA)) rmSync(join(tmpdir(), "hcis-uji-pg"), { recursive: true, force: true });

if (!existsSync(DATA)) {
  mkdirSync(DATA, { recursive: true });
  const r = await jalankan("initdb.exe", ["-D", DATA, "-U", USER, "--auth=trust", "-E", "UTF8"]);
  console.log("initdb:", r.kode);
  if (r.kode !== 0) {
    console.log(r.out);
    process.exit(1);
  }
}

const start = await jalankan("pg_ctl.exe", [
  "-D", DATA, "-l", LOG, "-w", "-t", "60",
  "-o", `-p ${PORT} -c listen_addresses=127.0.0.1`,
  "start",
], { lepas: true });
console.log("pg_ctl start:", start.kode, start.out.trim().split("\n").slice(-3).join(" | "));

const buat = await jalankan("psql.exe", [
  "-h", "127.0.0.1", "-p", PORT, "-U", USER, "-d", "postgres", "-tAc",
  `SELECT 1 FROM pg_database WHERE datname='${DB}'`,
]);
if (buat.out.trim() !== "1") {
  const c = await jalankan("createdb.exe", ["-h", "127.0.0.1", "-p", PORT, "-U", USER, DB]);
  console.log("createdb:", c.kode, c.out.trim());
}

const ext = await jalankan("psql.exe", [
  "-h", "127.0.0.1", "-p", PORT, "-U", USER, "-d", DB, "-c",
  "CREATE EXTENSION IF NOT EXISTS btree_gist",
]);
console.log("extension:", ext.kode, ext.out.trim());
console.log(`DATABASE_URL=postgres://${USER}@127.0.0.1:${PORT}/${DB}`);
