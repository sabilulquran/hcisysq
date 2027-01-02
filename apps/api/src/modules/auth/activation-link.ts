import { createHash, randomUUID } from "node:crypto";

import type { Pool } from "pg";

import {
  WhatsAppRejectedError,
  WhatsAppRetryableError,
  maskWhatsAppNumber,
  normalizeWhatsAppNumber,
  type WhatsAppSender,
} from "../notifications/whatsapp.js";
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
 * Pengirimannya otomatis sejak keputusan owner 22 Des 2026, kata-katanya: "yg wa aktivasi kenapa
 * dibuat copas manual ngga otomatis". Satu pegawai per tekanan tombol -- owner melarang kiriman
 * massal, dan tidak ada satu pun jalan di sini yang mengirim ke lebih dari satu orang.
 *
 * Kiriman otomatis **lebih aman** daripada salin-tempel, bukan sekadar lebih enak. Tautan itu
 * kredensial: ia membuat kata sandi Akun SQ siapa pun yang memegangnya. Pada alur salin-tempel ia
 * melewati layar HC, papan klip, dan jendela WhatsApp Web -- tiga tempat yang tidak satu pun bisa
 * dijamin HCIS. Pada alur otomatis tidak ada manusia yang pernah memegangnya: HCIS menerimanya
 * dari Akun SQ, menyerahkannya ke Kirim, dan melupakannya. Karena itu jawaban rute ini **tidak
 * memuat tautan sama sekali** ketika pengiriman berhasil.
 *
 * Salin manual tetap ada, tetapi hanya sebagai jalan cadangan ketika Kirim menolak, tidak dapat
 * dihubungi, atau nomor pegawai tidak ada -- dan selalu dengan alasannya dikatakan.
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

/**
 * Hasil penekanan tombol. `delivery` memutuskan apa lagi yang ada di dalamnya.
 *
 * `"handed_to_kirim"`: Kirim **menerima** pesannya (HTTP 202 = masuk antrean). `url` dan `message`
 * **tidak ada** -- itulah inti keputusan owner 22 Des 2026.
 *
 * Namanya sengaja bukan `"sent"`. Yang diketahui HCIS hanyalah Kirim menerima antrean; apakah
 * pesannya sampai ke WhatsApp pegawai tidak terlihat dari sini sama sekali, dan Kirim membuang
 * pesan yang tidak terkirim sampai `kedaluwarsa` tanpa memberi tahu siapa pun. Ini konflasi yang
 * sama persis dengan "diterima server surat" vs "sampai ke kotak masuk" pada jalur surel; menyebut
 * keduanya sama di sinilah yang akan membuat HC berhenti mencari ketika pegawai tidak menerima apa
 * pun.
 *
 * `"manual"`: pengiriman tidak terjadi sama sekali, alasannya ada di `reason`, dan tautan beserta
 * pesannya dikembalikan supaya HC bisa menempelnya sendiri sebagai jalan cadangan.
 */
/**
 * ACT-PAR-001: apa yang terjadi pada pasangan surel dari tautan ini. SQ Hub mengirimnya pada
 * permintaan yang sama, jadi HC harus melihat keduanya, bukan hanya WhatsApp-nya.
 *
 * `unknown` berarti SQ Hub yang menjawab belum mengenal pengiriman paralel -- keduanya dirilis
 * terpisah, jadi keadaan itu nyata dan tidak boleh ditampilkan sebagai "tidak terkirim".
 */
export interface PasanganSurel {
  status: "sent" | "failed" | "not_applicable" | "unknown";
  maskedEmail: string | null;
}

export type ActivationLinkResult =
  | {
      delivery: "handed_to_kirim";
      expiresAt: string;
      expiresInHours: number;
      maskedPhone: string;
      email: PasanganSurel;
      url?: undefined;
      message?: undefined;
      reason?: undefined;
      reasonCode?: undefined;
    }
  | {
      delivery: "manual";
      expiresAt: string;
      expiresInHours: number;
      maskedPhone: string;
      email: PasanganSurel;
      url: string;
      message: string;
      /** Kalimat untuk HC: mengapa pesannya tidak terkirim sendiri. */
      reason: string;
      /** Kode singkat untuk uji dan audit; bukan untuk ditampilkan. */
      reasonCode: string;
    };

/** Kirim SQ, sebagaimana dipakai jalur ini. Sekecil yang dipakai, supaya mudah digantikan di uji. */
export interface ActivationWhatsApp {
  sender: WhatsAppSender;
  /** null berarti setiap nomor boleh menerima; selain itu NIP yang boleh (CAL-001 K-17). */
  allowlist: ReadonlySet<string> | null;
  device?: string | undefined;
}

