// PAY-005 readiness check against real PostgreSQL: the queries in readiness-store.ts
// run as written, the population is the calculation's, and the findings that need
// more than one row (a shared account, an expired term) come out of real data.
// Runs only against the loopback CI database. Every employment is created under a
// legal entity key of its own, so other suites' rows never reach the report.
// All names, numbers and accounts are synthetic.

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  checkPayrollReadiness,
  defaultScope,
  findRegularPeriod,
  loadReadinessInput,
  readinessToCsv,
} from "../src/modules/payroll/readiness-store.js";

const databaseUrl = process.env.DATABASE_URL;
const allowed = (() => {
  if (!databaseUrl || process.env.NODE_ENV !== "test") return false;
  const url = new URL(databaseUrl);
  return ["127.0.0.1", "localhost"].includes(url.hostname) && url.pathname === "/hcis_pr";
})();

const PERIOD_START = "2026-09-01";
const PERIOD_END = "2026-09-30";
const PAY_DATE = "2026-09-25";

type Term = { category: string; from?: string; to?: string | null };
type Profile = { account?: string | null; holder?: string | null; ptkp?: string | null; pph21Excluded?: boolean };

describe.skipIf(!allowed)("PAY-005 readiness against PostgreSQL", () => {
  let pool: Pool;
  let legalEntityKey: string;
  let counter = 0;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl!, max: 2 });
  });

  afterAll(async () => {
    await pool?.end();
  });

  beforeEach(() => {
    legalEntityKey = randomUUID();
  });

  async function newEmployment(options: {
    terms: Term[];
    startedOn?: string;
    endedOn?: string | null;
    profile?: Profile | null;
  }): Promise<{ employmentId: string; employeeId: string; employeeNumber: string }> {
    counter += 1;
    const employeeId = randomUUID();
    const employmentId = randomUUID();
    const actionId = randomUUID();
    const employeeNumber = `UJI-SIAP-${counter}-${employeeId.slice(0, 8)}`;
    const startedOn = options.startedOn ?? "2016-07-01";
    const endedOn = options.endedOn ?? null;
    // employments and employment_actions reference each other with deferred
    // constraints (migration 0056), so the pair is written in one transaction.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "INSERT INTO employees(id, employee_number, full_name, status) VALUES ($1, $2, 'Pegawai Uji Kesiapan', 'active')",
        [employeeId, employeeNumber],
      );
      await client.query(
        `INSERT INTO employments(
           id, employee_id, legal_entity_key, started_on, start_basis, ended_on, end_basis,
           end_precision, end_reason, source, opened_by_action_id)
         VALUES ($1, $2, $3, $4::date, 'RECORDED', $5::date, $6, $7, $8, 'ACTION', $9)`,
        [
          employmentId,
          employeeId,
          legalEntityKey,
          startedOn,
          endedOn,
          endedOn === null ? null : "RECORDED",
          endedOn === null ? null : "DAY",
          endedOn === null ? null : "RESIGN",
          actionId,
        ],
      );
      await client.query(
        `INSERT INTO employment_actions(id, employee_id, employment_id, action_type, effective_on)
         VALUES ($1, $2, $3, 'BASELINE', $4::date)`,
        [actionId, employeeId, employmentId, startedOn],
      );
      for (const [index, term] of options.terms.entries()) {
        await client.query(
          `INSERT INTO employment_terms(id, employment_id, sequence, category, effective_from, effective_to, opened_by_action_id)
           VALUES ($1, $2, $3, $4, $5::date, $6::date, $7)`,
          [randomUUID(), employmentId, index + 1, term.category, term.from ?? startedOn, term.to ?? null, actionId],
        );
      }
      if (options.profile !== null) {
        const profile = options.profile ?? {};
        await client.query(
          `INSERT INTO payroll_compensation_profiles(
             id, employment_id, effective_from, education, bank_name, bank_account_number, bank_account_name,
             ptkp_status, pph21_report_excluded, pph21_report_exclusion_reason)
           VALUES ($1, $2, DATE '2016-07-01', 'S1', 'Bank Uji', $3, $4, $5, $6, $7)`,
          [
            randomUUID(),
            employmentId,
            profile.account === undefined ? `90${String(counter).padStart(8, "0")}` : profile.account,
            profile.holder === undefined ? "Pegawai Uji Kesiapan" : profile.holder,
            profile.ptkp === undefined ? "TK/0" : profile.ptkp,
            profile.pph21Excluded ?? false,
            profile.pph21Excluded ? "Uji sintetis: dilaporkan pemberi kerja lain" : null,
          ],
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    return { employmentId, employeeId, employeeNumber };
  }

  const check = () =>
    checkPayrollReadiness(pool, { legalEntityKey, periodStart: PERIOD_START, periodEnd: PERIOD_END, payDate: PAY_DATE });

  const codesOf = (report: Awaited<ReturnType<typeof check>>, employmentId: string) =>
    report.rows.find((row) => row.employmentId === employmentId)?.findings.map((finding) => finding.code) ?? [];

  it("takes the calculation's population: interns and people gone before the period stay out", async () => {
    const permanent = await newEmployment({ terms: [{ category: "TETAP" }] });
    const intern = await newEmployment({ terms: [{ category: "MAGANG" }] });
    const unclassified = await newEmployment({ terms: [{ category: "BELUM_DIKLASIFIKASIKAN" }] });
    const gone = await newEmployment({ terms: [{ category: "TETAP" }], endedOn: "2026-08-15" });
    const notYet = await newEmployment({ terms: [{ category: "TETAP", from: "2026-10-01" }], startedOn: "2026-10-01" });

    const report = await check();
    const listed = report.rows.map((row) => row.employmentId);
    expect(listed).toContain(permanent.employmentId);
    expect(listed).toContain(unclassified.employmentId);
    expect(listed).not.toContain(intern.employmentId);
    expect(listed).not.toContain(gone.employmentId);
    expect(listed).not.toContain(notYet.employmentId);

    const inPayroll = report.rows.filter((row) => row.inPayroll).map((row) => row.employmentId);
    expect(inPayroll).toEqual([permanent.employmentId]);
    expect(report.summary.inPayrollCount).toBe(1);
    expect(codesOf(report, unclassified.employmentId)).toContain("TERM_UNCLASSIFIED");
  });

  it("builds the engine profile with the BPJS Ketenagakerjaan membership the calculation reads (PAY-006, PAY-007)", async () => {
    const member = await newEmployment({ terms: [{ category: "TETAP" }] });
    await pool.query(
      `UPDATE payroll_compensation_profiles
       SET bpjs_tk_active_from = DATE '2026-01-01', bpjs_tk_pension_active = false
       WHERE employment_id = $1`,
      [member.employmentId],
    );
    const input = await loadReadinessInput(pool, {
      legalEntityKey, periodStart: PERIOD_START, periodEnd: PERIOD_END, payDate: PAY_DATE,
    });
    const facts = input.employments.find((row) => row.employmentId === member.employmentId);
    expect(facts?.engineProfile?.bpjsTk).toEqual({ activeFrom: "2026-01-01", pensionActive: false });
  });

  it("blocks a contract that expired while the employment stayed open", async () => {
    const lapsed = await newEmployment({ terms: [{ category: "KONTRAK", to: "2026-06-30" }] });
    const report = await check();
    const row = report.rows.find((candidate) => candidate.employmentId === lapsed.employmentId);
    expect(row).toMatchObject({ inPayroll: false, status: "BLOCKING" });
    expect(codesOf(report, lapsed.employmentId)).toContain("TERM_LAPSED");
    expect(report.canOpen).toBe(false);
  });

  it("blocks someone with no compensation profile, and someone with no PTKP", async () => {
    const withoutProfile = await newEmployment({ terms: [{ category: "TETAP" }], profile: null });
    const withoutPtkp = await newEmployment({ terms: [{ category: "TETAP" }], profile: { ptkp: null } });
    const excluded = await newEmployment({ terms: [{ category: "TETAP" }], profile: { ptkp: null, pph21Excluded: true } });

    const report = await check();
    expect(codesOf(report, withoutProfile.employmentId)).toContain("PROFILE_MISSING");
    expect(codesOf(report, withoutPtkp.employmentId)).toContain("PTKP_MISSING");
    expect(codesOf(report, excluded.employmentId)).not.toContain("PTKP_MISSING");
  });

  it("blocks one account number held by two employees, whatever its punctuation", async () => {
    const first = await newEmployment({ terms: [{ category: "TETAP" }], profile: { account: "9012-345-678" } });
    const second = await newEmployment({ terms: [{ category: "TETAP" }], profile: { account: "9012345678" } });
    const third = await newEmployment({ terms: [{ category: "TETAP" }], profile: { account: "9099999999" } });

    const report = await check();
    expect(codesOf(report, first.employmentId)).toContain("BANK_ACCOUNT_SHARED");
    expect(codesOf(report, second.employmentId)).toContain("BANK_ACCOUNT_SHARED");
    expect(codesOf(report, third.employmentId)).not.toContain("BANK_ACCOUNT_SHARED");
  });

  it("exports the report as CSV without account numbers", async () => {
    await newEmployment({ terms: [{ category: "TETAP" }], profile: { account: "9077777777", ptkp: null } });
    const csv = readinessToCsv(await check());
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toContain("PTKP_MISSING");
    expect(csv).not.toContain("9077777777");
  });

  it("runs the default-entity queries, including employees without an employment", async () => {
    // Other suites' rows sit under the default entity, so only the shape is checked:
    // the point is that the orphan and period lookups are valid SQL on the real schema.
    const report = await checkPayrollReadiness(pool, defaultScope("2026-09-01"));
    expect(report.summary.employeeCount).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(report.units)).toBe(true);
    const period = await findRegularPeriod(pool, "2026-09-01");
    expect(period === null || period.periodMonth === "2026-09-01").toBe(true);
  });
});
