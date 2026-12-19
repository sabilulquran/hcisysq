import { randomUUID } from "node:crypto";

import type { Pool } from "pg";

import { maskWhatsAppNumber, normalizeWhatsAppNumber } from "../meetings/whatsapp.js";
import {
  StaffActivationRejectedError,
  StaffActivationUnavailableError,
  type StaffActivationLinkMaker,
} from "./sq-hub-staff-activation.js";
import type { AuthPrincipal } from "./service.js";

/**
 * AUTH-003-WA — the activation link HC sends over WhatsApp when the e-mail does not arrive.
 *
 * Owner decision 2026-12-18: the button stays here, in the HC panel, but the link the employee
 * opens is an Akun SQ link. So HCIS asks SQ Hub for one, shows it once, and keeps nothing: the
 * token, the page where the password is typed, and the write to Keycloak all live in Akun SQ
 * (SQ Hub HUB-IMPL-027). HCIS never revives its own `password_hash` activation path.
 *
 * Sending is manual, one employee at a time, by HC. HCIS prepares the message; it never sends it.
 */

export class ActivationLinkError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ActivationLinkError";
  }
}

interface LinkAccountRow {
  id: string;
  principalType: "EMPLOYEE" | "FOUNDATION_BOARD" | "SUPER_ADMIN";
  status: "invited" | "active" | "suspended" | "inactive";
  identitySubject: string | null;
  employeeId: string | null;
  employeeNumber: string | null;
  fullName: string | null;
  phone: string | null;
  employeeStatus: "active" | "inactive" | "resigned" | null;
}

export interface ActivationLinkResult {
  url: string;
  expiresAt: string;
  expiresInHours: number;
  maskedPhone: string;
  message: string;
}

const HUB_REFUSAL_MESSAGES: Record<string, string> = {
  PASSWORD_ALREADY_SET:
    "Akun SQ pegawai ini sudah punya kata sandi, jadi tautan baru tidak dibuat. Bila pegawai lupa kata sandinya, pakai alur lupa kata sandi Akun SQ.",
  EMPLOYEE_IDENTITY_CONFLICT:
    "Akun SQ yang tercatat di HCIS tidak cocok dengan NIP pegawai ini. Minta Admin Platform memeriksanya di Admin SQ.",
  STAFF_NOT_FOUND:
    "Akun SQ pegawai ini tidak ditemukan atau sedang dinonaktifkan. Kirim aktivasi dulu, atau minta Admin Platform memeriksanya.",
};

/**
 * The message HC copies. The hours come from SQ Hub's own answer, never from a number typed here,
 * so the text can never promise a different lifetime from the one the link really has.
 */
export function activationLinkMessage(input: {
  fullName: string;
  employeeNumber: string;
  url: string;
  expiresInHours: number;
  origin: string | null;
}): string {
  const hcis = input.origin ?? "HCIS Yayasan Sabilul Qur'an";
  return [
    `Assalamu'alaikum, ${input.fullName}.`,
    "",
    "Akun HCIS Yayasan Sabilul Qur'an Anda sudah disiapkan.",
    "",
    `1. Buka tautan ini untuk membuat kata sandi Akun SQ Anda: ${input.url}`,
    `   Tautan berlaku ${input.expiresInHours} jam dan hanya bisa dipakai satu kali.`,
    `2. Setelah itu masuk ke HCIS di ${hcis} dengan NIP ${input.employeeNumber} dan kata sandi baru Anda.`,
    "",
    "Tautan ini khusus untuk Anda. Jangan diteruskan kepada siapa pun.",
  ].join("\n");
}

export class ActivationLinkService {
  constructor(
    private readonly pool: Pool,
    private readonly hub: StaffActivationLinkMaker | null,
    private readonly origin: string | null,
  ) {}

