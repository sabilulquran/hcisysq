/**
 * LOAN-002 / APR-002: the approval seat registry (migration 0177).
 *
 * Owner decision 2026-11-18 names a fixed kasbon chain by seat — Kepala Keuangan, Direktur, Ketua
 * Yayasan, Bendahara Yayasan, Pembina. A seat is not a job title: the approval resolver must never
 * match title text (AUTH-010-K, docs/domain/access-model.md §342, employee-loans.md D-01), so HC
 * maps each seat key to an ORG-004 position stable key, dated, exactly as ATT-011 D-10 maps an
 * overtime rule to a seat (migration 0146, `overtime-rule-seat-warnings.ts`).
 *
 * The system never guesses the mapping. An unmapped seat is a configuration error that names the
 * seat, and `approvalSeatReadiness` lets HC see it before anyone is blocked.
 */

import {
  LOAN_GOVERNANCE_CAPABILITY,
  OrganizationResolutionError,
  type ApprovalSeatTarget,
  type AuthorityResolutionInput,
  type OrganizationSnapshot,
  type ResolvedAuthority,
} from "./domain.js";
import { isEffective } from "./jakarta-date.js";
import type { OrganizationQueryable } from "./repository.js";

/** The closed set. Adding a seat is a migration (0177's CHECK) and a change here, never data. */
export const APPROVAL_SEAT_KEYS = [
  "KEPALA_KEUANGAN",
  "DIREKTUR",
  "KETUA_YAYASAN",
  "BENDAHARA_YAYASAN",
  "PEMBINA",
] as const;
export type ApprovalSeatKey = (typeof APPROVAL_SEAT_KEYS)[number];

/** For operator sentences only. Never read to resolve anything. */
export const APPROVAL_SEAT_LABELS: Readonly<Record<ApprovalSeatKey, string>> = {
  KEPALA_KEUANGAN: "Kepala Keuangan",
  DIREKTUR: "Direktur",
  KETUA_YAYASAN: "Ketua Yayasan",
  BENDAHARA_YAYASAN: "Bendahara Yayasan",
  PEMBINA: "Pembina",
};

export function isApprovalSeatKey(value: string): value is ApprovalSeatKey {
  return (APPROVAL_SEAT_KEYS as readonly string[]).includes(value);
}

export interface ApprovalSeatMapping {
  seatKey: ApprovalSeatKey;
  positionKey: string;
  seatLabel: string;
}

/**
 * The mappings in force on `date`. One open row per seat is held by the unique index in 0177, so a
 * seat appears at most once; a seat with no row in force is simply absent.
 */
export async function loadApprovalSeatMappings(
  db: OrganizationQueryable,
  date: string,
): Promise<ApprovalSeatMapping[]> {
  const result = await db.query<ApprovalSeatMapping>(
    `SELECT seat_key AS "seatKey", position_key::text AS "positionKey", seat_label AS "seatLabel"
     FROM organization_approval_seats
     WHERE effective_from <= $1::date AND (effective_to IS NULL OR effective_to >= $1::date)
     ORDER BY seat_key`,
    [date],
  );
  return result.rows.filter((row) => isApprovalSeatKey(row.seatKey));
}

export class ApprovalSeatError extends Error {
  constructor(
    readonly code: "APPROVAL_SEAT_UNMAPPED",
    readonly seatKey: ApprovalSeatKey,
    message: string,
  ) {
    super(message);
    this.name = "ApprovalSeatError";
  }
}

/**
 * Turns the seat keys a workflow asks for into position stable keys, in the order given. Fails
 * closed on the first unmapped seat, naming it: with a fixed chain one missing mapping blocks every
 * request in the institution, so the error has to say which seat HC must map (employee-loans.md
 * §16 D-18).
 */
export function resolveApprovalSeatPositions(
  mappings: readonly ApprovalSeatMapping[],
  seatKeys: readonly ApprovalSeatKey[],
): Array<{ seatKey: ApprovalSeatKey; positionKey: string }> {
  const byKey = new Map(mappings.map((item) => [item.seatKey, item]));
  return seatKeys.map((seatKey) => {
    const mapping = byKey.get(seatKey);
    if (!mapping) {
      throw new ApprovalSeatError(
        "APPROVAL_SEAT_UNMAPPED",
        seatKey,
        `Kursi persetujuan ${APPROVAL_SEAT_LABELS[seatKey]} belum dipetakan ke jabatan. `
        + "Human Capital memetakannya di Pengaturan > Kursi persetujuan.",
      );
    }
    return { seatKey, positionKey: mapping.positionKey };
  });
}

