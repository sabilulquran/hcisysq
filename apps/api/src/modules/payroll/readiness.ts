/**
 * PAY-005 payroll readiness: whether every employee a monthly period will pay has
 * the data the PAY-003 calculation reads, checked before the period is opened.
 *
 * Pure. The facts are loaded by readiness-store.ts; nothing here touches a database
 * or decides an amount. Structural blockers are not re-implemented: the engine is run
 * once per employment with empty period inputs and its own blockers are reported, so
 * the check and the calculation cannot disagree about what blocks.
 *
 * Specification: docs/domain/payroll-readiness.md (PAY-005)
 */

import {
  calculateEmployeePayroll,
  EMPTY_PERIOD_INPUTS,
  type CompensationProfile,
  type PayrollBlocker,
  type PayrollBlockerCode,
  type PayrollPolicy,
} from "./engine.js";
import { normalizePtkpStatus, type PolicyProblem, type Pph21TerPolicy } from "./policy.js";
import { NON_PERMANENT_TERM_CATEGORIES, terCategoryFor } from "./pph21.js";

export type ReadinessSeverity = "BLOCKING" | "WARNING";

/**
 * Where a finding is fixed. The screen turns this into a link; it never decides
 * the severity or the rule itself.
 */
export type ReadinessFixTarget =
  | "PROFILE"
  | "EMPLOYMENT"
  | "PLACEMENT"
  | "TAX_IDENTITY"
  | "POLICY"
  | "PERIOD_INPUT";

export type ReadinessCode =
  // Period level.
  | "POLICY_MISSING"
  | "PPH21_SETTINGS_INVALID"
  | "PPH21_TER_REQUIRED"
  | "PPH21_TER_MISSING"
  // Employment record (EMP-005).
  | "NO_EMPLOYMENT_RECORD"
  | "TERM_LAPSED"
  | "TERM_UNCLASSIFIED"
  | "STARTS_AFTER_PAY_DATE"
  | "LEFT_BEFORE_PAY_DATE"
  | "SERVICE_START_MISSING"
  | "SERVICE_END_UNRESOLVED"
  | "CONTRACT_END_MISSING"
  | "CONTRACT_ENDS_IN_PERIOD"
  | "PLACEMENT_MISSING"
  // Compensation profile (PAY-003 section 3.3).
  | "PROFILE_MISSING"
  | "PROFILE_UNIT_DIFFERS"
  | "PROFILE_OLDER_THAN_PLACEMENT"
  | "BANK_ACCOUNT_MISSING"
  | "BANK_ACCOUNT_INVALID"
  | "BANK_ACCOUNT_SHARED"
  | "BANK_NAME_MISSING"
  | "BANK_HOLDER_DIFFERS"
  | "PTKP_MISSING"
  | "PTKP_UNKNOWN"
  | "PTKP_CONFLICT"
  | "TAX_IDENTITY_MISSING"
  | "BPJS_ACTIVE_DATE_MISSING"
  | "BPJS_NOT_REGISTERED"
  | "BPJS_STARTS_AFTER_PAY_DATE"
  | "TEACHING_HOURS_MISSING"
  | "PERFORMANCE_RATE_MISSING"
  | "PJ_MEDIA_COUNT_MISSING"
  // Raised by the engine itself, under the engine's own code.
  | "EDUCATION_NOT_MAPPED"
  | "MKG_OUT_OF_SCALE"
  | "UNIT_NOT_MAPPED"
  | "WORK_PATTERN_NOT_MAPPED"
  | "POSITION_NOT_MAPPED"
  | "SERVICE_NOT_STARTED"
  | "LEAVING_WITHOUT_PRORATION"
  | "SPECIAL_QUALIFICATION_NEGATIVE";

export type ReadinessFinding = {
  code: ReadinessCode;
  severity: ReadinessSeverity;
  message: string;
  fix: ReadinessFixTarget;
};

/** EMP-005 term categories the PAY-003 calculation pays (calculation.ts CATEGORY_BY_TERM). */
export const PAYROLL_TERMS: readonly string[] = ["TETAP", "PERCOBAAN", "KONTRAK", "KONTRAK_HONORER", "LEPAS"];
/** The terms paid a salary under PAY-003 section 5.1; the rest are honorarium (5.2). */
const SALARIED_TERMS: readonly string[] = ["TETAP", "PERCOBAAN", "KONTRAK"];
/** Fixed-term contracts, which carry an end date by law (PKWT). */
const FIXED_TERM_TERMS: readonly string[] = ["KONTRAK", "KONTRAK_HONORER"];
/** PTKP statuses the TER mapping knows when no PPH21_TER version is loaded yet. */
const STANDARD_PTKP = /^(TK|K)\/[0-3]$/;

