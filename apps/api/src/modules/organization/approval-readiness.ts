// ORG-004 D-R8 (DRAFT 2026-12-03): kesiapan persetujuan per pegawai dan per alur.
//
// Layar Kesiapan sebelumnya menghitung satu angka, "atasan belum bisa ditentukan", untuk setiap
// pegawai yang resolvernya gagal karena sebab apa pun. Sejak D-R5, kursi yang pejabatnya ada tetapi
// akunnya belum aktif menolak — jadi pegawai yang atasannya tertulis jelas di bagan ikut terhitung
// sebagai "atasan belum bisa ditentukan". Pembacaan production 2026-12-03 menandai 97 pegawai aktif
// dengan label itu, 95 di antaranya terkait calon atasan yang akunnya belum aktif dan 1 tanpa unit —
// angka yang tidak saling lepas dan bukan bukti 97 kursi atasan kosong (penelusuran bagan 2026-11-23
// menemukan kepala untuk 96 dari 96). Satu label menyamakan lima keadaan yang jalan keluarnya
// berbeda: bagan yang harus diperbaiki, akun yang harus diaktifkan, izin yang harus diberikan,
// aturan yang belum dipetakan, dan mode yang memang belum dipindah.
//
// Modul ini memisahkan tiga sumbu yang tidak boleh dijumlahkan satu sama lain:
//
// 1. **Calon dari bagan terbit** — siapa yang bagan tunjuk untuk tiap langkah, dan kalau tidak ada,
//    alasan strukturalnya. Dihitung dengan resolver ORG-004 yang sama yang dipakai approval (tidak
//    ada mesin kedua), lewat metode per langkahnya.
// 2. **Kelayakan calon itu** — akun HCIS aktif atau belum, izin cukup atau kurang. Ini bukan
//    keadaan bagan; bagannya benar, orangnya ada.
// 3. **Mode sumber approval** — `LEGACY` / `SHADOW` / `STRUCTURE` dari saklar rollout, plus apakah
//    kolom lama (yang dibaca `LEGACY`) cukup untuk alur ini.
//
// Murni: tidak membaca basis data dan tidak menulis apa pun. Route yang memegang basis data memuat
// snapshot, status akun, mode, dan kursi persetujuan, lalu memanggil `buildApprovalReadiness`.

import type {
  AuthorityEligibilityValidator,
  AuthorityRequirement,
  OrganizationRolloutMode,
  OrganizationSnapshot,
  ResolvedAuthority,
} from "./domain.js";
import { LEAVE_GOVERNANCE_CAPABILITY, LOAN_GOVERNANCE_CAPABILITY, OrganizationResolutionError } from "./domain.js";
import { isEffective } from "./jakarta-date.js";
import { OrganizationAuthorityResolver } from "./resolver.js";
import {
  APPROVAL_SEAT_KEYS,
  APPROVAL_SEAT_LABELS,
  type ApprovalSeatKey,
  type ApprovalSeatMapping,
} from "./approval-seats.js";
import {
  ORGANIZATION_WORKFLOW_AUTHORITY_REQUIREMENTS,
  ORGANIZATION_WORKFLOW_KEYS,
  usesAcademicLine,
  type OrganizationWorkflowKey,
} from "./workflow-keys.js";

/** Pemakaian satu kolom lama oleh satu alur ketika modenya `LEGACY` atau `SHADOW`. */
export type LegacyColumnUse = "REQUIRED" | "OPTIONAL" | "UNUSED";

/**
 * Apa yang benar-benar dilakukan runtime tiap kunci, disalin dari pemanggilnya (bukan dari
 * ingatan). Peta yang lebih panjang — termasuk pembaca kolom lama yang tidak punya kunci rollout —
 * ada di `docs/domain/approval-source-transition.md`.
 */
export interface WorkflowApprovalProfile {
  workflowKey: OrganizationWorkflowKey;
  label: string;
  /** Rantai yang diminta runtime dari resolver ketika modenya `STRUCTURE` (D-R3). */
  requirement: AuthorityRequirement;
  legacy: { directManager: LegacyColumnUse; unitApprover: LegacyColumnUse };
  /**
   * Benar bila pada `LEGACY` atasan yang tidak ditemukan tidak menolak pengajuan, melainkan
   * menyimpan item tanpa penilai untuk ditugaskan HC (PERF-001 D-01, TRAIN-001 E-14).
   */
  unresolvedIsAssignedByHc: boolean;
  /**
   * Kapabilitas yang dikirim runtime untuk principal akun organ (ORG-013). `null`: alur ini tidak
   * menerima akun organ, sehingga kursi akun organ gagal tertutup (`INVALID_AUTHORITY_PRINCIPAL`).
   */
  accountCapability: string | null;
  /**
   * Catatan yang harus terbaca operator: hal yang runtime lakukan dan yang mudah disalahpahami.
   * Bukan aturan; aturannya di kode pemanggil.
   */
  notes: string[];
}

const LINE_AND_UNIT_LEGACY = { directManager: "REQUIRED", unitApprover: "REQUIRED" } as const;
const LINE_ONLY_LEGACY = { directManager: "REQUIRED", unitApprover: "UNUSED" } as const;

const LEAVE_NOTE = "Penyetuju ditetapkan saat pegawai mengajukan. Perubahan bagan sesudahnya tidak mengubah pengajuan yang sudah ada.";
/** ORG-016 (DRAFT A-1): alur cuti membawa rung atasan akademik bila bagan menunjuknya. */
const ACADEMIC_LINE_NOTE =
  "Bila bagan organisasi menunjuk atasan akademik untuk pemohon, atasan itu ikut menyetujui setelah atasan langsung dan sebelum penyetuju unit. Ini hanya berlaku bila persetujuan sudah memakai bagan organisasi.";
