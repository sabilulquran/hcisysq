// ORG-017 Paket 3: aturan tampil layar pengisian, tanpa jaringan dan tanpa router.
// Spesifikasi: docs/domain/organization-information.md §7-§8.

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  EmployeePreview,
  ImportReportView,
  InformationFields,
  StatusBadge,
} from "@/pages/AdminOrganizationInformationPage";
import { canAccessAdminPath } from "@/lib/authorization";
import type { InformationImportReport } from "@/lib/organizationInformation";
import type { AuthSession } from "@/types/hcis";

describe("ORG-017 Paket 3 penanda status", () => {
  it("memakai kata yang dimengerti pengisi, bukan istilah basis data", () => {
    expect(renderToStaticMarkup(<StatusBadge status="EMPTY" />)).toContain("Belum diisi");
    expect(renderToStaticMarkup(<StatusBadge status="DRAFT" />)).toContain("Draf");
    expect(renderToStaticMarkup(<StatusBadge status="PUBLISHED" />)).toContain("Terbit");
    expect(renderToStaticMarkup(<StatusBadge status="ARCHIVED" />)).toContain("Ditarik");
  });
});

describe("ORG-017 Paket 3 formulir", () => {
  const noop = () => {};

  it("jabatan: tujuan, tanggung jawab, wewenang, dan ukuran khusus — dan ukuran itu disebut bukan nilai", () => {
    const html = renderToStaticMarkup(
      <InformationFields
        scope="POSITION"
        content={{ purpose: "", responsibilities: [], authorities: [], targets: [] }}
        onChange={noop}
      />,
    );
    expect(html).toContain("Tujuan jabatan");
    expect(html).toContain("Tanggung jawab utama");
    expect(html).toContain("Wewenang");
    expect(html).toContain("Ukuran khusus jabatan");
    expect(html).toContain("Tidak mengubah perhitungan nilai");
  });

  it("unit hanya punya visi dan misi; nilai yayasan tidak muncul di sana", () => {
    const html = renderToStaticMarkup(
      <InformationFields scope="UNIT" content={{ vision: "", mission: [] }} onChange={noop} />,
    );
    expect(html).toContain("Visi unit");
    expect(html).toContain("Misi unit");
    expect(html).not.toContain("Nilai yayasan");
  });

  it("selalu menyediakan satu baris kosong di bawah butir yang sudah ada", () => {
    const html = renderToStaticMarkup(
      <InformationFields scope="UNIT" content={{ vision: "", mission: ["Mendidik"] }} onChange={noop} />,
    );
    // Dua kotak: butir yang ada, dan satu baris kosong untuk butir berikutnya.
    expect(html.match(/aria-label="Misi unit butir \d+"/g)).toHaveLength(2);
  });
});

describe("ORG-017 Paket 3 lihat sebagai pegawai", () => {
  it("tidak menampilkan bagian yang kosong, dan mengatakannya apa adanya saat semuanya kosong", () => {
    const html = renderToStaticMarkup(
      <EmployeePreview scope="POSITION" content={{ purpose: "", responsibilities: [], authorities: [], targets: [] }} />,
    );
    expect(html).toContain("Bagian yang kosong memang tidak muncul");
    expect(html).not.toContain("Wewenang");
  });

  it("menampilkan hanya bagian yang terisi", () => {
    const html = renderToStaticMarkup(
      <EmployeePreview
        scope="POSITION"
        content={{ purpose: "Mengajar", responsibilities: ["Menyiapkan bahan"], authorities: [], targets: [] }}
      />,
    );
    expect(html).toContain("Mengajar");
    expect(html).toContain("Tanggung jawab utama");
    expect(html).not.toContain("Wewenang");
    expect(html).not.toContain("Ukuran khusus jabatan");
  });
});

describe("ORG-017 Paket 3 laporan impor", () => {
  const base: InformationImportReport = {
    importId: "11111111-1111-4111-8111-111111111111",
    dryRun: true,
    applied: false,
    summary: { rows: 2, filled: 2, skipped: 0, error: 0, subjects: 1, overPublished: 0 },
    rows: [],
    subjects: [{
      sheet: "UNIT", scope: "UNIT", subjectKey: "22222222-2222-4222-8222-222222222222",
      subject: "SDIT Contoh", action: "CREATE_DRAFT", note: "Baru — masuk sebagai draf.",
    }],
  };

  it("pratinjau mengatakan belum ada yang tersimpan", () => {
    const html = renderToStaticMarkup(<ImportReportView report={base} />);
    expect(html).toContain("Pratinjau");
    expect(html).toContain("SDIT Contoh");
  });

  it("memperingatkan subjek yang sudah terbit dengan kalimat yang jelas akibatnya", () => {
    const html = renderToStaticMarkup(
      <ImportReportView report={{ ...base, summary: { ...base.summary, overPublished: 1 } }} />,
    );
    expect(html).toContain("tetap kalimat lama sampai Anda menekan Terbitkan");
  });

  it("baris bermasalah disebut dengan alasannya, dan tidak ada yang disimpan", () => {
    const html = renderToStaticMarkup(
      <ImportReportView
        report={{
          ...base,
          summary: { ...base.summary, error: 1 },
          rows: [{
            sheet: "UNIT", line: 4, subject: null, outcome: "error",
            errorCode: "SUBJECT_UNKNOWN", message: 'Unit "Unit Karangan" tidak ada pada bagan organisasi, jadi barisnya tidak dipakai.',
          }],
        }}
      />,
    );
    expect(html).toContain("Belum ada yang disimpan");
    expect(html).toContain("baris 4");
    expect(html).toContain("tidak ada pada bagan organisasi");
  });
});

describe("ORG-017 Paket 3 pintu masuk layar", () => {
  const session = (permissions: string[]): AuthSession => ({
    principal: { id: "uji", email: "uji@example.invalid", principalType: "EMPLOYEE" },
    expiresAt: "2099-01-01T00:00:00Z",
    authorization: { organizationPermissions: permissions },
  } as AuthSession);

  it("hanya kunci sempitnya yang membuka layar ini", () => {
    expect(canAccessAdminPath(session(["organization_information.manage"]), "/admin/organization-information")).toBe(true);
    // Yang boleh menerbitkan bagan tidak otomatis boleh menulis visi dan uraian jabatan.
    expect(canAccessAdminPath(session(["organization.manage"]), "/admin/organization-information")).toBe(false);
    expect(canAccessAdminPath(session([]), "/admin/organization-information")).toBe(false);
  });

  it("kunci itu sendiri sudah cukup untuk masuk ke cangkang administrasi", () => {
    expect(canAccessAdminPath(session(["organization_information.manage"]), "/admin")).toBe(true);
  });
});
