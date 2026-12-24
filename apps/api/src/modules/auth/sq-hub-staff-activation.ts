import * as oidc from "openid-client";
import { z } from "zod";

// AUTH-002-INVITE / SQ Hub HUB-IMPL-024: HCIS asks SQ Hub to prepare an employee's Akun SQ.
// Only the NIP and the asking HCIS account id are sent; SQ Hub reads name and e-mail from HCIS.

const inviteResponseSchema = z.object({
  identity: z.object({
    issuer: z.string().url().max(2048),
    subject: z.string().min(1).max(512),
  }),
  employeeId: z.string().regex(/^hcis:employee:[0-9a-f-]{36}$/i),
  credentialInitialization: z.enum(["sent", "already_complete", "required_action_pending"]),
  applicationAccess: z.enum(["granted", "already_active", "revoked"]),
});

export type StaffActivationInviteResult = z.infer<typeof inviteResponseSchema>;

// AUTH-003-WA / SQ Hub HUB-IMPL-027: the link HC sends over WhatsApp. HCIS never sees the token
// twice and never stores it: SQ Hub mints it, HCIS shows it once, HC pastes it.
/** Diekspor hanya untuk uji: inilah penjagaan yang harus tidak pernah menggagalkan jawaban. */
export const linkResponseSchema = z.object({
  url: z.string().url().max(2048),
  expiresAt: z.string().datetime(),
  expiresInHours: z.number().int().positive().max(168),
  /**
   * ACT-PAR-001: SQ Hub mengirim pasangan surelnya sendiri pada permintaan yang sama, dan di sini
   * ia mengatakan apa yang terjadi. Opsional supaya HCIS yang lebih baru tetap bekerja dengan SQ
   * Hub yang belum dirilis -- keduanya rilis terpisah, dan urutannya tidak dijamin.
   */
  email: z
    .object({
      status: z.enum(["sent", "failed", "not_applicable"]),
      // Alamatnya datang sudah tersamar dari SQ Hub. Di sini dipastikan lagi: yang tidak
      // bertanda samar dibuang menjadi null, bukan diteruskan ke layar. Satu bug di sisi sana
      // tidak boleh menjadi alamat utuh di layar HC.
      maskedEmail: z
        .string()
        .max(254)
        .nullable()
        .transform((value) => (value && value.includes("\u2022") ? value : null)),
    })
    // Apa pun selain bentuk di atas -- null, status baru, kunci yang hilang -- menjadi
    // `undefined`, **bukan** kegagalan parse. Ini bukan kerapian: tanpa `.catch` satu bentuk tak
    // terduga menggagalkan seluruh jawaban, padahal SQ Hub sudah menerbitkan tautannya dan sudah
    // mengirim surelnya. HC akan membaca "Akun SQ belum dapat dihubungi", menekan tombol lagi,
    // dan tekanan kedua itu menggugurkan tautan yang baru saja diterima pegawai.
    .optional()
    .catch(undefined),
});

export type StaffActivationLink = z.infer<typeof linkResponseSchema>;

const contactStatusResponseSchema = z.object({
  contacts: z.array(
    z.object({
      identitySubject: z.string().min(1).max(512),
      emailVerified: z.boolean(),
      emailPresent: z.boolean(),
      whatsappVerified: z.boolean(),
    }),
  ).max(200),
});

export type StaffContactStatus = z.infer<typeof contactStatusResponseSchema>["contacts"][number];

/**
 * HUB-IMPL-028: catatan kiriman surel milik Akun SQ. Isinya sudah tersamar di sana -- tidak ada
 * tautan, token, atau alamat utuh yang bisa sampai ke sini.
 */
const mailDeliverySchema = z.object({
  id: z.string().min(1).max(64),
  kind: z.enum(["activation", "email_verification", "test"]),
  toMasked: z.string().max(200),
  transport: z.enum(["smtp", "keycloak", "log"]),
  status: z.enum(["sent", "rejected", "failed", "handed_to_keycloak"]),
  serverReply: z.string().max(500).nullable(),
  errorCode: z.string().max(40).nullable(),
  occurredAt: z.string().min(1).max(40),
});

const mailDeliveriesResponseSchema = z.object({
  mode: z.string().min(1).max(40),
  deliveries: z.record(z.string(), z.array(mailDeliverySchema).max(20)),
});

export type StaffMailDelivery = z.infer<typeof mailDeliverySchema>;

/** SQ Hub answered with a stable refusal (4xx); `code` is SQ Hub's `error` value. */
export class StaffActivationRejectedError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(`SQ Hub refused the staff activation invite: ${code}`);
    this.name = "StaffActivationRejectedError";
  }
}

/** SQ Hub could not be reached or gave no usable answer; safe to retry later. */
export class StaffActivationUnavailableError extends Error {
  constructor(readonly reason: string) {
    super(`SQ Hub staff activation unavailable: ${reason}`);
    this.name = "StaffActivationUnavailableError";
  }
}

export interface StaffActivationInviter {
  invite(input: { employeeNumber: string; accountId: string }): Promise<StaffActivationInviteResult>;
}

export interface StaffActivationLinkMaker {
  requestLink(input: {
    employeeNumber: string;
    identitySubject: string;
    whatsapp: string;
    accountId: string;
  }): Promise<StaffActivationLink>;
  contactStatus(identitySubjects: string[]): Promise<StaffContactStatus[]>;
}

const ERROR_CODE = /^[A-Z][A-Z0-9_]{1,63}$/;