const LINE_ONLY_STRUCTURE_NOTE =
  "Hanya atasan langsung yang menentukan; penyetuju unit tidak dipakai di alur ini.";

export const WORKFLOW_APPROVAL_PROFILES: Record<OrganizationWorkflowKey, WorkflowApprovalProfile> = {
  "leave.annual": {
    workflowKey: "leave.annual", label: "Cuti Tahunan", requirement: "LINE_AND_UNIT",
    legacy: LINE_AND_UNIT_LEGACY, unresolvedIsAssignedByHc: false,
    accountCapability: LEAVE_GOVERNANCE_CAPABILITY, notes: [LEAVE_NOTE, ACADEMIC_LINE_NOTE],
  },
  "leave.employee_marriage": {
    workflowKey: "leave.employee_marriage", label: "Cuti Menikah", requirement: "LINE_AND_UNIT",
    legacy: LINE_AND_UNIT_LEGACY, unresolvedIsAssignedByHc: false,
    accountCapability: LEAVE_GOVERNANCE_CAPABILITY, notes: [LEAVE_NOTE, ACADEMIC_LINE_NOTE],
  },
  "leave.child_marriage": {
    workflowKey: "leave.child_marriage", label: "Cuti Pernikahan Anak", requirement: "LINE_AND_UNIT",
    legacy: LINE_AND_UNIT_LEGACY, unresolvedIsAssignedByHc: false,
    accountCapability: LEAVE_GOVERNANCE_CAPABILITY, notes: [LEAVE_NOTE, ACADEMIC_LINE_NOTE],
  },
  "leave.child_circumcision": {
    workflowKey: "leave.child_circumcision", label: "Cuti Khitan Anak", requirement: "LINE_AND_UNIT",
    legacy: LINE_AND_UNIT_LEGACY, unresolvedIsAssignedByHc: false,
    accountCapability: LEAVE_GOVERNANCE_CAPABILITY, notes: [LEAVE_NOTE, ACADEMIC_LINE_NOTE],
  },
  "leave.hajj": {
    workflowKey: "leave.hajj", label: "Cuti Haji", requirement: "LINE_AND_UNIT",
    legacy: LINE_AND_UNIT_LEGACY, unresolvedIsAssignedByHc: false,
    accountCapability: LEAVE_GOVERNANCE_CAPABILITY, notes: [LEAVE_NOTE, ACADEMIC_LINE_NOTE],
  },
  "leave.unpaid": {
    workflowKey: "leave.unpaid", label: "Cuti Tanpa Gaji", requirement: "UNIT_ONLY",
    legacy: { directManager: "UNUSED", unitApprover: "REQUIRED" }, unresolvedIsAssignedByHc: false,
    accountCapability: LEAVE_GOVERNANCE_CAPABILITY,
    notes: [LEAVE_NOTE, ACADEMIC_LINE_NOTE, "Bila pemohon sendiri adalah penyetuju unitnya, pengajuan tidak dapat dikirim."],
  },
  LOAN: {
    workflowKey: "LOAN", label: "Kasbon", requirement: "UNIT_AND_APPROVAL_SEATS",
    legacy: LINE_AND_UNIT_LEGACY, unresolvedIsAssignedByHc: false,
    accountCapability: LOAN_GOVERNANCE_CAPABILITY,
    notes: [
      "Bila memakai bagan organisasi, urutannya penyetuju unit lalu kursi persetujuan tetap. Kursi yang kosong tidak dialihkan ke atasannya.",
      "Kursi Pembina hanya ikut menyetujui untuk nominal di atas batas.",
    ],
  },
  OVERTIME: {
    workflowKey: "OVERTIME", label: "Lembur", requirement: "LINE_ONLY",
    legacy: LINE_ONLY_LEGACY, unresolvedIsAssignedByHc: false, accountCapability: null,
    notes: [LINE_ONLY_STRUCTURE_NOTE, "Daftar bawahan untuk perintah lembur mengikuti sumber penyetuju lembur: bagan organisasi bila sudah dipindahkan, data atasan lama bila belum."],
  },
  PERF: {
    workflowKey: "PERF", label: "Penilaian Kinerja", requirement: "LINE_ONLY",
    legacy: LINE_ONLY_LEGACY, unresolvedIsAssignedByHc: true, accountCapability: null,
    notes: [LINE_ONLY_STRUCTURE_NOTE, "Penilai yang tidak ditemukan tidak menolak; HC menugaskannya."],
  },
  REIMBURSEMENT: {
    workflowKey: "REIMBURSEMENT", label: "Reimbursement", requirement: "LINE_AND_UNIT",
    legacy: LINE_AND_UNIT_LEGACY, unresolvedIsAssignedByHc: false, accountCapability: null, notes: [],
  },
  TRAINING: {
    workflowKey: "TRAINING", label: "Evaluasi Pelatihan", requirement: "LINE_ONLY",
    legacy: LINE_ONLY_LEGACY, unresolvedIsAssignedByHc: true, accountCapability: null,
    notes: [LINE_ONLY_STRUCTURE_NOTE, "Penilai yang tidak ditemukan tidak menolak; HC menugaskannya."],
  },
  TRIP: {
    workflowKey: "TRIP", label: "Perjalanan Dinas", requirement: "LINE_AND_UNIT",
    legacy: LINE_AND_UNIT_LEGACY, unresolvedIsAssignedByHc: false, accountCapability: null, notes: [],
  },
  WORK_ARRANGEMENT: {
    workflowKey: "WORK_ARRANGEMENT", label: "Pengaturan Kerja", requirement: "LINE_AND_UNIT",
    legacy: LINE_AND_UNIT_LEGACY, unresolvedIsAssignedByHc: false, accountCapability: null, notes: [],
  },
};

