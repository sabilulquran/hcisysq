// ORG-017 Paket 3: klien layar "Informasi organisasi". Semua aturan ada di API; modul ini hanya
// membentuk permintaan dan menamai nilai. Spesifikasi: docs/domain/organization-information.md.

export type InformationScope = "FOUNDATION" | "UNIT" | "POSITION";
export type InformationStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";
export type SubjectStatus = InformationStatus | "EMPTY";

export interface FoundationValue { title: string; description: string }
export interface FoundationContent { vision: string; mission: string[]; values: FoundationValue[] }
export interface UnitContent { vision: string; mission: string[] }
export interface PositionContent {
  purpose: string;
  responsibilities: string[];
  authorities: string[];
  targets: string[];
}
export type InformationContent = FoundationContent | UnitContent | PositionContent;

export interface InformationRecord {
  id: string;
  scope: InformationScope;
  subjectKey: string | null;
  status: InformationStatus;
  content: InformationContent;
  publishedContent: InformationContent | null;
  hasUnpublishedChanges: boolean;
  version: number;
  publishedAt: string | null;
  updatedAt: string;
}

export interface InformationSubject {
  key: string;
  name: string;
  context: string | null;
  status: SubjectStatus;
  updatedAt: string | null;
}

export interface SubjectPage {
  scope: "UNIT" | "POSITION";
  items: InformationSubject[];
  pagination: { page: number; pageSize: number; total: number; pageCount: number };
  chartPublished: boolean;
}

export interface InformationRevision {
  version: number;
  status: InformationStatus;
  changeNote: string | null;
  origin: "SCREEN" | "IMPORT";
  actorAccountId: string | null;
  createdAt: string;
}

export interface ImportRowReport {
  sheet: "YAYASAN" | "UNIT" | "JABATAN";
  line: number;
  subject: string | null;
  outcome: "ok" | "skipped" | "error";
  errorCode?: string;
  message?: string;
}

export interface ImportSubjectReport {
  sheet: "YAYASAN" | "UNIT" | "JABATAN";
  scope: InformationScope;
  subjectKey: string | null;
  subject: string;
  action: "CREATE_DRAFT" | "REPLACE_DRAFT" | "DRAFT_OVER_PUBLISHED";
  note: string;
}

export interface InformationImportReport {
  importId: string;
  dryRun: boolean;
  applied: boolean;
  summary: {
    rows: number; filled: number; skipped: number; error: number; subjects: number; overPublished: number;
  };
  rows: ImportRowReport[];
  subjects: ImportSubjectReport[];
}

export class InformationRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null) {
    super(message);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: "include",
    headers: { Accept: "application/json", ...(init?.body ? { "Content-Type": "application/json" } : {}) },
    ...init,
  });
  const body = await response.json().catch(() => null) as T | { message?: string; code?: string } | null;
  if (!response.ok) {
    const problem = body as { message?: string; code?: string } | null;
    throw new InformationRequestError(
      problem?.message ?? "Informasi organisasi tidak dapat dimuat.",
      response.status,
      problem?.code ?? null,
    );
  }
  return body as T;
}

const BASE = "/api/admin/organization-information";

export function listSubjects(input: {
  scope: "UNIT" | "POSITION"; page?: number; pageSize?: number; q?: string; status?: SubjectStatus;
}): Promise<SubjectPage> {
  const params = new URLSearchParams({ scope: input.scope });
  if (input.page) params.set("page", String(input.page));
  if (input.pageSize) params.set("pageSize", String(input.pageSize));
  if (input.q) params.set("q", input.q);
  if (input.status) params.set("status", input.status);
  return request<SubjectPage>(`${BASE}/subjects?${params.toString()}`);
}

export function readRecord(scope: InformationScope, subjectKey: string | null): Promise<{
  scope: InformationScope; subjectKey: string | null; record: InformationRecord | null;
}> {
  const params = new URLSearchParams({ scope });
  if (subjectKey) params.set("subjectKey", subjectKey);
  return request(`${BASE}?${params.toString()}`);
}

export function readRevisions(scope: InformationScope, subjectKey: string | null): Promise<{
  items: InformationRevision[]; limit: number;
}> {
  const params = new URLSearchParams({ scope });
  if (subjectKey) params.set("subjectKey", subjectKey);
  return request(`${BASE}/revisions?${params.toString()}`);
}

export function saveRecord(input: {
  scope: InformationScope;
  subjectKey: string | null;
  content: InformationContent;
  expectedVersion: number | null;
  changeNote: string | null;
  publish: boolean;
}): Promise<{ record: InformationRecord }> {
  return request(BASE, { method: "PUT", body: JSON.stringify(input) });
}

export function archiveRecord(
  scope: InformationScope, subjectKey: string | null, expectedVersion: number | null,
): Promise<{ record: InformationRecord }> {
  return request(`${BASE}/archive`, {
    method: "POST", body: JSON.stringify({ scope, subjectKey, expectedVersion }),
  });
}

export function templateUrl(format: "xlsx" | "csv", kind?: "YAYASAN" | "UNIT" | "JABATAN"): string {
  const params = new URLSearchParams({ format });
  if (kind) params.set("kind", kind);
  return `${BASE}/template?${params.toString()}`;
}

export async function uploadImport(
  file: File, options: { dryRun: boolean; kind?: "YAYASAN" | "UNIT" | "JABATAN" },
): Promise<InformationImportReport> {
  const params = new URLSearchParams({ dryRun: options.dryRun ? "true" : "false" });
  if (options.kind) params.set("kind", options.kind);
  const isWorkbook = file.name.toLowerCase().endsWith(".xlsx");
  const response = await fetch(`${BASE}/imports?${params.toString()}`, {
    method: "POST",
    credentials: "include",
    headers: {
      Accept: "application/json",
      "Content-Type": isWorkbook
        ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        : "text/csv",
    },
    body: file,
  });
  const body = await response.json().catch(() => null) as InformationImportReport | { message?: string; code?: string } | null;
  // 422 adalah laporan yang sah: berkasnya terbaca, tetapi ada baris yang salah sehingga tidak
  // ditulis apa pun. Layar menampilkannya seperti pratinjau, bukan sebagai galat merah.
  if (response.status === 422 && body && "rows" in (body as object)) return body as InformationImportReport;
  if (!response.ok) {
    const problem = body as { message?: string; code?: string } | null;
    throw new InformationRequestError(
      problem?.message ?? "Berkas tidak dapat dibaca.", response.status, problem?.code ?? null,
    );
  }
  return body as InformationImportReport;
}

/** Bentuk kosong tiap jenis, agar form selalu punya bidang yang sama. */
export function emptyContent(scope: InformationScope): InformationContent {
  if (scope === "FOUNDATION") return { vision: "", mission: [], values: [] };
  if (scope === "UNIT") return { vision: "", mission: [] };
  return { purpose: "", responsibilities: [], authorities: [], targets: [] };
}

export const STATUS_LABEL: Record<SubjectStatus, string> = {
  EMPTY: "Belum diisi", DRAFT: "Draf", PUBLISHED: "Terbit", ARCHIVED: "Ditarik",
};