export type ApprovalSeatState =
  | "READY"
  | "UNMAPPED"
  | "POSITION_NOT_IN_FORCE"
  /** Benar-benar kosong: tidak ada baris PRIMARY/ACTING yang berlaku. Kursi tetap tidak memanjat. */
  | "VACANT"
  /**
   * LOAN-002 D-19: the seat is mapped and occupied, but by the person the readiness was asked
   * about. Their own kasbon cannot travel this chain. Reported as its own state so the answer is
   * "here is what has to be arranged", not a bare refusal.
   */
  | "SEAT_HELD_BY_REQUESTER"
  /**
   * F2 / ORG-013-1a: kursi berpejabat, tetapi pejabatnya (dan Plt-nya, bila ada) tidak memegang izin
   * menyetujui kasbon (`CAPABILITY_MISSING`). Setiap kasbon tertahan di kursi ini.
   */
  | "ACCOUNT_CAPABILITY_MISSING"
  /** ORG-013-1a: kursi berpejabat, tetapi akun pejabatnya (dan Plt-nya, bila ada) belum aktif. */
  | "HOLDER_ACCOUNT_NOT_ACTIVE"
  /** Kursi berpejabat, tetapi pejabatnya tidak layak karena alasan lain (misalnya pegawai nonaktif). */
  | "HOLDER_NOT_ELIGIBLE"
  /** Data kursi tidak dapat di-resolve (mis. dua PRIMARY, akun bentrok); lihat `resolutionCode`. */
  | "NOT_RESOLVABLE";

/** Who the readiness is being judged for, when it is judged for someone. */
export interface ApprovalSeatRequester {
  employeeId: string;
  /** Organ accounts that are the same person (ORG-013-1 butir 5 matches them by e-mail). */
  accountIds?: readonly string[];
}

export interface ApprovalSeatReadiness {
  seatKey: ApprovalSeatKey;
  state: ApprovalSeatState;
  positionKey: string | null;
  /** What HC chose, kept for display. Null when the seat has no mapping at all. */
  seatLabel: string | null;
  /** The seat's title in the structure in force, when the position is still there. */
  positionTitle: string | null;
  unitName: string | null;
  /** ORG-013: an account-held seat resolves to a Foundation Board account, not an employee. */
  holderSource: "EMPLOYEE" | "ACCOUNT" | null;
  /**
   * ORG-013-1a: pejabat yang akan dipakai runtime — `PRIMARY`, atau `ACTING` bila pejabat tetapnya
   * belum siap dan Plt-nya siap. Null bila kursi tidak dapat di-resolve.
   */
  resolvedIncumbentKind: "PRIMARY" | "ACTING" | null;
  /** `details.seatState` resolver (`HELD_NOT_READY`, `HELD_NOT_ELIGIBLE`, `VACANT`); null bila siap. */
  seatState: string | null;
  /** Syarat yang kurang menurut resolver (`ACCOUNT_NOT_ACTIVE`, `CAPABILITY_MISSING`, ...). */
  notReadyReason: string | null;
  /** Kode `OrganizationResolutionError` bila kursi tidak siap; null bila siap. */
  resolutionCode: string | null;
}

/** Bagian resolver yang dipakai layar kesiapan; panggilan yang sama dengan rantai kasbon. */
export interface ApprovalSeatResolver {
  resolveApprovalSeatInSnapshot(
    snapshot: OrganizationSnapshot,
    input: AuthorityResolutionInput,
    seat: ApprovalSeatTarget,
  ): Promise<ResolvedAuthority>;
}

/** Konteks runtime kasbon (`loans/routes.ts`): workflow `LOAN` dan capability akun organ pinjaman. */
const LOAN_SEAT_CONTEXT = { workflowKey: "LOAN", accountCapability: LOAN_GOVERNANCE_CAPABILITY } as const;

function refusalReason(details: Record<string, unknown>): string | null {
  if (typeof details.ineligibleReason === "string") return details.ineligibleReason;
  if (typeof details.lastIneligibility === "string") return details.lastIneligibility;
  // CONFLICT akun organ (AUTHORITY_NOT_CONFIGURED): identitas Akun SQ atau surel hilang, atau
  // surelnya sama dengan pegawai aktif. HC perlu tahu yang mana.
  return typeof details.reason === "string" ? details.reason : null;
}

function stateForRefusal(error: OrganizationResolutionError): ApprovalSeatState {
  switch (error.code) {
    case "AUTHORITY_SELF_RESOLUTION":
      return "SEAT_HELD_BY_REQUESTER";
    case "AUTHORITY_VACANT":
      return "VACANT";
    case "AUTHORITY_INELIGIBLE": {
      const reason = refusalReason(error.details);
      if (reason === "CAPABILITY_MISSING") return "ACCOUNT_CAPABILITY_MISSING";
      if (reason === "ACCOUNT_NOT_ACTIVE") return "HOLDER_ACCOUNT_NOT_ACTIVE";
      return "HOLDER_NOT_ELIGIBLE";
    }
    default:
      return "NOT_RESOLVABLE";
  }
}