/** Engine blockers that come from master data, and so must be fixed before opening. */
const ENGINE_BLOCKING: Partial<Record<PayrollBlockerCode, ReadinessFixTarget>> = {
  EDUCATION_NOT_MAPPED: "PROFILE",
  MKG_OUT_OF_SCALE: "POLICY",
  UNIT_NOT_MAPPED: "PROFILE",
  WORK_PATTERN_NOT_MAPPED: "PROFILE",
  POSITION_NOT_MAPPED: "PROFILE",
  SERVICE_NOT_STARTED: "EMPLOYMENT",
};

/**
 * Engine blockers that a period input clears (a proration factor, a salary
 * adjustment). They cannot be cleared before the period exists, so they warn.
 */
const ENGINE_WARNING: Partial<Record<PayrollBlockerCode, ReadinessFixTarget>> = {
  LEAVING_WITHOUT_PRORATION: "PERIOD_INPUT",
  SPECIAL_QUALIFICATION_NEGATIVE: "PERIOD_INPUT",
  // PAY-003 section 5.6: a rate per content on the profile and no count typed. Before the period
  // exists there is no count to type, so it warns here and blocks inside the period. The other
  // two Pj. Media blockers need a typed input, so they can never arise from the empty inputs
  // this check runs on and need no entry.
  PJ_MEDIA_COUNT_MISSING: "PERIOD_INPUT",
};

export type ReadinessProfileFacts = {
  effectiveFrom: string;
  unitRef: string | null;
  teachingHoursPerWeek: number | null;
  annualPerformanceRate: number | null;
  monthlyPerformanceRate: number | null;
  bpjsSegment: string;
  bpjsActiveFrom: string | null;
  bankName: string | null;
  bankAccountNumber: string | null;
  bankAccountName: string | null;
  ptkpStatus: string | null;
  pph21Excluded: boolean;
};

export type ReadinessEmploymentFacts = {
  employmentId: string;
  employeeId: string;
  employeeNumber: string;
  fullName: string;
  unitId: string | null;
  unitName: string | null;
  staffType: string | null;
  serviceStartDate: string | null;
  serviceEndDate: string | null;
  endBasis: string | null;
  /** The term in force on the pay date, chosen exactly as the calculation chooses it. */
  termCategory: string | null;
  termEffectiveTo: string | null;
  /** The latest term that started on or before the pay date, in force or not. */
  latestTermCategory: string | null;
  latestTermEffectiveTo: string | null;
  profile: ReadinessProfileFacts | null;
  /**
   * The profile as the engine sees it (calculation.ts profileOf), or null when the
   * calculation could not call the engine for this employment either.
   */
  engineProfile: CompensationProfile | null;
  placement: { legacyUnitId: string | null; effectiveFrom: string; recorded: boolean } | null;
  hasNik: boolean;
};

export type ReadinessEmployeeWithoutEmployment = {
  employeeId: string;
  employeeNumber: string;
  fullName: string;
  unitId: string | null;
  unitName: string | null;
};

export type ReadinessInput = {
  period: { periodStart: string; periodEnd: string; payDate: string };
  policy:
    | { ok: true; policy: PayrollPolicy; performanceLinkOn: boolean }
    | { ok: false; problems: readonly PolicyProblem[] };
  pph21: {
    settingsValid: boolean;
    employerBorne: boolean;
    /**
     * P10 daily TER for non-permanent staff is switched on and its table is loaded
     * (PPH21_SETTINGS nonPermanentDailyTer and daily): such a person needs no PTKP.
     */
    nonPermanentDaily: boolean;
    /** The PPH21_TER version on the pay date when it parses; null when absent or invalid. */
    terPolicy: Pph21TerPolicy | null;
  };
  employments: readonly ReadinessEmploymentFacts[];
  /** Active employees managed by HCIS with no employment overlapping the period. */
  employeesWithoutEmployment: readonly ReadinessEmployeeWithoutEmployment[];
};

export type ReadinessStatus = "BLOCKING" | "WARNING" | "READY";

export type ReadinessRow = {
  employmentId: string | null;
  employeeId: string;
  employeeNumber: string;
  fullName: string;
  unitId: string | null;
  unitName: string | null;
  termCategory: string | null;
  /** Whether the PAY-003 calculation will include this employment at all. */
  inPayroll: boolean;
  status: ReadinessStatus;
  findings: ReadinessFinding[];
};

