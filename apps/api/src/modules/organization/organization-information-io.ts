// ORG-017 Paket 3: unduh templat dan impor "Informasi organisasi" dari Excel atau CSV.
// Spesifikasi: docs/domain/organization-information.md §8.
//
// Permintaan owner 26 Des 2026: "Kasih opsi impor dari excel atau csv dan ada fitur download
// template". Polanya mengikuti impor katalog ORG-011 (job-classification-catalog-io.ts): pembaca
// CSV RFC 4180 yang sama, penjaga rumus yang sama, laporan per baris yang sama, dan aturan yang
// sama bahwa satu berkas dengan satu kesalahan tidak menulis apa pun.
//
// Tiga hal yang khas di sini:
//  1. Templatnya sudah berisi daftar unit dan jabatan dari bagan yang terbit, jadi pengisi tidak
//     perlu mengarang nama. Kolom "kunci" ikut terisi dan itulah yang dicocokkan lebih dulu.
//  2. Baris yang unit atau jabatannya tidak ada di bagan DITOLAK. Impor tidak pernah membuat unit
//     atau jabatan baru.
//  3. Hasil impor selalu mendarat sebagai naskah kerja (draf). Kalimat yang sudah dibaca pegawai
//     tidak pernah berubah karena sebuah berkas; penerbitan tetap satu tekanan tombol manusia.

import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import type { Pool } from "pg";

import { quoteCsvCell } from "../../lib/csv.js";
import { parseCsv } from "./job-classification-catalog-io.js";
import {
  InformationError,
  LIST_LIMITS,
  TEXT_LIMITS,
  type FoundationContent,
  type InformationScope,
  type PositionContent,
  type UnitContent,
} from "./organization-information.js";
import { readAllByScope, writeInformationIn, type InformationRecord } from "./organization-information-service.js";

/** Satu berkas adalah satu batch yang ditinjau orang; YSQ berukuran puluhan unit, bukan ribuan. */
export const INFORMATION_IMPORT_ROW_LIMIT = 2_000;
/** Di atas ini templat ditolak, bukan dipotong diam-diam (ENG-LIST-001). */
export const INFORMATION_TEMPLATE_ROW_LIMIT = 5_000;
/** Satu sel tidak pernah dibaca lebih panjang dari ini; batas per bidang tetap milik zod. */
const CELL_READ_LIMIT = 4_000;

export type ImportKind = "YAYASAN" | "UNIT" | "JABATAN";

export const IMPORT_KIND_SCOPE: Record<ImportKind, InformationScope> = {
  YAYASAN: "FOUNDATION", UNIT: "UNIT", JABATAN: "POSITION",
};

export const SHEET_NAMES: Record<ImportKind, string> = {
  YAYASAN: "Yayasan", UNIT: "Unit", JABATAN: "Jabatan",
};

export const IMPORT_HEADERS: Record<ImportKind, readonly string[]> = {
  YAYASAN: ["bagian", "isi", "penjelasan"],
  UNIT: ["kunci", "unit", "bagian", "isi"],
  JABATAN: ["kunci", "jabatan", "unit", "bagian", "isi"],
};

const SECTIONS: Record<ImportKind, readonly string[]> = {
  YAYASAN: ["VISI", "MISI", "NILAI"],
  UNIT: ["VISI", "MISI"],
  JABATAN: ["TUJUAN", "TANGGUNG_JAWAB", "WEWENANG", "TARGET"],
};

export interface TemplateSubject {
  key: string;
  name: string;
  context: string | null;
}

// ---------------------------------------------------------------------------------------------
// Templat
// ---------------------------------------------------------------------------------------------

function unguard(value: string): string {
  return /^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value;
}

function csvLine(cells: Array<string | null>): string {
  return cells.map((cell) => quoteCsvCell(cell ?? "")).join(",");
}

