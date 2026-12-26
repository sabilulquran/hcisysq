// ORG-017 Paket 2: "Unduh gambar" pada bagan organisasi.
//
// Murni dan tanpa DOM: pohon unit masuk, teks SVG keluar. Tidak ada pustaka bagan baru — tata
// letaknya dihitung di sini (lebar subpohon, anak dipusatkan di bawah induk, garis siku), dan
// warnanya ditulis sebagai nilai tetap supaya berkasnya terbuka sama di mana pun, bukan ikut
// variabel tema yang hanya hidup di dalam aplikasi.

import { organizationNodeTypeLabel, organizationUnitHeadcount } from "@/lib/organizationLanguage";
import type { OrganizationTreeNode } from "@/lib/organizationTree";

const CARD_WIDTH = 224;
const CARD_PADDING = 12;
const HEADER_HEIGHT = 44;
const SEAT_HEIGHT = 26;
const SIBLING_GAP = 24;
const LEVEL_GAP = 56;
const MARGIN = 28;
const TITLE_HEIGHT = 56;

/** Perkiraan lebar teks; cukup untuk memutuskan kapan sebuah nama harus dipendekkan. */
const CHAR_WIDTH = 0.54;

const INK = "#1f2937";
const MUTED = "#6b7280";
const LINE = "#cbd5e1";
const EDGE = "#94a3b8";
const SURFACE = "#ffffff";
const BACKDROP = "#f8fafc";
const WARNING_INK = "#92400e";
const WARNING_FILL = "#fffbeb";
const LEVEL_FILL = ["#1d4ed8", "#0f766e", "#7c3aed", "#b45309"];

