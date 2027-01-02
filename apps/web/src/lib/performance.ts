// PERF-001 client. The API owns every rule: scoring, predicates, who may act and when (it sends
// `allowedActions`); this module only shapes requests and labels states.
// Spec: docs/domain/performance-review.md.

import type { CommitteeRole } from "@/lib/committees";

export type CycleKind = "MONTHLY" | "SEMESTER" | "ANNUAL";
export type CycleStatus = "DRAFT" | "OPEN" | "CLOSED" | "CANCELLED";
export type ReviewStatus = "SELF_ASSESSMENT" | "MANAGER_REVIEW" | "HC_VALIDATION" | "FINALIZED" | "UNRATED" | "REMOVED";
export type ReviewAction =
  | "self-assessment" | "acknowledge" | "object" | "waive-objection"
  | "rate" | "finalize" | "return" | "uphold-objection" | "reject-objection" | "assign-rater" | "remove";
/** D-17: the employee's single objection to the rater's score, before HC validates it. */
export type ObjectionStatus = "OPEN" | "UPHELD" | "REJECTED" | "WAIVED";
/** D-20: a rubric version covers every job (`DEFAULT`) or a named group of them (`JOB_GROUP`). */
export type RubricScope = "DEFAULT" | "JOB_GROUP";

export interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  pageCount: number;
}

export interface Indicator {
  code: string;
  label: string;
  description: string;
  weight: number;
}

export interface Predicate {
  code: string;
  label: string;
  minScore: number;
}

export interface Rubric {
  indicators: Indicator[];
  predicates: Predicate[];
}

export type Scores = Record<string, number>;

export interface CycleSummary {
  id: string;
  name: string;
  kind: CycleKind;
  status: CycleStatus;
  periodStart: string;
  periodEnd: string;
  selfDueOn: string;
  reviewDueOn: string;
  participantCount?: number;
}

export interface CycleDetail extends CycleSummary {
  rubric: Rubric;
  /** D-19: the rubric version this cycle's fallback rubric came from; null when HC typed it. */
  rubricVersion: number | null;
  recap: {
    participants: number;
    byStatus: Record<ReviewStatus, number>;
    byPredicate: Array<Predicate & { count: number }>;
    /** D-17: objections on this cycle waiting for HC. */
    objectionsOpen: number;
    /** D-20: how many reviews each job-group rubric scores in this cycle. */
    byRubricVersion: Array<{ version: number | null; name: string | null; count: number }>;
    raterMissing: number;
    raterAccountNotReady: number;
  };
  events: PerformanceEvent[];
}

export interface ReviewSummary {
  id: string;
  status: ReviewStatus;
  cycleId: string;
  cycleName: string;
  cycleKind: CycleKind;
  cycleStatus: CycleStatus;
  periodStart: string;
  periodEnd: string;
  selfDueOn: string;
  reviewDueOn: string;
  employeeId: string;
  employeeName: string;
  employeeNumber: string;
  unitName: string | null;
  raterEmployeeId: string | null;
  raterName: string | null;
  raterSource: "DIRECT_MANAGER" | "GOVERNANCE_APPROVER" | "HC_ASSIGNED" | null;
  raterAccountReady: boolean | null;
  selfSubmittedAt: string | null;
  ratedAt: string | null;
  finalizedAt: string | null;
  acknowledgedAt: string | null;
  trend: "FIRST" | "IMPROVING" | "STABLE" | "DECLINING" | null;
  finalScore: number | null;
  predicateCode: string | null;
  predicateLabel: string | null;
  /** D-20: the rubric version this review is scored against; null means the cycle's own rubric. */
  rubricVersion: number | null;
  /** D-17: the last day the employee may object; null until the rater has scored. */
  objectionDueOn: string | null;
  objectionStatus: ObjectionStatus | null;
}

export interface PerformanceEvent {
  id: string;
  eventType: string;
  occurredAt: string;
  note: string | null;
  metadata: Record<string, unknown>;
  actorName: string | null;
}

export interface ReviewDetail extends ReviewSummary {
  rubric: Rubric;
  selfAssessment: { scores: Scores; note: string | null } | null;
  rating: { scores: Scores; strengths: string | null; improvements: string | null; note: string | null } | null;
  acknowledgementComment: string | null;
  removedReason: string | null;
  objection: {
    status: ObjectionStatus;
    reason: string | null;
    raisedAt: string | null;
    decidedAt: string | null;
    decisionReason: string | null;
  } | null;
  /**
   * D-21: committees the employee served on during the cycle's period. Context for the rater and
   * HC; it never changes the score. Absent from an API older than D-21.
   */
  committeeParticipation?: CommitteeParticipation;
  allowedActions: ReviewAction[];
  events: PerformanceEvent[];
}

