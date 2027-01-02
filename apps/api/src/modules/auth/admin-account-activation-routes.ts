import type { AdminPermission } from "./permissions.js";
import { ACTIVATION_MONITOR_READ_PERMISSION } from "./permissions.js";
import { randomUUID } from "node:crypto";

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";

import { getOidcRuntimeConfig, type ApiConfig } from "../../config/env.js";
import { pageOffset, pageQuerySchema, pagination } from "../../lib/pagination.js";
import { createWhatsAppSender, whatsappAllowlist } from "../notifications/whatsapp.js";
import {
  ActivationInvitationError,
  ActivationInvitationService,
  INVITATION_VALID_DAYS,
} from "./activation-invitation.js";
import { ActivationLinkError, ActivationLinkService } from "./activation-link.js";
import { requirePermissionsFromCookie } from "./authorization.js";
import { publicOrigin } from "./csrf.js";
import { SqHubStaffActivationClient, staffActivationInviteUrl } from "./sq-hub-staff-activation.js";
import {
  AccountActivationError,
  AccountActivationService,
} from "./account-activation.js";
import {
  AUTH_COOKIE_NAME,
  AuthError,
  AuthService,
  readCookie,
  type AuthPrincipal,
} from "./service.js";

const accountIdSchema = z.object({ accountId: z.string().uuid() });

/**
 * AUTH-MON-001: berapa lama sebuah akun masih dihitung "baru aktif". Tujuh hari dipilih supaya
 * HC yang tidak membuka panel selama akhir pekan panjang tetap melihat siapa yang masuk. `DRAFT`:
 * belum ada keputusan owner tentang angkanya.
 */
const RECENTLY_ACTIVE_DAYS = 7;

const monitorQuerySchema = pageQuerySchema.extend({
  // Bawaannya yang perlu ditindaklanjuti: itulah pertanyaan yang membuat layar ini ada.
  scope: z.enum(["needs_action", "recently_active", "all"]).default("needs_action"),
  q: z.string().trim().max(120).optional(),
});

type MonitorState = "active" | "waiting" | "expired" | "never_sent" | "blocked";

interface ActivationMonitorRow {
  accountId: string;
  employeeNumber: string | null;
  employeeName: string | null;
  unitName: string | null;
  status: string;
  state: MonitorState;
  akunSqPrepared: boolean;
  invitedAt: Date | null;
  emailStatus: string | null;
  whatsappStatus: string | null;
  linkIssuedAt: Date | null;
  linkExpiresAt: Date | null;
  lastSentAt: Date | null;
  activatedAt: Date | null;
}

interface ActivationMonitorSummary {
  employeesWithAccount: number;
  active: number;
  waiting: number;
  expired: number;
  neverSent: number;
  blocked: number;
  recentlyActive: number;
}

