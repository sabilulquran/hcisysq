// ORG-017 Paket 1 dan 2: dua route baca milik pegawai sendiri.
//
// `GET /employees/me/position` — kedudukan pegawai yang sedang masuk, dibaca
// dari bagan **terbit** (`loadEffectiveSnapshot`), bukan dari kolom lama dan bukan dari mode
// rollout. Spesifikasi: docs/domain/my-position.md.
//
// Satu route baca, tanpa izin: pegawainya selalu diambil dari sesi, jadi tidak ada permintaan yang
// bisa menyebut orang lain (P-01). Jawabannya sempit dengan sengaja — nama unit, nama jabatan,
// nama orang, indikator rubrik, dan rantai penyetuju. Tidak ada nomor pegawai, surel, nomor
// telepon, status akun, atau id pegawai di dalamnya (P-02); route designer admin tidak dipakai
// ulang karena justru memuat hal-hal itu. Membaca kedudukan sendiri tidak diaudit (P-06).
//
// `GET /employees/me/organization-chart` — seluruh bagan terbit dalam bentuk yang sama sempitnya:
// nama unit, nama jabatan, nama pejabat, jumlah anggota, dan penanda "ini saya". Kunci internal
// bagan diganti nomor urut sekali pakai, jadi jawaban ini tidak bisa dipakai memanggil route
// designer admin (lihat my-chart.ts).

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";

import type { ApiConfig } from "../../config/env.js";
import { AUTH_COOKIE_NAME, AuthService, readCookie } from "../auth/service.js";
import { resolveLeaveAuthorities } from "../leave/organization-authority.js";
import { currentRubricFor } from "../performance/rubric-lookup.js";

import { jakartaBusinessDate } from "./jakarta-date.js";
import { buildMyChartView, chartEmployeeIds } from "./my-chart.js";
import { readPublishedByScope } from "./organization-information-service.js";
import { toPublishedView } from "./organization-information.js";
import {
  buildMyPositionStructure,
  employeeIdsOf,
  toMyPositionView,
} from "./my-position.js";
import { PostgresOrganizationRepository } from "./repository.js";
import type { OrganizationWorkflowKey } from "./workflow-keys.js";

/**
 * Alur yang rantai penyetujunya ditampilkan sebagai "pengajuan saya disetujui siapa". Cuti tahunan
 * adalah pengajuan yang hampir setiap pegawai pernah buat, dan rantainya `LINE_AND_UNIT` — bentuk
 * rantai yang paling umum di HCIS. Asumsi DRAFT (spec §5.6); alur lain punya pratinjaunya sendiri
 * di layar masing-masing.
 */
const PREVIEW_WORKFLOW_KEY: OrganizationWorkflowKey = "leave.annual";

function send(reply: FastifyReply, status: number, body: unknown) {
  reply.header("Cache-Control", "no-store");
  return reply.status(status).send(body);
}