export interface CommitteeParticipation {
  total: number;
  asChair: number;
  asCore: number;
  items: Array<{
    name: string;
    category: string;
    role: CommitteeRole;
    section: string | null;
    startOn: string;
    endOn: string;
    status: "ACTIVE" | "COMPLETED";
    ongoing: boolean;
  }>;
}

/** "2 kepanitiaan, 1 sebagai Ketua, 1 sebagai pengurus inti lainnya." or null when there is none. */
export function committeeParticipationLine(participation: CommitteeParticipation): string | null {
  if (participation.total === 0) return null;
  const parts = [`${participation.total} kepanitiaan`];
  if (participation.asChair > 0) parts.push(`${participation.asChair} sebagai Ketua`);
  if (participation.asCore > participation.asChair) parts.push(`${participation.asCore - participation.asChair} sebagai pengurus inti lainnya`);
  return `${parts.join(", ")}.`;
}

export interface CycleInput {
  name: string;
  kind: CycleKind;
  periodStart: string;
  periodEnd: string;
  selfDueOn: string;
  reviewDueOn: string;
  rubric?: Rubric;
}

/** D-19/D-20: a dated rubric version. Append-only — the row itself is the audit record. */
export interface RubricVersion {
  id: string;
  version: number;
  scope: RubricScope;
  name: string;
  effectiveFrom: string;
  jobClassificationCodes: string[];
  rubric: Rubric;
  /** Where the numbers come from: the decision, decree, or meeting HC typed in. */
  source: string;
  note: string | null;
  createdAt: string;
  createdByName: string | null;
  /** How many reviews are already scored against it, so HC sees what is in use. */
  reviewCount: number;
}

export interface RubricVersionPage {
  items: RubricVersion[];
  pagination: Pagination;
  /** The version an employee with no covered job is scored against today. */
  defaultVersion: number | null;
}

export interface RubricVersionInput {
  name: string;
  scope: RubricScope;
  effectiveFrom: string;
  indicators: Indicator[];
  predicates: Predicate[];
  source: string;
  jobClassificationCodes?: string[];
  note?: string | null;
}

/** ORG-011 catalog entry, used only to pick the codes a JOB_GROUP version covers. */
export interface JobClassification {
  id: string;
  code: string;
  name: string;
  family: "FUNCTIONAL" | "STRUCTURAL" | "SUPPORT";
  active: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export class PerformanceApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = "PerformanceApiError";
  }
}

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null) as T | { code?: string; message?: string } | null;
  if (!response.ok) {
    const problem = body as { code?: string; message?: string } | null;
    throw new PerformanceApiError(response.status, problem?.code ?? "PERFORMANCE_FAILED", problem?.message ?? "Penilaian kinerja tidak dapat diproses.");
  }
  return body as T;
}

async function get<T>(path: string) {
  return readJson<T>(await fetch(`/api${path}`, { credentials: "include", headers: { Accept: "application/json" } }));
}

async function send<T>(method: "POST" | "PATCH", path: string, payload?: unknown) {
  return readJson<T>(await fetch(`/api${path}`, {
    method,
    credentials: "include",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(payload ?? {}),
  }));
}

function query(params: Record<string, string | number | boolean | undefined | null>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : "";
}

type Page<T> = { items: T[]; pagination: Pagination };

export const getMyReviews = (page = 1) => get<Page<ReviewSummary>>(`/performance/me${query({ page })}`);
export const getMyReview = (id: string) => get<ReviewDetail>(`/performance/me/${id}`);
export const submitSelfAssessment = (id: string, scores: Scores, note: string | null) =>
  send<{ status: ReviewStatus }>("POST", `/performance/me/${id}/self-assessment`, { scores, note });
export const acknowledgeReview = (id: string, comment: string | null) =>
  send<{ status: ReviewStatus }>("POST", `/performance/me/${id}/acknowledge`, { comment });
export const raiseObjection = (id: string, reason: string) =>
  send<{ objectionStatus: ObjectionStatus }>("POST", `/performance/me/${id}/objection`, { reason });
export const waiveObjection = (id: string) =>
  send<{ objectionStatus: ObjectionStatus }>("POST", `/performance/me/${id}/objection/waive`);

export const getTeamReviews = (page = 1, status?: ReviewStatus | "") =>
  get<Page<ReviewSummary>>(`/performance/team${query({ page, status })}`);
export const getTeamReview = (id: string) => get<ReviewDetail>(`/performance/team/${id}`);
export const submitRating = (id: string, input: { scores: Scores; strengths: string | null; improvements: string | null; note: string | null }) =>
  send<{ status: ReviewStatus; predicateLabel: string; finalScore: number }>("POST", `/performance/team/${id}/rating`, input);