// Penjaga: profil tidak boleh menyimpang dari tabel requirement D-R3. Dijalankan sekali saat modul
// dimuat; tesnya juga menegaskan hal yang sama.
for (const key of ORGANIZATION_WORKFLOW_KEYS) {
  if (WORKFLOW_APPROVAL_PROFILES[key].requirement !== ORGANIZATION_WORKFLOW_AUTHORITY_REQUIREMENTS[key]) {
    throw new Error(`Approval profile for ${key} disagrees with ORGANIZATION_WORKFLOW_AUTHORITY_REQUIREMENTS.`);
  }
}

/**
 * Kategori struktural satu langkah, dan — untuk satu pegawai — satu kategori utama.
 *
 * - `READY`: bagan menunjuk calon dan calon itu layak sekarang.
 * - `NO_PLACEMENT`: pegawainya belum punya penempatan utama (unit/jabatan) yang berlaku, penempatannya
 *   ganda, atau belum ada bagan terbit sama sekali.
 * - `SEAT_EMPTY`: penempatannya ada, tetapi kursi atau ikatan wewenang yang dicari kosong: kursi tanpa
 *   pejabat yang kebijakannya menahan, kursi yang menuntut Plt, ikatan pemimpin/penyetuju unit yang
 *   tidak ada sampai puncak, atau pejabat yang sudah bukan pegawai aktif dan pendakiannya habis.
 * - `CANDIDATE_ACCOUNT_NOT_ACTIVE`: bagan menunjuk orangnya; akun HCIS-nya belum aktif (diundang,
 *   nonaktif, atau belum dibuat). Bagan tidak perlu diubah.
 * - `CANDIDATE_CAPABILITY_MISSING`: bagan menunjuk orangnya dan akunnya aktif, tetapi izin yang
 *   diminta runtime belum ada. Hari ini hanya kursi akun organ yang diminta izin.
 * - `CHAIN_NOT_MAPPED`: aturan atau rantainya belum terpetakan atau bertentangan — kursi persetujuan
 *   tetap yang belum dipetakan, ikatan ganda, siklus, kursi akun organ pada alur yang tidak menerima
 *   akun organ, atau langkah yang jatuh kepada pemohon sendiri tanpa jalan keluar.
 */
export type ApprovalReadinessCategory =
  | "READY"
  | "NO_PLACEMENT"
  | "SEAT_EMPTY"
  | "CANDIDATE_ACCOUNT_NOT_ACTIVE"
  | "CANDIDATE_CAPABILITY_MISSING"
  | "CHAIN_NOT_MAPPED";

/**
 * Urutan untuk kategori utama satu pegawai: masalah yang paling dasar menang. Bagan yang belum
 * menempatkan orangnya harus dibereskan sebelum siapa pun membicarakan akun atasannya.
 */
export const APPROVAL_READINESS_CATEGORY_ORDER: readonly ApprovalReadinessCategory[] = [
  "NO_PLACEMENT",
  "CHAIN_NOT_MAPPED",
  "SEAT_EMPTY",
  "CANDIDATE_ACCOUNT_NOT_ACTIVE",
  "CANDIDATE_CAPABILITY_MISSING",
  "READY",
];

export type ApprovalRung =
  | "GOVERNANCE_APPROVER"
  | "DIRECT_MANAGER"
  /** ORG-016: present only for an employee the chart gives an academic supervisor. */
  | "ACADEMIC_SUPERVISOR"
  | "UNIT_APPROVER"
  | `SEAT_${ApprovalSeatKey}`;

export interface ApprovalCandidate {
  /** Null untuk principal akun organ; namanya sengaja tidak disebut (ORG-013). */
  employeeId: string | null;
  accountId: string | null;
  name: string;
  positionKey: string | null;
  positionTitle: string | null;
  unitName: string | null;
  incumbentKind: "PRIMARY" | "ACTING" | "OVERRIDE" | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  /** Status akun HCIS calon: `active`, `invited`, `disabled`, … atau `null` bila belum ada akun. */
  accountStatus: string | null;
}

export interface ApprovalRungReadiness {
  rung: ApprovalRung;
  category: ApprovalReadinessCategory;
  /** Kode resolver atau kode kursi; null bila READY. */
  code: string | null;
  candidate: ApprovalCandidate | null;
  /** Benar untuk kursi yang hanya masuk rantai pada sebagian pengajuan (Pembina kasbon). */
  conditional: boolean;
  /** Rung yang sengaja dibuang karena jatuh kepada pemohon sendiri (D-R6), bukan masalah. */
  droppedAsSelf: boolean;
  /**
   * Kursi berpejabat yang dilewati pendakian `CLIMB_TO_PARENT` sebelum calon ditemukan — misalnya
   * pejabat yang sudah bukan pegawai aktif, atau kursi akun organ yang belum layak (ORG-013-1 tetap
   * memanjat). Tidak mengubah kategori; ditampilkan supaya pelewatan tidak pernah diam.
   */
  skippedSeats: Array<{ positionKey: string; positionTitle: string; holder: "EMPLOYEE" | "ACCOUNT" }>;
}