/**
 * What HC sees before anyone is blocked: every seat in the closed set with its state against the
 * published structure in force on `date`. Read-only, and it never edits or blocks anything — the
 * designer warns, HC decides, as ORG-008-12 (decision O-8) has it for overtime rules.
 *
 * ORG-013-1a (review PR #439): the occupancy verdict is not computed here any more. Each mapped,
 * in-force seat is resolved by the same resolver call the kasbon chain makes at submission
 * (`resolveApprovalSeatInSnapshot`, `BLOCK` forced), so screen and runtime cannot disagree:
 * - PRIMARY not ready but an eligible ACTING: READY, `resolvedIncumbentKind: "ACTING"`;
 * - both not ready: the PRIMARY holder's reason (`HOLDER_ACCOUNT_NOT_ACTIVE` /
 *   `ACCOUNT_CAPABILITY_MISSING`), `seatState: "HELD_NOT_READY"`;
 * - no incumbency in force: VACANT, `seatState: "VACANT"`.
 * N1 still holds by construction: the resolver tries PRIMARY first and throws on the requester.
 */
export async function approvalSeatReadiness(
  mappings: readonly ApprovalSeatMapping[],
  snapshot: OrganizationSnapshot | null,
  date: string,
  resolver: ApprovalSeatResolver,
  requester?: ApprovalSeatRequester | undefined,
): Promise<ApprovalSeatReadiness[]> {
  const byKey = new Map(mappings.map((item) => [item.seatKey, item]));
  const requesterAccounts = new Set(requester?.accountIds ?? []);
  const unresolved = {
    resolvedIncumbentKind: null, seatState: null, notReadyReason: null, resolutionCode: null,
  } as const;
  const items: ApprovalSeatReadiness[] = [];
  // Berurutan, bukan Promise.all: validator memakai satu koneksi dan lima kursi saja.
  for (const seatKey of APPROVAL_SEAT_KEYS) {
    const mapping = byKey.get(seatKey);
    if (!mapping) {
      items.push({
        seatKey, state: "UNMAPPED", positionKey: null, seatLabel: null,
        positionTitle: null, unitName: null, holderSource: null, ...unresolved,
      });
      continue;
    }
    const base = { seatKey, positionKey: mapping.positionKey, seatLabel: mapping.seatLabel };
    const position = snapshot?.positions.find((item) => item.stableKey === mapping.positionKey);
    if (!snapshot || !position || !position.active
      || !isEffective(position.effectiveFrom, position.effectiveTo, date)) {
      items.push({
        ...base, state: "POSITION_NOT_IN_FORCE",
        positionTitle: position?.title ?? null, unitName: null, holderSource: null, ...unresolved,
      });
      continue;
    }
    const unitName = snapshot.nodes.find((node) => node.stableKey === position.nodeKey)?.name ?? null;
    const shown = {
      ...base, positionTitle: position.title, unitName, holderSource: position.holderSource ?? "EMPLOYEE",
    };
    try {
      const resolved = await resolver.resolveApprovalSeatInSnapshot(snapshot, {
        ...LOAN_SEAT_CONTEXT,
        effectiveDate: date,
        // Tanpa pemohon: string kosong tidak pernah sama dengan pegawai mana pun.
        requesterEmployeeId: requester?.employeeId ?? "",
      }, { source: `SEAT_${seatKey}`, positionKey: mapping.positionKey });
      // ORG-013-1 butir 5: akun organ yang sama orangnya dengan pemohon ditolak runtime kasbon
      // sesudah resolusi; layar ini mengatakannya lebih dulu.
      const heldByRequester = requester !== undefined && (
        (resolved.employeeId !== null && resolved.employeeId === requester.employeeId)
        || (typeof resolved.accountId === "string" && requesterAccounts.has(resolved.accountId)));
      items.push({
        ...shown,
        state: heldByRequester ? "SEAT_HELD_BY_REQUESTER" : "READY",
        resolvedIncumbentKind: resolved.incumbentKind === "ACTING" ? "ACTING" : "PRIMARY",
        seatState: null, notReadyReason: null, resolutionCode: null,
      });
    } catch (error) {
      if (!(error instanceof OrganizationResolutionError)) throw error;
      items.push({
        ...shown,
        state: stateForRefusal(error),
        resolvedIncumbentKind: null,
        seatState: typeof error.details.seatState === "string" ? error.details.seatState : null,
        notReadyReason: refusalReason(error.details),
        resolutionCode: error.code,
      });
    }
  }
  return items;
}
