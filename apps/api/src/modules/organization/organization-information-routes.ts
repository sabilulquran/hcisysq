// ORG-017 Paket 3: layar pengisian "Informasi organisasi".
// Spesifikasi: docs/domain/organization-information.md §7-§8.
//
// Semua rute di sini berdiri di balik satu kunci sempit, `organization_information.manage`.
// Yang dibaca pegawai tidak lewat sini: "Jabatan Saya" membaca naskah terbit tanpa izin apa pun.

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";

import type { ApiConfig } from "../../config/env.js";
import { pageQuerySchema, pagination } from "../../lib/pagination.js";
import { AUTH_COOKIE_NAME, AuthService, readCookie, type AuthPrincipal } from "../auth/service.js";
import { jakartaBusinessDate } from "./jakarta-date.js";
import {
  IMPORT_KIND_SCOPE,
  importInformation,
  readCsvSheet,
  readWorkbookSheets,
  templateCsv,
  templateWorkbook,
  type ImportKind,
  type SourceSheet,
  type TemplateSubject,
} from "./organization-information-io.js";
import { InformationError, type InformationScope } from "./organization-information.js";
import {
  archiveInformation,
  mergeSubjectStatus,
  readAllByScope,
  readInformation,
  readRevisions,
  subjectsFromSnapshot,
  writeInformation,
} from "./organization-information-service.js";
import { PostgresOrganizationRepository } from "./repository.js";

const INFORMATION_PERMISSION = "organization_information.manage";
/** Satu berkas impor; selaras dengan batas 2 MiB pada impor katalog ORG-011. */
const IMPORT_BODY_LIMIT = 2 * 1024 * 1024;
const REVISION_LIMIT = 50;

const scopeSchema = z.enum(["FOUNDATION", "UNIT", "POSITION"]);
const subjectQuerySchema = z.object({
  scope: scopeSchema,
  subjectKey: z.string().uuid().optional(),
});
const listQuerySchema = pageQuerySchema.extend({
  scope: z.enum(["UNIT", "POSITION"]),
  q: z.string().trim().max(120).optional(),
  status: z.enum(["EMPTY", "DRAFT", "PUBLISHED", "ARCHIVED"]).optional(),
});
const writeBodySchema = z.object({
  scope: scopeSchema,
  subjectKey: z.string().uuid().nullable().optional(),
  content: z.unknown(),
  expectedVersion: z.number().int().min(1).nullable().optional(),
  changeNote: z.string().trim().max(300).nullable().optional(),
  publish: z.boolean().default(false),
});
const archiveBodySchema = z.object({
  scope: scopeSchema,
  subjectKey: z.string().uuid().nullable().optional(),
  expectedVersion: z.number().int().nonnegative().nullable().optional(),
});
const templateQuerySchema = z.object({
  format: z.enum(["xlsx", "csv"]).default("xlsx"),
  kind: z.enum(["YAYASAN", "UNIT", "JABATAN"]).optional(),
});
const importQuerySchema = z.object({
  dryRun: z.enum(["true", "false"]).default("true"),
  kind: z.enum(["YAYASAN", "UNIT", "JABATAN"]).optional(),
});

function send(reply: FastifyReply, status: number, body: unknown) {
  reply.header("Cache-Control", "no-store");
  return reply.status(status).send(body);
}