export type ReadinessUnitSummary = {
  unitId: string | null;
  unitName: string | null;
  employeeCount: number;
  ready: number;
  blocking: number;
  warningOnly: number;
};

export type ReadinessReport = {
  period: { periodStart: string; periodEnd: string; payDate: string };
  /** False while any blocking finding stands: the period cannot be opened (PAY-005 R1). */
  canOpen: boolean;
  periodFindings: ReadinessFinding[];
  summary: {
    employeeCount: number;
    inPayrollCount: number;
    ready: number;
    blocking: number;
    warningOnly: number;
    blockingFindings: number;
    warningFindings: number;
    byCode: Partial<Record<ReadinessCode, number>>;
  };
  units: ReadinessUnitSummary[];
  rows: ReadinessRow[];
};

function blocking(code: ReadinessCode, fix: ReadinessFixTarget, message: string): ReadinessFinding {
  return { code, severity: "BLOCKING", message, fix };
}

function warning(code: ReadinessCode, fix: ReadinessFixTarget, message: string): ReadinessFinding {
  return { code, severity: "WARNING", message, fix };
}

/** Digits of an account number; separators a bank form commonly carries are allowed. */
export function accountDigits(value: string): string | null {
  const trimmed = value.trim();
  if (!/^[0-9 .-]+$/.test(trimmed)) return null;
  return trimmed.replace(/[ .-]/g, "");
}

/** Lower-case letters and spaces only, so titles and punctuation do not matter. */
function nameTokens(value: string): string[] {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 1);
}

/**
 * Whether an account holder name plausibly names the employee. Every word of the
 * shorter name has to appear in the longer one, so "Pegawai Uji" matches
 * "Pegawai Uji S.Pd" but not "Nama Lain".
 */
export function holderMatchesEmployee(holder: string, employee: string): boolean {
  const a = nameTokens(holder);
  const b = nameTokens(employee);
  if (a.length === 0 || b.length === 0) return false;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  const pool = new Set(longer);
  return shorter.every((token) => pool.has(token));
}

function ptkpKnown(status: string, ter: Pph21TerPolicy | null): boolean {
  if (ter) return terCategoryFor(ter, status) !== null;
  return STANDARD_PTKP.test(normalizePtkpStatus(status));
}

function periodFindingsOf(input: ReadinessInput): ReadinessFinding[] {
  const findings: ReadinessFinding[] = [];
  if (!input.policy.ok) {
    const keys = [...new Set(input.policy.problems.map((problem) => problem.policyKey))].join(", ");
    findings.push(
      blocking(
        "POLICY_MISSING",
        "POLICY",
        `Kebijakan payroll belum lengkap atau tidak sah untuk tanggal gajian ${input.period.payDate}: ${keys}. Perhitungan akan ditolak.`,
      ),
    );
  }
  if (!input.pph21.settingsValid) {
    findings.push(
      blocking("PPH21_SETTINGS_INVALID", "POLICY", "Isi kebijakan PPH21_SETTINGS yang berlaku tidak sesuai bentuk; perhitungan akan ditolak."),
    );
  }
  if (input.pph21.terPolicy === null) {
    findings.push(
      input.pph21.employerBorne
        ? blocking(
            "PPH21_TER_REQUIRED",
            "POLICY",
            "PPh21 ditanggung yayasan aktif, tetapi tabel PPH21_TER tidak tersedia atau tidak sah untuk tanggal gajian; perhitungan akan ditolak.",
          )
        : warning(
            "PPH21_TER_MISSING",
            "POLICY",
            "Tabel PPH21_TER belum tersedia untuk tanggal gajian; laporan PPh21 periode ini tidak dapat dibuat.",
          ),
    );
  }
  return findings;
}

/**
 * What stops the calculation from including this employment at all, judged from
 * its terms. Returns null when the employment is outside payroll by design (an
 * intern), so it is left off the report rather than shown as ready.
 */
