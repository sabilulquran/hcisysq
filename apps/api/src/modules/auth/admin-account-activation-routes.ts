import type { AdminPermission } from "./permissions.js";
import { randomUUID } from "node:crypto";

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";

import { getOidcRuntimeConfig, type ApiConfig } from "../../config/env.js";
import { createWhatsAppSender, whatsappAllowlist } from "../meetings/whatsapp.js";
import { ActivationInvitationError, ActivationInvitationService } from "./activation-invitation.js";
import { ActivationLinkError, ActivationLinkService } from "./activation-link.js";
import { requirePermissionsFromCookie } from "./authorization.js";
import { publicOrigin } from "./csrf.js";
import { SqHubStaffActivationClient, staffActivationInviteUrl } from "./sq-hub-staff-activation.js";
import {
  AccountActivationError,
  AccountActivationService,
} from "./account-activation.js";
import {
  AuthError,
  AuthService,
  type AuthPrincipal,
} from "./service.js";

const accountIdSchema = z.object({ accountId: z.string().uuid() });
const boardAccountSchema = z.object({
  email: z.string().trim().email().max(254),
});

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

  app.post("/admin/access/board-accounts", async (request, reply) => {
    const principal = await authenticateAdmin(request, reply, "access.governance.manage");
    if (!principal) return;
    const body = boardAccountSchema.safeParse(request.body);
    if (!body.success) {
      return reply.status(400).send({
        code: "INVALID_BOARD_ACCOUNT_INPUT",
        message: "Email akun Organ Yayasan tidak valid.",
      });
    }

    const accountId = randomUUID();
    const email = body.data.email.toLowerCase();
    try {
      await pool.query(
        `INSERT INTO accounts (
          id, employee_id, email, principal_type, status
        ) VALUES ($1, NULL, $2, 'FOUNDATION_BOARD', 'invited')`,
        [accountId, email],
      );
    } catch (error) {
      const pgError = error as { code?: string };
      if (pgError.code === "23505") {
        return reply.status(409).send({
          code: "ACCOUNT_ALREADY_EXISTS",
          message: "Email tersebut sudah memiliki akun.",
        });
      }
      throw error;
    }

    await audit(pool, principal, "board.account.prepared", "account", accountId, {
      principalType: "FOUNDATION_BOARD",
      status: "invited",
    });
    reply.header("Cache-Control", "no-store");
    return reply.status(201).send({
      id: accountId,
      email,
      principalType: "FOUNDATION_BOARD",
      status: "invited",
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
  if (config.AUTH_MODE !== "oidc") return new ActivationLinkService(pool, null, publicOrigin(config));
  const oidc = getOidcRuntimeConfig(config);
  const inviteUrl = staffActivationInviteUrl(config);
  const hub = inviteUrl
    ? new SqHubStaffActivationClient(oidc.issuer, oidc.machineClientId, oidc.machineClientSecret, inviteUrl)
    : null;
  return new ActivationLinkService(pool, hub, publicOrigin(config));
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