/** Rejects once `ms` have passed, whatever the work is still waiting on. */
async function withDeadline<T>(ms: number, work: () => Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("deadline")), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export class SqHubStaffActivationClient implements StaffActivationInviter, StaffActivationLinkMaker {
  private configurationPromise: Promise<oidc.Configuration> | null = null;
  private readonly issuer: string;

  constructor(
    issuer: string,
    private readonly machineClientId: string,
    private readonly machineClientSecret: string,
    private readonly inviteUrl: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.issuer = issuer.replace(/\/$/, "");
  }

  async invite(input: { employeeNumber: string; accountId: string }): Promise<StaffActivationInviteResult> {
    const body = await this.post(this.inviteUrl, {
      employeeNumber: input.employeeNumber,
      requestedBy: { accountId: input.accountId },
    });
    const parsed = inviteResponseSchema.safeParse(body);
    if (!parsed.success) throw new StaffActivationUnavailableError("invalid_response");
    return parsed.data;
  }

  /** AUTH-003-WA: one activation link for HC to paste into WhatsApp, minted by Akun SQ. */
  async requestLink(input: {
    employeeNumber: string;
    identitySubject: string;
    whatsapp: string;
    accountId: string;
  }): Promise<StaffActivationLink> {
    const body = await this.post(this.siblingUrl("link"), {
      employeeNumber: input.employeeNumber,
      identitySubject: input.identitySubject,
      whatsapp: input.whatsapp,
      requestedBy: { accountId: input.accountId },
    });
    const parsed = linkResponseSchema.safeParse(body);
    if (!parsed.success) throw new StaffActivationUnavailableError("invalid_response");
    return parsed.data;
  }

  /** AUTH-003-WA: which of an account's two contacts Akun SQ has seen proved. */
  async contactStatus(identitySubjects: string[]): Promise<StaffContactStatus[]> {
    if (identitySubjects.length === 0) return [];
    const body = await this.post(this.siblingUrl("contact-status"), { identitySubjects }, 5_000);
    const parsed = contactStatusResponseSchema.safeParse(body);
    if (!parsed.success) throw new StaffActivationUnavailableError("invalid_response");
    return parsed.data.contacts;
  }

  /** AUTH-003-WA lanjutan: kenapa surel aktivasi tidak sampai, dibaca dari panel HC. */
  async mailDeliveries(
    identitySubjects: string[],
    perSubject = 5,
  ): Promise<{ mode: string; deliveries: Record<string, StaffMailDelivery[]> }> {
    if (identitySubjects.length === 0) return { mode: "keycloak", deliveries: {} };
    const body = await this.post(
      this.siblingUrl("mail-deliveries"),
      { identitySubjects, perSubject },
      5_000,
    );
    const parsed = mailDeliveriesResponseSchema.safeParse(body);
    if (!parsed.success) throw new StaffActivationUnavailableError("invalid_response");
    return parsed.data;
  }

  private siblingUrl(name: string): string {
    return new URL(`/internal/v1/staff-activation/${name}`, new URL(this.inviteUrl).origin).toString();
  }

  private async post(url: string, payload: unknown, timeoutMs = 30_000): Promise<unknown> {
    let accessToken: string;
    try {
      // The deadline covers the Keycloak round trips too, not only the call to SQ Hub. Without it
      // a Keycloak that accepts a connection and never answers would hold the caller forever --
      // and one caller is the admin access page, which asks for contact status on every load.
      accessToken = await withDeadline(timeoutMs, async () => {
        const configuration = await this.getConfiguration();
        const tokens = await oidc.clientCredentialsGrant(configuration);
        if (!tokens.access_token) throw new Error("no access token");
        return tokens.access_token;
      });
    } catch {
      throw new StaffActivationUnavailableError("machine_token");
    }

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "POST",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        redirect: "error",
        // SQ Hub calls HCIS and Keycloak (and Keycloak sends mail) before answering.
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new StaffActivationUnavailableError("network");
    }

    if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
      const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
      const code = typeof body?.error === "string" && ERROR_CODE.test(body.error) ? body.error : `HTTP_${response.status}`;
      throw new StaffActivationRejectedError(response.status, code);
    }
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
      const code = typeof body?.error === "string" && ERROR_CODE.test(body.error) ? body.error : `http_${response.status}`;
      throw new StaffActivationUnavailableError(code);
    }
    return await response.json().catch(() => null);
  }

  private async getConfiguration(): Promise<oidc.Configuration> {
    if (!this.configurationPromise) {
      this.configurationPromise = oidc
        .discovery(new URL(this.issuer), this.machineClientId, this.machineClientSecret)
        .catch((error: unknown) => {
          this.configurationPromise = null;
          throw error;
        });
    }
    return this.configurationPromise;
  }
}

/** SQ Hub serves /internal/v1/* at its origin, like the application-access check. */
export function staffActivationInviteUrl(config: {
  SQ_HUB_APPLICATION_ACCESS_URL?: string | undefined;
  SQ_HUB_STAFF_ACTIVATION_URL?: string | undefined;
}): string | null {
  if (config.SQ_HUB_STAFF_ACTIVATION_URL) return config.SQ_HUB_STAFF_ACTIVATION_URL;
  if (!config.SQ_HUB_APPLICATION_ACCESS_URL) return null;
  return new URL("/internal/v1/staff-activation/invite", new URL(config.SQ_HUB_APPLICATION_ACCESS_URL).origin).toString();
}
