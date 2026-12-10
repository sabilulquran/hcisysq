import { randomUUID } from "node:crypto";

import type { Pool, PoolClient } from "pg";

import {
  LEAVE_GOVERNANCE_CAPABILITY,
  type ApprovalSeatTarget,
  type AuthorityRequirement,
  OrganizationAuthorityResolver,
  OrganizationResolutionError,
  OrganizationRolloutService,
  PostgresOrganizationRepository,
  type OrganizationWorkflowKey,
  type ResolvedAuthority,
  type RolloutAuthorityResult,
} from "../organization/index.js";
import {
  LeaveApprovalConfigurationError,
  resolveLeaveLineApprovalChain,
  snapshotResolvedLeaveAuthorities,
  type LeaveApprovalStep,
  type LeaveApprovalSource,
} from "./domain/approval-chain.js";

type Queryable = Pool | PoolClient;

export class LeaveOrganizationAuthorityError extends Error {
  constructor(
    readonly code: string,
    message: string,
    /**
     * LOAN-002: the resolver's own details (`positionKey`, `source`, …), so a caller with a fixed
     * seat chain can say which seat failed. Never employee-sensitive data, as ORG-008 has it.
     */
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "LeaveOrganizationAuthorityError";
  }
}

export interface LeaveAuthorityResolution {
  approvalChain: LeaveApprovalStep[];
  context: {
    mode: RolloutAuthorityResult["mode"];
    authoritativeSource: RolloutAuthorityResult["authoritativeSource"];
    authorities: Array<{
      employeeId: string | null;
      /** ORG-013: set for a Foundation Board account principal. */
      accountId?: string | undefined;
      /** ORG-013-4: the seat that resolved, which anchors oversight for an account approver. */
      positionKey?: string | null | undefined;
      source: LeaveApprovalSource;
      sources?: LeaveApprovalSource[] | undefined;
      path: string[];
      incumbentKind: string;
    }>;
    shadow?: RolloutAuthorityResult["shadow"];
    /** ORG-004 (DRAFT D-R2): baris rollout yang menentukan mode untuk pemohon ini. */
    rolloutScope?: RolloutAuthorityResult["rolloutScope"];
  };
}

export interface ResolveLeaveAuthoritiesInput {
  workflowKey: OrganizationWorkflowKey;
  requesterEmployeeId: string;
  effectiveDate: string;
  legacy: {
    directManagerEmployeeId: string | null;
    unitApproverEmployeeId: string | null;
  };
  policyChain: AuthorityRequirement;
  /**
   * LOAN-002: required by `UNIT_AND_APPROVAL_SEATS`. The caller looks the seats up in the registry
   * (migration 0177) and passes them in the owner's order, because the caller is where the amount
   * is known and the amount decides whether the Pembina seat is on the list.
   */
  approvalSeats?: readonly ApprovalSeatTarget[] | undefined;
  /**
   * ORG-013: Leave routes that can store and decide account-principal steps opt in.
   * Other workflows sharing this resolver keep employee-only routing.
   * ORG-013-5: LOAN-002 opts in too, with its own capability.
   */
  allowAccountPrincipal?: boolean | undefined;
  /** ORG-013-5: the capability an account principal must hold; defaults to the Leave one. */
  accountCapability?: string | undefined;
}

function organizationServices(db: Queryable) {
  const repository = new PostgresOrganizationRepository(db);
  const resolver = new OrganizationAuthorityResolver(repository);
  return {
    resolver,
    rollout: new OrganizationRolloutService(repository, resolver),
  };
}