export interface LegacyReadiness {
  directManager: { employeeId: string | null; name: string | null; accountStatus: string | null; use: LegacyColumnUse };
  unitApprover: { employeeId: string | null; name: string | null; accountStatus: string | null; use: LegacyColumnUse };
  /** Kode yang akan dijawab runtime `LEGACY` hari ini, atau null bila kolomnya cukup. */
  blocker: string | null;
  /**
   * PERF/TRAINING: kolom atasan lama kosong tidak menolak — item disimpan tanpa penilai dan HC
   * menugaskannya. Bukan blocker, tetapi juga bukan "data lama cukup".
   */
  assignedByHc: boolean;
}

export interface ApprovalReadinessRow {
  employeeId: string;
  employeeNumber: string;
  fullName: string;
  unitName: string | null;
  mode: OrganizationRolloutMode;
  /** Sumber yang benar-benar dipakai runtime: `LEGACY` untuk LEGACY dan SHADOW. */
  authoritativeSource: "LEGACY" | "STRUCTURE";
  governanceApplied: boolean;
  /** Kategori utama menurut bagan (sumbu 1+2), terlepas dari mode. */
  category: ApprovalReadinessCategory;
  rungs: ApprovalRungReadiness[];
  legacy: LegacyReadiness;
  /** Siap menurut sumber yang berlaku sekarang (sumbu 3). */
  readyUnderCurrentSource: boolean;
}

export interface ApprovalReadinessEmployee {
  id: string;
  employeeNumber: string;
  fullName: string;
  legacyDirectManagerEmployeeId: string | null;
  legacyUnitApproverEmployeeId: string | null;
}

export interface ApprovalReadinessInput {
  workflowKey: OrganizationWorkflowKey;
  asOf: string;
  snapshot: OrganizationSnapshot | null;
  /** Pegawai aktif yang dinilai. */
  employees: ApprovalReadinessEmployee[];
  eligibility: AuthorityEligibilityValidator;
  /** Nama dan status akun setiap pegawai yang mungkin menjadi calon (termasuk yang tidak aktif). */
  people: ReadonlyMap<string, {
    fullName: string;
    accountStatus: string | null;
    /** Pegawai aktif, belum dihapus, dan dikelola HCIS (`hydrateApprovalChain`). Tanpa nilai: dianggap aktif. */
    approverActive?: boolean;
  }>;
  /** Status akun organ (ORG-013) per account id, untuk kursi yang dipegang akun. */
  organAccounts?: ReadonlyMap<string, string> | undefined;
  modes: ReadonlyMap<string, OrganizationRolloutMode>;
  /** LOAN saja: kursi persetujuan yang berlaku. Kelayakan akun organ dinilai resolver (`eligibility`). */
  seats?: {
    mappings: readonly ApprovalSeatMapping[];
    /** Kursi yang hanya masuk rantai di atas ambang nominal. */
    conditionalSeats: ReadonlySet<ApprovalSeatKey>;
  } | undefined;
}

const NO_PLACEMENT_CODES = new Set([
  "MEMBERSHIP_NOT_CONFIGURED", "AMBIGUOUS_MEMBERSHIP", "STRUCTURE_NOT_CONFIGURED", "NO_STRUCTURE",
]);
const SEAT_EMPTY_CODES = new Set([
  "AUTHORITY_VACANT", "ACTING_AUTHORITY_REQUIRED", "POSITION_NOT_CONFIGURED", "VACANT",
  "POSITION_NOT_IN_FORCE",
]);

/**
 * Menerjemahkan penolakan resolver menjadi kategori dan, bila resolver menyebutnya, calon yang
 * menghentikan rantai. Tidak menebak siapa pun yang tidak disebut resolver.
 */
export function classifyResolutionError(error: unknown): {
  category: ApprovalReadinessCategory;
  code: string;
  ineligible: { employeeId: string | null; accountId: string | null; positionKey: string | null } | null;
} {
  if (!(error instanceof OrganizationResolutionError)) {
    return { category: "CHAIN_NOT_MAPPED", code: "ORGANIZATION_RESOLUTION_FAILED", ineligible: null };
  }
  const { code, details } = error;
  if (NO_PLACEMENT_CODES.has(code)) return { category: "NO_PLACEMENT", code, ineligible: null };
  if (SEAT_EMPTY_CODES.has(code)) return { category: "SEAT_EMPTY", code, ineligible: null };
  if (code === "AUTHORITY_NOT_CONFIGURED") {
    // Resolver menandai sendiri apakah konfigurasinya bertentangan (ganda/tak terbedakan) atau
    // kosong; kalimat pesannya tidak dibaca, supaya mengubah kalimat tidak mengubah kategori.
    // Tanpa tanda (pelempar baru yang lupa) jatuh ke CHAIN_NOT_MAPPED: tidak pernah mengaku
    // "kursi kosong" tanpa bukti.
    const configuration = details.configuration;
    return { category: configuration === "MISSING" ? "SEAT_EMPTY" : "CHAIN_NOT_MAPPED", code, ineligible: null };
  }
  if (code === "AUTHORITY_INELIGIBLE") {
    const reason = typeof details.ineligibleReason === "string" ? details.ineligibleReason : null;
    const employeeId = typeof details.ineligibleEmployeeId === "string" ? details.ineligibleEmployeeId : null;
    const accountId = typeof details.ineligibleAccountId === "string" ? details.ineligibleAccountId : null;
    const positionKey = typeof details.ineligiblePositionKey === "string" ? details.ineligiblePositionKey : null;
    if ((employeeId || accountId) && reason === "ACCOUNT_NOT_ACTIVE") {
      return { category: "CANDIDATE_ACCOUNT_NOT_ACTIVE", code: "APPROVER_ACCOUNT_NOT_READY", ineligible: { employeeId, accountId, positionKey } };
    }
    if ((employeeId || accountId) && reason === "CAPABILITY_MISSING") {
      return { category: "CANDIDATE_CAPABILITY_MISSING", code: "APPROVER_CAPABILITY_MISSING", ineligible: { employeeId, accountId, positionKey } };
    }
    // EMPLOYEE_NOT_ACTIVE, atau pendakian habis tanpa kursi yang menolak: kursinya pada hakikatnya
    // tidak berpenghuni.
    return { category: "SEAT_EMPTY", code, ineligible: null };
  }
  return { category: "CHAIN_NOT_MAPPED", code, ineligible: null };
}