  async create(accountId: string, actor: AuthPrincipal): Promise<ActivationLinkResult> {
    if (!this.hub) {
      throw new ActivationLinkError(
        503,
        "ACTIVATION_LINK_UNCONFIGURED",
        "HCIS belum tersambung ke Akun SQ untuk membuat tautan aktivasi.",
      );
    }
    const account = await this.loadAccount(accountId);
    assertLinkable(account);

    const phone = normalizeWhatsAppNumber(account.phone);
    if (!phone) {
      throw new ActivationLinkError(
        409,
        "EMPLOYEE_PHONE_MISSING",
        "Nomor WhatsApp pegawai belum terisi. Tautan ini hanya boleh dikirim ke nomor pegawai itu sendiri, jadi nomornya harus ada lebih dulu.",
      );
    }

    let link: Awaited<ReturnType<StaffActivationLinkMaker["requestLink"]>>;
    try {
      link = await this.hub.requestLink({
        employeeNumber: account.employeeNumber!,
        identitySubject: account.identitySubject!,
        whatsapp: phone,
        accountId: actor.id,
      });
    } catch (error) {
      if (error instanceof StaffActivationRejectedError) {
        throw new ActivationLinkError(
          error.status === 404 ? 409 : error.status,
          error.code,
          HUB_REFUSAL_MESSAGES[error.code] ??
            "Akun SQ menolak membuat tautan aktivasi untuk akun ini.",
        );
      }
      if (error instanceof StaffActivationUnavailableError) {
        throw new ActivationLinkError(
          503,
          "SQ_HUB_UNAVAILABLE",
          "Akun SQ belum dapat dihubungi. Coba lagi beberapa saat lagi.",
        );
      }
      throw error;
    }

    // The link itself is never audited: it is a credential for as long as it lives. What is kept
    // is who made one, for whom, to which masked number, and when it dies.
    await this.pool.query(
      `INSERT INTO access_audit_events (id, actor_account_id, action, entity_type, entity_id, payload)
       VALUES ($1, $2, 'account.activation.link.issued', 'account', $3, $4::jsonb)`,
      [
        randomUUID(),
        actor.id,
        account.id,
        JSON.stringify({
          channel: "whatsapp",
          maskedPhone: maskWhatsAppNumber(phone),
          expiresAt: link.expiresAt,
        }),
      ],
    );

    return {
      url: link.url,
      expiresAt: link.expiresAt,
      expiresInHours: link.expiresInHours,
      maskedPhone: maskWhatsAppNumber(phone),
      message: activationLinkMessage({
        fullName: account.fullName ?? "Bapak/Ibu",
        employeeNumber: account.employeeNumber!,
        url: link.url,
        expiresInHours: link.expiresInHours,
        origin: this.origin,
      }),
    };
  }

  private async loadAccount(accountId: string): Promise<LinkAccountRow> {
    const row = (
      await this.pool.query<LinkAccountRow>(
        `SELECT a.id, a.principal_type AS "principalType", a.status,
                a.identity_subject AS "identitySubject",
                e.id AS "employeeId", e.employee_number AS "employeeNumber",
                e.full_name AS "fullName", e.phone, e.status AS "employeeStatus"
           FROM accounts a
           LEFT JOIN employees e ON e.id = a.employee_id
          WHERE a.id = $1`,
        [accountId],
      )
    ).rows[0];
    if (!row) throw new ActivationLinkError(404, "ACCOUNT_NOT_FOUND", "Akun tidak ditemukan.");
    return row;
  }
}

function assertLinkable(account: LinkAccountRow) {
  if (account.principalType !== "EMPLOYEE") {
    throw new ActivationLinkError(
      409,
      "ACTIVATION_LINK_EMPLOYEE_ONLY",
      "Tautan aktivasi WhatsApp hanya untuk akun pegawai. Akun Organ Yayasan memakai alur pemetaan Akun SQ.",
    );
  }
  if (account.status !== "invited") {
    throw new ActivationLinkError(
      409,
      "ACCOUNT_NOT_INVITED",
      "Tautan aktivasi hanya untuk akun yang masih berstatus Disiapkan.",
    );
  }
  if (!account.employeeId || account.employeeStatus !== "active") {
    throw new ActivationLinkError(409, "EMPLOYEE_NOT_ACTIVE", "Tautan aktivasi hanya untuk pegawai yang masih aktif.");
  }
  if (!account.employeeNumber) {
    throw new ActivationLinkError(
      409,
      "EMPLOYEE_NUMBER_MISSING",
      "NIP pegawai belum terisi. Akun SQ memakai NIP sebagai nama pengguna.",
    );
  }
  if (!account.identitySubject) {
    // "Kirim aktivasi" is what creates the Akun SQ; without it there is nothing to set a password on.
    throw new ActivationLinkError(
      409,
      "AKUN_SQ_NOT_PREPARED",
      "Akun SQ pegawai ini belum disiapkan. Tekan Kirim aktivasi lebih dulu, lalu buat tautannya bila emailnya tidak sampai.",
    );
  }
}