/** Baris contoh templat: satu subjek dapat satu baris per bagian, sudah terisi namanya. */
export function templateRows(kind: ImportKind, subjects: readonly TemplateSubject[]): string[][] {
  if (kind === "YAYASAN") {
    return [["VISI", "", ""], ["MISI", "", ""], ["MISI", "", ""], ["NILAI", "", ""], ["NILAI", "", ""]];
  }
  if (subjects.length > INFORMATION_TEMPLATE_ROW_LIMIT) {
    throw new InformationError(
      422, "TEMPLATE_TOO_LARGE",
      "Bagan terlalu besar untuk satu templat. Hubungi pengembang sebelum memakai impor.",
    );
  }
  const rows: string[][] = [];
  for (const subject of subjects) {
    for (const section of SECTIONS[kind]) {
      rows.push(kind === "UNIT"
        ? [subject.key, subject.name, section, ""]
        : [subject.key, subject.name, subject.context ?? "", section, ""]);
    }
  }
  return rows;
}

export function templateCsv(kind: ImportKind, subjects: readonly TemplateSubject[]): string {
  const lines = [csvLine([...IMPORT_HEADERS[kind]]), ...templateRows(kind, subjects).map((row) => csvLine(row))];
  return `${lines.join("\r\n")}\r\n`;
}

/** Satu berkas Excel dengan tiga lembar, plus satu lembar petunjuk singkat. */
export async function templateWorkbook(
  subjectsByKind: { UNIT: readonly TemplateSubject[]; JABATAN: readonly TemplateSubject[] },
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "HCIS YSQ";
  workbook.created = new Date();

  const guide = workbook.addWorksheet("Petunjuk");
  guide.columns = [{ width: 110 }];
  for (const line of [
    "Templat Informasi Organisasi — HCIS Yayasan Sabilul Qur'an",
    "",
    "1. Isi kolom \"isi\" saja. Kolom kunci, unit, dan jabatan sudah terisi dari bagan organisasi;",
    "   jangan diubah, karena itulah yang dipakai mencocokkan baris.",
    "2. Satu baris adalah satu butir. Untuk menambah butir misi atau tanggung jawab, salin barisnya",
    "   dan isi kalimat berikutnya; baris kosong diabaikan.",
    "3. Unit atau jabatan yang tidak ada di bagan akan ditolak, bukan dibuatkan.",
    "4. Hasil impor masuk sebagai draf. Kalimat yang dibaca pegawai baru berubah setelah ditekan",
    "   Terbitkan di layar Informasi organisasi.",
    "5. Kolom bagian hanya boleh diisi pilihan yang sudah ada pada templat.",
  ]) guide.addRow([line]);

  for (const kind of ["YAYASAN", "UNIT", "JABATAN"] as const) {
    const sheet = workbook.addWorksheet(SHEET_NAMES[kind]);
    const header = [...IMPORT_HEADERS[kind]];
    sheet.addRow(header);
    sheet.getRow(1).font = { bold: true };
    const subjects = kind === "YAYASAN" ? [] : subjectsByKind[kind];
    for (const row of templateRows(kind, subjects)) sheet.addRow(row);
    sheet.columns = header.map((name) => ({ width: name === "isi" ? 60 : 26 }));
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

// ---------------------------------------------------------------------------------------------
// Pembacaan berkas
// ---------------------------------------------------------------------------------------------

export interface SourceRow {
  line: number;
  cells: Record<string, string>;
}

export interface SourceSheet {
  kind: ImportKind;
  rows: SourceRow[];
}

function mapRows(kind: ImportKind, header: string[], records: Array<{ line: number; cells: string[] }>): SourceRow[] {
  const required = IMPORT_HEADERS[kind];
  const missing = required.filter((name) => !header.includes(name));
  if (missing.length > 0) {
    throw new InformationError(
      400, "IMPORT_MISSING_COLUMNS", `Kolom wajib tidak ada pada lembar ${SHEET_NAMES[kind]}: ${missing.join(", ")}.`,
    );
  }
  return records.map((record) => {
    const cells: Record<string, string> = {};
    for (const [index, name] of header.entries()) {
      if (name === "") continue;
      cells[name] = unguard((record.cells[index] ?? "").trim()).slice(0, CELL_READ_LIMIT);
    }
    return { line: record.line, cells };
  });
}

export function readCsvSheet(kind: ImportKind, csv: string): SourceSheet {
  // `parseCsv` dipakai bersama impor ORG-011 dan melempar galat jenisnya sendiri. Tanpa
  // penerjemahan ini, berkas CSV cacat -- yang justru lumrah pada unggahan -- menjadi 500.
  let records: Array<{ line: number; cells: string[] }>;
  try {
    records = parseCsv(csv);
  } catch (error) {
    throw new InformationError(400, "IMPORT_CSV_MALFORMED",
      `Berkas CSV tidak terbaca: ${error instanceof Error ? error.message : "bentuknya tidak sesuai"}.`);
  }
  if (records.length === 0) {
    throw new InformationError(400, "IMPORT_EMPTY", "Berkas kosong. Baris pertama harus judul kolom.");
  }
  const [headerRecord, ...dataRecords] = records;
  const header = headerRecord!.cells.map((name) => name.trim().toLowerCase());
  return { kind, rows: mapRows(kind, header, dataRecords) };
}

export async function readWorkbookSheets(buffer: Buffer): Promise<SourceSheet[]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new InformationError(400, "IMPORT_UNREADABLE", "Berkas Excel tidak terbaca. Simpan ulang sebagai .xlsx.");
  }
  const sheets: SourceSheet[] = [];
  for (const kind of ["YAYASAN", "UNIT", "JABATAN"] as const) {
    const sheet = workbook.getWorksheet(SHEET_NAMES[kind]);
    if (!sheet) continue;
    const records: Array<{ line: number; cells: string[] }> = [];
    let header: string[] = [];
    let overflow = false;
    sheet.eachRow((row, rowNumber) => {
      // Berkas zip 2 MiB dapat memuat jutaan baris sesudah dibuka. `exceljs` sudah mengurai
      // seluruh buku kerja sebelum baris pertama sampai ke sini -- sama seperti impor ORG-011 --
      // jadi batas ini membatasi jumlah baris yang diproses, bukan puncak pemakaian memorinya.
      if (records.length > INFORMATION_IMPORT_ROW_LIMIT) { overflow = true; return; }
      // `text` memberi hasil rumus sebagai teks; nilai rumusnya sendiri tidak pernah dijalankan.
      const cells: string[] = [];
      const count = Math.min(Math.max(row.cellCount, IMPORT_HEADERS[kind].length), 64);
      for (let index = 1; index <= count; index += 1) {
        cells.push(String(row.getCell(index).text ?? "").slice(0, CELL_READ_LIMIT));
      }
      if (rowNumber === 1) { header = cells.map((name) => name.trim().toLowerCase()); return; }
      records.push({ line: rowNumber, cells });
    });
    if (overflow) {
      throw new InformationError(
        413, "IMPORT_TOO_MANY_ROWS",
        `Lembar ${SHEET_NAMES[kind]} berisi lebih dari ${INFORMATION_IMPORT_ROW_LIMIT} baris. Bagi menjadi beberapa berkas.`,
      );
    }
    if (header.length === 0) continue;
    sheets.push({ kind, rows: mapRows(kind, header, records) });
  }
  if (sheets.length === 0) {
    throw new InformationError(
      400, "IMPORT_NO_SHEET",
      "Tidak ada lembar Yayasan, Unit, atau Jabatan pada berkas ini. Pakai templat yang diunduh dari layar ini.",
    );
  }
  return sheets;
}