export const getRubricVersions = (page = 1) =>
  get<RubricVersionPage>(`/admin/performance/rubric-versions${query({ page })}`);
export const createRubricVersion = (input: RubricVersionInput) =>
  send<{ id: string; version: number }>("POST", "/admin/performance/rubric-versions", input);
/** ORG-011 catalog, for picking the job classification codes a JOB_GROUP version covers. */
export const getJobClassifications = (page = 1) =>
  get<{ classifications: JobClassification[]; pagination: Pagination }>(`/admin/job-classifications${query({ page, pageSize: 100 })}`);

export const getCycles = (page = 1, status?: CycleStatus | "") =>
  get<Page<CycleSummary>>(`/admin/performance/cycles${query({ page, status })}`);
export const getCycle = (id: string) => get<CycleDetail>(`/admin/performance/cycles/${id}`);
export const createCycle = (input: CycleInput) => send<{ id: string }>("POST", "/admin/performance/cycles", input);
export const updateCycle = (id: string, input: Partial<CycleInput>) => send<{ id: string }>("PATCH", `/admin/performance/cycles/${id}`, input);
export const openCycle = (id: string) => send<{ participants: number }>("POST", `/admin/performance/cycles/${id}/open`);
export const closeCycle = (id: string) => send<{ finalized: number; unrated: number }>("POST", `/admin/performance/cycles/${id}/close`);
export const cancelCycle = (id: string, reason: string) => send<{ status: CycleStatus }>("POST", `/admin/performance/cycles/${id}/cancel`, { reason });
export const addParticipants = (id: string, input: { employeeIds: string[] } | { allActive: true }) =>
  send<{ added: number; readded: number; alreadyIn: number; withoutRater: number }>("POST", `/admin/performance/cycles/${id}/participants`, input);
export const getCycleReviews = (id: string, filter: { page?: number; status?: ReviewStatus | ""; predicate?: string; q?: string; raterMissing?: boolean | null }) =>
  get<Page<ReviewSummary>>(`/admin/performance/cycles/${id}/reviews${query({
    page: filter.page ?? 1, status: filter.status, predicate: filter.predicate,
    q: filter.q && filter.q.trim().length >= 2 ? filter.q.trim() : undefined, raterMissing: filter.raterMissing,
  })}`);
export const getAdminReview = (id: string) => get<ReviewDetail>(`/admin/performance/reviews/${id}`);
export const finalizeReview = (id: string) => send<{ status: ReviewStatus }>("POST", `/admin/performance/reviews/${id}/finalize`);
export const returnReview = (id: string, reason: string) => send<{ status: ReviewStatus }>("POST", `/admin/performance/reviews/${id}/return`, { reason });
export const decideObjection = (id: string, decision: "uphold" | "reject", reason: string) =>
  send<{ objectionStatus: ObjectionStatus; status: ReviewStatus }>("POST", `/admin/performance/reviews/${id}/objection/${decision}`, { reason });
export const assignRater = (id: string, raterEmployeeId: string, reason: string) =>
  send<{ raterEmployeeId: string }>("POST", `/admin/performance/reviews/${id}/rater`, { raterEmployeeId, reason });
export const removeReview = (id: string, reason: string) => send<{ status: ReviewStatus }>("POST", `/admin/performance/reviews/${id}/remove`, { reason });
export const getEmployeeHistory = (employeeId: string, page = 1) =>
  get<Page<ReviewSummary>>(`/admin/performance/employees/${employeeId}/reviews${query({ page })}`);

export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  SELF_ASSESSMENT: "Menunggu penilaian diri",
  MANAGER_REVIEW: "Menunggu penilai",
  HC_VALIDATION: "Menunggu pengesahan HC",
  FINALIZED: "Final",
  UNRATED: "Tidak dinilai",
  REMOVED: "Dikeluarkan",
};

export const CYCLE_STATUS_LABELS: Record<CycleStatus, string> = {
  DRAFT: "Draf",
  OPEN: "Dibuka",
  CLOSED: "Ditutup",
  CANCELLED: "Dibatalkan",
};

export const CYCLE_KIND_LABELS: Record<CycleKind, string> = {
  MONTHLY: "Bulanan",
  SEMESTER: "Semesteran (ganjil/genap)",
  ANNUAL: "Tahunan (tahun ajaran)",
};

/** D-04: the legacy 1-4 scale. */
export const SCALE_OPTIONS = [
  { value: 4, label: "4 · Sangat baik" },
  { value: 3, label: "3 · Baik" },
  { value: 2, label: "2 · Cukup" },
  { value: 1, label: "1 · Kurang" },
];

const RATER_SOURCE_LABELS: Record<string, string> = {
  DIRECT_MANAGER: "Atasan langsung",
  GOVERNANCE_APPROVER: "Penyetuju struktur",
  HC_ASSIGNED: "Ditunjuk HC",
};