const ALASAN_MANUAL: Record<string, string> = {
  WHATSAPP_DRY_RUN:
    "HCIS belum tersambung ke Kirim pada environment ini, jadi pesannya tidak benar-benar terkirim. Salin dan kirim sendiri lewat WhatsApp.",
  WHATSAPP_NOT_ALLOWLISTED:
    "Nomor pegawai ini belum termasuk daftar penerima WhatsApp yang diizinkan. Salin dan kirim sendiri, lalu minta Admin Platform membuka daftarnya.",
  WHATSAPP_REJECTED:
    "Kirim menolak pesannya, jadi pegawai ini belum menerima apa pun. Salin dan kirim sendiri lewat WhatsApp.",
  WHATSAPP_UNAVAILABLE:
    "Kirim belum dapat dihubungi, jadi pegawai ini belum menerima apa pun. Salin dan kirim sendiri, atau coba lagi nanti.",
};

const HUB_REFUSAL_MESSAGES: Record<string, string> = {
  PASSWORD_ALREADY_SET:
    "Akun SQ pegawai ini sudah punya kata sandi, jadi tautan baru tidak dibuat. Bila pegawai lupa kata sandinya, pakai alur lupa kata sandi Akun SQ.",
  EMPLOYEE_IDENTITY_CONFLICT:
    "Akun SQ yang tercatat di HCIS tidak cocok dengan NIP pegawai ini. Minta Admin Platform memeriksanya di Admin SQ.",
  STAFF_NOT_FOUND:
    "Akun SQ pegawai ini tidak ditemukan atau sedang dinonaktifkan. Kirim aktivasi dulu, atau minta Admin Platform memeriksanya.",
};