async function audit(
  pool: Pool,
  principal: AuthPrincipal,
  action: string,
  entityType: string,
  entityId: string | null,
  payload: Record<string, unknown> = {},
) {
  await pool.query(
    `INSERT INTO access_audit_events (
      id, actor_account_id, action, entity_type, entity_id, payload
    ) VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [randomUUID(), principal.id, action, entityType, entityId, JSON.stringify(payload)],
  );
}

export async function registerAccountActivationAdminRoutes(
  app: FastifyInstance,
  pool: Pool,
  config: ApiConfig,
) {
  if (!config.AUTH_ENCRYPTION_KEY) {
    throw new Error("AUTH_ENCRYPTION_KEY is required for account activation admin routes");
  }

  const auth = new AuthService(
    pool,
    config.AUTH_ENCRYPTION_KEY,
    config.AUTH_SESSION_TTL_HOURS,
    config.NODE_ENV === "production",
  );
  const activation = new AccountActivationService(pool);
  // AUTH-002-INVITE: only in OIDC mode; local mode keeps the activation link.
  const invitations = createInvitationService(pool, config);
  // AUTH-003-WA: the fallback beside it, for when the activation e-mail does not arrive.
  const activationLinks = createActivationLinkService(pool, config);
  // HUB-IMPL-028: dan catatan kirimannya, supaya "kenapa tidak sampai" punya jawaban.
  const mailDeliveryReader = createHubClient(config);

  /**
   * AUTH-MON-001: pembaca pantauan aktivasi -- `activation.monitor.read` ATAU `access.manage`.
   *
   * Satu kunci. Akun break-glass tetap sampai ke sini karena kunci itu ada di dalam
   * `ADMIN_PERMISSIONS`, yang dibaca kompatibilitas Super Admin lama -- bukan karena rutenya
   * menerima kunci kedua. Manifest AUTH-011 tidak bisa menyatakan "salah satu dari dua kunci",
   * dan matriks per-persona benar menolak rute yang lebih longgar daripada yang ditulisnya.
   *
   * Mengembalikan juga apakah pembacanya boleh bertindak. Kepala HC melihat daftar yang sama
   * tetapi tidak mengirim apa pun, dan layar perlu mengetahuinya supaya tidak menawarkan tombol
   * yang pasti ditolak 403.
   */
  async function authenticateMonitorReader(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<{ principal: AuthPrincipal; canManage: boolean } | null> {
    try {
      const session = await auth.getSession(readCookie(request.headers.cookie, AUTH_COOKIE_NAME));
      if (!session) throw new AuthError(401, "UNAUTHENTICATED", "Sesi tidak ditemukan atau sudah berakhir.");
      const context = await auth.getAuthorizationContext(session.principal);
      const boleh = context.organizationPermissions;
      if (!boleh.includes(ACTIVATION_MONITOR_READ_PERMISSION)) {
        throw new AuthError(403, "FORBIDDEN", "Akun ini tidak memiliki izin administrasi yang diperlukan.");
      }
      return {
        principal: session.principal,
        canManage: boleh.includes("access.manage"),
      };
    } catch (error) {
      if (error instanceof AuthError) {
        reply.header("Cache-Control", "no-store");
        await reply.status(error.statusCode).send({ code: error.code, message: error.message });
        return null;
      }
      throw error;
    }
  }

  async function authenticateAdmin(
    request: FastifyRequest,
    reply: FastifyReply,
    permission: AdminPermission | readonly AdminPermission[],
  ): Promise<AuthPrincipal | null> {
    try {
      return await requirePermissionsFromCookie(
        auth,
        request.headers.cookie,
        permission,
      );
    } catch (error) {
      if (error instanceof AuthError) {
        reply.header("Cache-Control", "no-store");
        await reply.status(error.statusCode).send({
          code: error.code,
          message: error.message,
        });
        return null;
      }
      throw error;
    }
  }

  /**
   * ORGAN-ACC-001 (keputusan owner 22 Des 2026) — formulir ini dicabut.
   *
   * Peninggalan Agustus 2026, dari masa sebelum Akun SQ. Ia menulis satu baris `accounts`
   * berjenis FOUNDATION_BOARD berstatus `invited`, **tanpa membuat Akun SQ dan tanpa mengirim apa
   * pun**, lalu menjawab 201. Hasilnya baris mati: tidak ada identitas, tidak ada kata sandi,
   * tidak ada surel, dan tidak ada cara masuk.
   *
   * Dua kali owner terjebak olehnya. Yang kedua, 22 Desember 2026, kata-katanya: "terus yg tadi
   * masalah siapkan akun organ yayasan, sekarang malah kepegawaian.ysq… Email tersebut sudah
   * memiliki akun. gimana sih" -- ia menekan tombolnya, tidak ada surel datang, lalu percobaan
   * ulangnya ditolak oleh baris mati yang dibuat tekanan pertama. Pesan "Email tersebut sudah
   * memiliki akun" itu benar secara teknis dan menyesatkan secara total.
   *
   * Jalur yang benar membuat Akun SQ, mengirim aktivasi lewat Keycloak, lalu memberi akses
   * aplikasi: SQ Hub -> Admin -> Organ Yayasan, jalur "Belum punya Akun SQ".
   *
   * Rutenya dipertahankan, bukan dihapus, supaya klien lama -- termasuk tab yang masih terbuka
   * dengan berkas JavaScript versi sebelumnya -- mendapat penolakan yang menyebutkan jalur yang
   * benar, bukan 404 yang tidak menjelaskan apa-apa.
   */
  app.post("/admin/access/board-accounts", async (request, reply) => {
    // Izinnya tetap diperiksa lebih dulu: siapa pun yang tidak berhak tidak perlu tahu apa yang
    // ada di balik rute ini, dan jawaban 410 pun adalah keterangan.
    const principal = await authenticateAdmin(request, reply, "access.governance.manage");
    if (!principal) return;
    reply.header("Cache-Control", "no-store");
    return reply.status(410).send({
      code: "BOARD_ACCOUNT_FORM_WITHDRAWN",
      message:
        "Akun Organ Yayasan tidak lagi dibuat dari HCIS. Buka SQ Hub → Admin → Organ Yayasan →"
        + " Tambah anggota, lalu pilih jalur \"Belum punya Akun SQ\": di sana Akun SQ dibuat, surel"
        + " aktivasinya dikirim, dan akses aplikasinya diberikan sekaligus. Formulir lama ini hanya"
        + " membuat baris kosong tanpa Akun SQ dan tanpa surel.",
    });
  });

  app.post("/admin/access/accounts/:accountId/activation", async (request, reply) => {
    const principal = await authenticateAdmin(request, reply, "access.manage");
    if (!principal) return;
    const params = accountIdSchema.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({
        code: "INVALID_ACCOUNT_ID",
        message: "Akun tidak valid.",
      });
    }

    if (config.AUTH_MODE === "oidc") {
      // AUTH-002-INVITE: a local password cannot sign anyone in to Akun SQ-based HCIS.
      // Employees get "Kirim aktivasi"; an Organ Yayasan account is activated by mapping
      // its Akun SQ identity and setting it active (AUTH-002-OIDC).
      const target = await pool.query<{ principalType: string }>(
        `SELECT principal_type AS "principalType" FROM accounts WHERE id = $1`,
        [params.data.accountId],
      );
      reply.header("Cache-Control", "no-store");
      if (!target.rows[0]) {
        return reply.status(404).send({ code: "ACCOUNT_NOT_FOUND", message: "Akun tidak ditemukan." });
      }
      const refusal = localActivationLinkRefusal(config.AUTH_MODE, target.rows[0].principalType);
      if (refusal) return reply.status(409).send(refusal);
    }

    try {
      const issued = await activation.issue(params.data.accountId, principal);
      await audit(pool, principal, "account.activation.issued", "account", params.data.accountId, {
        expiresAt: issued.expiresAt,
      });
      reply.header("Cache-Control", "no-store");
      return reply.status(201).send({
        activationPath: `/activate#token=${issued.token}`,
        expiresAt: issued.expiresAt,
      });
    } catch (error) {
      if (error instanceof AccountActivationError || error instanceof AuthError) {
        return reply.status(error.statusCode).send({ code: error.code, message: error.message });
      }
      throw error;
    }
  });

  app.post("/admin/access/accounts/:accountId/activation-link", async (request, reply) => {
    const principal = await authenticateAdmin(request, reply, "access.manage");
    if (!principal) return;
    reply.header("Cache-Control", "no-store");
    const params = accountIdSchema.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ code: "INVALID_ACCOUNT_ID", message: "Akun tidak valid." });
    }
    try {
      return reply.status(201).send(await activationLinks.create(params.data.accountId, principal));
    } catch (error) {
      if (error instanceof ActivationLinkError || error instanceof AuthError) {
        return reply.status(error.statusCode).send({ code: error.code, message: error.message });
      }
      throw error;
    }
  });

  /**
   * AUTH-003-WA lanjutan (HUB-IMPL-028 §5) — "kenapa surelnya tidak sampai", dibaca dari panel HC
   * tanpa membuka cPanel. HCIS tidak menyimpan apa pun dari ini: ia hanya meneruskan catatan milik
   * Akun SQ, yang isinya sudah tersamar di sana.
   */
  app.get("/admin/access/accounts/:accountId/mail-deliveries", async (request, reply) => {
    const principal = await authenticateAdmin(request, reply, "access.manage");
    if (!principal) return;
    reply.header("Cache-Control", "no-store");
    const params = accountIdSchema.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ code: "INVALID_ACCOUNT_ID", message: "Akun tidak valid." });
    }
    const target = await pool.query<{ identitySubject: string | null }>(
      `SELECT identity_subject AS "identitySubject" FROM accounts WHERE id = $1`,
      [params.data.accountId],
    );
    const row = target.rows[0];
    if (!row) {
      return reply.status(404).send({ code: "ACCOUNT_NOT_FOUND", message: "Akun tidak ditemukan." });
    }
    if (!row.identitySubject) {
      // Belum punya Akun SQ sama sekali, jadi memang belum ada surel yang bisa tercatat. Kosong,
      // bukan galat, supaya panelnya tetap bisa dibuka.
      return reply.status(200).send({ mode: "none", deliveries: [] });
    }
    if (!mailDeliveryReader) {
      return reply.status(200).send({ mode: "unavailable", deliveries: [] });
    }
    try {
      // ENG-LIST-001: sepuluh terbaru, tanpa paging. Ini pembacaan diagnostik satu akun, bukan
      // daftar yang bertumbuh; pengecualiannya ditulis di docs/domain/account-activation.md.
      const answer = await mailDeliveryReader.mailDeliveries([row.identitySubject], 10);
      return reply.status(200).send({
        mode: answer.mode,
        deliveries: answer.deliveries[row.identitySubject] ?? [],
      });
    } catch (error) {
      // Akun SQ tidak menjawab bukan alasan menutup panelnya; HC tetap melihat sisanya. Tapi
      // dicatat: tanpa ini, mesin yang salah konfigurasi tidak bisa dibedakan dari Akun SQ yang
      // sedang mati, dan keduanya diam selamanya.
      request.log.warn(
        { err: error, accountId: params.data.accountId },
        "mail delivery log unavailable from Akun SQ",
      );
      return reply.status(200).send({ mode: "unavailable", deliveries: [] });
    }
  });

  app.post("/admin/access/accounts/:accountId/activation-invitation", async (request, reply) => {
    const principal = await authenticateAdmin(request, reply, "access.manage");
    if (!principal) return;
    reply.header("Cache-Control", "no-store");
    const params = accountIdSchema.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ code: "INVALID_ACCOUNT_ID", message: "Akun tidak valid." });
    }
    try {
      return reply.status(201).send(await invitations.send(params.data.accountId, principal));
    } catch (error) {
      if (error instanceof ActivationInvitationError || error instanceof AuthError) {
        return reply.status(error.statusCode).send({ code: error.code, message: error.message });
      }
      throw error;
    }
  });

  // AUTH-MON-001: satu layar untuk "siapa yang masih menggantung, dan sudah berapa lama".
  // Sebelum ini jawabannya hanya bisa didapat dengan menggulir akun satu per satu di Akun & Akses.
  // AUTH-MON-001 bagian 2: lencana "baru aktif" di menu HC. Dipisah dari daftarnya karena ia
  // dipanggil pada setiap halaman admin, jadi ia hanya menyentuh satu tabel peristiwa dan tidak
  // pernah menghitung seluruh populasi akun.
  app.get("/admin/access/activation-monitor/badge", async (request, reply) => {
    const viewer = await authenticateMonitorReader(request, reply);
    if (!viewer) return;
    reply.header("Cache-Control", "no-store");
    const result = await pool.query<{ recently_active: number; latest_at: Date | null }>(
      `WITH aktif AS (
         SELECT v.account_id, min(v.occurred_at) AS activated_at
           FROM auth_audit_events v
           JOIN accounts a ON a.id = v.account_id AND a.principal_type = 'EMPLOYEE'
          WHERE v.event_type IN ('auth.activation.invitation_completed', 'auth.activation.completed')
          GROUP BY v.account_id
       )
       SELECT count(*)::int AS recently_active, max(activated_at) AS latest_at
         FROM aktif
        WHERE activated_at > now() - make_interval(days => $1::int)`,
      [RECENTLY_ACTIVE_DAYS],
    );
    const row = result.rows[0];
    return reply.send({
      recentlyActive: row?.recently_active ?? 0,
      // Dipakai layar untuk menandai "sudah dilihat": lencana padam sampai ada aktivasi yang
      // lebih baru daripada yang terakhir dilihat admin ini.
      latestActivatedAt: row?.latest_at?.toISOString() ?? null,
      days: RECENTLY_ACTIVE_DAYS,
    });
  });

  app.get("/admin/access/activation-monitor", async (request, reply) => {
    const viewer = await authenticateMonitorReader(request, reply);
    if (!viewer) return;
    reply.header("Cache-Control", "no-store");
    const query = monitorQuerySchema.safeParse(request.query);
    if (!query.success) {
      return reply.status(400).send({ code: "INVALID_QUERY", message: "Saringan atau halaman tidak valid." });
    }
    // ENG-LIST-001: dicari, disaring, dan dipotong di SQL. % dan _ yang diketik admin dicocokkan
    // apa adanya, bukan sebagai wildcard.
    const search = query.data.q?.trim().replace(/[\\%_]/g, (character) => `\\${character}`) || null;
    const values = [INVITATION_VALID_DAYS, RECENTLY_ACTIVE_DAYS, search];

    // `baris` sengaja menghitung seluruh pegawai aktif berakun, bukan hanya satu halaman: angka
    // ringkasnya harus menjawab "berapa yang menggantung", bukan "berapa yang kebetulan tampak".
    const commonSql = `
      WITH akun AS (
        SELECT a.id, a.status, a.created_at, a.identity_subject,
               e.employee_number, e.full_name, u.name AS unit_name
          FROM accounts a
          JOIN employees e ON e.id = a.employee_id
          LEFT JOIN organizational_units u ON u.id = e.organizational_unit_id
         WHERE a.principal_type = 'EMPLOYEE' AND e.status = 'active' AND e.removed_at IS NULL
      ),
      undangan AS (
        -- Undangan yang sudah digugurkan tetap diambil, karena ia tetap menjawab "kapan terakhir
        -- dikirim". Yang tidak boleh ia lakukan adalah membuat akun tampak masih menunggu:
        -- menggugurkan undangan tidak mengubah state-nya, dan activateInvitedAccountOnSignIn
        -- menolak undangan yang revoked_at-nya terisi. Karena itu revoked_at ikut dibawa dan
        -- diperiksa pada keadaan 'waiting' di bawah.
        SELECT DISTINCT ON (account_id)
               account_id, created_at, email_status, whatsapp_status, revoked_at
          FROM account_activation_invitations
         WHERE state = 'issued'
         ORDER BY account_id, created_at DESC
      ),
      tautan AS (
        -- Tautannya sendiri tidak pernah disimpan: ia kredensial. Yang tersimpan hanya kapan ia
        -- dibuat dan kapan ia mati (AUTH-003-WA).
        SELECT DISTINCT ON (entity_id)
               entity_id AS account_id, occurred_at,
               (payload->>'expiresAt')::timestamptz AS expires_at
          FROM access_audit_events
         WHERE action = 'account.activation.link.issued' AND entity_id IS NOT NULL
         ORDER BY entity_id, occurred_at DESC
      ),
      aktif AS (
        -- Waktu aktif diambil dari peristiwa aktivasi, bukan dari kolom status: peristiwa itu
        -- catatan yang tidak bisa berubah, sedangkan updated_at bergerak pada perubahan apa pun.
        -- Akun lama yang aktif sebelum jalur ini ada memang tidak punya peristiwanya, dan layarnya
        -- mengatakan "tidak tercatat" alih-alih mengarang tanggal.
        SELECT account_id, min(occurred_at) AS activated_at
          FROM auth_audit_events
         WHERE event_type IN ('auth.activation.invitation_completed', 'auth.activation.completed')
         GROUP BY account_id
      ),
      baris AS (
        SELECT k.id, k.status, k.employee_number, k.full_name, k.unit_name,
               (k.identity_subject IS NOT NULL) AS akun_sq_prepared,
               n.created_at AS invited_at, n.email_status, n.whatsapp_status,
               t.occurred_at AS link_issued_at, t.expires_at AS link_expires_at,
               f.activated_at,
               -- Dihitung sekali di sini supaya ketiga query memakai batas yang sama persis, dan
               -- supaya $2 selalu terpakai: parameter yang tidak pernah dirujuk membuat Postgres
               -- menolak query dengan "could not determine data type".
               (f.activated_at IS NOT NULL
                  AND f.activated_at > now() - make_interval(days => $2::int)) AS baru_aktif,
               greatest(n.created_at, t.occurred_at) AS last_sent_at,
               coalesce(greatest(n.created_at, t.occurred_at), k.created_at) AS menggantung_sejak,
               CASE
                 WHEN k.status = 'active' THEN 'active'
                 WHEN k.status IN ('suspended', 'inactive') THEN 'blocked'
                 WHEN n.created_at IS NULL AND t.occurred_at IS NULL THEN 'never_sent'
                 WHEN (n.created_at IS NOT NULL AND n.revoked_at IS NULL
                         AND n.created_at > now() - make_interval(days => $1::int))
                   OR (t.expires_at IS NOT NULL AND t.expires_at > now()) THEN 'waiting'
                 ELSE 'expired'
               END AS keadaan
          FROM akun k
          LEFT JOIN undangan n ON n.account_id = k.id
          LEFT JOIN tautan t ON t.account_id = k.id
          LEFT JOIN aktif f ON f.account_id = k.id
      )`;

    const scopeFilter = {
      needs_action: "keadaan IN ('never_sent', 'waiting', 'expired')",
      recently_active: "baru_aktif",
      all: "TRUE",
    }[query.data.scope];
    const searchFilter = `($3::text IS NULL
        OR full_name ILIKE '%' || $3 || '%'
        OR coalesce(employee_number, '') ILIKE '%' || $3 || '%')`;

    const [rows, total, summary] = await Promise.all([
      pool.query<ActivationMonitorRow>(
        `${commonSql}
         SELECT id AS "accountId", employee_number AS "employeeNumber", full_name AS "employeeName",
                unit_name AS "unitName", status, keadaan AS state, akun_sq_prepared AS "akunSqPrepared",
                invited_at AS "invitedAt", email_status AS "emailStatus", whatsapp_status AS "whatsappStatus",
                link_issued_at AS "linkIssuedAt", link_expires_at AS "linkExpiresAt",
                last_sent_at AS "lastSentAt", activated_at AS "activatedAt"
           FROM baris
          WHERE ${scopeFilter} AND ${searchFilter}
          -- Yang paling lama menggantung di atas; yang baru aktif diurutkan dari yang terbaru.
          ORDER BY ${query.data.scope === "recently_active" ? "activated_at DESC" : "menggantung_sejak ASC"}, id ASC
          LIMIT $4 OFFSET $5`,
        [...values, query.data.pageSize, pageOffset(query.data)],
      ),
      pool.query<{ total: number }>(
        `${commonSql} SELECT count(*)::int AS total FROM baris WHERE ${scopeFilter} AND ${searchFilter}`,
        values,
      ),
      pool.query<ActivationMonitorSummary>(
        `${commonSql}
         SELECT count(*)::int AS "employeesWithAccount",
                count(*) FILTER (WHERE keadaan = 'active')::int AS active,
                count(*) FILTER (WHERE keadaan = 'waiting')::int AS waiting,
                count(*) FILTER (WHERE keadaan = 'expired')::int AS expired,
                count(*) FILTER (WHERE keadaan = 'never_sent')::int AS "neverSent",
                count(*) FILTER (WHERE keadaan = 'blocked')::int AS blocked,
                count(*) FILTER (WHERE baru_aktif)::int AS "recentlyActive"
           FROM baris`,
        // Tanpa $3: angka ringkasnya sengaja menghitung seluruh pegawai berakun, bukan hasil
        // pencarian. "Berapa yang menggantung" tidak boleh berubah hanya karena HC mengetik nama.
        values.slice(0, 2),
      ),
    ]);

    return reply.send({
      rows: rows.rows.map((row) => ({
        ...row,
        invitedAt: row.invitedAt?.toISOString() ?? null,
        linkIssuedAt: row.linkIssuedAt?.toISOString() ?? null,
        linkExpiresAt: row.linkExpiresAt?.toISOString() ?? null,
        lastSentAt: row.lastSentAt?.toISOString() ?? null,
        activatedAt: row.activatedAt?.toISOString() ?? null,
      })),
      pagination: pagination(query.data, total.rows[0]?.total ?? 0),
      summary: summary.rows[0] ?? {
        employeesWithAccount: 0, active: 0, waiting: 0, expired: 0,
        neverSent: 0, blocked: 0, recentlyActive: 0,
      },
      recentlyActiveDays: RECENTLY_ACTIVE_DAYS,
      // AUTH-002-INVITE: layar ini menawarkan tombol yang sesuai modenya, seperti Akun & Akses.
      activationMethod: config.AUTH_MODE === "oidc" ? "invitation" : "link",
      // AUTH-MON-001: Kepala HC membaca daftar yang sama tetapi tidak mengirim apa pun. Layar
      // menyembunyikan tombolnya alih-alih menawarkan tindakan yang pasti dijawab 403 -- rutenya
      // sendiri tetap yang menolak, ini hanya supaya layarnya jujur.
      canManage: viewer.canManage,
    });
  });
}

