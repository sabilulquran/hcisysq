import { z } from "zod";

import { assertGateCookieName, DEFAULT_GATE_COOKIE_NAME } from "../modules/auth/gate.js";
import { deriveLauncherUrl } from "../modules/auth/launcher.js";

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    HOST: z.string().min(1).default("127.0.0.1"),
    PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    DATABASE_URL: z.string().min(1),
    ADMS_INGRESS_HOST: z.string().trim().min(1).optional(),
    AUTH_MODE: z.enum(["local", "oidc"]).default("local"),
    AUTH_ENCRYPTION_KEY: z.string().regex(/^[a-fA-F0-9]{64}$/).optional(),
    AUTH_SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(8),
    BIOMETRIC_COLLECTION_ENABLED: z.enum(["0", "1"]).optional(),
    MOBILE_ATTENDANCE_ENABLED: z.enum(["0", "1"]).optional(),
    BIOMETRIC_ACTIVE_KEY_ID: z.preprocess(
      (value) => value === "" ? undefined : value,
      z.string().trim().regex(/^[A-Za-z0-9._-]{1,80}$/).optional(),
    ),
    BIOMETRIC_ENCRYPTION_KEYS: z.preprocess(
      (value) => value === "" ? undefined : value,
      z.string().min(1).optional(),
    ),
    /**
     * SQ-GATE (HUB-IMPL-025 §3): the name of the shared marker cookie. Configurable because the
     * marker is shared by domain and not by deployment — HCIS staging on
     * `hcis-staging.sabilulquran.or.id` writes into the same parent domain as production, and two
     * unrelated SSO sessions under one cookie name revoke each other without end. Every
     * application of one environment uses the same name; two environments on one parent domain
     * use different ones. A `__Host-`/`__Secure-` name is refused: the browser would drop the
     * cookie in silence and the gate would see nothing, for ever.
     */
    HCIS_GATE_COOKIE_NAME: z
      .string()
      .trim()
      .min(1)
      .default(DEFAULT_GATE_COOKIE_NAME)
      .superRefine((value, ctx) => {
        try {
          assertGateCookieName(value);
        } catch (error) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: (error as Error).message });
        }
      }),
    OIDC_ISSUER: z.string().url().optional(),
    OIDC_CLIENT_ID: z.string().trim().min(1).optional(),
    OIDC_CLIENT_SECRET: z.string().min(1).optional(),
    OIDC_REDIRECT_URI: z.string().url().optional(),
    OIDC_POST_LOGOUT_REDIRECT_URI: z.string().url().optional(),
    SQ_HUB_APPLICATION_ACCESS_URL: z.string().url().optional(),
    // AUTH-013: optional; by default derived from SQ_HUB_APPLICATION_ACCESS_URL (.../check -> .../launcher).
    SQ_HUB_APPLICATION_LAUNCHER_URL: z.preprocess(
      (value) => value === "" ? undefined : value,
      z.string().url().optional(),
    ),
    SQ_HUB_MACHINE_CLIENT_ID: z.string().trim().min(1).optional(),
    SQ_HUB_MACHINE_CLIENT_SECRET: z.string().min(1).optional(),
    // AUTH-002-INVITE: optional; by default SQ Hub origin of SQ_HUB_APPLICATION_ACCESS_URL + /internal/v1/staff-activation/invite.
    SQ_HUB_STAFF_ACTIVATION_URL: z.preprocess(
      (value) => value === "" ? undefined : value,
      z.string().url().optional(),
    ),
    ORG_DIRECTORY_EXPORT_ENABLED: z.enum(["0", "1"]).default("0"),
    /**
     * KERJA-IMPL-002 §7.1 (keputusan owner 10 Desember 2026): memancarkan nomor WhatsApp
     * pegawai di snapshot Organization Directory, supaya Kerja SQ bisa mengirim pengingat
     * tanpa menyimpan buku nomornya sendiri. Namanya mengikuti spesifikasi lintas repository
     * itu, bukan awalan ORG_DIRECTORY_ di sekitarnya.
     *
     * Bawaannya mati, dan hanya boleh dinyalakan setelah rilis SQ Hub yang menerima medan
     * `whatsappNumber` hidup di production. Skema pembacanya `.strict()`: memancarkannya
     * lebih awal menolak seluruh snapshot dan menghentikan sinkronisasi Direktori untuk
     * setiap aplikasi, bukan hanya nomornya.
     */
    HCIS_DIRECTORY_PUBLISH_WHATSAPP: z.enum(["0", "1"]).default("0"),
    // REIMB-001 D-11 DRAFT: recording a reimbursement as paid through payroll. Stays off until the
    // owner makes PAY-003 the official payslip path (docs/domain/reimbursement.md §9).
    REIMBURSEMENT_PAYROLL_HANDOFF_ENABLED: z.enum(["0", "1"]).default("0"),
    // LOAN-001 Package 2 DRAFT: PAY-003 proposes LOAN-001 instalments as period deductions.
    // Stays off until the owner makes PAY-003 the official payslip path (employee-loans.md §9).
    LOAN_PAYROLL_DEDUCTION_ENABLED: z.enum(["0", "1"]).default("0"),
    /**
     * LEAVE-003 R2 DRAFT: the day the Cuti Tahunan usage limit moves from 3 working days per
     * three-month period to 6 working days per calendar semester, read against the **leave** date.
     * Unset — the shipped default, production included — keeps the three-month rule in force for
     * every date, so the new rule cannot start without the owner naming a date
     * (`docs/domain/leave-policy-ysq.md` §"LEAVE-003 R2"). The proposal on record is 2027-01-01.
     */
    ANNUAL_LEAVE_SEMESTER_QUOTA_EFFECTIVE_FROM: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z
        .string()
        .trim()
        .regex(/^\d{4}-\d{2}-\d{2}$/, "ANNUAL_LEAVE_SEMESTER_QUOTA_EFFECTIVE_FROM must be YYYY-MM-DD")
        .optional(),
    ),
    ORG_DIRECTORY_TOKEN_ISSUER: z.preprocess(
      (value) => value === "" ? undefined : value,
      z.string().url().optional(),
    ),
    ORG_DIRECTORY_TOKEN_AUDIENCE: z.preprocess(
      (value) => value === "" ? undefined : value,
      z.string().trim().min(1).optional(),
    ),
    ORG_DIRECTORY_ALLOWED_CLIENTS: z.preprocess(
      (value) => value === "" ? undefined : value,
      z.string().trim().min(1).optional(),
    ),
    ORG_DIRECTORY_REQUIRED_SCOPE: z.string().trim().min(1).default("organization-directory.read"),
    // AUTH-014 F4 (§2.2): the SQ Hub role-administration channel. Ships switched off; F5 turns it
    // on only after SQ Hub and Keycloak are ready. The machine client is deliberately NOT the one
    // that holds manage-users, so one leaked secret does not open both.
    HCIS_ROLE_ADMIN_ENABLED: z.enum(["0", "1"]).default("0"),
    HCIS_ROLE_ADMIN_TOKEN_ISSUER: z.preprocess((value) => value === "" ? undefined : value, z.string().url().optional()),
    HCIS_ROLE_ADMIN_TOKEN_AUDIENCE: z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).optional()),
    HCIS_ROLE_ADMIN_ALLOWED_CLIENTS: z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).optional()),
    HCIS_ROLE_ADMIN_ACTOR_AUDIENCE: z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).optional()),
    // §2.2: one click in the Hub. Short, because the assertion is a bearer: anyone who captures
    // one can act in that person name until it ages out (see the gap recorded in §2.11).
    HCIS_ROLE_ADMIN_ACTOR_MAX_AGE_SECONDS: z.coerce.number().int().min(30).max(300).default(60),
    STAFF_IDENTITY_VERIFY_ENABLED: z.enum(["0", "1"]).default("0"),
    STAFF_IDENTITY_TOKEN_ISSUER: z.preprocess((value) => value === "" ? undefined : value, z.string().url().optional()),
    STAFF_IDENTITY_TOKEN_AUDIENCE: z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).optional()),
    STAFF_IDENTITY_ALLOWED_CLIENTS: z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).optional()),
    // ORG-010 §9: off by default; enabling it in production needs owner approval.
    GOVERNANCE_SUMMARY_ENABLED: z.enum(["true", "false", "1", "0"]).default("false"),
    GOVERNANCE_SUMMARY_AUDIENCE: z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).optional()),
    GOVERNANCE_SUMMARY_ALLOWED_CLIENTS: z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).optional()),
    /** ORG-014: clients that may read the named employee list; a subset of the summary allowlist. */
    GOVERNANCE_EMPLOYEES_ALLOWED_CLIENTS: z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).default("sq-organ")),
    GOVERNANCE_SUMMARY_APPLICATION_KEY: z.preprocess(
      (value) => value === "" ? undefined : value,
      z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/).optional(),
    ),
    // ORG-015 §1: deciding from the Portal Organ Yayasan. Off by default; the routes are not
    // registered at all while it is off.
    GOVERNANCE_DECISIONS_ENABLED: z.enum(["true", "false", "1", "0"]).default("false"),
    /** Its own audience, never the summary one: a read token must never be able to decide. */
    GOVERNANCE_DECISION_AUDIENCE: z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).optional()),
    /** The portal client only. SQ Hub's own client is never allowed to decide (ADR-0012 D4). */
    GOVERNANCE_DECISION_ALLOWED_CLIENTS: z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).default("sq-organ")),
    // ADR-0008: per-person payroll figures for Pengurus Yayasan on the Portal Organ Yayasan. Off by
    // default; while it is off the routes answer 404, and even with it on nothing is readable until
    // an account holds governance_payroll_reader.
    GOVERNANCE_PAYROLL_READ_ENABLED: z.enum(["true", "false", "1", "0"]).default("false"),
    /** The portal client only; a subset of the summary allowlist, like the employee list. */
    GOVERNANCE_PAYROLL_ALLOWED_CLIENTS: z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).default("sq-organ")),
    // ASSET-001 §7: read-only person custody from Aset SQ ASQ-004, with a dedicated machine client.
    // A base URL only: http(s), no query or fragment, because the request path is appended to it.
    ASET_SQ_PERSON_CUSTODY_URL: z.preprocess(
      (value) => value === "" ? undefined : value,
      z.string().url().refine((value) => {
        const url = new URL(value);
        return ["https:", "http:"].includes(url.protocol) && !url.search && !url.hash;
      }).optional(),
    ),
    ASET_SQ_MACHINE_CLIENT_ID: z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).optional()),
    ASET_SQ_MACHINE_CLIENT_SECRET: z.preprocess((value) => value === "" ? undefined : value, z.string().min(1).optional()),
    ASET_SQ_SELF_SERVICE_URL: z.preprocess(
      (value) => value === "" ? undefined : value,
      z.string().url().refine((value) => ["https:", "http:"].includes(new URL(value).protocol)).optional(),
    ),
    // ASSET-001 §7.1: whether HCIS shows links that leave for Aset SQ. Off until Aset SQ's public
    // address is open to employees; the custody read itself does not depend on it.
    ASET_SQ_SELF_SERVICE_LINK_ENABLED: z.preprocess((value) => value === "" ? undefined : value, z.enum(["0", "1"]).default("0")),
    // REWARD-001 §12: the Al-Qur'an monthly scoreboard (SQ Hub QURAN-001 §11.3), read with a dedicated
    // machine client. All three or none; absent means "sumber belum tersedia" and the manual CSV path.
    QURAN_SCOREBOARD_URL: z.preprocess(
      (value) => value === "" ? undefined : value,
      z.string().url().refine((value) => {
        const url = new URL(value);
        return ["https:", "http:"].includes(url.protocol) && !url.search && !url.hash;
      }).optional(),
    ),
    QURAN_MACHINE_CLIENT_ID: z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).optional()),
    QURAN_MACHINE_CLIENT_SECRET: z.preprocess((value) => value === "" ? undefined : value, z.string().min(1).optional()),
    QURAN_SCOREBOARD_AUDIENCE: z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).default("sq-hub-quran")),
    // ORG-010 amendment 2026-11-13 (ORGAN-IMPL-001 R1): when set, organ accounts use /board for
    // approvals only and the dashboard points them here. An https origin or base path, no query or fragment.
    ORGAN_PORTAL_URL: z.preprocess(
      (value) => value === "" ? undefined : value,
      z.string().url().refine((value) => {
        const url = new URL(value);
        return url.protocol === "https:" && !url.search && !url.hash && !url.username && !url.password;
      }, "ORGAN_PORTAL_URL must be an https URL without query, fragment or credentials").optional(),
    ),
    // MOBILE-002: where the OIDC callback hands the native app its one-time code. A private app
    // scheme only, never http(s) — an https target would let a web page receive the handoff — and
    // with no query or fragment of its own, since the code is appended as a query parameter.
    MOBILE_APP_REDIRECT_URI: z.preprocess(
      (value) => value === "" ? undefined : value,
      z.string().refine((value) => {
        try {
          const url = new URL(value);
          // An allowlist, not a denylist: a reverse-DNS scheme is what an app id gives you, and
          // nothing else gets through — not javascript:, data: or Android's intent:.
          return /^[a-z][a-z0-9+.-]*(\.[a-z0-9+-]+)+:$/.test(url.protocol)
            && !url.search && !url.hash && !url.username && !url.password;
        } catch {
          return false;
        }
      }, "MOBILE_APP_REDIRECT_URI must be a reverse-DNS app scheme URI without query, fragment or credentials").optional(),
    ),
    // CAL-001 §9.2: `log` sends nothing (dry run). `kirim` hands messages to Kirim SQ on SQ Hub.
    // SQ Hub KIRIM-IMPL-003 §6: HCIS uses the machine client it already holds for SQ Hub
    // (SQ_HUB_MACHINE_CLIENT_*), the token endpoint of OIDC_ISSUER and the SQ Hub origin, so no
    // Kirim credential is copied into final.env. The KIRIM_* values below only override that.
    WHATSAPP_ADAPTER: z.preprocess((value) => value === "" ? undefined : value, z.enum(["log", "kirim"]).default("log")),
    KIRIM_BASE_URL: z.preprocess((value) => value === "" ? undefined : value, z.string().url().optional()),
    KIRIM_TOKEN_URL: z.preprocess((value) => value === "" ? undefined : value, z.string().url().optional()),
    KIRIM_CLIENT_ID: z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).optional()),
    KIRIM_CLIENT_SECRET: z.preprocess((value) => value === "" ? undefined : value, z.string().min(1).optional()),
    KIRIM_AUDIENCE: z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).default("sq-hub-kirim")),
    // Unset: Kirim SQ sends through the number on the HCIS card (KIRIM-IMPL-003 §5).
    KIRIM_DEVICE_HCIS: z.preprocess(
      (value) => value === "" ? undefined : value,
      z.string().trim().regex(/^[a-z][a-z0-9-]{1,30}$/).optional(),
    ),
    // CAL-001 K-17: until the owner declares HCIS live to staff, real WhatsApp goes only to the
    // employees whose NIP (`employees.employee_number`) is in WHATSAPP_ALLOWLIST; everyone else is
    // recorded SKIPPED (not_allowlisted). The list holds NIPs, never phone numbers, so no private
    // number is copied into final.env. `all` is the one switch that lifts it.
    WHATSAPP_RECIPIENT_MODE: z.preprocess((value) => value === "" ? undefined : value, z.enum(["allowlist", "all"]).default("allowlist")),
    WHATSAPP_ALLOWLIST: z.preprocess(
      (value) => value === "" ? undefined : value,
      z.string().optional().transform((value, ctx) => {
        const nips = (value ?? "").split(",").map((part) => part.trim()).filter(Boolean);
        if (nips.some((part) => !/^[A-Za-z0-9.-]{1,40}$/.test(part))) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: "WHATSAPP_ALLOWLIST must be comma-separated NIPs (employee numbers)" });
          return z.NEVER;
        }
        return [...new Set(nips)];
      }),
    ),
    // The background runners inside the API process (NOTIF-003 reminders and their WhatsApp hand-over, the ORG-012 D-20 committee closer);
    // "0" stops them (e.g. a second instance). The name is kept from CAL-001 §9.3.
    MEETING_RUNNER_ENABLED: z.preprocess((value) => value === "" ? undefined : value, z.enum(["0", "1"]).default("1")),
    // TRAIN-001 R4 (docs/domain/training-online-modules.md M-04..M-06): online modules stay off until
    // the owner provides media capacity. The media directory is explicit and lives outside the
    // release directory; the adapter is chosen here (ADR-0002), "local" being the only one so far.
    TRAINING_ONLINE_ENABLED: z.preprocess((value) => value === "" ? undefined : value, z.enum(["0", "1"]).default("0")),
    TRAINING_MEDIA_STORAGE: z.preprocess((value) => value === "" ? undefined : value, z.enum(["local"]).default("local")),
    TRAINING_MEDIA_DIR: z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).optional()),
    TRAINING_VIDEO_MAX_BYTES: z.preprocess(
      (value) => value === "" ? undefined : value,
      z.coerce.number().int().min(1_048_576).max(4_294_967_296).default(314_572_800),
    ),
    TRAINING_MEDIA_QUOTA_BYTES: z.preprocess(
      (value) => value === "" ? undefined : value,
      z.coerce.number().int().min(1_048_576).max(1_099_511_627_776).default(5_368_709_120),
    ),
  })
  .superRefine((value, ctx) => {
    if (value.TRAINING_ONLINE_ENABLED === "1" && !value.TRAINING_MEDIA_DIR) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["TRAINING_MEDIA_DIR"], message: "TRAINING_MEDIA_DIR is required when TRAINING_ONLINE_ENABLED=1" });
    }
    if (value.WHATSAPP_ADAPTER === "kirim") {
      // The explicit client is a pair: a secret without its id is refused, never silently ignored.
      if (value.KIRIM_CLIENT_SECRET && !value.KIRIM_CLIENT_ID) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["KIRIM_CLIENT_ID"], message: "KIRIM_CLIENT_ID is required when KIRIM_CLIENT_SECRET is set" });
      }
      const settings = kirimSettings(value);
      for (const [key, present] of [
        ["KIRIM_BASE_URL", settings.baseUrl], ["KIRIM_TOKEN_URL", settings.tokenUrl],
        ["KIRIM_CLIENT_ID", settings.clientId], ["KIRIM_CLIENT_SECRET", settings.clientSecret],
      ] as const) {
        if (present) continue;
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: `${key} is required when WHATSAPP_ADAPTER=kirim` });
      }
    }

    const biometricKeyringRequested =
      value.BIOMETRIC_COLLECTION_ENABLED === "1" ||
      value.MOBILE_ATTENDANCE_ENABLED === "1" ||
      Boolean(value.BIOMETRIC_ACTIVE_KEY_ID) ||
      Boolean(value.BIOMETRIC_ENCRYPTION_KEYS);

    if (biometricKeyringRequested) {
      if (!value.BIOMETRIC_ACTIVE_KEY_ID) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["BIOMETRIC_ACTIVE_KEY_ID"],
          message: "BIOMETRIC_ACTIVE_KEY_ID is required when biometric keyring maintenance or collection is configured",
        });
      }
      if (!value.BIOMETRIC_ENCRYPTION_KEYS) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["BIOMETRIC_ENCRYPTION_KEYS"],
          message: "BIOMETRIC_ENCRYPTION_KEYS is required when biometric keyring maintenance or collection is configured",
        });
      } else {
        try {
          const parsed = JSON.parse(value.BIOMETRIC_ENCRYPTION_KEYS) as unknown;
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not-object");
          const entries = Object.entries(parsed as Record<string, unknown>);
          if (entries.length === 0) throw new Error("empty");
          for (const [keyId, keyHex] of entries) {
            if (!/^[A-Za-z0-9._-]{1,80}$/.test(keyId)) throw new Error("key-id");
            if (typeof keyHex !== "string" || !/^[a-fA-F0-9]{64}$/.test(keyHex)) throw new Error("key-value");
          }
          if (value.BIOMETRIC_ACTIVE_KEY_ID && !(value.BIOMETRIC_ACTIVE_KEY_ID in parsed)) {
            throw new Error("active-key-missing");
          }
        } catch {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["BIOMETRIC_ENCRYPTION_KEYS"],
            message: "BIOMETRIC_ENCRYPTION_KEYS must be a non-empty JSON keyring containing the active 32-byte hex key",
          });
        }
      }
    }

    if (value.ORG_DIRECTORY_EXPORT_ENABLED === "1") {
      const directoryRequired = [
        "ORG_DIRECTORY_TOKEN_ISSUER",
        "ORG_DIRECTORY_TOKEN_AUDIENCE",
        "ORG_DIRECTORY_ALLOWED_CLIENTS",
      ] as const;
      for (const key of directoryRequired) {
        if (value[key]) continue;
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `${key} is required when ORG_DIRECTORY_EXPORT_ENABLED=1`,
        });
      }
    }

    if (value.HCIS_ROLE_ADMIN_ENABLED === "1") {
      for (const key of [
        "HCIS_ROLE_ADMIN_TOKEN_ISSUER", "HCIS_ROLE_ADMIN_TOKEN_AUDIENCE",
        "HCIS_ROLE_ADMIN_ALLOWED_CLIENTS", "HCIS_ROLE_ADMIN_ACTOR_AUDIENCE",
      ] as const) {
        if (value[key]) continue;
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: `${key} is required when HCIS_ROLE_ADMIN_ENABLED=1` });
      }
      // ADR-0006 R-1 point 1: role granting and Keycloak user management live on different machine
      // accounts on purpose. Naming the same client for both would undo that separation silently.
      const clients = (value.HCIS_ROLE_ADMIN_ALLOWED_CLIENTS ?? "").split(",").map((item) => item.trim());
      if (clients.includes("sq-hub-identity-management")) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["HCIS_ROLE_ADMIN_ALLOWED_CLIENTS"],
          message: "sq-hub-identity-management holds manage-users and must not also grant roles (AUTH-014 §2.2)",
        });
      }
      // §2.4 step 4b re-checks SQ Hub Application Access, which needs the OIDC machine client.
      // Without it the channel would crash on first use instead of refusing to start.
      if (value.AUTH_MODE !== "oidc") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["HCIS_ROLE_ADMIN_ENABLED"],
          message: "HCIS_ROLE_ADMIN_ENABLED=1 requires AUTH_MODE=oidc (the channel re-checks SQ Hub Application Access)",
        });
      }
      for (const key of ["SQ_HUB_APPLICATION_ACCESS_URL", "SQ_HUB_MACHINE_CLIENT_ID", "SQ_HUB_MACHINE_CLIENT_SECRET"] as const) {
        if (value[key]) continue;
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: `${key} is required when HCIS_ROLE_ADMIN_ENABLED=1` });
      }
      // The actor assertion must be a different audience from the machine token, or a machine token
      // would verify as an actor assertion.
      if (value.HCIS_ROLE_ADMIN_ACTOR_AUDIENCE
        && value.HCIS_ROLE_ADMIN_ACTOR_AUDIENCE === value.HCIS_ROLE_ADMIN_TOKEN_AUDIENCE) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["HCIS_ROLE_ADMIN_ACTOR_AUDIENCE"],
          message: "HCIS_ROLE_ADMIN_ACTOR_AUDIENCE must differ from HCIS_ROLE_ADMIN_TOKEN_AUDIENCE",
        });
      }
    }

    if (value.STAFF_IDENTITY_VERIFY_ENABLED === "1") {
      for (const key of ["STAFF_IDENTITY_TOKEN_ISSUER", "STAFF_IDENTITY_TOKEN_AUDIENCE", "STAFF_IDENTITY_ALLOWED_CLIENTS"] as const) {
        if (value[key]) continue;
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: `${key} is required when STAFF_IDENTITY_VERIFY_ENABLED=1` });
      }
    }

    // ORG-010 §3.4: the governance audience must never equal a machine-token audience.
    if (value.GOVERNANCE_SUMMARY_AUDIENCE) {
      for (const key of ["ORG_DIRECTORY_TOKEN_AUDIENCE", "STAFF_IDENTITY_TOKEN_AUDIENCE"] as const) {
        if (value[key] !== value.GOVERNANCE_SUMMARY_AUDIENCE) continue;
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["GOVERNANCE_SUMMARY_AUDIENCE"],
          message: `GOVERNANCE_SUMMARY_AUDIENCE must differ from ${key}`,
        });
      }
    }

    if (isGovernanceSummaryEnabled(value)) {
      for (const key of [
        "GOVERNANCE_SUMMARY_AUDIENCE",
        "GOVERNANCE_SUMMARY_ALLOWED_CLIENTS",
        "GOVERNANCE_SUMMARY_APPLICATION_KEY",
      ] as const) {
        if (value[key]) continue;
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: `${key} is required when GOVERNANCE_SUMMARY_ENABLED=true` });
      }
      // Issuer, identity mapping, Application Access (D3) and the public origin come from the OIDC login config.
      if (value.AUTH_MODE !== "oidc") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["GOVERNANCE_SUMMARY_ENABLED"],
          message: "GOVERNANCE_SUMMARY_ENABLED=true requires AUTH_MODE=oidc",
        });
      }
    }

    // ORG-015-1: the decision audience must exist, must differ from every other audience this
    // service accepts, and the decision routes need the summary plumbing (identity mapping and
    // Application Access) that GOVERNANCE_SUMMARY_ENABLED sets up.
    if (isGovernanceDecisionsEnabled(value)) {
      if (!value.GOVERNANCE_DECISION_AUDIENCE) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["GOVERNANCE_DECISION_AUDIENCE"],
          message: "GOVERNANCE_DECISION_AUDIENCE is required when GOVERNANCE_DECISIONS_ENABLED=true",
        });
      }
      if (!isGovernanceSummaryEnabled(value)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["GOVERNANCE_DECISIONS_ENABLED"],
          message: "GOVERNANCE_DECISIONS_ENABLED=true requires GOVERNANCE_SUMMARY_ENABLED=true",
        });
      }
    }
    // ADR-0008: the payroll read routes are read routes on the summary token, so they need the
    // same plumbing the summary sets up (identity mapping, board access, Application Access).
    if (isGovernancePayrollReadEnabled(value) && !isGovernanceSummaryEnabled(value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["GOVERNANCE_PAYROLL_READ_ENABLED"],
        message: "GOVERNANCE_PAYROLL_READ_ENABLED=true requires GOVERNANCE_SUMMARY_ENABLED=true",
      });
    }
    if (value.GOVERNANCE_DECISION_AUDIENCE) {
      // Every audience this service accepts a bearer for, not only the governance ones. The actor
      // audience matters most: a decision token is issued to a person, carries no service-account
      // marker, and would therefore satisfy the AUTH-014 actor assertion if the two audiences were
      // ever the same name — and ORG-015 spends its jti in that channel's own table.
      for (const key of [
        "GOVERNANCE_SUMMARY_AUDIENCE",
        "ORG_DIRECTORY_TOKEN_AUDIENCE",
        "STAFF_IDENTITY_TOKEN_AUDIENCE",
        "HCIS_ROLE_ADMIN_TOKEN_AUDIENCE",
        "HCIS_ROLE_ADMIN_ACTOR_AUDIENCE",
      ] as const) {
        if (value[key] !== value.GOVERNANCE_DECISION_AUDIENCE) continue;
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["GOVERNANCE_DECISION_AUDIENCE"],
          message: `GOVERNANCE_DECISION_AUDIENCE must differ from ${key}`,
        });
      }
    }

    const asetSqKeys = ["ASET_SQ_PERSON_CUSTODY_URL", "ASET_SQ_MACHINE_CLIENT_ID", "ASET_SQ_MACHINE_CLIENT_SECRET"] as const;
    if (asetSqKeys.some((key) => value[key])) {
      // All or nothing: half a configuration would only fail on first use.
      for (const key of asetSqKeys) {
        if (value[key]) continue;
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: `${key} is required when any ASET_SQ_* client setting is set` });
      }
      // The token issuer is the staff realm of the OIDC login.
      if (value.AUTH_MODE !== "oidc") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["ASET_SQ_MACHINE_CLIENT_ID"],
          message: "The Aset SQ person custody client requires AUTH_MODE=oidc",
        });
      }
      // A dedicated client (ASSET-001 §7): one leaked secret must not open another channel.
      if (value.ASET_SQ_MACHINE_CLIENT_ID && [
        value.SQ_HUB_MACHINE_CLIENT_ID,
        value.OIDC_CLIENT_ID,
        "sq-hub-identity-management",
      ].includes(value.ASET_SQ_MACHINE_CLIENT_ID)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["ASET_SQ_MACHINE_CLIENT_ID"],
          message: "ASET_SQ_MACHINE_CLIENT_ID must be a dedicated client, not one HCIS or SQ Hub already uses",
        });
      }
    }

    // REWARD-001 §12: all or nothing, the staff realm as issuer, and a client of its own.
    const quranKeys = ["QURAN_SCOREBOARD_URL", "QURAN_MACHINE_CLIENT_ID", "QURAN_MACHINE_CLIENT_SECRET"] as const;
    if (quranKeys.some((key) => value[key])) {
      for (const key of quranKeys) {
        if (value[key]) continue;
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: `${key} is required when any QURAN_* client setting is set` });
      }
      if (value.AUTH_MODE !== "oidc") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["QURAN_MACHINE_CLIENT_ID"],
          message: "The Al-Qur'an scoreboard client requires AUTH_MODE=oidc",
        });
      }
      if (value.QURAN_MACHINE_CLIENT_ID && [
        value.SQ_HUB_MACHINE_CLIENT_ID,
        value.OIDC_CLIENT_ID,
        value.ASET_SQ_MACHINE_CLIENT_ID,
        "sq-hub-identity-management",
      ].includes(value.QURAN_MACHINE_CLIENT_ID)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["QURAN_MACHINE_CLIENT_ID"],
          message: "QURAN_MACHINE_CLIENT_ID must be a dedicated client, not one HCIS or SQ Hub already uses",
        });
      }
    }

    if (value.AUTH_MODE !== "oidc") return;

    if (value.AUTH_SESSION_TTL_HOURS > 12) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["AUTH_SESSION_TTL_HOURS"],
        message: "OIDC HCIS session lifetime must not exceed the 12-hour SSO maximum",
      });
    }

    const required = [
      "OIDC_ISSUER",
      "OIDC_CLIENT_ID",
      "OIDC_CLIENT_SECRET",
      "OIDC_REDIRECT_URI",
      "OIDC_POST_LOGOUT_REDIRECT_URI",
      "SQ_HUB_APPLICATION_ACCESS_URL",
      "SQ_HUB_MACHINE_CLIENT_ID",
      "SQ_HUB_MACHINE_CLIENT_SECRET",
    ] as const;

    for (const key of required) {
      if (value[key]) continue;
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [key],
        message: `${key} is required when AUTH_MODE=oidc`,
      });
    }
  });