function termFindings(facts: ReadinessEmploymentFacts, payDate: string): ReadinessFinding[] | null {
  const findings: ReadinessFinding[] = [];
  const term = facts.termCategory;
  if (term === "MAGANG") return null;
  if (term === null && facts.latestTermCategory === "MAGANG") return null;
  // Ended on a date nobody resolved, and outside the calculation: the one finding is
  // SERVICE_END_UNRESOLVED (employmentFindings), not a lapsed or unclassified term.
  if (facts.endBasis === "UNKNOWN" && (term === null || !PAYROLL_TERMS.includes(term))) return findings;
  if (term === null) {
    const latest = facts.latestTermCategory;
    if (latest === null && facts.serviceStartDate !== null && facts.serviceStartDate > payDate) {
      findings.push(
        warning(
          "STARTS_AFTER_PAY_DATE",
          "EMPLOYMENT",
          `Mulai bekerja ${facts.serviceStartDate}, setelah tanggal gajian ${payDate}; pegawai ini ikut perhitungan mulai periode berikutnya.`,
        ),
      );
      return findings;
    }
    if (latest !== null && PAYROLL_TERMS.includes(latest) && facts.latestTermEffectiveTo !== null) {
      if (facts.serviceEndDate !== null && facts.serviceEndDate < payDate) {
        findings.push(
          warning(
            "LEFT_BEFORE_PAY_DATE",
            "EMPLOYMENT",
            `Kepegawaian berakhir ${facts.serviceEndDate}, sebelum tanggal gajian ${payDate}; pegawai ini tidak ikut perhitungan periode ini. Pastikan sisa haknya diselesaikan.`,
          ),
        );
      } else {
        findings.push(
          blocking(
            "TERM_LAPSED",
            "EMPLOYMENT",
            `Masa ${latest} berakhir ${facts.latestTermEffectiveTo} tetapi kepegawaian masih aktif; tanpa kategori pada tanggal gajian pegawai ini tidak dihitung. Perpanjang kontrak atau akhiri kepegawaian.`,
          ),
        );
      }
    } else {
      findings.push(
        warning(
          "TERM_UNCLASSIFIED",
          "EMPLOYMENT",
          "Kategori kepegawaian pada tanggal gajian kosong; pegawai ini tidak ikut perhitungan payroll.",
        ),
      );
    }
    return findings;
  }
  if (!PAYROLL_TERMS.includes(term)) {
    findings.push(
      warning(
        "TERM_UNCLASSIFIED",
        "EMPLOYMENT",
        `Kategori kepegawaian ${term} berada di luar cakupan payroll; pegawai ini tidak ikut perhitungan.`,
      ),
    );
  }
  return findings;
}

