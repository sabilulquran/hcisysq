/**
 * DEMO-001 — shared helpers for the local demo scripts.
 *
 * These scripts exist so a copy of the production database can be shown on a
 * laptop without any real salary figure or personal identifier on screen. They
 * are deliberately kept out of `src/`, so nothing here is part of the API build
 * that ships to the server.
 *
 * Both scripts refuse to run anywhere but a local database (see assertLocalDatabase).
 */

import { createHash } from "node:crypto";

/** The one place that decides whether a script may touch the database it was given. */
export function assertLocalDatabase(databaseUrl: string, flagName: string): void {
  if (process.env[flagName] !== "1") {
    throw new Error(
      `${flagName}=1 is required. These scripts overwrite data and are only meant for a local demo copy.`,
    );
  }

  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error("DATABASE_URL is not a URL, so the script cannot check that it is local.");
  }

  // node-postgres parses the connection string with pg-connection-string, where a `host` or
  // `hostaddr` query parameter wins over the host in the URL. Reading url.hostname alone would
  // let `postgres://localhost/db?host=mi8` through — the one thing this guard exists to stop.
  // libpq also accepts a comma-separated list, so every entry has to be local.
  const override = url.searchParams.get("host") ?? url.searchParams.get("hostaddr");
  const hosts = (override ?? url.hostname)
    .split(",")
    .map((entry) => entry.trim().replace(/^\[|\]$/g, "").toLowerCase())
    .filter((entry) => entry.length > 0);

  const LOCAL = new Set(["127.0.0.1", "localhost", "::1"]);
  const remote = hosts.filter((entry) => !LOCAL.has(entry));
  if (!hosts.length || remote.length) {
    throw new Error(
      `Refusing to run: DATABASE_URL points at "${remote.join(", ") || "no host"}". ` +
        "The demo scripts only run against 127.0.0.1, localhost or ::1.",
    );
  }
}

/** Stable pseudo-random number from any set of parts, so a rerun produces the same figures. */
export function digest(...parts: Array<string | number>): number {
  return createHash("sha256").update(parts.join("\u0000")).digest().readUInt32BE(0);
}

/** Inclusive, deterministic, and rounded down to `step`. */
export function pick(min: number, max: number, step: number, ...parts: Array<string | number>): number {
  const span = Math.floor((max - min) / step) + 1;
  return min + (digest(...parts) % span) * step;
}

/**
 * The monthly basic salary every other figure for a person is derived from.
 * The band is invented for the demo; it is not taken from the real payroll.
 */
export function baseSalary(personKey: string): number {
  return pick(2_300_000, 6_800_000, 100_000, "base", personKey);
}

export type NumberFormat =
  | { style: "plain"; decimals: number }
  | { style: "grouped"; decimals: number };

/** Reads how a figure was written, so the dummy can be written the same way. */
export function detectFormat(raw: string): NumberFormat | null {
  const value = raw.trim();
  if (/^-?\d+$/.test(value)) return { style: "plain", decimals: 0 };
  // Indonesian grouping comes first: "796.000" is 796 thousand rupiah, and reading it as a
  // number with three decimals would write every dummy back as a bare "2600000.000".
  const grouped = /^-?\d{1,3}(?:\.\d{3})+(?:,(\d+))?$/.exec(value);
  if (grouped) return { style: "grouped", decimals: grouped[1]?.length ?? 0 };
  const plainDecimal = /^-?\d+\.(\d+)$/.exec(value);
  if (plainDecimal) return { style: "plain", decimals: plainDecimal[1]!.length };
  const groupedSmall = /^-?\d+,(\d+)$/.exec(value);
  if (groupedSmall) return { style: "grouped", decimals: groupedSmall[1]!.length };
  return null;
}