// ---------------------------------------------------------------------------------------------
// Impor
// ---------------------------------------------------------------------------------------------

export type RowOutcome = "ok" | "skipped" | "error";

export interface ImportRowReport {
  sheet: ImportKind;
  line: number;
  subject: string | null;
  outcome: RowOutcome;
  errorCode?: string;
  message?: string;
}

export type SubjectAction = "CREATE_DRAFT" | "REPLACE_DRAFT" | "DRAFT_OVER_PUBLISHED";

export interface ImportSubjectReport {
  sheet: ImportKind;
  scope: InformationScope;
  subjectKey: string | null;
  subject: string;
  action: SubjectAction;
  /** Kalimat apa adanya untuk pengisi; "Terbit" artinya yang dibaca pegawai belum berubah. */
  note: string;
}

export interface InformationImportReport {
  importId: string;
  dryRun: boolean;
  /** Benar hanya bila baris-barisnya benar-benar ditulis. Satu kesalahan membatalkan seluruhnya. */
  applied: boolean;
  summary: { rows: number; filled: number; skipped: number; error: number; subjects: number; overPublished: number };
  rows: ImportRowReport[];
  subjects: ImportSubjectReport[];
}

interface Draft {
  scope: InformationScope;
  subjectKey: string | null;
  subject: string;
  sheet: ImportKind;
  content: Record<string, unknown>;
}