function worst(categories: ApprovalReadinessCategory[]): ApprovalReadinessCategory {
  for (const candidate of APPROVAL_READINESS_CATEGORY_ORDER) {
    if (categories.includes(candidate)) return candidate;
  }
  return "READY";
}

function effectiveIncumbency(
  snapshot: OrganizationSnapshot,
  positionKey: string,
  principal: { employeeId: string | null; accountId: string | null },
  asOf: string,
) {
  return snapshot.incumbencies.find((item) => item.positionKey === positionKey
    && isEffective(item.effectiveFrom, item.effectiveTo, asOf)
    && (principal.employeeId
      ? item.employeeId === principal.employeeId
      : Boolean(principal.accountId) && item.accountId === principal.accountId));
}

function candidateOf(
  input: ApprovalReadinessInput,
  snapshot: OrganizationSnapshot,
  principal: { employeeId: string | null; accountId: string | null; positionKey: string | null; incumbentKind?: string | null },
): ApprovalCandidate {
  const position = principal.positionKey
    ? snapshot.positions.find((item) => item.stableKey === principal.positionKey) ?? null
    : null;
  const incumbency = principal.positionKey
    ? effectiveIncumbency(snapshot, principal.positionKey, principal, input.asOf)
    : undefined;
  const person = principal.employeeId ? input.people.get(principal.employeeId) : undefined;
  const kind = principal.incumbentKind ?? incumbency?.kind ?? null;
  return {
    employeeId: principal.employeeId,
    accountId: principal.employeeId ? null : principal.accountId,
    name: principal.employeeId ? person?.fullName ?? "" : "Penyetuju Pengurus Yayasan",
    positionKey: principal.positionKey,
    positionTitle: position?.title ?? null,
    unitName: position ? snapshot.nodes.find((node) => node.stableKey === position.nodeKey)?.name ?? null : null,
    incumbentKind: kind === "PRIMARY" || kind === "ACTING" || kind === "OVERRIDE" ? kind : null,
    effectiveFrom: incumbency?.effectiveFrom ?? null,
    effectiveTo: incumbency?.effectiveTo ?? null,
    accountStatus: principal.employeeId
      ? person?.accountStatus ?? null
      : principal.accountId ? input.organAccounts?.get(principal.accountId) ?? null : null,
  };
}

function skippedSeats(snapshot: OrganizationSnapshot, authority: ResolvedAuthority, asOf: string) {
  const positionsByKey = new Map(snapshot.positions.map((item) => [item.stableKey, item]));
  const visited = authority.path.filter((entry) => positionsByKey.has(entry));
  return visited.slice(0, -1).flatMap((positionKey) => {
    const held = snapshot.incumbencies.find((item) => item.positionKey === positionKey
      && isEffective(item.effectiveFrom, item.effectiveTo, asOf));
    if (!held) return [];
    const position = positionsByKey.get(positionKey)!;
    return [{
      positionKey,
      positionTitle: position.title,
      holder: (position.holderSource ?? "EMPLOYEE") === "ACCOUNT" || held.accountId ? "ACCOUNT" as const : "EMPLOYEE" as const,
    }];
  });
}

function readyRung(
  input: ApprovalReadinessInput,
  snapshot: OrganizationSnapshot,
  rung: ApprovalRung,
  authority: ResolvedAuthority,
): ApprovalRungReadiness {
  return {
    rung,
    category: "READY",
    code: null,
    candidate: candidateOf(input, snapshot, {
      employeeId: authority.employeeId,
      accountId: authority.accountId ?? null,
      positionKey: authority.positionKey,
      incumbentKind: authority.incumbentKind,
    }),
    conditional: false,
    droppedAsSelf: false,
    skippedSeats: skippedSeats(snapshot, authority, input.asOf),
  };
}

function failedRung(
  input: ApprovalReadinessInput,
  snapshot: OrganizationSnapshot,
  rung: ApprovalRung,
  error: unknown,
): ApprovalRungReadiness {
  const classified = classifyResolutionError(error);
  return {
    rung,
    category: classified.category,
    code: classified.code,
    candidate: classified.ineligible
      ? candidateOf(input, snapshot, {
          employeeId: classified.ineligible.employeeId,
          accountId: classified.ineligible.accountId,
          positionKey: classified.ineligible.positionKey,
        })
      : null,
    conditional: false,
    droppedAsSelf: false,
    skippedSeats: [],
  };
}

async function attempt<T>(work: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    return { ok: false, error };
  }
}

/**
 * Kursi persetujuan kasbon. ORG-013-1a (integrasi #437 + #439): setiap kursi yang terpetakan dan
 * berlaku di-resolve dengan panggilan resolver yang sama dengan rantai kasbon saat pengajuan
 * (`resolveApprovalSeatInSnapshot`, konteks `LOAN` + izin pinjaman akun organ), lalu penolakannya
 * diklasifikasi `classifyResolutionError`. Tidak ada lagi tebakan "pejabat PRIMARY" di sini, jadi
 * Plt yang menyelamatkan kursi terbaca READY, kursi berpejabat yang belum siap menahan dengan
 * calon PRIMARY-nya, dan data kursi yang bentrok (dua PRIMARY, akun organ CONFLICT) tidak pernah
 * terbaca READY.
 */