/**
 * ORG-004 (DRAFT D-R5, 2026-11-23): penolakan yang bisa dibaca petugas Human Capital.
 *
 * `AUTHORITY_INELIGIBLE` apa adanya berbunyi "The configured incumbent is not eligible for this
 * authority" dan tidak menyebut siapa pun; alasannya ada di `details`, tetapi `mapKnownError`
 * hanya meneruskan `code` dan `message`, jadi alasan itu tidak pernah sampai ke layar. Selama
 * pilot, pembedaan yang paling sering harus dijelaskan adalah "bagannya salah" versus "akunnya
 * belum siap" — dan justru itu yang hilang.
 *
 * Jadi penolakan yang sebabnya keadaan akun memakai kode yang sudah ada,
 * `APPROVER_ACCOUNT_NOT_READY`, yakni kode yang dijawab `LEGACY` pada keadaan yang sama
 * (`employee-routes.ts`, `hydrateApprovalChain`) dan yang sudah dikenal setiap modul lain serta
 * tercatat di `docs/api/leave.openapi.yaml`. Tidak ada kode baru yang ditambahkan: kode baru akan
 * berarti dua kode untuk satu keadaan, satu untuk `LEGACY` dan satu untuk `STRUCTURE`, padahal
 * yang dicari petugas justru kesamaannya. Izin yang belum diberikan memakai kode yang sama —
 * akunnya memang belum siap menyetujui — dengan kalimat yang berbeda, karena jalan keluarnya
 * berbeda.
 *
 * Ketidaklayakan yang lain (`EMPLOYEE_NOT_ACTIVE`) tetap `AUTHORITY_INELIGIBLE`: itu memang
 * "bagannya yang harus diperbaiki", dan kode yang berbeda menjaga pembedaan itu tetap terlihat.
 * Hanya kalimatnya yang kini berbahasa Indonesia dan menyebut kursi serta orangnya.
 *
 * Yang ditulis ulang di sini hanyalah kalimat dan kodenya. Kapan resolusi menolak sama sekali
 * tetap keputusan resolver (D-R5); sejak ORG-013-1a kursi akun organ yang berpejabat tetapi belum
 * siap juga menahan, seperti kursi pegawai.
 */
/**
 * ORG-004 (D-R6, 2026-11-24): penolakan resolver yang sampai ke layar pegawai, dalam bahasa yang
 * dipakai aplikasinya. Kalimat Inggris resolver ditulis untuk operator yang membaca log; pegawai
 * yang mengajukan cuti membaca kalimat ini di layar, dan "Authority resolution cannot resolve to
 * the requester" tidak mengatakan apa pun kepadanya tentang apa yang harus dilakukan.
 *
 * Setiap kalimat menyebut dua hal: apa yang berhenti, dan siapa yang dapat menyelesaikannya.
 * Nama orang tidak pernah disebut di sini — hanya penolakan `AUTHORITY_INELIGIBLE` yang menyebut
 * nama, karena hanya di sanalah resolver tahu kursi dan pejabat mana yang menghentikan rantai.
 */
const STRUCTURAL_REFUSAL_TEXT: Record<string, string> = {
  AUTHORITY_SELF_RESOLUTION:
    "Pada bagan organisasi, penyetuju untuk pengajuan ini jatuh kepada Anda sendiri, sehingga "
    + "tidak ada yang dapat memutuskannya. Hubungi Human Capital untuk menetapkan penyetuju di "
    + "atas jabatan Anda.",
  AUTHORITY_VACANT:
    "Kursi penyetuju pada bagan organisasi sedang kosong, sehingga rantai persetujuan berhenti di "
    + "kursi itu. Hubungi Human Capital untuk mengisi kursinya atau menunjuk pelaksana tugas.",
  ACTING_AUTHORITY_REQUIRED:
    "Kursi penyetuju pada bagan organisasi menuntut pelaksana tugas selama pejabat tetapnya belum "
    + "ada. Hubungi Human Capital untuk menunjuk pelaksana tugasnya.",
  AUTHORITY_NOT_CONFIGURED:
    "Jalur persetujuan untuk jabatan Anda belum lengkap di bagan organisasi. Hubungi Human Capital "
    + "untuk melengkapinya.",
  INVALID_AUTHORITY_PRINCIPAL:
    "Kursi penyetuju pada bagan organisasi dipegang oleh akun yang tidak dapat memutuskan "
    + "pengajuan ini. Hubungi Human Capital.",
  MEMBERSHIP_NOT_CONFIGURED:
    "Penempatan Anda pada bagan organisasi belum ada, sehingga penyetuju Anda tidak dapat "
    + "ditentukan. Hubungi Human Capital.",
  AMBIGUOUS_MEMBERSHIP:
    "Anda tercatat pada lebih dari satu penempatan utama di bagan organisasi, sehingga penyetuju "
    + "Anda tidak dapat ditentukan. Hubungi Human Capital.",
  STRUCTURE_NOT_CONFIGURED:
    "Belum ada bagan organisasi yang berlaku pada tanggal tersebut, sehingga penyetuju Anda tidak "
    + "dapat ditentukan. Hubungi Human Capital.",
  AUTHORITY_CYCLE:
    "Jalur persetujuan pada bagan organisasi berputar kembali ke kursi yang sama. Hubungi Human "
    + "Capital untuk memperbaiki bagannya.",
  AUTHORITY_TRAVERSAL_LIMIT:
    "Jalur persetujuan pada bagan organisasi terlalu panjang untuk ditelusuri. Hubungi Human "
    + "Capital untuk memperbaiki bagannya.",
};

