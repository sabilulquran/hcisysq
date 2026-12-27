// ORG-017 Paket 3: bentuk isi "Informasi organisasi" dan aturan tampilnya.
// Spesifikasi: docs/domain/organization-information.md.
//
// Berkas ini murni: tidak menyentuh database, HTTP, atau berkas. Ia menjawab tiga hal — apa
// bentuk isi tiap jenis subjek, kapan sebuah isi layak diterbitkan, dan apa yang dilihat pegawai.

export const INFORMATION_SCOPES = ["FOUNDATION", "UNIT", "POSITION"] as const;
export type InformationScope = (typeof INFORMATION_SCOPES)[number];

export const INFORMATION_STATUSES = ["DRAFT", "PUBLISHED", "ARCHIVED"] as const;
export type InformationStatus = (typeof INFORMATION_STATUSES)[number];

/** Batas panjang. Dipakai layar, impor, dan API agar ketiganya menolak hal yang sama. */
export const TEXT_LIMITS = {
  /** Visi yayasan atau unit, dan tujuan jabatan. */
  statement: 2000,
  /** Satu butir misi, tanggung jawab, wewenang, atau target. */
  bullet: 500,
  /** Judul satu nilai. */
  valueTitle: 120,
  /** Penjelasan satu nilai. */
  valueBody: 500,
  /** Catatan perubahan. */
  changeNote: 300,
} as const;

/** Banyaknya butir dalam satu daftar. Cukup untuk uraian jabatan yang panjang sekalipun. */
export const LIST_LIMITS = { mission: 20, values: 20, responsibilities: 30, authorities: 20, targets: 20 } as const;

export interface FoundationValue {
  title: string;
  description: string;
}

export interface FoundationContent {
  vision: string;
  mission: string[];
  values: FoundationValue[];
}

export interface UnitContent {
  vision: string;
  mission: string[];
}

export interface PositionContent {
  purpose: string;
  responsibilities: string[];
  authorities: string[];
  /** Ukuran khusus jabatan. PERF-001 tidak berubah: ini catatan, bukan bobot penilaian. */
  targets: string[];
}

export type InformationContent = FoundationContent | UnitContent | PositionContent;

export class InformationError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
    this.name = "InformationError";
  }
}

function cleanText(value: unknown, limit: number, field: string): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") {
    throw new InformationError(400, "INFORMATION_FIELD_TYPE", `Isian "${field}" harus berupa teks.`);
  }
  // Hilangkan CR agar panjang yang dihitung sama dengan yang dilihat orang, dan rapikan ujungnya.
  const text = value.replaceAll("\r\n", "\n").replaceAll("\r", "\n").trim();
  if (text.length > limit) {
    throw new InformationError(400, "INFORMATION_FIELD_TOO_LONG", `Isian "${field}" melebihi ${limit} karakter.`);
  }
  return text;
}

function cleanList(value: unknown, max: number, field: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new InformationError(400, "INFORMATION_FIELD_TYPE", `Isian "${field}" harus berupa daftar.`);
  }
  // Butir kosong dibuang dulu, baru dihitung: layar selalu menyisakan satu baris kosong di bawah.
  const items = value.map((item, index) => cleanText(item, TEXT_LIMITS.bullet, `${field}[${index + 1}]`))
    .filter((item) => item !== "");
  if (items.length > max) {
    throw new InformationError(400, "INFORMATION_LIST_TOO_LONG", `Isian "${field}" lebih dari ${max} butir.`);
  }
  return items;
}

function cleanValues(value: unknown): FoundationValue[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new InformationError(400, "INFORMATION_FIELD_TYPE", 'Isian "nilai" harus berupa daftar.');
  }
  const values: FoundationValue[] = [];
  for (const [index, raw] of value.entries()) {
    const row = (raw ?? {}) as Record<string, unknown>;
    const title = cleanText(row.title, TEXT_LIMITS.valueTitle, `nilai[${index + 1}].title`);
    const description = cleanText(row.description, TEXT_LIMITS.valueBody, `nilai[${index + 1}].description`);
    // Penjelasan tanpa judul tidak punya tempat di layar pegawai, jadi barisnya dianggap kosong.
    if (title === "") continue;
    values.push({ title, description });
  }
  if (values.length > LIST_LIMITS.values) {
    throw new InformationError(400, "INFORMATION_LIST_TOO_LONG", `Isian "nilai" lebih dari ${LIST_LIMITS.values} butir.`);
  }
  return values;
}

