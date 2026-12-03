// Reads the reference route inventory (CSV) and classifies it. Local tooling for the redesign
// ledger; it reads a file and prints a summary, nothing else.
import { readFileSync } from "node:fs";

/** Minimal RFC4180 reader: quoted fields, doubled quotes inside them. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const body = text.replace(/^﻿/, "");
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"') {
        if (body[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === ",") { row.push(field); field = ""; continue; }
    if (ch === "\r") continue;
    if (ch === "\n") { row.push(field); rows.push(row); row = []; field = ""; continue; }
    field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

export function readInventory(path) {
  const rows = parseCsv(readFileSync(path, "utf8"));
  const header = rows[0].map((h) => h.trim());
  const index = (name) => header.findIndex((h) => h.toLowerCase().startsWith(name));
  const col = {
    route: index("rute"),
    depth: index("kedalaman"),
    kind: index("jenis"),
    access: index("akses"),
    target: index("komponen"),
  };
  return rows.slice(1).filter((r) => r[col.route]).map((r) => ({
    route: r[col.route].trim(),
    depth: Number(r[col.depth]),
    kind: r[col.kind].trim(),
    access: r[col.access].trim(),
    target: r[col.target].trim(),
  }));
}

if (process.argv[1]?.endsWith("inventaris.mjs")) {
  const items = readInventory(process.argv[2]);
  const pages = items.filter((i) => i.kind.toLowerCase().startsWith("halaman"));
  const redirects = items.filter((i) => !i.kind.toLowerCase().startsWith("halaman"));
  const deep = pages.filter((i) => i.depth >= 3);
  const param = pages.filter((i) => i.route.includes("$"));
  console.log(`baris ${items.length} | halaman ${pages.length} | pengalihan ${redirects.length}`);
  console.log(`halaman >=3 segmen ${deep.length} | halaman berparameter ${param.length}`);
  const kinds = new Map();
  for (const i of items) kinds.set(i.kind, (kinds.get(i.kind) ?? 0) + 1);
  console.log("jenis:", [...kinds].map(([k, n]) => `${k}=${n}`).join(", "));
}