function createInvitationService(pool: Pool, config: ApiConfig): ActivationInvitationService {
  const whatsapp = {
    sender: createWhatsAppSender(config),
    allowlist: whatsappAllowlist(config),
    device: config.KIRIM_DEVICE_HCIS,
    origin: publicOrigin(config),
  };
  if (config.AUTH_MODE !== "oidc") return new ActivationInvitationService(pool, null, whatsapp, undefined);
  const oidc = getOidcRuntimeConfig(config);
  const inviteUrl = staffActivationInviteUrl(config);
  const inviter = inviteUrl
    ? new SqHubStaffActivationClient(oidc.issuer, oidc.machineClientId, oidc.machineClientSecret, inviteUrl)
    : null;
  return new ActivationInvitationService(pool, inviter, whatsapp, oidc.issuer);
}

/** Klien Akun SQ untuk pembacaan saja; null di luar mode OIDC atau tanpa konfigurasi undangan. */
function createHubClient(config: ApiConfig): SqHubStaffActivationClient | null {
  if (config.AUTH_MODE !== "oidc") return null;
  const oidc = getOidcRuntimeConfig(config);
  const inviteUrl = staffActivationInviteUrl(config);
  if (!inviteUrl) return null;
  return new SqHubStaffActivationClient(oidc.issuer, oidc.machineClientId, oidc.machineClientSecret, inviteUrl);
}