/** Terima apa pun yang datang dari layar atau impor dan kembalikan bentuk yang disimpan. */
/**
 * Batas ukuran satu naskah utuh. CHECK di migrasi 0206 berdiri di 120.000; API menolak lebih
 * dulu di sini supaya pengisi mendapat 400 beserta sebabnya, bukan 500 dari pelanggaran CHECK.
 */
export const CONTENT_SIZE_LIMIT = 60_000;

export function normalizeContent(scope: InformationScope, raw: unknown): InformationContent {
  const input = (raw ?? {}) as Record<string, unknown>;
  return guardSize(buildContent(scope, input));
}

function buildContent(scope: InformationScope, input: Record<string, unknown>): InformationContent {
  if (scope === "FOUNDATION") {
    return {
      vision: cleanText(input.vision, TEXT_LIMITS.statement, "visi"),
      mission: cleanList(input.mission, LIST_LIMITS.mission, "misi"),
      values: cleanValues(input.values),
    };
  }
  if (scope === "UNIT") {
    return {
      vision: cleanText(input.vision, TEXT_LIMITS.statement, "visi"),
      mission: cleanList(input.mission, LIST_LIMITS.mission, "misi"),
    };
  }
  return {
    purpose: cleanText(input.purpose, TEXT_LIMITS.statement, "tujuan jabatan"),
    responsibilities: cleanList(input.responsibilities, LIST_LIMITS.responsibilities, "tanggung jawab"),
    authorities: cleanList(input.authorities, LIST_LIMITS.authorities, "wewenang"),
    targets: cleanList(input.targets, LIST_LIMITS.targets, "target"),
  };
}

/**
 * Tiap bidang boleh lolos batasnya sendiri dan jumlahnya tetap melanggar CHECK ukuran di migrasi
 * 0206. Ditolak di sini supaya jawabannya 400 beserta sebabnya, bukan 500 dari database.
 */
function guardSize(content: InformationContent): InformationContent {
  const size = JSON.stringify(content).length;
  if (size > CONTENT_SIZE_LIMIT) {
    throw new InformationError(400, "INFORMATION_TOO_LARGE",
      `Isian ini berukuran ${size} karakter, melebihi batas ${CONTENT_SIZE_LIMIT}. Persingkat isinya.`);
  }
  return content;
}

/** Isi yang seluruhnya kosong. Boleh disimpan sebagai draf, tidak boleh diterbitkan. */
export function isContentEmpty(scope: InformationScope, content: InformationContent): boolean {
  if (scope === "FOUNDATION") {
    const value = content as FoundationContent;
    return value.vision === "" && value.mission.length === 0 && value.values.length === 0;
  }
  if (scope === "UNIT") {
    const value = content as UnitContent;
    return value.vision === "" && value.mission.length === 0;
  }
  const value = content as PositionContent;
  return value.purpose === "" && value.responsibilities.length === 0
    && value.authorities.length === 0 && value.targets.length === 0;
}

/**
 * Apa yang dibaca "Jabatan Saya". Hanya isi berstatus PUBLISHED yang sampai ke sini, dan bagian
 * yang kosong dihapus seluruhnya: Paket 1 memutuskan bagian tanpa isi tidak ditampilkan sama
 * sekali — tanpa contoh, tanpa kalimat "belum diisi".
 */
export function toPublishedView<T extends InformationContent>(
  scope: InformationScope, status: InformationStatus, content: T | null,
): T | null {
  if (status !== "PUBLISHED" || content === null) return null;
  return isContentEmpty(scope, content) ? null : content;
}
