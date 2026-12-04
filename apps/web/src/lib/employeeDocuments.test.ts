import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DOCUMENT_TYPE_CODES,
  emptyDraft,
  expiryText,
  getMyDocuments,
  proposeMyDocument,
  typeFromSlug,
  typeSlug,
  typeSummaryText,
  updateEmployeeDocument,
  uploadActionFor,
} from "@/lib/employeeDocuments";

function captureFetch() {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ id: "x" }), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("EMP-011 D-17/D-18 per-type archive", () => {
  it("every type round-trips through its deep-route slug, and an unknown slug is refused", () => {
    for (const code of DOCUMENT_TYPE_CODES) expect(typeFromSlug(typeSlug(code))).toBe(code);
    expect(typeSlug("BPJS_KESEHATAN")).toBe("bpjs-kesehatan");
    expect(typeFromSlug("gaji")).toBeNull();
    expect(typeFromSlug("")).toBeNull();
  });

  it("a single type offers Ganti once verified; a repeatable type offers Tambah … lainnya", () => {
    expect(uploadActionFor({ label: "KTP", repeatable: false }, 0)).toBe("Unggah KTP");
    expect(uploadActionFor({ label: "KTP", repeatable: false }, 1)).toBe("Ganti KTP");
    expect(uploadActionFor({ label: "Sertifikat", repeatable: true }, 0)).toBe("Unggah Sertifikat");
    expect(uploadActionFor({ label: "Sertifikat", repeatable: true }, 2)).toBe("Tambah sertifikat lainnya");
  });

  it("summarises a type's state for the overview row", () => {
    const format = (value: string) => value;
    expect(typeSummaryText(undefined, format)).toBe("Belum ada dokumen");
    expect(typeSummaryText({ documentType: "SERTIFIKAT", verified: 2, pending: 1, rejected: 0, nextExpiresOn: "2027-01-31", nextExpired: false }, format))
      .toBe("2 terverifikasi · 1 menunggu verifikasi · berlaku s.d. 2027-01-31");
  });

  it("asks the API for one type only when a type is chosen", async () => {
    const calls = captureFetch();
    await getMyDocuments(2, "SERTIFIKAT");
    await getMyDocuments();
    expect(calls[0]!.url).toBe("/api/me/employee-documents?page=2&documentType=SERTIFIKAT");
    expect(calls[1]!.url).toBe("/api/me/employee-documents?page=1");
  });
});

describe("EMP-011 client", () => {
  it("D-05: an edit keeps the stored number unless a new one is typed or clearing is chosen", async () => {
    const calls = captureFetch();
    const draft = { ...emptyDraft("NPWP"), title: " NPWP pribadi " };
    await updateEmployeeDocument("doc-1", draft);
    await updateEmployeeDocument("doc-1", { ...draft, documentNumber: "12.345" });
    await updateEmployeeDocument("doc-1", draft, true);
    const bodies = calls.map((call) => JSON.parse(String(call.init.body)) as Record<string, unknown>);
    expect(bodies[0]).not.toHaveProperty("documentNumber");
    expect(bodies[0]!.title).toBe("NPWP pribadi");
    expect(bodies[1]!.documentNumber).toBe("12.345");
    expect(bodies[2]!.documentNumber).toBeNull();
    expect(calls[0]!.init.method).toBe("PATCH");
  });

  it("a proposal never carries HC notes and sends blanks as null", async () => {
    const calls = captureFetch();
    await proposeMyDocument({ ...emptyDraft("KTP"), notes: "tidak boleh terkirim" }, { contentType: "application/pdf", contentBase64: "JVBERi0=" });
    const body = JSON.parse(String(calls[0]!.init.body)) as Record<string, unknown>;
    expect(calls[0]!.url).toBe("/api/me/employee-documents");
    expect(body).not.toHaveProperty("notes");
    expect(body).toMatchObject({ documentType: "KTP", title: null, expiresOn: null, file: { contentType: "application/pdf" } });
  });

  it("D-15: words the expiry plainly", () => {
    const format = (value: string) => value;
    expect(expiryText({ expiresOn: null, daysLeft: null, expired: false }, format)).toBeNull();
    expect(expiryText({ expiresOn: "2027-01-10", daysLeft: 60, expired: false }, format)).toBe("Berlaku s.d. 2027-01-10 (60 hari lagi)");
    expect(expiryText({ expiresOn: "2026-11-01", daysLeft: -10, expired: true }, format)).toBe("Berakhir 2026-11-01 (lewat 10 hari)");
  });
});