function createActivationLinkService(pool: Pool, config: ApiConfig): ActivationLinkService {
  // AUTH-003-WA (keputusan owner 22 Des 2026): mesin yang sama yang sudah dipakai undangan dan
  // Kerja. Satu pesan per tekanan tombol; tidak ada jalur massal di sini.
  const whatsapp = {
    sender: createWhatsAppSender(config),
    allowlist: whatsappAllowlist(config),
    device: config.KIRIM_DEVICE_HCIS,
  };
  if (config.AUTH_MODE !== "oidc") return new ActivationLinkService(pool, null, publicOrigin(config), whatsapp);
  const oidc = getOidcRuntimeConfig(config);
  const inviteUrl = staffActivationInviteUrl(config);
  const hub = inviteUrl
    ? new SqHubStaffActivationClient(oidc.issuer, oidc.machineClientId, oidc.machineClientSecret, inviteUrl)
    : null;
  return new ActivationLinkService(pool, hub, publicOrigin(config), whatsapp);
}

/** Why a local activation link is refused, or null when local links are the activation path. */
export function localActivationLinkRefusal(
  authMode: string,
  principalType: string | undefined,
): { code: string; message: string } | null {
  if (authMode !== "oidc") return null;
  if (principalType === "EMPLOYEE") {
    return {
      code: "ACTIVATION_USES_INVITATION",
      message: "Akun pegawai diaktifkan dengan Kirim aktivasi (Akun SQ), bukan dengan tautan kata sandi HCIS.",
    };
  }
  return {
    code: "ACTIVATION_USES_AKUN_SQ",
    message:
      principalType === "FOUNDATION_BOARD"
        ? "HCIS memakai Akun SQ. Akun Organ Yayasan diaktifkan dengan memetakan Akun SQ-nya lalu mengubah status menjadi Aktif, bukan dengan tautan kata sandi HCIS."
        : "HCIS memakai Akun SQ, jadi tautan kata sandi HCIS tidak dibuat.",
  };
}