function employmentFindings(
  facts: ReadinessEmploymentFacts,
  input: ReadinessInput,
  sharedAccounts: ReadonlySet<string>,
  tax: PersonTax,
): { findings: ReadinessFinding[]; inPayroll: boolean } | null {
  const { payDate, periodStart, periodEnd } = input.period;
  const findings = termFindings(facts, payDate);
  if (findings === null) return null;

  const inPayroll = facts.termCategory !== null && PAYROLL_TERMS.includes(facts.termCategory);
  if (facts.endBasis === "UNKNOWN") {
    // Inside the calculation it is the calculation's own blocker; outside it the
    // person is simply not paid, which HC should see but which does not block others.
    findings.push(
      inPayroll
        ? blocking(
            "SERVICE_END_UNRESOLVED",
            "EMPLOYMENT",
            "Kepegawaian sudah berakhir tetapi tanggal akhirnya belum diresolusi; perhitungan akan menolak pegawai ini. Selesaikan di data kepegawaian.",
          )
        : warning(
            "SERVICE_END_UNRESOLVED",
            "EMPLOYMENT",
            "Kepegawaian sudah berakhir tetapi tanggal akhirnya belum diresolusi; pegawai ini tidak ikut perhitungan. Selesaikan di data kepegawaian.",
          ),
    );
  }
  if (!inPayroll) return { findings, inPayroll };

  const term = facts.termCategory!;
  const salaried = SALARIED_TERMS.includes(term);

  if (FIXED_TERM_TERMS.includes(term)) {
    if (facts.termEffectiveTo === null) {
      findings.push(
        warning("CONTRACT_END_MISSING", "EMPLOYMENT", `Kontrak ${term} tidak mempunyai tanggal berakhir.`),
      );
    } else if (
      facts.termEffectiveTo <= periodEnd &&
      (facts.serviceEndDate === null || facts.serviceEndDate > facts.termEffectiveTo)
    ) {
      findings.push(
        warning(
          "CONTRACT_ENDS_IN_PERIOD",
          "EMPLOYMENT",
          `Kontrak berakhir ${facts.termEffectiveTo}, di dalam periode ini; perpanjang kontrak atau catat akhir kepegawaian.`,
        ),
      );
    }
  }

  if (facts.serviceStartDate === null) {
    findings.push(
      blocking("SERVICE_START_MISSING", "EMPLOYMENT", "TMT (tanggal mulai masa kerja) belum tercatat; perhitungan tidak dapat dijalankan untuk pegawai ini."),
    );
  }

  if (facts.placement === null) {
    findings.push(
      warning("PLACEMENT_MISSING", "PLACEMENT", "Tidak ada penempatan utama yang berlaku pada tanggal gajian."),
    );
  }

  const profile = facts.profile;
  if (profile === null) {
    findings.push(
      blocking(
        "PROFILE_MISSING",
        "PROFILE",
        `Belum ada profil kompensasi yang berlaku pada tanggal gajian ${payDate}; perhitungan akan menolak pegawai ini.`,
      ),
    );
    return { findings, inPayroll };
  }

  if (facts.placement) {
    if (profile.unitRef && facts.placement.legacyUnitId && profile.unitRef !== facts.placement.legacyUnitId) {
      findings.push(
        warning(
          "PROFILE_UNIT_DIFFERS",
          "PROFILE",
          "Unit pada profil kompensasi berbeda dari unit penempatan utama; pengali gaji dan laporan per unit memakai unit profil.",
        ),
      );
    }
    if (facts.placement.recorded && facts.placement.effectiveFrom > profile.effectiveFrom) {
      findings.push(
        warning(
          "PROFILE_OLDER_THAN_PLACEMENT",
          "PROFILE",
          `Penempatan berubah ${facts.placement.effectiveFrom}, setelah profil kompensasi dibuka ${profile.effectiveFrom}; periksa unit, jabatan, dan pola kerja pada profil.`,
        ),
      );
    }
  }

  // Bank account (PAY-003 section 5.4: empty or invalid account blocks).
  if (!profile.bankAccountNumber?.trim() || !profile.bankAccountName?.trim()) {
    findings.push(
      blocking("BANK_ACCOUNT_MISSING", "PROFILE", "Nomor rekening atau nama pemilik rekening belum terisi."),
    );
  } else {
    const digits = accountDigits(profile.bankAccountNumber);
    if (digits === null || digits.length < 6 || digits.length > 20) {
      findings.push(
        blocking("BANK_ACCOUNT_INVALID", "PROFILE", "Nomor rekening tidak sah: hanya angka, 6 sampai 20 digit."),
      );
    } else if (sharedAccounts.has(digits)) {
      findings.push(
        blocking("BANK_ACCOUNT_SHARED", "PROFILE", "Nomor rekening yang sama tercatat pada pegawai lain."),
      );
    }
    if (!holderMatchesEmployee(profile.bankAccountName, facts.fullName)) {
      findings.push(
        warning("BANK_HOLDER_DIFFERS", "PROFILE", "Nama pemilik rekening berbeda dari nama pegawai; pastikan rekening memang milik pegawai ini."),
      );
    }
  }
  if (!profile.bankName?.trim()) {
    findings.push(warning("BANK_NAME_MISSING", "PROFILE", "Nama bank belum terisi; daftar transfer Keuangan mencetaknya."));
  }

  // PPh21 (PAY-003 section 7.2) is judged per person, as pph21.ts buildPph21Report does:
  // an exclusion on any of their profiles excludes the person, and the PTKP status is
  // the one their profiles carry, wherever it is recorded. An excluded person is not
  // reported, so neither PTKP nor NIK is needed for them; one taxed on daily TER (P10)
  // needs no PTKP.
  if (!tax.excluded.has(facts.employeeId)) {
    const statuses = tax.statuses.get(facts.employeeId) ?? new Set<string>();
    if (!tax.daily.has(facts.employeeId)) {
      if (statuses.size === 0) {
        findings.push(
          blocking("PTKP_MISSING", "PROFILE", "Status PTKP belum terisi; PPh21 pegawai ini tidak dapat dihitung."),
        );
      } else if (statuses.size > 1) {
        findings.push(
          blocking("PTKP_CONFLICT", "PROFILE", "Dua kepegawaian orang yang sama membawa status PTKP berbeda."),
        );
      } else if (!ptkpKnown([...statuses][0]!, input.pph21.terPolicy)) {
        findings.push(
          blocking("PTKP_UNKNOWN", "PROFILE", "Status PTKP tidak dikenali tabel TER (contoh yang sah: TK/0, K/1)."),
        );
      }
    }
    if (!facts.hasNik) {
      findings.push(
        warning("TAX_IDENTITY_MISSING", "TAX_IDENTITY", "NIK belum tercatat; bukti potong 1721-A1 dan rekap e-Bupot membutuhkannya."),
      );
    }
  }

  if (salaried) {
    if (profile.bpjsSegment === "PPU_YAYASAN" && profile.bpjsActiveFrom === null) {
      findings.push(
        blocking(
          "BPJS_ACTIVE_DATE_MISSING",
          "PROFILE",
          "Segmen BPJS Kesehatan PPU yayasan tanpa tanggal aktif; iuran akan dihitung nol.",
        ),
      );
    } else if (profile.bpjsSegment === "PPU_YAYASAN" && profile.bpjsActiveFrom !== null && profile.bpjsActiveFrom > payDate) {
      findings.push(
        warning(
          "BPJS_STARTS_AFTER_PAY_DATE",
          "PROFILE",
          `Kepesertaan BPJS Kesehatan aktif ${profile.bpjsActiveFrom}, setelah tanggal gajian; iuran belum dihitung bulan ini.`,
        ),
      );
    } else if (profile.bpjsSegment === "BELUM_TERDAFTAR") {
      findings.push(
        warning("BPJS_NOT_REGISTERED", "PROFILE", "Belum terdaftar BPJS Kesehatan; tidak ada iuran yang dihitung."),
      );
    }

    if (facts.staffType === "PENDIDIK" && (profile.teachingHoursPerWeek === null || profile.teachingHoursPerWeek <= 0)) {
      findings.push(
        warning(
          "TEACHING_HOURS_MISSING",
          "PROFILE",
          "Pendidik tanpa jam mengajar per pekan; aturan kelebihan dan kekurangan jam tidak berlaku untuknya.",
        ),
      );
    }
  }

  // The engine's own verdict on the master data, with empty period inputs.
  if (input.policy.ok && facts.engineProfile) {
    const result = calculateEmployeePayroll({
      profile: facts.engineProfile,
      inputs: { ...EMPTY_PERIOD_INPUTS },
      payDate,
      periodStart,
      periodEnd,
      policy: input.policy.policy,
    });
    const seen = new Set<string>();
    for (const blocker of result.blockers) {
      const key = `${blocker.code}:${blocker.message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const blockingFix = ENGINE_BLOCKING[blocker.code];
      const warningFix = ENGINE_WARNING[blocker.code];
      if (blockingFix) findings.push(blocking(blocker.code as ReadinessCode, blockingFix, blocker.message));
      else if (warningFix) findings.push(warning(blocker.code as ReadinessCode, warningFix, blocker.message));
    }
    if (
      salaried &&
      !input.policy.performanceLinkOn &&
      result.monthsOfService >= 12 &&
      profile.annualPerformanceRate === null &&
      profile.monthlyPerformanceRate === null
    ) {
      findings.push(
        warning(
          "PERFORMANCE_RATE_MISSING",
          "PROFILE",
          "Persentase kinerja tahunan dan bulanan kosong; tunjangan kinerja akan Rp0 kecuali ada override periode.",
        ),
      );
    }
  }

  return { findings, inPayroll };
}

function statusOf(findings: readonly ReadinessFinding[]): ReadinessStatus {
  if (findings.some((finding) => finding.severity === "BLOCKING")) return "BLOCKING";
  if (findings.length > 0) return "WARNING";
  return "READY";
}

/** PPh21 facts about a person, gathered across their paid employments. */
type PersonTax = {
  excluded: Set<string>;
  /** Normalized PTKP statuses per employee. */
  statuses: Map<string, Set<string>>;
  daily: Set<string>;
};

const SEVERITY_ORDER: Record<ReadinessStatus, number> = { BLOCKING: 0, WARNING: 1, READY: 2 };

export function assessPayrollReadiness(input: ReadinessInput): ReadinessReport {
  // Accounts and PTKP statuses are judged across people, so they are gathered first.
  const accountOwners = new Map<string, Set<string>>();
  const tax: PersonTax = { excluded: new Set(), statuses: new Map(), daily: new Set() };
  const permanentPeople = new Set<string>();
  const paidPeople = new Set<string>();
  for (const facts of input.employments) {
    if (facts.termCategory === null || !PAYROLL_TERMS.includes(facts.termCategory)) continue;
    paidPeople.add(facts.employeeId);
    if (!NON_PERMANENT_TERM_CATEGORIES.includes(facts.termCategory)) permanentPeople.add(facts.employeeId);
    if (!facts.profile) continue;
    const digits = facts.profile.bankAccountNumber ? accountDigits(facts.profile.bankAccountNumber) : null;
    if (digits) {
      accountOwners.set(digits, (accountOwners.get(digits) ?? new Set()).add(facts.employeeId));
    }
    if (facts.profile.pph21Excluded) tax.excluded.add(facts.employeeId);
    const ptkp = facts.profile.ptkpStatus?.trim();
    if (ptkp) {
      tax.statuses.set(facts.employeeId, (tax.statuses.get(facts.employeeId) ?? new Set()).add(normalizePtkpStatus(ptkp)));
    }
  }
  // P10: daily TER only when every paid employment of the person is non-permanent.
  if (input.pph21.nonPermanentDaily) {
    for (const employeeId of paidPeople) if (!permanentPeople.has(employeeId)) tax.daily.add(employeeId);
  }
  // One person with two employments may keep one account; two people may not.
  const sharedAccounts = new Set([...accountOwners].filter(([, owners]) => owners.size > 1).map(([digits]) => digits));

  const rows: ReadinessRow[] = [];
  for (const facts of input.employments) {
    const assessed = employmentFindings(facts, input, sharedAccounts, tax);
    if (!assessed) continue;
    rows.push({
      employmentId: facts.employmentId,
      employeeId: facts.employeeId,
      employeeNumber: facts.employeeNumber,
      fullName: facts.fullName,
      unitId: facts.unitId,
      unitName: facts.unitName,
      termCategory: facts.termCategory,
      inPayroll: assessed.inPayroll,
      status: statusOf(assessed.findings),
      findings: assessed.findings,
    });
  }
  for (const employee of input.employeesWithoutEmployment) {
    const findings = [
      warning(
        "NO_EMPLOYMENT_RECORD",
        "EMPLOYMENT",
        "Pegawai aktif tanpa catatan kepegawaian yang berlaku pada periode ini; tidak ikut perhitungan payroll.",
      ),
    ];
    rows.push({
      employmentId: null,
      employeeId: employee.employeeId,
      employeeNumber: employee.employeeNumber,
      fullName: employee.fullName,
      unitId: employee.unitId,
      unitName: employee.unitName,
      termCategory: null,
      inPayroll: false,
      status: "WARNING",
      findings,
    });
  }

  rows.sort(
    (a, b) =>
      SEVERITY_ORDER[a.status] - SEVERITY_ORDER[b.status] ||
      (a.unitName ?? "￿").localeCompare(b.unitName ?? "￿", "id") ||
      a.employeeNumber.localeCompare(b.employeeNumber, "id"),
  );

  const periodFindings = periodFindingsOf(input);
  const byCode: Partial<Record<ReadinessCode, number>> = {};
  let blockingFindings = 0;
  let warningFindings = 0;
  for (const finding of [...periodFindings, ...rows.flatMap((row) => row.findings)]) {
    byCode[finding.code] = (byCode[finding.code] ?? 0) + 1;
    if (finding.severity === "BLOCKING") blockingFindings += 1;
    else warningFindings += 1;
  }

  const unitMap = new Map<string, ReadinessUnitSummary>();
  for (const row of rows) {
    const key = row.unitId ?? "";
    const unit = unitMap.get(key) ?? {
      unitId: row.unitId,
      unitName: row.unitName,
      employeeCount: 0,
      ready: 0,
      blocking: 0,
      warningOnly: 0,
    };
    unit.employeeCount += 1;
    if (row.status === "BLOCKING") unit.blocking += 1;
    else if (row.status === "WARNING") unit.warningOnly += 1;
    else unit.ready += 1;
    unitMap.set(key, unit);
  }
  const units = [...unitMap.values()].sort(
    (a, b) => b.blocking - a.blocking || (a.unitName ?? "￿").localeCompare(b.unitName ?? "￿", "id"),
  );

  const count = (status: ReadinessStatus) => rows.filter((row) => row.status === status).length;
  return {
    period: { ...input.period },
    canOpen: blockingFindings === 0,
    periodFindings,
    summary: {
      employeeCount: rows.length,
      inPayrollCount: rows.filter((row) => row.inPayroll).length,
      ready: count("READY"),
      blocking: count("BLOCKING"),
      warningOnly: count("WARNING"),
      blockingFindings,
      warningFindings,
      byCode,
    },
    units,
    rows,
  };
}

/**
 * PAY-005 R8: the blocking findings no other part of the calculation raises. The
 * calculation turns each into a blocker on the employee's result, so data changed after
 * the period opened still stops it from being submitted. Every other blocking code is
 * already the calculation's own (CALCULATION_OWNED_BLOCKING), and repeating it would
 * count one problem twice.
 */
export const READINESS_ONLY_BLOCKING = [
  "TERM_LAPSED",
  "BANK_ACCOUNT_MISSING",
  "BANK_ACCOUNT_INVALID",
  "BANK_ACCOUNT_SHARED",
  "PTKP_MISSING",
  "PTKP_UNKNOWN",
  "PTKP_CONFLICT",
  "BPJS_ACTIVE_DATE_MISSING",
] as const satisfies readonly (ReadinessCode & PayrollBlockerCode)[];

/**
 * Blocking codes the calculation raises itself, under the same name or as PROFILE_MISSING
 * (calculation.ts profileOf refuses a profile without a start date), or that stop it
 * outright (policy). Kept as a list so a test can show every blocking code sits in exactly
 * one of the two.
 */
export const CALCULATION_OWNED_BLOCKING: readonly ReadinessCode[] = [
  "POLICY_MISSING",
  "PPH21_SETTINGS_INVALID",
  "PPH21_TER_REQUIRED",
  "SERVICE_END_UNRESOLVED",
  "SERVICE_START_MISSING",
  "PROFILE_MISSING",
  ...(Object.keys(ENGINE_BLOCKING) as ReadinessCode[]),
];

/**
 * The PAY-005-only blockers of each employment, as the calculation stores them. Includes
 * employments outside the calculation's population (TERM_LAPSED), which the calculation
 * would otherwise leave out without a word.
 */
export function readinessCalculationBlockers(report: ReadinessReport): Map<string, PayrollBlocker[]> {
  const only = new Set<string>(READINESS_ONLY_BLOCKING);
  const byEmployment = new Map<string, PayrollBlocker[]>();
  for (const row of report.rows) {
    if (row.employmentId === null) continue;
    const blockers = row.findings
      .filter((finding) => finding.severity === "BLOCKING" && only.has(finding.code))
      .map((finding) => ({ code: finding.code as PayrollBlockerCode, message: finding.message }));
    if (blockers.length > 0) byEmployment.set(row.employmentId, blockers);
  }
  return byEmployment;
}

const SEVERITY_LABEL: Record<ReadinessSeverity, string> = { BLOCKING: "Penghalang", WARNING: "Peringatan" };
const STATUS_LABEL: Record<ReadinessStatus, string> = { BLOCKING: "Penghalang", WARNING: "Peringatan", READY: "Siap" };
export const FIX_LABEL: Record<ReadinessFixTarget, string> = {
  PROFILE: "Profil kompensasi",
  EMPLOYMENT: "Data kepegawaian",
  PLACEMENT: "Penempatan",
  TAX_IDENTITY: "NIK/NPWP",
  POLICY: "Kebijakan payroll",
  PERIOD_INPUT: "Input periode",
};

/**
 * The counts a gate decision is audited with: codes and numbers, never a name,
 * an account, or a PTKP status (PAY-003 section 8).
 */
export function readinessAuditPayload(report: ReadinessReport): Record<string, unknown> {
  return {
    pay_date: report.period.payDate,
    can_open: report.canOpen,
    employee_count: report.summary.employeeCount,
    in_payroll_count: report.summary.inPayrollCount,
    blocking_employee_count: report.summary.blocking,
    warning_employee_count: report.summary.warningOnly,
    blocking_finding_count: report.summary.blockingFindings,
    warning_finding_count: report.summary.warningFindings,
    finding_codes: report.summary.byCode,
  };
}

/**
 * One line per finding, plus one per employee who is ready, so the file can be
 * filtered in a spreadsheet and handed to whoever fixes each row. Same encoding as
 * the other payroll exports: UTF-8 with a byte order mark, CRLF line endings.
 */
export function readinessToCsvRows(report: ReadinessReport): string[][] {
  const header = ["NIP", "Nama", "Unit", "Kategori", "Status pegawai", "Tingkat", "Kode", "Temuan", "Diperbaiki di"];
  const lines: string[][] = [header];
  for (const finding of report.periodFindings) {
    lines.push(["", "(periode)", "", "", STATUS_LABEL[finding.severity], SEVERITY_LABEL[finding.severity], finding.code, finding.message, FIX_LABEL[finding.fix]]);
  }
  for (const row of report.rows) {
    const base = [row.employeeNumber, row.fullName, row.unitName ?? "", row.termCategory ?? "", STATUS_LABEL[row.status]];
    if (row.findings.length === 0) {
      lines.push([...base, "", "", "", ""]);
      continue;
    }
    for (const finding of row.findings) {
      lines.push([...base, SEVERITY_LABEL[finding.severity], finding.code, finding.message, FIX_LABEL[finding.fix]]);
    }
  }
  return lines;
}