export async function legibleAuthorityError(
  db: Queryable,
  error: OrganizationResolutionError,
): Promise<LeaveOrganizationAuthorityError> {
  const details = error.details;
  const reason = typeof details.ineligibleReason === "string" ? details.ineligibleReason : null;
  if (error.code !== "AUTHORITY_INELIGIBLE" || !reason) {
    const translated = STRUCTURAL_REFUSAL_TEXT[error.code];
    return new LeaveOrganizationAuthorityError(error.code, translated ?? error.message, details);
  }

  const seat = typeof details.ineligiblePositionTitle === "string"
    ? details.ineligiblePositionTitle
    : null;
  const employeeId = typeof details.ineligibleEmployeeId === "string"
    ? details.ineligibleEmployeeId
    : null;
  // ORG-013-1a (keputusan Kepala HCM 2026-12-04): kursi pengurus berpejabat yang akunnya belum
  // siap menahan pengajuan. Kalimat ini sampai ke layar pegawai, jadi ia tidak menyebut siapa
  // pejabatnya, akun mana, atau syarat mana yang kurang (akun belum aktif versus izin belum
  // diberikan) — itu urusan Human Capital, yang melihatnya di pratinjau persetujuan bagan
  // (`details` tetap dibawa untuk log dan permukaan admin). Yang dikatakan: pengajuannya tertahan,
  // tidak dialihkan ke kursi lain, dan kursinya tidak kosong.
  if (!employeeId && typeof details.ineligibleAccountId === "string"
      && (reason === "ACCOUNT_NOT_ACTIVE" || reason === "CAPABILITY_MISSING")) {
    return new LeaveOrganizationAuthorityError(
      "APPROVER_ACCOUNT_NOT_READY",
      `Persetujuan Pengurus Yayasan${seat ? ` pada kursi ${seat}` : ""} belum dapat diproses karena `
      + "pejabat kursi itu belum siap menyetujui di HCIS. Pengajuan ini tertahan dan tidak dialihkan "
      + "ke kursi lain. Hubungi Human Capital.",
      details,
    );
  }
  const name = employeeId ? await incumbentName(db, employeeId) : null;
  // Seorang principal akun organ tidak disebut namanya maupun surelnya, mengikuti
  // `hydrateApprovalChain` yang menyebutnya "Penyetuju Pengurus Yayasan".
  const who = name ?? (details.ineligibleAccountId ? "Penyetuju Pengurus Yayasan" : "Penyetuju");
  const at = seat ? `${who} pada kursi ${seat}` : who;

  if (reason === "ACCOUNT_NOT_ACTIVE") {
    return new LeaveOrganizationAuthorityError(
      "APPROVER_ACCOUNT_NOT_READY",
      `Akun ${at} belum aktif, sehingga rantai persetujuan berhenti di kursi itu. `
      + "Selesaikan aktivasi akunnya lebih dulu; bagan organisasi tidak perlu diubah.",
      details,
    );
  }
  if (reason === "CAPABILITY_MISSING") {
    return new LeaveOrganizationAuthorityError(
      "APPROVER_ACCOUNT_NOT_READY",
      `Akun ${at} belum memiliki izin yang diperlukan untuk langkah persetujuan ini, `
      + "sehingga rantai persetujuan berhenti di kursi itu. Berikan izin itu lewat peran akunnya; "
      + "bagan organisasi tidak perlu diubah.",
      details,
    );
  }
  return new LeaveOrganizationAuthorityError(
    error.code,
    `${at} tidak lagi dapat menjadi penyetuju, sehingga rantai persetujuan berhenti di kursi itu. `
    + "Perbarui bagan organisasi atau data kepegawaiannya lebih dulu.",
    details,
  );
}