export interface ImportContext {
  /** Unit dan jabatan pada bagan yang terbit; impor tidak pernah keluar dari daftar ini. */
  units: readonly TemplateSubject[];
  positions: readonly TemplateSubject[];
}

function indexSubjects(subjects: readonly TemplateSubject[]) {
  const byKey = new Map<string, TemplateSubject>();
  const byName = new Map<string, TemplateSubject[]>();
  for (const subject of subjects) {
    byKey.set(subject.key, subject);
    const name = subject.name.trim().toLowerCase();
    byName.set(name, [...(byName.get(name) ?? []), subject]);
  }
  return { byKey, byName };
}

function fail(row: SourceRow, sheet: ImportKind, subject: string | null, code: string, message: string): ImportRowReport {
  return { sheet, line: row.line, subject, outcome: "error", errorCode: code, message };
}

/**
 * Baca seluruh baris menjadi naskah per subjek. Tidak menyentuh database, sehingga pratinjau dan
 * impor sungguhan menilai berkas yang sama dengan aturan yang sama.
 */
/** Batas panjang satu sel menurut bagiannya; cerminan `TEXT_LIMITS` di sisi penyimpanan. */
function sectionLimit(section: string): number {
  if (section === "VISI" || section === "TUJUAN") return TEXT_LIMITS.statement;
  if (section === "NILAI") return TEXT_LIMITS.valueTitle;
  return TEXT_LIMITS.bullet;
}