export async function registerMyPositionRoutes(
  app: FastifyInstance,
  pool: Pool,
  config: ApiConfig,
  injectedAuth?: Pick<AuthService, "getSession">,
  today: () => string = jakartaBusinessDate,
) {
  if (!config.AUTH_ENCRYPTION_KEY) throw new Error("AUTH_ENCRYPTION_KEY is required for my position routes");
  const auth = injectedAuth ?? new AuthService(
    pool,
    config.AUTH_ENCRYPTION_KEY,
    config.AUTH_SESSION_TTL_HOURS,
    config.NODE_ENV === "production",
  );

  /** Pegawai di balik sesi ini, atau jawaban 401/403 yang sudah dikirim. Dipakai kedua route. */
  async function requireEmployee(request: FastifyRequest, reply: FastifyReply) {
    const session = await auth.getSession(readCookie(request.headers.cookie, AUTH_COOKIE_NAME));
    if (!session) {
      await send(reply, 401, { code: "UNAUTHENTICATED", message: "Sesi tidak ditemukan atau sudah berakhir." });
      return null;
    }
    const account = await pool.query<{ employeeId: string; fullName: string; status: string; directManagerEmployeeId: string | null; unitApproverEmployeeId: string | null }>(
      `SELECT employee.id AS "employeeId", employee.full_name AS "fullName", employee.status,
              employee.direct_manager_employee_id AS "directManagerEmployeeId",
              unit.leave_approver_employee_id AS "unitApproverEmployeeId"
         FROM accounts account
         JOIN employees employee ON employee.id = account.employee_id
         LEFT JOIN organizational_units unit ON unit.id = employee.organizational_unit_id
        WHERE account.id = $1 AND account.principal_type = 'EMPLOYEE' AND account.employee_id IS NOT NULL
          AND employee.removed_at IS NULL`,
      [session.principal.id],
    );
    const me = account.rows[0];
    if (!me) {
      await send(reply, 403, { code: "EMPLOYEE_ACCOUNT_REQUIRED", message: "Halaman ini hanya untuk akun pegawai." });
      return null;
    }
    return me;
  }

  /** Nama pegawai untuk sekumpulan id, dalam satu query. */
  async function namesOf(ids: string[]): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    if (!ids.length) return names;
    const rows = await pool.query<{ id: string; fullName: string }>(
      `SELECT id, full_name AS "fullName" FROM employees WHERE id = ANY($1::uuid[]) AND removed_at IS NULL`,
      [ids],
    );
    for (const row of rows.rows) names.set(row.id, row.fullName);
    return names;
  }

  app.get("/employees/me/position", async (request, reply) => {
    const me = await requireEmployee(request, reply);
    if (!me) return reply;

    const asOf = today();
    const snapshot = await new PostgresOrganizationRepository(pool).loadEffectiveSnapshot(asOf);
    if (!snapshot) {
      // Arah yayasan tidak bergantung pada bagan, jadi ia tetap tampil ketika bagan belum terbit.
      const foundationOnly = await readPublishedByScope(pool, "FOUNDATION");
      const foundationRecord = foundationOnly.get(null) ?? null;
      return send(reply, 200, {
        asOf,
        employeeName: me.fullName,
        published: false,
        position: null,
        rubric: null,
        approvalChain: null,
        foundation: foundationRecord
          ? toPublishedView("FOUNDATION", foundationRecord.status, foundationRecord.publishedContent)
          : null,
        unitDirection: null,
        jobDescription: null,
      });
    }

    // Satu kali resolver ORG-004: `context.authorities` memberi kursi atasan langsung (untuk
    // menandai rantai), `approvalChain` memberi pratinjau penyetuju. Gagal berarti kedua hal itu
    // tidak ditampilkan, bukan galat: pegawai tetap melihat kedudukannya.
    let directManager: { employeeId: string | null; positionKey: string | null } | undefined;
    let approvalChain: Array<{ name: string; sources: string[] }> | null = null;
    let resolution: Awaited<ReturnType<typeof resolveLeaveAuthorities>> | null = null;
    try {
      resolution = await resolveLeaveAuthorities(pool, {
        workflowKey: PREVIEW_WORKFLOW_KEY,
        requesterEmployeeId: me.employeeId,
        effectiveDate: asOf,
        legacy: {
          directManagerEmployeeId: me.directManagerEmployeeId,
          unitApproverEmployeeId: me.unitApproverEmployeeId,
        },
        policyChain: "LINE_AND_UNIT",
      });
    } catch {
      resolution = null;
    }
    if (resolution) {
      const line = resolution.context.authorities.find(
        (item) => (item.sources ?? [item.source]).includes("DIRECT_MANAGER"),
      );
      if (line) directManager = { employeeId: line.employeeId, positionKey: line.positionKey ?? null };
    }

    const structure = buildMyPositionStructure({
      snapshot,
      employeeId: me.employeeId,
      asOf,
      ...(directManager ? { directManager } : {}),
    });

    const approverIds = resolution?.approvalChain.flatMap((step) => (step.employeeId ? [step.employeeId] : [])) ?? [];
    const names = await namesOf([...new Set([...employeeIdsOf(structure), ...approverIds])]);

    if (resolution) {
      // Langkah yang dipegang akun organ (ORG-013) tidak bernama pegawai; ia dilewati, bukan
      // ditampilkan sebagai kosong.
      const steps = resolution.approvalChain.flatMap((step) => {
        const name = step.employeeId ? names.get(step.employeeId) : undefined;
        return name ? [{ name, sources: step.sources as string[] }] : [];
      });
      approvalChain = steps.length ? steps : null;
    }

    const { rubric } = await currentRubricFor(pool, me.employeeId, asOf);

    // ORG-017 Paket 3: hanya naskah berstatus terbit yang sampai ke sini, dan bagian yang kosong
    // dikembalikan null sehingga halaman tidak menampilkannya sama sekali.
    const [foundationRecords, unitRecords, positionRecords] = await Promise.all([
      readPublishedByScope(pool, "FOUNDATION"),
      structure.unit
        ? readPublishedByScope(pool, "UNIT", structure.unit.nodeKey) : Promise.resolve(new Map()),
      structure.position
        ? readPublishedByScope(pool, "POSITION", structure.position.key) : Promise.resolve(new Map()),
    ]);
    const published = <T>(record: { status: "DRAFT" | "PUBLISHED" | "ARCHIVED"; publishedContent: unknown } | undefined,
      scope: "FOUNDATION" | "UNIT" | "POSITION") =>
      record ? (toPublishedView(scope, record.status, record.publishedContent as never) as T | null) : null;

    return send(reply, 200, {
      asOf,
      employeeName: me.fullName,
      published: true,
      position: toMyPositionView(structure, names),
      rubric: { indicators: rubric.indicators.map(({ label, description, weight }) => ({ label, description, weight })) },
      approvalChain,
      foundation: published(foundationRecords.get(null), "FOUNDATION"),
      unitDirection: structure.unit ? published(unitRecords.get(structure.unit.nodeKey), "UNIT") : null,
      jobDescription: structure.position ? published(positionRecords.get(structure.position.key), "POSITION") : null,
    });
  });

  // Paket 2: seluruh bagan terbit, sama sempitnya dengan route di atas dan tanpa izin admin.
  app.get("/employees/me/organization-chart", async (request, reply) => {
    const me = await requireEmployee(request, reply);
    if (!me) return reply;

    const asOf = today();
    const snapshot = await new PostgresOrganizationRepository(pool).loadEffectiveSnapshot(asOf);
    if (!snapshot) {
      return send(reply, 200, { asOf, published: false, units: [], positions: [], me: { unitKey: null, positionKey: null }, truncated: false });
    }

    const names = await namesOf(chartEmployeeIds(snapshot, asOf));
    const view = buildMyChartView({ snapshot, employeeId: me.employeeId, asOf, names });
    return send(reply, 200, { asOf, published: true, ...view });
  });
}