/** Reads a figure back out of the way it was written, to tell a zero from an amount. */
export function parseAmount(raw: string, format: NumberFormat): number {
  const value = raw.trim();
  const digits = format.style === "grouped"
    ? value.replace(/\./g, "").replace(",", ".")
    : value;
  const parsed = Number(digits);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export function formatNumber(amount: number, format: NumberFormat): string {
  const negative = amount < 0;
  const absolute = Math.abs(amount);
  const whole = Math.trunc(absolute);
  const fraction = format.decimals > 0 ? (absolute - whole).toFixed(format.decimals).slice(2) : "";
  const digits =
    format.style === "grouped" ? whole.toLocaleString("de-DE") : String(whole);
  const separator = format.style === "grouped" ? "," : ".";
  const text = format.decimals > 0 ? `${digits}${separator}${fraction}` : digits;
  return negative ? `-${text}` : text;
}

/** Every payslip label the production data uses, as a share of the basic salary. */
const SHARE_OF_BASE: Record<string, number> = {
  "Gaji Pokok": 1,
  "Gaji Prorata": 0.75,
  "Rapel Gaji": 0.1,
  "Tunjangan Istri": 0.1,
  "Tunjangan Anak": 0.05,
  "Tunjangan Jabatan": 0.15,
  "Tunjangan Fungsional": 0.12,
  "Tunjangan Kinerja": 0.2,
  "Tunjangan Kualifikasi Khusus": 0.08,
  "Tunjangan BPJS": 0.04,
  "Pendidikan Anak": 0.06,
  BPJS: 0.05,
};

/** Labels whose figure varies month to month rather than following the basic salary. */
const VARIABLE_RANGE: Record<string, [number, number]> = {
  Lembur: [50_000, 400_000],
  "Kelebihan Jam": [25_000, 250_000],
  "Kekurangan Jam": [25_000, 200_000],
  "Potongan Kasbon": [100_000, 750_000],
};

export interface PayslipLine {
  label?: unknown;
  section?: unknown;
  value?: unknown;
  [key: string]: unknown;
}

/**
 * Rewrites one payslip's figures. Income and deduction lines get a dummy figure
 * derived from the person and the month; the summary lines are then recomputed
 * from those, so the slip adds up on screen.
 */
export function anonymizePayslipLines(
  lines: PayslipLine[],
  personKey: string,
  periodKey: string,
): { lines: PayslipLine[]; changed: number } {
  const base = baseSalary(personKey);
  let changed = 0;

  const amountFor = (label: string, section: string, original: number): number => {
    const share = SHARE_OF_BASE[label];
    if (share !== undefined) return roundToHundred(base * share);
    const range = VARIABLE_RANGE[label];
    if (range) return pick(range[0], range[1], 5_000, personKey, periodKey, label);
    // An unknown label still gets something plausible rather than the real figure.
    const fallback = pick(10, 50, 1, personKey, label) / 100;
    void section;
    void original;
    return roundToHundred(base * fallback);
  };

  const rewritten: PayslipLine[] = [];
  let income = 0;
  let deduction = 0;

  for (const line of lines) {
    const label = typeof line.label === "string" ? line.label : "";
    const section = typeof line.section === "string" ? line.section : "";
    const raw = typeof line.value === "string" ? line.value : null;
    if (raw === null || section === "summary") {
      rewritten.push({ ...line });
      continue;
    }
    const format = detectFormat(raw);
    if (!format) {
      rewritten.push({ ...line });
      continue;
    }
    const negative = raw.trim().startsWith("-");
    // A line that carried nothing keeps carrying nothing. Inventing an allowance where the
    // employee had none would make the slip look wrong, and a zero reveals no figure.
    const amount = parseAmount(raw, format) === 0
      ? 0
      : amountFor(label, section, 0) * (negative ? -1 : 1);
    if (section === "deduction") deduction += amount;
    else income += amount;
    rewritten.push({ ...line, value: formatNumber(amount, format) });
    changed += 1;
  }

  const net = income - deduction;
  const summaryValue = (label: string): number | null => {
    if (label === "Total Bruto Gaji") return income;
    if (label === "Total Potongan") return deduction;
    if (label === "Gaji Neto") return net;
    if (label === "Gaji Neto 80%") return roundToHundred(net * 0.8);
    return null;
  };

  const result = rewritten.map((line) => {
    const label = typeof line.label === "string" ? line.label : "";
    const section = typeof line.section === "string" ? line.section : "";
    const raw = typeof line.value === "string" ? line.value : null;
    if (section !== "summary" || raw === null) return line;
    const format = detectFormat(raw);
    const amount = summaryValue(label);
    if (!format || amount === null) return line;
    changed += 1;
    return { ...line, value: formatNumber(amount, format) };
  });

  return { lines: result, changed };
}

export function roundToHundred(amount: number): number {
  return Math.round(amount / 100) * 100;
}

/**
 * Replaces every figure in a policy or audit payload that is large enough to be
 * money. Rates, shares, month counts and other small numbers are left alone, so
 * the demo still behaves like the real rules.
 */
const NOT_MONEY = /(count|month|year|version|days?|weeks?|hours?|divisor|limit|order|rows?|number)$/i;

export function anonymizePayload(value: unknown, path: string, threshold = 1_000): unknown {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || Math.abs(value) < threshold) return value;
    // A period written as 202612, or a row count, is not an amount; replacing it would only
    // make the audit trail read as nonsense.
    if (NOT_MONEY.test(path.split(/[.[]/).filter(Boolean).pop() ?? "")) return value;
    const sign = value < 0 ? -1 : 1;
    return sign * pick(250_000, 7_500_000, 25_000, "payload", path);
  }
  if (Array.isArray(value)) {
    return value.map((item, index) => anonymizePayload(item, `${path}[${index}]`, threshold));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = anonymizePayload(item, `${path}.${key}`, threshold);
    }
    return out;
  }
  return value;
}

/** A phone number that is clearly not anyone's: the reserved 08xx-0000 range. */
export function demoPhone(personKey: string): string {
  return `08${pick(11, 99, 1, "phone-prefix", personKey)}0000${String(pick(0, 9999, 1, "phone", personKey)).padStart(4, "0")}`;
}

export function demoDigits(length: number, ...parts: Array<string | number>): string {
  let out = "";
  let round = 0;
  while (out.length < length) {
    out += String(digest(...parts, round)).padStart(10, "0");
    round += 1;
  }
  return out.slice(0, length);
}