export async function registerOrganizationInformationRoutes(
  app: FastifyInstance,
  pool: Pool,
  config: ApiConfig,
  injectedAuth?: Pick<AuthService, "getSession" | "getAuthorizationContext">,
  today: () => string = jakartaBusinessDate,
) {
  if (!config.AUTH_ENCRYPTION_KEY) {
    throw new Error("AUTH_ENCRYPTION_KEY is required for organization information routes");
  }
  const auth = injectedAuth ?? new AuthService(
    pool, config.AUTH_ENCRYPTION_KEY, config.AUTH_SESSION_TTL_HOURS, config.NODE_ENV === "production",
  );

  async function requireManager(request: FastifyRequest, reply: FastifyReply): Promise<AuthPrincipal | null> {
    const session = await auth.getSession(readCookie(request.headers.cookie, AUTH_COOKIE_NAME));
    if (!session) {
      await send(reply, 401, { code: "UNAUTHENTICATED", message: "Sesi tidak ditemukan atau sudah berakhir." });
      return null;
    }
    const context = await auth.getAuthorizationContext(session.principal);
    if (!context.organizationPermissions.includes(INFORMATION_PERMISSION)) {
      await send(reply, 403, {
        code: "INFORMATION_FORBIDDEN",
        message: "Anda tidak memiliki akses untuk mengisi informasi organisasi.",
      });
      return null;
    }
    return session.principal;
  }

  function invalid(reply: FastifyReply, message: string) {
    return send(reply, 400, { code: "INVALID_INFORMATION_INPUT", message });
  }

  function handleError(reply: FastifyReply, error: unknown) {
    if (error instanceof InformationError) {
      return send(reply, error.status, { code: error.code, message: error.message });
    }
    throw error;
  }

  /** Daftar unit atau jabatan pada bagan yang sedang terbit. Kosong bila bagan belum terbit. */
  async function chartSubjects(scope: "UNIT" | "POSITION"): Promise<TemplateSubject[]> {
    const asOf = today();
    const snapshot = await new PostgresOrganizationRepository(pool).loadEffectiveSnapshot(asOf);
    if (!snapshot) return [];
    return subjectsFromSnapshot(snapshot, scope, asOf);
  }

  /** `AuthPrincipal.id` adalah id akun; HELP-001 menulis kolom audit yang sama dari sini. */
  function accountIdOf(principal: AuthPrincipal): string {
    return principal.id;
  }

  app.get("/admin/organization-information/subjects", async (request, reply) => {
    const principal = await requireManager(request, reply);
    if (!principal) return reply;
    const query = listQuerySchema.safeParse(request.query);
    if (!query.success) return invalid(reply, "Parameter daftar tidak valid.");
    const { scope, q, status, page, pageSize } = query.data;
    const subjects = await chartSubjects(scope);
    const records = await readAllByScope(pool, scope);
    let merged = mergeSubjectStatus(subjects, records);
    if (q) {
      const needle = q.toLowerCase();
      merged = merged.filter((subject) => subject.name.toLowerCase().includes(needle)
        || (subject.context ?? "").toLowerCase().includes(needle));
    }
    if (status) merged = merged.filter((subject) => subject.status === status);
    // Penyaringan selalu mendahului pemotongan halaman (ENG-LIST-001).
    const offset = (page - 1) * pageSize;
    return send(reply, 200, {
      scope,
      items: merged.slice(offset, offset + pageSize),
      pagination: pagination({ page, pageSize }, merged.length),
      chartPublished: subjects.length > 0,
    });
  });

  app.get("/admin/organization-information", async (request, reply) => {
    const principal = await requireManager(request, reply);
    if (!principal) return reply;
    const query = subjectQuerySchema.safeParse(request.query);
    if (!query.success) return invalid(reply, "Parameter tidak valid.");
    const { scope } = query.data;
    const subjectKey = scope === "FOUNDATION" ? null : query.data.subjectKey ?? null;
    if (scope !== "FOUNDATION" && !subjectKey) return invalid(reply, "subjectKey wajib untuk unit dan jabatan.");
    const record = await readInformation(pool, scope, subjectKey);
    return send(reply, 200, { scope, subjectKey, record });
  });

  app.get("/admin/organization-information/revisions", async (request, reply) => {
    const principal = await requireManager(request, reply);
    if (!principal) return reply;
    const query = subjectQuerySchema.safeParse(request.query);
    if (!query.success) return invalid(reply, "Parameter tidak valid.");
    const { scope } = query.data;
    const subjectKey = scope === "FOUNDATION" ? null : query.data.subjectKey ?? null;
    if (scope !== "FOUNDATION" && !subjectKey) return invalid(reply, "subjectKey wajib untuk unit dan jabatan.");
    const items = await readRevisions(pool, scope, subjectKey, REVISION_LIMIT);
    // Riwayat satu subjek dibatasi keras; di atas itu sudah bukan layar, melainkan audit.
    return send(reply, 200, { items, limit: REVISION_LIMIT });
  });

  app.put("/admin/organization-information", async (request, reply) => {
    const principal = await requireManager(request, reply);
    if (!principal) return reply;
    const body = writeBodySchema.safeParse(request.body);
    if (!body.success) return invalid(reply, "Isian tidak valid.");
    const scope = body.data.scope as InformationScope;
    const subjectKey = scope === "FOUNDATION" ? null : body.data.subjectKey ?? null;
    if (scope !== "FOUNDATION" && !subjectKey) return invalid(reply, "subjectKey wajib untuk unit dan jabatan.");
    if (subjectKey) {
      const subjects = await chartSubjects(scope === "UNIT" ? "UNIT" : "POSITION");
      if (!subjects.some((subject) => subject.key === subjectKey)) {
        return send(reply, 404, {
          code: "SUBJECT_NOT_IN_CHART",
          message: "Unit atau jabatan ini tidak ada pada bagan yang terbit.",
        });
      }
    }
    try {
      const record = await writeInformation(pool, {
        scope,
        subjectKey,
        content: body.data.content,
        expectedVersion: body.data.expectedVersion ?? null,
        changeNote: body.data.changeNote ?? null,
        publish: body.data.publish,
        origin: "SCREEN",
        actorAccountId: accountIdOf(principal),
      });
      return send(reply, 200, { record });
    } catch (error) {
      return handleError(reply, error);
    }
  });

  app.post("/admin/organization-information/archive", async (request, reply) => {
    const principal = await requireManager(request, reply);
    if (!principal) return reply;
    const body = archiveBodySchema.safeParse(request.body);
    if (!body.success) return invalid(reply, "Isian tidak valid.");
    const scope = body.data.scope as InformationScope;
    const subjectKey = scope === "FOUNDATION" ? null : body.data.subjectKey ?? null;
    if (scope !== "FOUNDATION" && !subjectKey) return invalid(reply, "subjectKey wajib untuk unit dan jabatan.");
    try {
      const record = await archiveInformation(
        pool, scope, subjectKey, accountIdOf(principal), body.data.expectedVersion ?? null,
      );
      return send(reply, 200, { record });
    } catch (error) {
      return handleError(reply, error);
    }
  });

  app.get("/admin/organization-information/template", async (request, reply) => {
    const principal = await requireManager(request, reply);
    if (!principal) return reply;
    const query = templateQuerySchema.safeParse(request.query);
    if (!query.success) return invalid(reply, "Parameter templat tidak valid.");
    const stamp = today();
    try {
      if (query.data.format === "csv") {
        const kind: ImportKind = query.data.kind ?? "UNIT";
        const subjects = kind === "YAYASAN" ? [] : await chartSubjects(kind === "UNIT" ? "UNIT" : "POSITION");
        reply.header("Content-Type", "text/csv; charset=utf-8");
        reply.header("Content-Disposition",
          `attachment; filename="informasi-${kind.toLowerCase()}-${stamp}.csv"`);
        reply.header("Cache-Control", "no-store");
        return reply.status(200).send(templateCsv(kind, subjects));
      }
      const [units, positions] = await Promise.all([chartSubjects("UNIT"), chartSubjects("POSITION")]);
      const buffer = await templateWorkbook({ UNIT: units, JABATAN: positions });
      reply.header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      reply.header("Content-Disposition", `attachment; filename="informasi-organisasi-${stamp}.xlsx"`);
      reply.header("Cache-Control", "no-store");
      return reply.status(200).send(buffer);
    } catch (error) {
      return handleError(reply, error);
    }
  });

  app.post(
    "/admin/organization-information/imports",
    { bodyLimit: IMPORT_BODY_LIMIT },
    async (request, reply) => {
      const principal = await requireManager(request, reply);
      if (!principal) return reply;
      const query = importQuerySchema.safeParse(request.query);
      if (!query.success) return invalid(reply, "Parameter impor tidak valid.");
      const body = request.body;
      if (!Buffer.isBuffer(body) && typeof body !== "string") {
        return invalid(reply, "Kirim berkas sebagai .xlsx atau .csv.");
      }
      const buffer = Buffer.isBuffer(body) ? body : Buffer.from(body, "utf8");
      if (buffer.length === 0) return invalid(reply, "Berkas kosong.");
      try {
        // Dua byte pertama berkas xlsx adalah "PK" (zip); apa pun selain itu dibaca sebagai CSV.
        const isWorkbook = buffer.length > 1 && buffer[0] === 0x50 && buffer[1] === 0x4b;
        let sheets: SourceSheet[];
        if (isWorkbook) {
          sheets = await readWorkbookSheets(buffer);
        } else {
          const kind = query.data.kind;
          if (!kind) return invalid(reply, "Sebutkan kind=YAYASAN, UNIT, atau JABATAN untuk berkas CSV.");
          sheets = [readCsvSheet(kind, buffer.toString("utf8"))];
        }
        const needed = new Set(sheets.map((sheet) => IMPORT_KIND_SCOPE[sheet.kind]));
        const [units, positions] = await Promise.all([
          needed.has("UNIT") ? chartSubjects("UNIT") : Promise.resolve([]),
          needed.has("POSITION") ? chartSubjects("POSITION") : Promise.resolve([]),
        ]);
        const report = await importInformation(
          pool,
          { sheets, context: { units, positions }, dryRun: query.data.dryRun !== "false" },
          accountIdOf(principal),
        );
        // Berkas yang masih punya baris salah tidak menulis apa pun; 422 memisahkannya dari
        // pratinjau yang memang diminta kering.
        const status = !report.dryRun && report.summary.error > 0 ? 422 : 200;
        return send(reply, status, report);
      } catch (error) {
        return handleError(reply, error);
      }
    },
  );
}