export function collectDrafts(
  sheets: readonly SourceSheet[], context: ImportContext,
): { drafts: Draft[]; rows: ImportRowReport[] } {
  const rows: ImportRowReport[] = [];
  const drafts = new Map<string, Draft>();
  const units = indexSubjects(context.units);
  const positions = indexSubjects(context.positions);
  const total = sheets.reduce((sum, sheet) => sum + sheet.rows.length, 0);
  if (total > INFORMATION_IMPORT_ROW_LIMIT) {
    throw new InformationError(
      413, "IMPORT_TOO_MANY_ROWS",
      `Berkas berisi ${total} baris, lebih dari batas ${INFORMATION_IMPORT_ROW_LIMIT}. Bagi menjadi beberapa berkas.`,
    );
  }

  for (const sheet of sheets) {
    const scope = IMPORT_KIND_SCOPE[sheet.kind];
    for (const row of sheet.rows) {
      const section = (row.cells.bagian ?? "").trim().toUpperCase().replaceAll(" ", "_");
      const value = (row.cells.isi ?? "").trim();
      const label = sheet.kind === "YAYASAN"
        ? "Yayasan"
        : (row.cells[sheet.kind === "UNIT" ? "unit" : "jabatan"] ?? "").trim();

      if (section === "" && value === "" && label === "") continue;
      if (section === "") { rows.push(fail(row, sheet.kind, label || null, "ROW_NO_SECTION", 'Kolom "bagian" kosong.')); continue; }
      if (!SECTIONS[sheet.kind].includes(section)) {
        rows.push(fail(row, sheet.kind, label || null, "ROW_BAD_SECTION",
          `Bagian "${row.cells.bagian}" tidak dikenal. Pilihannya: ${SECTIONS[sheet.kind].join(", ")}.`));
        continue;
      }

      let subjectKey: string | null = null;
      let subjectName = "Yayasan";
      if (sheet.kind !== "YAYASAN") {
        const index = sheet.kind === "UNIT" ? units : positions;
        const rawKey = (row.cells.kunci ?? "").trim();
        let found = rawKey === "" ? undefined : index.byKey.get(rawKey);
        if (!found && rawKey !== "" && !index.byKey.has(rawKey)) {
          rows.push(fail(row, sheet.kind, label || null, "SUBJECT_KEY_UNKNOWN",
            sheet.kind === "UNIT"
              ? "Kunci unit ini tidak ada pada bagan yang terbit. Unduh templat baru."
              : "Kunci jabatan ini tidak ada pada bagan yang terbit. Unduh templat baru."));
          continue;
        }
        if (!found) {
          const matches = index.byName.get(label.toLowerCase()) ?? [];
          if (matches.length === 0) {
            rows.push(fail(row, sheet.kind, label || null, "SUBJECT_UNKNOWN",
              sheet.kind === "UNIT"
                ? `Unit "${label}" tidak ada pada bagan organisasi, jadi barisnya tidak dipakai.`
                : `Jabatan "${label}" tidak ada pada bagan organisasi, jadi barisnya tidak dipakai.`));
            continue;
          }
          if (matches.length > 1) {
            rows.push(fail(row, sheet.kind, label, "SUBJECT_AMBIGUOUS",
              `Ada ${matches.length} ${sheet.kind === "UNIT" ? "unit" : "jabatan"} bernama "${label}". `
              + "Pakai templat yang diunduh dari layar ini agar kolom kunci ikut terisi."));
            continue;
          }
          found = matches[0]!;
        }
        subjectKey = found.key;
        subjectName = found.context ? `${found.name} · ${found.context}` : found.name;
      }

      if (value === "" && (row.cells.penjelasan ?? "").trim() === "") {
        rows.push({ sheet: sheet.kind, line: row.line, subject: subjectName, outcome: "skipped", message: "Baris kosong." });
        continue;
      }
      // Batas yang dipakai di sini harus sama dengan batas bidangnya di `normalizeContent`.
      // Kalau tidak, pratinjau menyebut baris "ok" lalu penyimpanannya gagal tanpa nomor baris.
      const limit = sectionLimit(section);
      if (value.length > limit) {
        rows.push(fail(row, sheet.kind, subjectName, "ROW_TOO_LONG",
          `Isi melebihi ${limit} karakter.`));
        continue;
      }
      if (section === "NILAI") {
        const description = (row.cells.penjelasan ?? "").trim();
        if (description.length > TEXT_LIMITS.valueBody) {
          rows.push(fail(row, sheet.kind, subjectName, "ROW_TOO_LONG",
            `Penjelasan nilai melebihi ${TEXT_LIMITS.valueBody} karakter.`));
          continue;
        }
      }

      const mapKey = `${sheet.kind}:${subjectKey ?? "-"}`;
      const draft = drafts.get(mapKey) ?? { scope, subjectKey, subject: subjectName, sheet: sheet.kind, content: {} };
      drafts.set(mapKey, draft);
      const push = (field: string, item: string) => {
        const list = (draft.content[field] as string[] | undefined) ?? [];
        list.push(item);
        draft.content[field] = list;
      };
      if (section === "VISI") draft.content.vision = value;
      else if (section === "TUJUAN") draft.content.purpose = value;
      else if (section === "MISI") push("mission", value);
      else if (section === "TANGGUNG_JAWAB") push("responsibilities", value);
      else if (section === "WEWENANG") push("authorities", value);
      else if (section === "TARGET") push("targets", value);
      else if (section === "NILAI") {
        const list = (draft.content.values as Array<{ title: string; description: string }> | undefined) ?? [];
        list.push({ title: value, description: (row.cells.penjelasan ?? "").trim() });
        draft.content.values = list;
      }
      rows.push({ sheet: sheet.kind, line: row.line, subject: subjectName, outcome: "ok" });
    }
  }

  // Batas panjang daftar diperiksa di sini juga, supaya pratinjau menyebut subjeknya, bukan
  // sekadar menolak berkasnya di tengah penulisan.
  for (const draft of drafts.values()) {
    for (const [field, max, label] of [
      ["mission", LIST_LIMITS.mission, "misi"],
      ["values", LIST_LIMITS.values, "nilai"],
      ["responsibilities", LIST_LIMITS.responsibilities, "tanggung jawab"],
      ["authorities", LIST_LIMITS.authorities, "wewenang"],
      ["targets", LIST_LIMITS.targets, "target"],
    ] as const) {
      const list = draft.content[field] as unknown[] | undefined;
      if (list && list.length > max) {
        rows.push({
          sheet: draft.sheet, line: 0, subject: draft.subject, outcome: "error",
          errorCode: "LIST_TOO_LONG", message: `${draft.subject}: butir ${label} lebih dari ${max}.`,
        });
      }
    }
  }

  return { drafts: [...drafts.values()], rows };
}