async function seatRungs(
  input: ApprovalReadinessInput,
  snapshot: OrganizationSnapshot,
  employeeId: string,
  resolver: OrganizationAuthorityResolver,
): Promise<ApprovalRungReadiness[]> {
  const seats = input.seats;
  if (!seats) {
    return APPROVAL_SEAT_KEYS.map((seatKey) => ({
      rung: `SEAT_${seatKey}` as const, category: "CHAIN_NOT_MAPPED" as const, code: "APPROVAL_SEAT_UNMAPPED",
      candidate: null, conditional: false, droppedAsSelf: false, skippedSeats: [],
    }));
  }
  const byKey = new Map(seats.mappings.map((item) => [item.seatKey, item]));
  const rungs: ApprovalRungReadiness[] = [];
  // Berurutan, seperti `approvalSeatReadiness`: satu validator, lima kursi.
  for (const seatKey of APPROVAL_SEAT_KEYS) {
    const rung = `SEAT_${seatKey}` as const;
    const conditional = seats.conditionalSeats.has(seatKey);
    const mapping = byKey.get(seatKey);
    if (!mapping) {
      rungs.push({ rung, category: "CHAIN_NOT_MAPPED", code: "APPROVAL_SEAT_UNMAPPED", candidate: null, conditional, droppedAsSelf: false, skippedSeats: [] });
      continue;
    }
    const position = snapshot.positions.find((item) => item.stableKey === mapping.positionKey);
    if (!position || !position.active || !isEffective(position.effectiveFrom, position.effectiveTo, input.asOf)) {
      rungs.push({ rung, category: "SEAT_EMPTY", code: "POSITION_NOT_IN_FORCE", candidate: null, conditional, droppedAsSelf: false, skippedSeats: [] });
      continue;
    }
    const resolved = await attempt(() => resolver.resolveApprovalSeatInSnapshot(snapshot, {
      workflowKey: "LOAN",
      accountCapability: LOAN_GOVERNANCE_CAPABILITY,
      effectiveDate: input.asOf,
      requesterEmployeeId: employeeId,
    }, { source: rung, positionKey: mapping.positionKey }));
    if (resolved.ok) {
      rungs.push({ ...readyRung(input, snapshot, rung, resolved.value), conditional });
    } else if (resolved.error instanceof OrganizationResolutionError && resolved.error.code === "AUTHORITY_SELF_RESOLUTION") {
      // LOAN-002 D-19: kursinya dipegang pemohon sendiri; kasbonnya tidak dapat melewati rantai ini.
      rungs.push({
        rung, category: "CHAIN_NOT_MAPPED", code: "LOAN_APPROVAL_SEAT_SELF",
        candidate: candidateOf(input, snapshot, { employeeId, accountId: null, positionKey: mapping.positionKey }),
        conditional, droppedAsSelf: false, skippedSeats: [],
      });
    } else {
      rungs.push({ ...failedRung(input, snapshot, rung, resolved.error), conditional });
    }
  }
  return rungs;
}

function legacyReadiness(
  input: ApprovalReadinessInput,
  profile: WorkflowApprovalProfile,
  employee: ApprovalReadinessEmployee,
): LegacyReadiness {
  const side = (employeeId: string | null, use: LegacyColumnUse) => {
    const person = employeeId ? input.people.get(employeeId) : undefined;
    return { employeeId, name: person?.fullName ?? null, accountStatus: person?.accountStatus ?? null, use };
  };
  // Seperti `hydrateApprovalChain`: approver yang bukan pegawai aktif, sudah dihapus, atau di luar
  // pengelolaan HCIS tidak ditemukan, sehingga runtime menjawab APPROVER_NOT_ACTIVE.
  const approverActive = (employeeId: string | null) => {
    const person = employeeId ? input.people.get(employeeId) : undefined;
    return person !== undefined && (person.approverActive ?? true);
  };
  const directManager = side(employee.legacyDirectManagerEmployeeId, profile.legacy.directManager);
  const unitApprover = side(employee.legacyUnitApproverEmployeeId, profile.legacy.unitApprover);
  let blocker: string | null = null;
  let assignedByHc = false;
  // Urutan sama dengan `resolveLeaveLineApprovalChain`/`snapshotLeaveRolloutAuthorities`: atasan
  // langsung dulu, lalu penyetuju unit, lalu pegawai yang tidak aktif, lalu akun yang belum aktif.
  // Atasan yang menunjuk pemohon sendiri dibuang `legacyAuthorities`, jadi terbaca sebagai kosong.
  // Pada PERF/TRAINING kosong berarti item disimpan tanpa penilai untuk ditugaskan HC — tidak
  // menolak, tetapi juga tidak merutekan; itu dicatat sebagai `assignedByHc`, bukan blocker.
  if (directManager.use === "REQUIRED" && (!directManager.employeeId || directManager.employeeId === employee.id)) {
    if (profile.unresolvedIsAssignedByHc) assignedByHc = true;
    else blocker = "DIRECT_MANAGER_MISSING";
  } else if (unitApprover.use === "REQUIRED" && !unitApprover.employeeId) {
    blocker = "UNIT_APPROVER_MISSING";
  } else if (profile.requirement === "UNIT_ONLY" && unitApprover.employeeId === employee.id) {
    blocker = "UNIT_APPROVER_SELF";
  } else if (!profile.unresolvedIsAssignedByHc) {
    const approvers = [directManager, unitApprover].filter((item) =>
      item.use !== "UNUSED" && item.employeeId && item.employeeId !== employee.id);
    if (approvers.some((item) => !approverActive(item.employeeId))) {
      blocker = "APPROVER_NOT_ACTIVE";
    } else if (approvers.some((item) => item.accountStatus !== "active")) {
      blocker = "APPROVER_ACCOUNT_NOT_READY";
    }
  }
  return { directManager, unitApprover, blocker, assignedByHc };
}