export function raterSourceLabel(source: string | null) {
  return source ? RATER_SOURCE_LABELS[source] ?? source : "Belum ada penilai";
}

const EVENT_LABELS: Record<string, string> = {
  "performance.cycle.created": "Siklus dibuat",
  "performance.cycle.updated": "Siklus diubah",
  "performance.cycle.opened": "Siklus dibuka",
  "performance.cycle.closed": "Siklus ditutup",
  "performance.cycle.cancelled": "Siklus dibatalkan",
  "performance.review.added": "Masuk siklus",
  "performance.review.readded": "Dimasukkan kembali",
  "performance.review.rater_assigned": "Penilai ditunjuk HC",
  "performance.review.self_submitted": "Penilaian diri dikirim",
  "performance.review.rated": "Dinilai penilai",
  "performance.review.rubric_refrozen": "Rubrik diperbarui saat siklus dibuka",
  "performance.review.returned": "Dikembalikan HC",
  "performance.review.finalized": "Disahkan HC",
  "performance.review.acknowledged": "Ditandai dibaca",
  "performance.review.objected": "Pegawai mengajukan keberatan",
  "performance.review.objection_waived": "Pegawai menerima nilai tanpa keberatan",
  "performance.review.objection_upheld": "Keberatan diterima HC",
  "performance.review.objection_rejected": "Keberatan ditolak HC",
  "performance.review.removed": "Dikeluarkan dari siklus",
  "performance.review.unrated": "Tidak dinilai sampai siklus ditutup",
};

const TREND_LABELS: Record<string, string> = {
  FIRST: "Belum ada pembanding",
  IMPROVING: "Naik dari periode sebelumnya",
  STABLE: "Stabil dari periode sebelumnya",
  DECLINING: "Turun dari periode sebelumnya",
};

const OBJECTION_STATUS_LABELS: Record<ObjectionStatus, string> = {
  OPEN: "Menunggu keputusan Human Capital",
  UPHELD: "Diterima; penilaian dikembalikan ke penilai",
  REJECTED: "Ditolak Human Capital",
  WAIVED: "Nilai diterima tanpa keberatan",
};

export function objectionStatusLabel(status: ObjectionStatus) {
  return OBJECTION_STATUS_LABELS[status] ?? status;
}

export function trendLabel(trend: string | null) {
  return trend ? TREND_LABELS[trend] ?? trend : null;
}

export function eventLabel(eventType: string) {
  return EVENT_LABELS[eventType] ?? eventType;
}

export function reviewStatusLabel(status: string) {
  return REVIEW_STATUS_LABELS[status as ReviewStatus] ?? status;
}

export function formatScore(score: number | null) {
  return score === null ? "-" : score.toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatDate(value: string) {
  return new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta" })
    .format(new Date(`${value}T00:00:00+07:00`));
}

export function formatPeriod(start: string, end: string) {
  return `${formatDate(start)} – ${formatDate(end)}`;
}

export function formatTimestamp(value: string | null) {
  if (!value) return "-";
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(value));
}

/**
 * D-18: the period a new cycle of each kind covers, from today in Jakarta. Monthly is the current
 * calendar month, semester the running half of the school year (ganjil from July, genap from
 * January), annual the running school year. The API validates all three again.
 */
export function periodDefaultsFor(kind: CycleKind, from = jakartaToday()): { periodStart: string; periodEnd: string; name: string } {
  const year = Number(from.slice(0, 4));
  const month = Number(from.slice(5, 7));
  if (kind === "SEMESTER") {
    const ganjil = month >= 7;
    return {
      periodStart: `${year}-${ganjil ? "07-01" : "01-01"}`,
      periodEnd: `${year}-${ganjil ? "12-31" : "06-30"}`,
      name: `Penilaian kinerja semester ${ganjil ? "ganjil" : "genap"} ${year}`,
    };
  }
  if (kind === "ANNUAL") {
    const start = month >= 7 ? year : year - 1;
    return {
      periodStart: `${start}-07-01`,
      periodEnd: `${start + 1}-06-30`,
      name: `Penilaian kinerja tahun ajaran ${start}/${start + 1}`,
    };
  }
  const last = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  const label = new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1)));
  return { periodStart: `${from.slice(0, 7)}-01`, periodEnd: last, name: `Penilaian kinerja ${label}` };
}

/** Today in Jakarta, the date the API also reasons with. */
export function jakartaToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/** Defaults for a new cycle form: the running period of `kind`, deadlines on its last day. */
export function cycleDefaults(kind: CycleKind = "MONTHLY"): CycleInput {
  const period = periodDefaultsFor(kind);
  return { ...period, kind, selfDueOn: period.periodEnd, reviewDueOn: period.periodEnd };
}