export type ApiConfig = z.infer<typeof envSchema>;

type KirimSettingsSource = Pick<
  ApiConfig,
  "KIRIM_BASE_URL" | "KIRIM_TOKEN_URL" | "KIRIM_CLIENT_ID" | "KIRIM_CLIENT_SECRET" | "OIDC_ISSUER"
  | "SQ_HUB_APPLICATION_ACCESS_URL" | "SQ_HUB_MACHINE_CLIENT_ID" | "SQ_HUB_MACHINE_CLIENT_SECRET"
>;

/**
 * KIRIM-IMPL-003 §6 (SQ Hub): Kirim SQ settings derived from what HCIS already has for SQ Hub.
 * An explicit KIRIM_* value wins; the client id and secret are only taken as a pair.
 */
export function kirimSettings(config: KirimSettingsSource) {
  const explicitClient = config.KIRIM_CLIENT_ID && config.KIRIM_CLIENT_SECRET;
  return {
    // The origin only: SQ Hub serves /internal/kirim at its root, like /internal/v1/application-access.
    baseUrl: config.KIRIM_BASE_URL
      ?? (config.SQ_HUB_APPLICATION_ACCESS_URL ? new URL(config.SQ_HUB_APPLICATION_ACCESS_URL).origin : undefined),
    tokenUrl: config.KIRIM_TOKEN_URL
      ?? (config.OIDC_ISSUER ? `${config.OIDC_ISSUER.replace(/\/$/, "")}/protocol/openid-connect/token` : undefined),
    clientId: explicitClient ? config.KIRIM_CLIENT_ID : config.KIRIM_CLIENT_ID ? undefined : config.SQ_HUB_MACHINE_CLIENT_ID,
    clientSecret: explicitClient ? config.KIRIM_CLIENT_SECRET : config.KIRIM_CLIENT_ID ? undefined : config.SQ_HUB_MACHINE_CLIENT_SECRET,
  };
}