/** Bagian mana saja yang diisi berkas ini, dengan nama yang dipakai di layar. */
function filledSections(content: Record<string, unknown>): string {
  const names: Record<string, string> = {
    vision: "visi", mission: "misi", values: "nilai", purpose: "tujuan jabatan",
    responsibilities: "tanggung jawab", authorities: "wewenang", targets: "ukuran khusus",
  };
  const filled = Object.keys(names).filter((field) => {
    const value = content[field];
    return Array.isArray(value) ? value.length > 0 : typeof value === "string" && value !== "";
  }).map((field) => names[field]!);
  return filled.join(", ");
}

/**
 * Draf disusun ulang dari berkas, bukan ditambalkan ke draf lama. Berkas yang hanya memuat
 * sebagian bagian karena itu menghasilkan draf yang bagian lainnya kosong — dan sesudah
 * Terbitkan, bagian itu hilang dari layar pegawai. Catatannya harus mengatakan itu sekarang,
 * bukan sesudah tombol ditekan.
 */
function actionFor(
  existing: InformationRecord | undefined, content: Record<string, unknown>,
): { action: SubjectAction; note: string } {
  const sections = filledSections(content);
  const only = `Draf akan berisi bagian yang ada di berkas saja: ${sections}.`;
  if (!existing) return { action: "CREATE_DRAFT", note: `Baru — masuk sebagai draf. ${only}` };
  if (existing.status === "PUBLISHED") {
    return {
      action: "DRAFT_OVER_PUBLISHED",
      note: "Sudah terbit. Impor hanya mengubah draf; yang dibaca pegawai tetap kalimat lama "
        + `sampai Anda menekan Terbitkan. ${only} Bagian lain yang kini terbit akan hilang `
        + "begitu draf ini diterbitkan.",
    };
  }
  return { action: "REPLACE_DRAFT", note: `Draf yang ada diganti isi berkas ini. ${only}` };
}

export interface ImportInput {
  sheets: readonly SourceSheet[];
  context: ImportContext;
  dryRun: boolean;
}

export async function importInformation(
  pool: Pool, input: ImportInput, actorAccountId: string,
): Promise<InformationImportReport> {
  const { drafts, rows } = collectDrafts(input.sheets, input.context);
  const existingByScope = new Map<InformationScope, Map<string | null, InformationRecord>>();
  for (const scope of new Set(drafts.map((draft) => draft.scope))) {
    existingByScope.set(scope, await readAllByScope(pool, scope));
  }

  const subjects: ImportSubjectReport[] = drafts.map((draft) => {
    const existing = existingByScope.get(draft.scope)?.get(draft.subjectKey);
    const { action, note } = actionFor(existing, draft.content);
    return {
      sheet: draft.sheet, scope: draft.scope, subjectKey: draft.subjectKey,
      subject: draft.subject, action, note,
    };
  });

  const errors = rows.filter((row) => row.outcome === "error").length;
  const summary = {
    rows: rows.length,
    filled: rows.filter((row) => row.outcome === "ok").length,
    skipped: rows.filter((row) => row.outcome === "skipped").length,
    error: errors,
    subjects: subjects.length,
    overPublished: subjects.filter((subject) => subject.action === "DRAFT_OVER_PUBLISHED").length,
  };
  const report: InformationImportReport = {
    importId: randomUUID(), dryRun: input.dryRun, applied: false, summary, rows, subjects,
  };
  if (input.dryRun || errors > 0 || drafts.length === 0) return report;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const draft of drafts) {
      const existing = existingByScope.get(draft.scope)?.get(draft.subjectKey);
      await writeInformationIn(client, {
        scope: draft.scope,
        subjectKey: draft.subjectKey,
        content: draft.content as unknown as FoundationContent | UnitContent | PositionContent,
        expectedVersion: existing ? existing.version : null,
        changeNote: `Impor berkas ${report.importId.slice(0, 8)}`,
        publish: false,
        origin: "IMPORT",
        actorAccountId,
      });
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  return { ...report, applied: true };
}