/**
 * Pencarian nama tidak boleh menjatuhkan penolakannya. Kalau kueri ini gagal — koneksi putus,
 * transaksi sudah batal karena sebab lain — kalimatnya cukup kehilangan nama orangnya; menggagalkan
 * seluruh penanganan galat akan mengubah `409` yang benar menjadi `500` yang tidak menjelaskan apa
 * pun. Kursinya tetap disebut, karena itu datang dari resolver, bukan dari basis data.
 */
async function incumbentName(db: Queryable, employeeId: string): Promise<string | null> {
  try {
    const result = await db.query<{ fullName: string }>(
      "SELECT full_name AS \"fullName\" FROM employees WHERE id = $1",
      [employeeId],
    );
    return result.rows[0]?.fullName ?? null;
  } catch {
    return null;
  }
}

export async function resolveLeaveAuthorities(
  db: Queryable,
  input: ResolveLeaveAuthoritiesInput,
): Promise<LeaveAuthorityResolution> {
  const { rollout } = organizationServices(db);
  let result: RolloutAuthorityResult;
  try {
    result = await rollout.resolveAuthorities({
      workflowKey: input.workflowKey,
      requesterEmployeeId: input.requesterEmployeeId,
      effectiveDate: input.effectiveDate,
      legacy: input.legacy,
      authorityRequirement: input.policyChain,
      ...(input.approvalSeats ? { approvalSeats: input.approvalSeats } : {}),
      ...(input.allowAccountPrincipal
        ? { accountCapability: input.accountCapability ?? LEAVE_GOVERNANCE_CAPABILITY }
        : {}),
    });
  } catch (error) {
    if (error instanceof OrganizationResolutionError) {
      throw await legibleAuthorityError(db, error);
    }
    throw error;
  }

  return snapshotLeaveRolloutAuthorities(result, input);
}