export function isGovernanceSummaryEnabled(config: { GOVERNANCE_SUMMARY_ENABLED?: string | undefined }): boolean {
  return config.GOVERNANCE_SUMMARY_ENABLED === "true" || config.GOVERNANCE_SUMMARY_ENABLED === "1";
}

/** ORG-015: deciding from the Portal Organ Yayasan. Separate flag, separate audience. */
export function isGovernanceDecisionsEnabled(config: { GOVERNANCE_DECISIONS_ENABLED?: string | undefined }): boolean {
  return config.GOVERNANCE_DECISIONS_ENABLED === "true" || config.GOVERNANCE_DECISIONS_ENABLED === "1";
}

/** ADR-0008: reading per-person payroll from the Portal Organ Yayasan. Its own flag. */
export function isGovernancePayrollReadEnabled(
  config: { GOVERNANCE_PAYROLL_READ_ENABLED?: string | undefined },
): boolean {
  return config.GOVERNANCE_PAYROLL_READ_ENABLED === "true" || config.GOVERNANCE_PAYROLL_READ_ENABLED === "1";
}

/**
 * LEAVE-003 R2: the day the semester quota scheme starts applying to Cuti Tahunan, by leave date.
 * `null` means it never does.
 *
 * LEAVE-012: since migration 0194 the term rule is policy data in `leave_annual_quota_rules`; this
 * setting only stands in while that table is empty (annual-quota-rules-store.ts).
 */