export function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/** Memendekkan teks yang tidak muat, karena SVG tidak memotong sendiri seperti CSS. */
export function fitText(value: string, width: number, fontSize: number): string {
  const max = Math.max(4, Math.floor(width / (fontSize * CHAR_WIDTH)));
  return value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`;
}

export function initialsOfName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]![0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1]![0] ?? "" : "";
  return `${first}${last}`.toUpperCase();
}

interface Seat {
  title: string;
  holder: string;
  vacant: boolean;
}

interface Placed {
  x: number;
  y: number;
  width: number;
  height: number;
  depth: number;
  name: string;
  caption: string;
  seats: Seat[];
  children: Placed[];
}

function seatsOf(item: OrganizationTreeNode): Seat[] {
  return item.positions.map((position) => {
    const acting = position.actingIncumbent;
    const primary = position.primaryIncumbent;
    return {
      title: position.title,
      holder: acting ? `${acting.employeeName} · Plt` : primary?.employeeName ?? "Belum ada pejabat",
      vacant: !acting && !primary,
    };
  });
}

function cardHeight(seats: Seat[]): number {
  return HEADER_HEIGHT + (seats.length > 0 ? seats.length * SEAT_HEIGHT + CARD_PADDING : CARD_PADDING);
}

/** Lebar seluruh subpohon: kartunya sendiri, atau anak-anaknya berjajar — mana yang lebih lebar. */
function measure(item: OrganizationTreeNode): { width: number; children: ReturnType<typeof measure>[] } {
  const children = item.children.map(measure);
  const childrenWidth = children.length
    ? children.reduce((total, child) => total + child.width, 0) + SIBLING_GAP * (children.length - 1)
    : 0;
  return { width: Math.max(CARD_WIDTH, childrenWidth), children };
}

function place(item: OrganizationTreeNode, left: number, top: number, depth: number): Placed {
  const measured = measure(item);
  const seats = seatsOf(item);
  const height = cardHeight(seats);
  const x = left + (measured.width - CARD_WIDTH) / 2;
  const headcount = organizationUnitHeadcount(item.memberCount, item.positions);

  const children: Placed[] = [];
  let cursor = left;
  if (item.children.length > 0) {
    const childTop = top + height + LEVEL_GAP;
    for (const child of item.children) {
      const childMeasure = measure(child);
      children.push(place(child, cursor, childTop, depth + 1));
      cursor += childMeasure.width + SIBLING_GAP;
    }
  }

  return {
    x,
    y: top,
    width: CARD_WIDTH,
    height,
    depth,
    name: item.name,
    caption: `${organizationNodeTypeLabel(item.nodeType)} · ${headcount.members} · ${headcount.seats}`,
    seats,
    children,
  };
}

function flatten(item: Placed, into: Placed[] = []): Placed[] {
  into.push(item);
  item.children.forEach((child) => flatten(child, into));
  return into;
}

function cardMarkup(item: Placed): string {
  const fill = LEVEL_FILL[item.depth % LEVEL_FILL.length]!;
  const seatRows = item.seats.map((seat, index) => {
    const y = item.y + HEADER_HEIGHT + index * SEAT_HEIGHT;
    const background = seat.vacant
      ? `<rect x="${item.x + 8}" y="${y - 2}" width="${CARD_WIDTH - 16}" height="${SEAT_HEIGHT - 4}" rx="5" fill="${WARNING_FILL}" stroke="${WARNING_INK}" stroke-width="0.5" stroke-dasharray="3 2" />`
      : "";
    return `${background}<text x="${item.x + 14}" y="${y + 9}" font-size="9" font-weight="700" fill="${INK}">${escapeXml(fitText(seat.title, CARD_WIDTH - 28, 9))}</text>`
      + `<text x="${item.x + 14}" y="${y + 19}" font-size="8" fill="${seat.vacant ? WARNING_INK : MUTED}">${escapeXml(fitText(seat.holder, CARD_WIDTH - 28, 8))}</text>`;
  }).join("");

  return `<g>`
    + `<rect x="${item.x}" y="${item.y}" width="${CARD_WIDTH}" height="${item.height}" rx="10" fill="${SURFACE}" stroke="${LINE}" />`
    + `<rect x="${item.x}" y="${item.y}" width="4" height="${item.height}" rx="2" fill="${fill}" />`
    + `<text x="${item.x + 14}" y="${item.y + 20}" font-size="11" font-weight="700" fill="${INK}">${escapeXml(fitText(item.name, CARD_WIDTH - 28, 11))}</text>`
    + `<text x="${item.x + 14}" y="${item.y + 34}" font-size="8" fill="${MUTED}">${escapeXml(fitText(item.caption, CARD_WIDTH - 28, 8))}</text>`
    + seatRows
    + `</g>`;
}

/** Garis siku: turun dari induk, mendatar ke tengah anak, lalu turun ke tepi atas anak. */
function edgeMarkup(parent: Placed, child: Placed): string {
  const fromX = parent.x + CARD_WIDTH / 2;
  const fromY = parent.y + parent.height;
  const toX = child.x + CARD_WIDTH / 2;
  const midY = fromY + LEVEL_GAP / 2;
  return `<path d="M ${fromX} ${fromY} V ${midY} H ${toX} V ${child.y}" fill="none" stroke="${EDGE}" stroke-width="1" />`;
}

export interface OrganizationChartSvgOptions {
  title: string;
  /** Baris kecil di bawah judul, misalnya tanggal berlakunya bagan. */
  subtitle?: string;
}

export function organizationChartSvg(
  roots: OrganizationTreeNode[],
  options: OrganizationChartSvgOptions,
): string {
  if (roots.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="80" viewBox="0 0 320 80">`
      + `<rect width="320" height="80" fill="${BACKDROP}" />`
      + `<text x="16" y="44" font-size="12" fill="${MUTED}">Belum ada struktur untuk digambar.</text></svg>`;
  }

  const placed: Placed[] = [];
  let cursor = MARGIN;
  for (const root of roots) {
    const measured = measure(root);
    placed.push(place(root, cursor, MARGIN + TITLE_HEIGHT, 0));
    cursor += measured.width + SIBLING_GAP * 2;
  }

  const all = placed.flatMap((item) => flatten(item));
  const width = Math.max(...all.map((item) => item.x + CARD_WIDTH)) + MARGIN;
  const height = Math.max(...all.map((item) => item.y + item.height)) + MARGIN;

  const edges = all.flatMap((parent) => parent.children.map((child) => edgeMarkup(parent, child))).join("");
  const cards = all.map(cardMarkup).join("");
  const subtitle = options.subtitle
    ? `<text x="${MARGIN}" y="${MARGIN + 38}" font-size="10" fill="${MUTED}">${escapeXml(options.subtitle)}</text>`
    : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Segoe UI, Arial, sans-serif">`
    + `<rect width="${width}" height="${height}" fill="${BACKDROP}" />`
    + `<text x="${MARGIN}" y="${MARGIN + 18}" font-size="16" font-weight="700" fill="${INK}">${escapeXml(options.title)}</text>`
    + subtitle
    + edges
    + cards
    + `</svg>`;
}

/** Nama berkas yang aman dan mudah dibaca, misalnya `bagan-organisasi-2026-12-26`. */
export function chartImageFileName(title: string, asOf: string): string {
  const slug = title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `${slug || "bagan-organisasi"}-${asOf}`;
}
