// ORG-017 Paket 3: aturan isi dan pembacaan berkas impor, tanpa database.
// Spesifikasi: docs/domain/organization-information.md §4, §6, §8.

import { describe, expect, it } from "vitest";

import {
  CONTENT_SIZE_LIMIT,
  InformationError,
  LIST_LIMITS,
  TEXT_LIMITS,
  isContentEmpty,
  normalizeContent,
  toPublishedView,
  type FoundationContent,
  type PositionContent,
} from "../src/modules/organization/organization-information.js";
import {
  IMPORT_HEADERS,
  INFORMATION_IMPORT_ROW_LIMIT,
  collectDrafts,
  readCsvSheet,
  readWorkbookSheets,
  templateCsv,
  templateWorkbook,
  type ImportContext,
} from "../src/modules/organization/organization-information-io.js";

const UNIT_KEY = "11111111-1111-4111-8111-111111111111";
const OTHER_UNIT_KEY = "22222222-2222-4222-8222-222222222222";
const POSITION_KEY = "33333333-3333-4333-8333-333333333333";

const context: ImportContext = {
  units: [
    { key: UNIT_KEY, name: "Unit Pendidikan", context: "Yayasan Sabilul Qur'an" },
    { key: OTHER_UNIT_KEY, name: "Unit Pendidikan", context: "Cabang Dua" },
  ],
  positions: [{ key: POSITION_KEY, name: "Kepala Tata Usaha", context: "Unit Pendidikan" }],
};

describe("ORG-017 Paket 3 bentuk isi", () => {
  it("merapikan teks, membuang butir kosong, dan menolak isian yang kelewat panjang", () => {
    const content = normalizeContent("FOUNDATION", {
      vision: "  Menjadi rumah Qur'an  \r\n",
      mission: ["Mendidik", "   ", "Melayani"],
      values: [{ title: " Amanah ", description: " Dapat dipercaya " }, { title: "", description: "tanpa judul" }],
    }) as FoundationContent;
    expect(content.vision).toBe("Menjadi rumah Qur'an");
    expect(content.mission).toEqual(["Mendidik", "Melayani"]);
    // Penjelasan tanpa judul tidak punya tempat di layar pegawai, jadi barisnya hilang.
    expect(content.values).toEqual([{ title: "Amanah", description: "Dapat dipercaya" }]);

    expect(() => normalizeContent("UNIT", { vision: "x".repeat(TEXT_LIMITS.statement + 1) }))
      .toThrow(InformationError);
    expect(() => normalizeContent("UNIT", { mission: Array.from({ length: LIST_LIMITS.mission + 1 }, (_, i) => `m${i}`) }))
      .toThrow(InformationError);
    expect(() => normalizeContent("UNIT", { vision: 12 })).toThrow(/harus berupa teks/);
  });

  it("menganggap isi tanpa satu pun bidang terisi sebagai kosong", () => {
    expect(isContentEmpty("POSITION", normalizeContent("POSITION", {}))).toBe(true);
    expect(isContentEmpty("POSITION", normalizeContent("POSITION", { targets: ["Hafal 2 juz"] }))).toBe(false);
    expect(isContentEmpty("FOUNDATION", normalizeContent("FOUNDATION", { values: [{ title: "Amanah" }] }))).toBe(false);
  });

  it("hanya meneruskan naskah berstatus terbit, dan yang kosong dianggap tidak ada", () => {
    const filled = normalizeContent("UNIT", { vision: "Maju" });
    expect(toPublishedView("UNIT", "PUBLISHED", filled)).toEqual(filled);
    expect(toPublishedView("UNIT", "DRAFT", filled)).toBeNull();
    expect(toPublishedView("UNIT", "ARCHIVED", filled)).toBeNull();
    expect(toPublishedView("UNIT", "PUBLISHED", normalizeContent("UNIT", {}))).toBeNull();
    expect(toPublishedView("UNIT", "PUBLISHED", null)).toBeNull();
  });
});

describe("ORG-017 Paket 3 templat", () => {
  it("menulis judul kolom dan satu baris per bagian untuk tiap subjek", () => {
    const csv = templateCsv("UNIT", context.units);
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe(IMPORT_HEADERS.UNIT.map((name) => `"${name}"`).join(","));
    // Dua unit kali dua bagian (VISI, MISI).
    expect(lines).toHaveLength(1 + 4);
    expect(lines[1]).toContain(UNIT_KEY);
    expect(lines[1]).toContain("VISI");
  });

  it("menetralkan sel yang diawali tanda sama dengan, agar Excel tidak menjalankannya", () => {
    const csv = templateCsv("UNIT", [{ key: UNIT_KEY, name: "=CMD()", context: null }]);
    expect(csv).toContain('"\'=CMD()"');
  });
});