/**
 * Pesan yang diterima pegawai. Jamnya berasal dari jawaban Akun SQ sendiri, tidak pernah dari
 * angka yang diketik di sini, sehingga teksnya tidak mungkin menjanjikan umur yang berbeda dari
 * umur tautan yang sebenarnya.
 *
 * **Satu pesan saja, dan pesan ini tidak menyuruh membuka email.** Keputusan owner 22 Des 2026:
 * kalau tautannya sudah ada di WhatsApp, menyuruh orang membuka email justru mengirimnya ke
 * tempat yang mungkin kosong -- itulah keluhan yang memulai pekerjaan ini. Baris terakhir
 * menjawab pesan undangan yang mungkin sudah lebih dulu sampai dan menyebut email.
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
    "",
    // ACT-PAR-001: kalimat ini dulu berbunyi "bila Anda pernah menerima pesan yang menyuruh
    // membuka email dari Akun SQ, abaikan saja". Itu ditulis (22 Des 2026) ketika surelnya adalah
    // undangan lama yang sudah basi. Sejak pengiriman paralel, surel dengan tautan yang masih
    // hidup berangkat pada saat yang sama -- menyuruh pegawai mengabaikannya akan meniadakan
    // separuh dari yang baru saja dibangun.
    "Surel berisi tautan serupa mungkin juga Anda terima. Pakai salah satu saja: yang Anda buka lebih dulu yang berlaku, dan satunya otomatis mati.",
  ].join("\n");
}

export class ActivationLinkService {
  constructor(
    private readonly pool: Pool,
    private readonly hub: StaffActivationLinkMaker | null,
    private readonly origin: string | null,
    private readonly whatsapp: ActivationWhatsApp | null = null,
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
    const auditId = randomUUID();
    await this.pool.query(
      `INSERT INTO access_audit_events (id, actor_account_id, action, entity_type, entity_id, payload)
       VALUES ($1, $2, 'account.activation.link.issued', 'account', $3, $4::jsonb)`,
      [
        auditId,
        actor.id,
        account.id,
        JSON.stringify({
          channel: "whatsapp",
          maskedPhone: maskWhatsAppNumber(phone),
          expiresAt: link.expiresAt,
        }),
      ],
    );

    const message = activationLinkMessage({
      fullName: account.fullName ?? "Bapak/Ibu",
      employeeNumber: account.employeeNumber!,
      url: link.url,
      expiresInHours: link.expiresInHours,
      origin: this.origin,
    });
    const masked = maskWhatsAppNumber(phone);
    const kirim = await this.kirimkan({
      employeeNumber: account.employeeNumber!,
      accountId: account.id,
      phone,
      text: message,
      url: link.url,
      expiresAt: link.expiresAt,
    });

    // Yang dicatat: diserahkan atau tidak, dan kalau tidak, mengapa. Tautannya tidak pernah -- ia
    // kredensial selama ia hidup, dan catatan audit hidup jauh lebih lama.
    //
    // Galatnya ditelan dengan sengaja. Baris ini berjalan **sesudah** pesannya benar-benar
    // diserahkan ke Kirim; melemparkan galat DB di sini akan menjawab 500 atas pengiriman yang
    // sudah terjadi, lalu HC menekan tombol lagi -- dan tekanan kedua menggugurkan tautan yang
    // baru saja diterima pegawai. Catatan audit yang hilang jauh lebih murah daripada itu.
    try {
      await this.pool.query(
        `UPDATE access_audit_events
            SET payload = payload || $2::jsonb
          WHERE id = $1`,
        [
          auditId,
          JSON.stringify({
            ...(kirim.ok ? { delivery: "handed_to_kirim" } : { delivery: "manual", reasonCode: kirim.code }),
            // ACT-PAR-001: dua saluran dibuka, jadi audit yang hanya menyebut `channel:
            // "whatsapp"` mengecilkan apa yang terjadi. Statusnya saja -- alamatnya, bahkan yang
            // tersamar, tidak pernah masuk ke audit.
            emailPair: link.email?.status ?? "unknown",
          }),
        ],
      );
    } catch {
      // Sengaja diam: lihat alasannya di atas.
    }

    const dasar = {
      expiresAt: link.expiresAt,
      expiresInHours: link.expiresInHours,
      maskedPhone: masked,
      // ACT-PAR-001: SQ Hub yang lebih lama tidak menyebut pasangan surelnya sama sekali. Itu
      // bukan "tidak terkirim", jadi jangan dilaporkan begitu.
      // `satisfies`, bukan `as`: bila enum di `linkResponseSchema` bertambah nilai, baris ini
      // harus gagal dikompilasi. Itu justru sinyal yang dicari; `as` menghapusnya.
      email: link.email ?? ({ status: "unknown", maskedEmail: null } satisfies PasanganSurel),
    };
    if (kirim.ok) return { delivery: "handed_to_kirim", ...dasar };
    return {
      delivery: "manual",
      ...dasar,
      url: link.url,
      message,
      reason: ALASAN_MANUAL[kirim.code] ?? ALASAN_MANUAL.WHATSAPP_UNAVAILABLE!,
      reasonCode: kirim.code,
    };
  }

  /**
   * Satu pesan, satu pegawai. Tidak ada jalan di sini yang mengirim ke lebih dari satu orang.
   *
   * Tidak pernah melempar: setiap kegagalan menjadi jalan cadangan salin-manual dengan alasannya,
   * karena tautannya sudah dibuat dan tautan sebelumnya sudah gugur. Melempar di sini berarti HC
   * kehilangan satu-satunya salinan tautan yang masih hidup.
   */
  private async kirimkan(input: {
    employeeNumber: string;
    accountId: string;
    phone: string;
    text: string;
    url: string;
    expiresAt: string;
  }): Promise<{ ok: true } | { ok: false; code: string }> {
    if (!this.whatsapp) return { ok: false, code: "WHATSAPP_DRY_RUN" };
    const { sender, allowlist, device } = this.whatsapp;
    if (allowlist && !allowlist.has(input.employeeNumber)) return { ok: false, code: "WHATSAPP_NOT_ALLOWLISTED" };
    try {
      const hasil = await sender.send({
        ...(device ? { device } : {}),
        to: input.phone,
        text: input.text,
        expiresAt: input.expiresAt,
        // Tanpa data pribadi, seperti setiap ref Kirim: id akun, bukan NIP atau nomor.
        ref: `auth003:${input.accountId}:activation-link`,
        // Diturunkan dari tautannya. Jalur yang benar-benar memakainya: `KirimWhatsAppSender`
        // mengulang satu kali dengan token baru ketika Kirim menjawab 401, dan pengulangan itu
        // membawa permintaan yang sama persis -- tanpa kunci ini, satu token yang kebetulan
        // kedaluwarsa akan membuat pegawai menerima dua pesan. Tiap penekanan tombol meminta
        // tautan baru ke Akun SQ, jadi dua penekanan tidak pernah berbagi kunci.
        idempotencyKey: createHash("sha256").update(input.url).digest("hex").slice(0, 32),
      });
      // Adapter `log` tidak mengirim apa pun. Mengatakannya "terkirim" akan membuat HC mengira
      // pegawai sudah menerima tautannya, lalu menunggu sesuatu yang tidak pernah datang.
      return hasil.dryRun ? { ok: false, code: "WHATSAPP_DRY_RUN" } : { ok: true };
    } catch (error) {
      if (error instanceof WhatsAppRejectedError) return { ok: false, code: "WHATSAPP_REJECTED" };
      if (error instanceof WhatsAppRetryableError) return { ok: false, code: "WHATSAPP_UNAVAILABLE" };
      // Penutup terakhir, dan ia harus ada supaya janji "tidak pernah melempar" di atas benar.
      // Jalur nyata yang lolos dua pemeriksaan di atas: `getToken()` membaca badan 200 dengan
      // `response.json()` tanpa pembungkus, jadi balasan non-JSON -- halaman HTML dari proxy,
      // badan kosong -- melempar SyntaxError telanjang. Dibiarkan naik, rute menjawab 500
      // sementara tautannya sudah dibuat dan sudah menggugurkan tautan sebelumnya: HC kehilangan
      // satu-satunya salinan tautan yang masih hidup, persis akibat yang hendak dicegah di sini.
      return { ok: false, code: "WHATSAPP_UNAVAILABLE" };
    }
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