/** Kesiapan satu alur untuk setiap pegawai aktif. Satu resolver, satu cache kelayakan. */
export async function buildApprovalReadiness(input: ApprovalReadinessInput): Promise<ApprovalReadinessRow[]> {
  const profile = WORKFLOW_APPROVAL_PROFILES[input.workflowKey];
  const { snapshot } = input;
  const rows: ApprovalReadinessRow[] = [];
  const resolver = snapshot
    ? new OrganizationAuthorityResolver({ loadEffectiveSnapshot: async () => snapshot }, { eligibilityValidator: input.eligibility })
    : null;

  for (const employee of input.employees) {
    const mode = input.modes.get(employee.id) ?? "LEGACY";
    const legacy = legacyReadiness(input, profile, employee);
    const rungs: ApprovalRungReadiness[] = [];
    let governanceApplied = false;
    let unitName: string | null = null;

    if (!snapshot || !resolver) {
      rungs.push({
        rung: profile.requirement === "LINE_AND_UNIT" || profile.requirement === "LINE_ONLY" ? "DIRECT_MANAGER" : "UNIT_APPROVER",
        category: "NO_PLACEMENT", code: "NO_STRUCTURE", candidate: null,
        conditional: false, droppedAsSelf: false, skippedSeats: [],
      });
    } else {
      const membership = snapshot.memberships.find((item) => item.employeeId === employee.id && item.isPrimary
        && isEffective(item.effectiveFrom, item.effectiveTo, input.asOf));
      unitName = membership ? snapshot.nodes.find((node) => node.stableKey === membership.nodeKey)?.name ?? null : null;
      const resolution = {
        requesterEmployeeId: employee.id,
        effectiveDate: input.asOf,
        workflowKey: input.workflowKey,
        ...(profile.accountCapability ? { accountCapability: profile.accountCapability } : {}),
      };

      // Kasbon tidak mengenal pintas GOVERNANCE_APPROVER (LOAN-002); alur lain mendahulukannya,
      // persis seperti `resolveLineAuthorities`.
      if (profile.requirement !== "UNIT_AND_APPROVAL_SEATS") {
        const governance = await attempt(() => resolver.resolveGovernanceApprover(resolution));
        if (!governance.ok) {
          rungs.push(failedRung(input, snapshot, "GOVERNANCE_APPROVER", governance.error));
          governanceApplied = true;
        } else if (governance.value) {
          rungs.push(readyRung(input, snapshot, "GOVERNANCE_APPROVER", governance.value));
          governanceApplied = true;
        }
      }

      if (!governanceApplied) {
        if (profile.requirement === "LINE_AND_UNIT" || profile.requirement === "LINE_ONLY") {
          const manager = await attempt(() => resolver.resolveDirectManager(resolution));
          rungs.push(manager.ok
            ? readyRung(input, snapshot, "DIRECT_MANAGER", manager.value)
            : failedRung(input, snapshot, "DIRECT_MANAGER", manager.error));
        }
        // ORG-016: the academic rung, read with the runtime rules. No binding → no rung at all, so
        // the readiness of everyone outside a teaching unit is unchanged.
        if (profile.requirement !== "LINE_ONLY" && usesAcademicLine(input.workflowKey)) {
          const academic = await attempt(() => resolver.resolveAcademicSupervisor(resolution));
          if (!academic.ok) {
            rungs.push(failedRung(input, snapshot, "ACADEMIC_SUPERVISOR", academic.error));
          } else if (academic.value.authority) {
            rungs.push(readyRung(input, snapshot, "ACADEMIC_SUPERVISOR", academic.value.authority));
          } else if (academic.value.bound) {
            rungs.push({
              rung: "ACADEMIC_SUPERVISOR", category: "READY", code: null, candidate: null,
              conditional: false, droppedAsSelf: academic.value.dropped === "SELF", skippedSeats: [],
            });
          }
        }
        const approver = profile.requirement === "LINE_ONLY"
          ? null
          : await attempt(() => resolver.resolveUnitApprover(resolution));
        if (!approver) {
          // D-R9: alur garis saja tidak membaca kursi penyetuju unit.
        } else if (!approver.ok) {
          rungs.push(failedRung(input, snapshot, "UNIT_APPROVER", approver.error));
        } else if (approver.value) {
          rungs.push(readyRung(input, snapshot, "UNIT_APPROVER", approver.value));
        } else {
          // D-R6: kursi penyetuju unit dipegang pemohon. Rantai garis+unit membuang rungnya;
          // rantai tanpa atasan langsung tidak punya jalan keluar.
          const selfIsFatal = profile.requirement !== "LINE_AND_UNIT";
          rungs.push({
            rung: "UNIT_APPROVER",
            category: selfIsFatal ? "CHAIN_NOT_MAPPED" : "READY",
            code: selfIsFatal ? "UNIT_APPROVER_SELF" : null,
            candidate: null, conditional: false, droppedAsSelf: !selfIsFatal, skippedSeats: [],
          });
        }
        if (profile.requirement === "UNIT_AND_APPROVAL_SEATS") rungs.push(...await seatRungs(input, snapshot, employee.id, resolver));
      }
    }

    const category = worst(rungs.filter((rung) => !rung.conditional).map((rung) => rung.category));
    const authoritativeSource = mode === "STRUCTURE" ? "STRUCTURE" : "LEGACY";
    rows.push({
      employeeId: employee.id,
      employeeNumber: employee.employeeNumber,
      fullName: employee.fullName,
      unitName,
      mode,
      authoritativeSource,
      governanceApplied,
      category,
      rungs,
      legacy,
      readyUnderCurrentSource: authoritativeSource === "STRUCTURE" ? category === "READY" : legacy.blocker === null,
    });
  }
  return rows;
}