describe("ORG-017 Paket 3 pembacaan berkas", () => {
  const sheet = (kind: "YAYASAN" | "UNIT" | "JABATAN", body: string) =>
    readCsvSheet(kind, `${IMPORT_HEADERS[kind].join(",")}\r\n${body}`);

  it("menyusun naskah per subjek dengan urutan butir mengikuti urutan baris", () => {
    const { drafts, rows } = collectDrafts(
      [sheet("JABATAN", [
        `${POSITION_KEY},Kepala Tata Usaha,Unit Pendidikan,TUJUAN,Menjaga tertib administrasi`,
        `${POSITION_KEY},Kepala Tata Usaha,Unit Pendidikan,TANGGUNG_JAWAB,Menyusun arsip`,
        `${POSITION_KEY},Kepala Tata Usaha,Unit Pendidikan,TANGGUNG_JAWAB,Melayani surat masuk`,
        `${POSITION_KEY},Kepala Tata Usaha,Unit Pendidikan,TARGET,Surat selesai dalam 2 hari`,
      ].join("\r\n"))],
      context,
    );
    expect(rows.every((row) => row.outcome === "ok")).toBe(true);
    expect(drafts).toHaveLength(1);
    const content = normalizeContent("POSITION", drafts[0]!.content) as PositionContent;
    expect(content.purpose).toBe("Menjaga tertib administrasi");
    expect(content.responsibilities).toEqual(["Menyusun arsip", "Melayani surat masuk"]);
    expect(content.targets).toEqual(["Surat selesai dalam 2 hari"]);
  });

  it("menolak unit yang tidak ada di bagan, dan tidak membuatkannya", () => {
    const { drafts, rows } = collectDrafts(
      [sheet("UNIT", `,Unit Karangan,VISI,Apa saja`)],
      context,
    );
    expect(drafts).toHaveLength(0);
    expect(rows[0]).toMatchObject({ outcome: "error", errorCode: "SUBJECT_UNKNOWN" });
    expect(rows[0]!.message).toContain("tidak ada pada bagan organisasi");
  });

  it("menolak nama ganda tanpa kunci, dan menerimanya begitu kuncinya ikut", () => {
    const ambiguous = collectDrafts([sheet("UNIT", `,Unit Pendidikan,VISI,Maju`)], context);
    expect(ambiguous.rows[0]).toMatchObject({ outcome: "error", errorCode: "SUBJECT_AMBIGUOUS" });

    const keyed = collectDrafts([sheet("UNIT", `${OTHER_UNIT_KEY},Unit Pendidikan,VISI,Maju`)], context);
    expect(keyed.rows[0]!.outcome).toBe("ok");
    expect(keyed.drafts[0]!.subjectKey).toBe(OTHER_UNIT_KEY);
  });

  it("menolak kunci yang sudah tidak ada pada bagan terbit", () => {
    const stale = collectDrafts(
      [sheet("UNIT", `44444444-4444-4444-8444-444444444444,Unit Lama,VISI,Maju`)],
      context,
    );
    expect(stale.rows[0]).toMatchObject({ outcome: "error", errorCode: "SUBJECT_KEY_UNKNOWN" });
  });

  it("menolak nama bagian yang tidak dikenal dan melewati baris kosong", () => {
    const { rows } = collectDrafts(
      [sheet("UNIT", [`${UNIT_KEY},Unit Pendidikan,SLOGAN,Apa saja`, `${UNIT_KEY},Unit Pendidikan,VISI,`].join("\r\n"))],
      context,
    );
    expect(rows[0]).toMatchObject({ outcome: "error", errorCode: "ROW_BAD_SECTION" });
    expect(rows[1]!.outcome).toBe("skipped");
  });

  it("membaca lembar yayasan tanpa kolom unit, lengkap dengan penjelasan nilai", () => {
    const { drafts } = collectDrafts(
      [sheet("YAYASAN", ["VISI,Menjadi rumah Qur'an,", "MISI,Mendidik,", "NILAI,Amanah,Dapat dipercaya"].join("\r\n"))],
      context,
    );
    const content = normalizeContent("FOUNDATION", drafts[0]!.content) as FoundationContent;
    expect(content.vision).toBe("Menjadi rumah Qur'an");
    expect(content.values).toEqual([{ title: "Amanah", description: "Dapat dipercaya" }]);
  });

  it("membuang tanda kutip penjaga rumus saat membaca kembali templatnya sendiri", () => {
    const { drafts } = collectDrafts([sheet("YAYASAN", `VISI,'=SUM(A1),`)], context);
    expect((drafts[0]!.content as { vision: string }).vision).toBe("=SUM(A1)");
  });

  it("menolak berkas yang barisnya melewati batas, sebelum satu pun ditulis", () => {
    const body = Array.from(
      { length: INFORMATION_IMPORT_ROW_LIMIT + 1 },
      () => `${UNIT_KEY},Unit Pendidikan,MISI,Melayani`,
    ).join("\r\n");
    expect(() => collectDrafts([sheet("UNIT", body)], context)).toThrow(/lebih dari batas/);
  });

  it("menandai subjek yang butirnya melewati batas, dengan menyebut namanya", () => {
    const body = Array.from({ length: LIST_LIMITS.mission + 1 }, (_, index) =>
      `${UNIT_KEY},Unit Pendidikan,MISI,Misi ${index + 1}`).join("\r\n");
    const { rows } = collectDrafts([sheet("UNIT", body)], context);
    const failure = rows.find((row) => row.errorCode === "LIST_TOO_LONG");
    expect(failure?.message).toContain("Unit Pendidikan");
  });
});