export function snapshotLeaveRolloutAuthorities(
  result: RolloutAuthorityResult,
  input: Pick<ResolveLeaveAuthoritiesInput, "requesterEmployeeId" | "policyChain"> &
    Partial<Pick<ResolveLeaveAuthoritiesInput, "legacy">>,
): LeaveAuthorityResolution {

  if (result.authoritativeSource === "LEGACY" && input.legacy) {
    // LOAN-002: LEGACY has only the two legacy columns, so `UNIT_AND_APPROVAL_SEATS` validates
    // exactly as `LINE_AND_UNIT` does. Behaviour under LEGACY does not change at all.
    if (input.policyChain !== "UNIT_ONLY") {
      resolveLeaveLineApprovalChain({
        requesterEmployeeId: input.requesterEmployeeId,
        ...input.legacy,
      });
    } else if (!input.legacy.unitApproverEmployeeId) {
      throw new LeaveApprovalConfigurationError(
        "UNIT_APPROVER_MISSING",
        "Kepala Satuan Kerja / Unit Approver belum dikonfigurasi.",
      );
    } else if (input.legacy.unitApproverEmployeeId === input.requesterEmployeeId) {
      throw new LeaveApprovalConfigurationError(
        "UNIT_APPROVER_SELF",
        "Cuti Tanpa Gaji memerlukan Unit Approver yang berbeda dari pemohon.",
      );
    }
  }

  const sourcesOf = (authority: ResolvedAuthority): LeaveApprovalSource[] =>
    (authority.sources ?? [authority.source]).filter(
      (source): source is LeaveApprovalSource => source !== "OVERSIGHT_PARENT",
    );
  const hasGovernanceAuthority = result.authorities.some((authority) =>
    sourcesOf(authority).includes("GOVERNANCE_APPROVER"),
  );
  const policyAuthorities = result.authorities.filter(
    (authority): authority is ResolvedAuthority & { source: LeaveApprovalSource } =>
      authority.source !== "OVERSIGHT_PARENT" &&
      (input.policyChain === "LINE_AND_UNIT" ||
        // LOAN-002: every rung of the fixed chain is a policy step, seats included.
        input.policyChain === "UNIT_AND_APPROVAL_SEATS" ||
        hasGovernanceAuthority ||
        sourcesOf(authority).includes("UNIT_APPROVER") ||
        // ORG-016: the academic rung joins a `UNIT_ONLY` chain too (Cuti Tanpa Gaji).
        sourcesOf(authority).includes("ACADEMIC_SUPERVISOR")),
  );
  const policySources = new Set(policyAuthorities.flatMap(sourcesOf));
  /**
   * ORG-004 (D-R6, 2026-11-24): kursi penyetuju unit terisi oleh pemohon sendiri, sehingga rungnya
   * dibuang — di produksi inilah keadaan delapan dari sembilan kepala unit terhadap unitnya sendiri.
   *
   * Dulu kedua keadaan di bawah ini berakhir sama: tanpa rung `UNIT_APPROVER`, pemeriksaan ini
   * menjawab `UNIT_APPROVER_MISSING`, sehingga penyetuju unit **tidak dapat mengajukan cutinya
   * sendiri** dan pesannya menyalahkan konfigurasi yang sebenarnya benar. APR-001 ("No
   * self-approval" dengan fallback terdokumentasi) dan LEAVE-004-G ("self-unit-approval is not
   * added") memang meminta rungnya dibuang, bukan pengajuannya ditolak.
   */
  const unitApproverIsRequester = result.unitApproverIsRequester === true;
  if (!hasGovernanceAuthority && input.policyChain === "LINE_AND_UNIT") {
    if (!policySources.has("DIRECT_MANAGER")) {
      throw new LeaveApprovalConfigurationError(
        "DIRECT_MANAGER_MISSING",
        "Atasan langsung belum dikonfigurasi.",
      );
    }
    // Rantai yang tersisa adalah atasan langsung saja, dan itu fallback yang didokumentasikan:
    // pemohon tidak pernah menyetujui dirinya sendiri, dan pengajuannya tetap berjalan.
    if (!policySources.has("UNIT_APPROVER") && !unitApproverIsRequester) {
      throw new LeaveApprovalConfigurationError(
        "UNIT_APPROVER_MISSING",
        "Approver unit belum dikonfigurasi.",
      );
    }
  } else if (!hasGovernanceAuthority && !policySources.has("UNIT_APPROVER")) {
    // Rantai tanpa rung atasan langsung tidak punya fallback: kalau penyetuju unitnya pemohon
    // sendiri, tidak ada seorang pun yang tersisa, dan itu harus terbaca sebagai sebabnya.
    throw unitApproverIsRequester
      ? new LeaveApprovalConfigurationError(
        "UNIT_APPROVER_SELF",
        "Penyetuju unit pada alur ini adalah pemohon sendiri, sehingga tidak ada penyetuju yang "
        + "tersisa. Tetapkan penyetuju unit yang berbeda dari pemohon.",
      )
      : new LeaveApprovalConfigurationError(
        "UNIT_APPROVER_MISSING",
        "Approver unit belum dikonfigurasi.",
      );
  }
  const approvalChain = snapshotResolvedLeaveAuthorities({
    requesterEmployeeId: input.requesterEmployeeId,
    // LOAN-002 M2 (D-20 DRAFT): the seat chain keeps one step per rung. The resolver already
    // stopped merging them; this stops the snapshot merging them back.
    mergeDuplicates: input.policyChain !== "UNIT_AND_APPROVAL_SEATS",
    authorities: policyAuthorities.flatMap((authority) =>
      sourcesOf(authority).map((source) => authority.employeeId
        ? { employeeId: authority.employeeId, source }
        : {
            principalType: "ACCOUNT" as const,
            employeeId: null,
            accountId: authority.accountId ?? null,
            source,
          }),
    ),
  });

  return {
    approvalChain,
    context: {
      mode: result.mode,
      authoritativeSource: result.authoritativeSource,
      authorities: policyAuthorities.map((authority) => ({
        employeeId: authority.employeeId,
        ...(authority.accountId ? { accountId: authority.accountId } : {}),
        positionKey: authority.positionKey,
        source: authority.source,
        sources: sourcesOf(authority),
        path: authority.path,
        incumbentKind: authority.incumbentKind,
      })),
      ...(result.shadow ? { shadow: result.shadow } : {}),
      ...(result.rolloutScope ? { rolloutScope: result.rolloutScope } : {}),
    },
  };
}

/**
 * ORG-013-1 butir 5. A Foundation Board account has no employee id, so the decision repeats the
 * submit-time e-mail match against the requester. An account without an e-mail counts as a match.
 */