export interface ApprovalReadinessSummary {
  workflowKey: OrganizationWorkflowKey;
  asOf: string;
  changeSetId: string | null;
  activeEmployees: number;
  /**
   * Satu kategori per pegawai, menurut `APPROVAL_READINESS_CATEGORY_ORDER`. Jumlahnya selalu sama
   * dengan `activeEmployees`; inilah satu-satunya hitungan di sini yang saling lepas.
   */
  byPrimaryCategory: Record<ApprovalReadinessCategory, number>;
  /**
   * Pegawai yang punya **setidaknya satu** langkah dalam kategori itu. Satu pegawai bisa terhitung
   * di beberapa kategori (atasan langsung belum berakun aktif dan kursi penyetuju unit kosong),
   * jadi angka-angka ini tidak boleh dijumlahkan.
   */
  withAnyRungInCategory: Record<ApprovalReadinessCategory, number>;
  /** Mode saklar rollout untuk alur ini; sumbu terpisah dari kategori di atas. */
  byMode: Record<OrganizationRolloutMode, number>;
  /** Siap menurut sumber yang dipakai runtime sekarang (kolom lama untuk LEGACY/SHADOW). */
  readyUnderCurrentSource: number;
  /** Penolakan kolom lama, per kode; hanya pegawai yang sumbernya LEGACY. Saling lepas. */
  legacyBlockers: Record<string, number>;
  /** Calon dari bagan yang berbeda orang, dihitung per calon (bukan per pegawai). */
  candidatesAwaitingAccount: number;
  /** Pegawai yang rantainya melewati kursi berpejabat (pendakian). Informatif. */
  withSkippedSeats: number;
}

function zeroCategories(): Record<ApprovalReadinessCategory, number> {
  return Object.fromEntries(APPROVAL_READINESS_CATEGORY_ORDER.map((key) => [key, 0])) as Record<ApprovalReadinessCategory, number>;
}

export function summarizeApprovalReadiness(input: {
  workflowKey: OrganizationWorkflowKey;
  asOf: string;
  changeSetId: string | null;
  rows: ApprovalReadinessRow[];
}): ApprovalReadinessSummary {
  const byPrimaryCategory = zeroCategories();
  const withAnyRungInCategory = zeroCategories();
  const byMode: Record<OrganizationRolloutMode, number> = { LEGACY: 0, SHADOW: 0, STRUCTURE: 0 };
  const legacyBlockers: Record<string, number> = {};
  const awaiting = new Set<string>();
  let ready = 0;
  let withSkippedSeats = 0;
  for (const row of input.rows) {
    byPrimaryCategory[row.category] += 1;
    for (const category of new Set(row.rungs.filter((rung) => !rung.conditional).map((rung) => rung.category))) {
      withAnyRungInCategory[category] += 1;
    }
    byMode[row.mode] += 1;
    if (row.readyUnderCurrentSource) ready += 1;
    if (row.authoritativeSource === "LEGACY" && row.legacy.blocker) {
      legacyBlockers[row.legacy.blocker] = (legacyBlockers[row.legacy.blocker] ?? 0) + 1;
    }
    for (const rung of row.rungs) {
      if (rung.category === "CANDIDATE_ACCOUNT_NOT_ACTIVE" && rung.candidate?.employeeId) awaiting.add(rung.candidate.employeeId);
    }
    if (row.rungs.some((rung) => rung.skippedSeats.length > 0)) withSkippedSeats += 1;
  }
  return {
    workflowKey: input.workflowKey,
    asOf: input.asOf,
    changeSetId: input.changeSetId,
    activeEmployees: input.rows.length,
    byPrimaryCategory,
    withAnyRungInCategory,
    byMode,
    readyUnderCurrentSource: ready,
    legacyBlockers,
    candidatesAwaitingAccount: awaiting.size,
    withSkippedSeats,
  };
}

/**
 * Kursi kasbon yang hanya masuk rantai di atas ambang nominal — sama dengan
 * `LOAN_THRESHOLD_SEAT_KEY` di `loans/approval-seats.ts` (tesnya menjaga keduanya sama; modul
 * organisasi tidak mengimpor modul kasbon supaya arah ketergantungannya tetap satu).
 */
export const LOAN_CONDITIONAL_SEATS: ReadonlySet<ApprovalSeatKey> = new Set<ApprovalSeatKey>(["PEMBINA"]);

/** Label kursi kasbon untuk kalimat operator; tidak pernah dibaca untuk menyelesaikan apa pun. */
export function approvalSeatLabel(rung: ApprovalRung): string | null {
  if (!rung.startsWith("SEAT_")) return null;
  return APPROVAL_SEAT_LABELS[rung.slice(5) as ApprovalSeatKey] ?? null;
}