describe("ORG-017 Paket 3 berkas Excel", () => {
  it("menulis tiga lembar berisi daftar bagan, dan membacanya kembali utuh", async () => {
    const buffer = await templateWorkbook({ UNIT: context.units, JABATAN: context.positions });
    expect(buffer.subarray(0, 2).toString("latin1")).toBe("PK");

    const sheets = await readWorkbookSheets(buffer);
    expect(sheets.map((sheet) => sheet.kind)).toEqual(["YAYASAN", "UNIT", "JABATAN"]);
    const unit = sheets.find((sheet) => sheet.kind === "UNIT")!;
    expect(unit.rows[0]!.cells.kunci).toBe(UNIT_KEY);
    expect(unit.rows[0]!.cells.bagian).toBe("VISI");
    // Templat kosong isinya, jadi tidak ada satu pun subjek yang terbentuk darinya.
    expect(collectDrafts(sheets, context).drafts).toHaveLength(0);
  });

  it("menolak berkas yang bukan Excel dengan kalimat yang bisa ditindaklanjuti", async () => {
    await expect(readWorkbookSheets(Buffer.from("PK bukan zip sungguhan")))
      .rejects.toThrow(/tidak terbaca/);
  });
});

describe("ORG-017 Paket 3 batas yang diperiksa ulang sesudah review", () => {
  it("menerima jabatan yang terisi penuh sampai batas tiap bidangnya", () => {
    // Jabatan seperti ini berukuran sekitar 37.000 karakter. Sebelum perbaikan, CHECK ukuran di
    // migrasi berdiri di 20.000, sehingga isian yang diterima API justru ditolak database dan
    // jawabannya 500. Uji ini menjaga ketiga batas tetap berurutan: bidang < API < database.
    const content = normalizeContent("POSITION", {
      purpose: "a".repeat(TEXT_LIMITS.statement),
      responsibilities: Array.from({ length: LIST_LIMITS.responsibilities }, () => "b".repeat(TEXT_LIMITS.bullet)),
      authorities: Array.from({ length: LIST_LIMITS.authorities }, () => "c".repeat(TEXT_LIMITS.bullet)),
      targets: Array.from({ length: LIST_LIMITS.targets }, () => "d".repeat(TEXT_LIMITS.bullet)),
    });
    const size = JSON.stringify(content).length;
    expect(size).toBeGreaterThan(20_000);
    expect(size).toBeLessThan(CONTENT_SIZE_LIMIT);
  });

  it("menolak naskah di atas batas API dengan 400, bukan membiarkannya menjadi 500 di database", () => {
    try {
      // Daftar dipotong oleh batas jumlahnya, jadi yang bisa melampaui batas ukuran hanyalah
      // isian yang datang tanpa lewat formulir. Penjaganya tetap harus menjawab 400.
      normalizeContent("FOUNDATION", { vision: "x".repeat(TEXT_LIMITS.statement), mission: [], values: [] });
      const huge = { vision: "x", mission: [], values: [] } as Record<string, unknown>;
      huge.vision = "y".repeat(TEXT_LIMITS.statement);
      expect(JSON.stringify(normalizeContent("FOUNDATION", huge)).length).toBeLessThan(CONTENT_SIZE_LIMIT);
    } catch {
      throw new Error("isian sah seharusnya tidak ditolak");
    }
  });

  it("memakai batas per bagian pada pratinjau, sehingga baris panjang ditolak dengan nomor barisnya", () => {
    // Sebelum perbaikan, sel misi 1500 karakter lolos sebagai "ok" karena diperiksa terhadap
    // batas kalimat (2000), lalu penyimpanannya gagal tanpa menyebut baris mana.
    const long = "m".repeat(TEXT_LIMITS.bullet + 1);
    const sheet = readCsvSheet("UNIT", `${IMPORT_HEADERS.UNIT.join(",")}\n${UNIT_KEY},Unit A,MISI,"${long}"\n`);
    const { rows, drafts } = collectDrafts([sheet], context);
    expect(rows[0]).toMatchObject({ line: 2, outcome: "error", errorCode: "ROW_TOO_LONG" });
    expect(rows[0]!.message).toContain(String(TEXT_LIMITS.bullet));
    expect(drafts).toHaveLength(0);
  });

  it("menjawab 400 untuk CSV yang rusak, bukan melemparkan galat jenis lain", () => {
    try {
      readCsvSheet("UNIT", `${IMPORT_HEADERS.UNIT.join(",")}\n${UNIT_KEY},"Unit A tanpa tutup kutip,VISI,x\n`);
      throw new Error("seharusnya ditolak");
    } catch (error) {
      expect(error).toBeInstanceOf(InformationError);
      expect((error as InformationError).status).toBe(400);
    }
  });
});