export async function governanceActorIsRequester(
  db: Queryable,
  accountId: string,
  requesterEmployeeId: string,
): Promise<boolean> {
  const match = await db.query<{ same: boolean }>(
    `SELECT EXISTS (
       SELECT 1
       FROM accounts actor
       JOIN employees e ON e.id = $2
       LEFT JOIN accounts ea ON ea.employee_id = e.id AND ea.principal_type = 'EMPLOYEE'
       WHERE actor.id = $1
         AND (
           NULLIF(lower(btrim(actor.email)), '') IS NULL
           OR NULLIF(lower(btrim(actor.email)), '') IN (
             NULLIF(lower(btrim(e.email)), ''), NULLIF(lower(btrim(ea.email)), '')
           )
         )
     ) AS same`,
    [accountId, requesterEmployeeId],
  );
  return match.rows[0]?.same ?? true;
}

interface FinalApprover {
  employeeId: string | null;
  positionKey: string | null;
}

/** The rungs whose holder is the line's final word; ORG-016's academic rung is not one. */
const ADMINISTRATIVE_SOURCES: readonly string[] = ["DIRECT_MANAGER", "UNIT_APPROVER", "GOVERNANCE_APPROVER"];

async function finalLineOrGovernanceApprover(
  db: PoolClient,
  requestId: string,
): Promise<FinalApprover | null> {
  // ORG-013-4: the final step's seat comes from the resolution context snapshotted with the
  // request, for either principal. An employee who holds an account-held seat (a salaried
  // organ member) has no employee incumbency there, so looking the seat up from the employee
  // would miss it, or find a staff seat with a different oversight parent.
  const result = await db.query<FinalApprover>(
    `SELECT s.approver_employee_id AS "employeeId",
            (
              SELECT authority ->> 'positionKey'
              FROM jsonb_array_elements(
                COALESCE(r.validation_summary #> '{authorityResolution,authorities}', '[]'::jsonb)
              ) AS authority
              WHERE (s.approver_account_id IS NOT NULL
                      AND authority ->> 'accountId' = s.approver_account_id::text)
                 OR (s.approver_employee_id IS NOT NULL
                      AND authority ->> 'employeeId' = s.approver_employee_id::text)
              LIMIT 1
            ) AS "positionKey"
     FROM leave_request_approval_steps s
     JOIN leave_requests r ON r.id = s.leave_request_id
     WHERE s.leave_request_id = $1
       AND s.sources && ARRAY[
         'DIRECT_MANAGER', 'UNIT_APPROVER', 'GOVERNANCE_APPROVER'
       ]::text[]
     ORDER BY s.step_order DESC
     LIMIT 1`,
    [requestId],
  );
  const row = result.rows[0];
  return row && (row.employeeId || row.positionKey) ? row : null;
}

async function snapshottedRolloutMode(
  db: PoolClient,
  requestId: string,
): Promise<"LEGACY" | "SHADOW" | "STRUCTURE" | null> {
  const result = await db.query<{ mode: string | null }>(
    `SELECT validation_summary #>> '{authorityResolution,mode}' AS mode
     FROM leave_requests
     WHERE id = $1`,
    [requestId],
  );
  const mode = result.rows[0]?.mode;
  return mode === "LEGACY" || mode === "SHADOW" || mode === "STRUCTURE" ? mode : null;
}

/**
 * Adds the informational ORG-004 oversight intent without making it an
 * approval step. A savepoint deliberately isolates resolver/outbox failures
 * so this non-blocking notification can never undo the final Leave decision.
 */