export function annualLeaveSemesterQuotaEffectiveFrom(
  config: { ANNUAL_LEAVE_SEMESTER_QUOTA_EFFECTIVE_FROM?: string | undefined },
): string | null {
  const value = config.ANNUAL_LEAVE_SEMESTER_QUOTA_EFFECTIVE_FROM;
  if (!value) return null;
  // The schema checks the shape; this checks that the day exists (2027-02-30 is not a date).
  // The NaN guard comes first: `toISOString()` on an Invalid Date — which is what a month or day
  // out of range gives — throws a RangeError that names nothing, and an operator restarting the
  // VPS after mistyping this needs to be told which setting is wrong.
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error(
      `ANNUAL_LEAVE_SEMESTER_QUOTA_EFFECTIVE_FROM is not a calendar date: ${value}`,
    );
  }
  return value;
}

export interface OidcRuntimeConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  postLogoutRedirectUri: string;
  applicationAccessUrl: string;
  /** AUTH-013 launcher endpoint; null when it cannot be derived and no override is set. */
  applicationLauncherUrl: string | null;
  machineClientId: string;
  machineClientSecret: string;
}

export function getOidcRuntimeConfig(config: ApiConfig): OidcRuntimeConfig {
  if (
    config.AUTH_MODE !== "oidc" ||
    !config.OIDC_ISSUER ||
    !config.OIDC_CLIENT_ID ||
    !config.OIDC_CLIENT_SECRET ||
    !config.OIDC_REDIRECT_URI ||
    !config.OIDC_POST_LOGOUT_REDIRECT_URI ||
    !config.SQ_HUB_APPLICATION_ACCESS_URL ||
    !config.SQ_HUB_MACHINE_CLIENT_ID ||
    !config.SQ_HUB_MACHINE_CLIENT_SECRET
  ) {
    throw new Error("OIDC runtime configuration is incomplete");
  }

  return {
    issuer: config.OIDC_ISSUER.replace(/\/$/, ""),
    clientId: config.OIDC_CLIENT_ID,
    clientSecret: config.OIDC_CLIENT_SECRET,
    redirectUri: config.OIDC_REDIRECT_URI,
    postLogoutRedirectUri: config.OIDC_POST_LOGOUT_REDIRECT_URI,
    applicationAccessUrl: config.SQ_HUB_APPLICATION_ACCESS_URL,
    applicationLauncherUrl: deriveLauncherUrl(
      config.SQ_HUB_APPLICATION_ACCESS_URL,
      config.SQ_HUB_APPLICATION_LAUNCHER_URL,
    ),
    machineClientId: config.SQ_HUB_MACHINE_CLIENT_ID,
    machineClientSecret: config.SQ_HUB_MACHINE_CLIENT_SECRET,
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  // SEC-15: the code default is local login; production must state its mode instead of inheriting it.
  if (env.NODE_ENV === "production" && !env.AUTH_MODE) {
    throw new Error("AUTH_MODE must be set explicitly when NODE_ENV=production");
  }
  return envSchema.parse(env);
}