export async function enqueueFinalApprovalOversight(
  db: PoolClient,
  input: {
    requestId: string;
    workflowKey: string;
    effectiveDate: string;
    finalApproverEmployeeId?: string;
  },
  dependencies: {
    resolver?: Pick<OrganizationAuthorityResolver, "resolveOversightAbove">;
  } = {},
): Promise<void> {
  let savepointCreated = false;
  try {
    await db.query("SAVEPOINT leave_oversight_notification");
    savepointCreated = true;
    // Behavioral mode is immutable for an in-flight request. Missing mode
    // metadata identifies pre-ORG-004/legacy submissions and is side-effect safe.
    if (await snapshottedRolloutMode(db, input.requestId) !== "STRUCTURE") {
      await db.query("RELEASE SAVEPOINT leave_oversight_notification");
      return;
    }
    const stored = await finalLineOrGovernanceApprover(db, input.requestId);
    // ORG-016: the caller names whoever decided the last step. When that step is academic only,
    // oversight still looks above the last administrative approver, as the designer preview says.
    const lastStep = await db.query<{ sources: string[] }>(
      `SELECT sources FROM leave_request_approval_steps
       WHERE leave_request_id = $1
       ORDER BY step_order DESC
       LIMIT 1`,
      [input.requestId],
    );
    const lastSources = lastStep.rows[0]?.sources;
    const lastIsAdministrative = !lastSources
      || lastSources.some((source) => ADMINISTRATIVE_SOURCES.includes(source));
    const finalApprover: FinalApprover | null = input.finalApproverEmployeeId && lastIsAdministrative
      ? {
          employeeId: input.finalApproverEmployeeId,
          positionKey: stored?.employeeId === input.finalApproverEmployeeId ? stored.positionKey : null,
        }
      : stored;
    if (!finalApprover) {
      await db.query("RELEASE SAVEPOINT leave_oversight_notification");
      return;
    }

    const resolver = dependencies.resolver ?? organizationServices(db).resolver;
    // Oversight is informational: the recipient needs no approval capability.
    const recipient = await resolver.resolveOversightAbove({
      approverEmployeeId: finalApprover.employeeId,
      approverPositionKey: finalApprover.positionKey,
      effectiveDate: input.effectiveDate,
      workflowKey: input.workflowKey,
      allowAccountRecipient: true,
    });
    if (recipient) {
      await db.query(
        `INSERT INTO leave_notification_outbox (
          id, leave_request_id, event_type, target_type, target_key, payload
        )
        SELECT $1, $2, 'leave.oversight.approved', $5, $3, $4::jsonb
        WHERE NOT EXISTS (
          SELECT 1
          FROM leave_notification_outbox
          WHERE leave_request_id = $2
            AND event_type = 'leave.oversight.approved'
        )`,
        [
          randomUUID(),
          input.requestId,
          recipient.employeeId ?? recipient.accountId,
          JSON.stringify({
            finalLineApproverEmployeeId: finalApprover.employeeId,
            ...(finalApprover.positionKey ? { finalLineApproverPositionKey: finalApprover.positionKey } : {}),
            resolutionSource: recipient.source,
            resolutionPath: recipient.path,
            incumbentKind: recipient.incumbentKind,
          }),
          recipient.employeeId ? "employee" : "account",
        ],
      );
    }
    await db.query("RELEASE SAVEPOINT leave_oversight_notification");
  } catch (error) {
    if (savepointCreated) {
      await db.query("ROLLBACK TO SAVEPOINT leave_oversight_notification");
      await db.query("RELEASE SAVEPOINT leave_oversight_notification");
      await recordOversightUnresolved(db, input.requestId, error);
    }
  }
}

/**
 * ORG-013 follow-up: an oversight recipient that cannot resolve (an organ account in CONFLICT, a
 * vacant seat) leaves no notification, which is correct but used to be silent. The request's
 * history now says so, with the resolver code only. Its own savepoint keeps even this write from
 * touching the final decision.
 */
async function recordOversightUnresolved(db: PoolClient, requestId: string, error: unknown): Promise<void> {
  const code = error instanceof OrganizationResolutionError ? error.code : "OVERSIGHT_FAILED";
  let created = false;
  try {
    await db.query("SAVEPOINT leave_oversight_diagnostic");
    created = true;
    await db.query(
      `INSERT INTO leave_request_events (id, leave_request_id, actor_account_id, event_type, payload)
       VALUES ($1, $2, NULL, 'leave.oversight.unresolved', $3::jsonb)`,
      [randomUUID(), requestId, JSON.stringify({ code })],
    );
    await db.query("RELEASE SAVEPOINT leave_oversight_diagnostic");
  } catch {
    // Only roll back a savepoint that exists: ROLLBACK TO an unknown one would abort the caller's
    // transaction and turn its COMMIT into a silent rollback of the final decision.
    if (created) {
      await db.query("ROLLBACK TO SAVEPOINT leave_oversight_diagnostic");
      await db.query("RELEASE SAVEPOINT leave_oversight_diagnostic");
    }
  }
}
