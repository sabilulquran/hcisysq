import { AlertTriangle, Loader2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { EmploymentPicker } from "@/components/payroll/EmploymentPicker";
import { PaginationBar } from "@/components/PaginationBar";
import { AdminShell } from "@/layouts/AdminShell";
import { getCurrentSession } from "@/lib/auth";
import { hasPermission } from "@/lib/authorization";
import { formatRupiah, PayrollApiError } from "@/lib/payroll";
import {
  BPJS_SEGMENTS,
  bpjsTkProfileFields,
  createPayrollLoan,
  EDUCATION_LEVELS,
  listCompensationProfiles,
  listPayrollLoans,
  listPayrollPolicies,
  openCompensationProfile,
  openPayrollPolicyVersion,
  policyLabel,
  pph21ProfileFields,
  searchPayrollEmployments,
  WORK_PATTERNS,
  type BpjsTkChoice,
  type BpjsTkPensionChoice,
  type PayrollCompensationProfile,
  type Pph21ReportingChoice,
  type PayrollEmployment,
  type PayrollLoan,
  type PayrollPolicyVersion,
} from "@/lib/payrollReference";
import type { AuthSession } from "@/types/hcis";

type Tab = "policies" | "loans" | "profiles";

const TAB_LABELS: Record<Tab, string> = {
  policies: "Kebijakan",
  loans: "Kasbon",
  profiles: "Profil kompensasi",
};

/**
 * Which tabs this actor can open. The API decides each request on its own; the
 * tabs only avoid offering a door that answers 403.
 */
function permittedTabs(session: AuthSession | null): Tab[] {
  const tabs: Tab[] = [];
  if (hasPermission(session, "payroll.policies.manage")) tabs.push("policies");
  if (hasPermission(session, "payroll.loans.manage")) tabs.push("loans");
  if (hasPermission(session, "payroll.profiles.manage")) tabs.push("profiles");
  return tabs;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof PayrollApiError ? cause.message : fallback;
}

/**
 * ENG-LIST-001-J: the open tab and the register's page live in the query
 * string, so the screen can be shared, refreshed and backed out of.
 */
function readUrlState() {
  const params = new URLSearchParams(window.location.search);
  const tab = params.get("tab");
  const page = Number(params.get("page"));
  const pageSize = Number(params.get("pageSize"));
  return {
    tab: tab === "policies" || tab === "loans" || tab === "profiles" ? (tab as Tab) : null,
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    pageSize: Number.isInteger(pageSize) && pageSize >= 1 && pageSize <= 100 ? pageSize : 25,
  };
}

function writeUrlState(next: { tab?: Tab; page?: number; pageSize?: number }) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(next)) {
    if (value === undefined) continue;
    url.searchParams.set(key, String(value));
  }
  window.history.replaceState(null, "", url);
}

/** A field an operator typed that has to be a whole number, or nothing at all. */
function wholeNumber(value: string): number | null | "invalid" {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : "invalid";
}

function PolicyPanel() {
  const [policies, setPolicies] = useState<PayrollPolicyVersion[]>([]);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState({
    policyKey: "",
    effectiveFrom: today(),
    payload: "{\n}",
    source: "",
    note: "",
    backdateReason: "",
  });

  const load = useCallback(async () => {
    setError(null);
    try {
      const outcome = await listPayrollPolicies(filter || undefined);
      setPolicies(outcome.policies);
    } catch (cause) {
      setError(errorMessage(cause, "Daftar kebijakan gagal dimuat."));
    }
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit() {
    setBusy(true);
    setError(null);
    setNotice(null);
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(form.payload) as Record<string, unknown>;
    } catch {
      setError("Isi kebijakan harus JSON yang sah.");
      setBusy(false);
      return;
    }
    try {
      await openPayrollPolicyVersion({
        policyKey: form.policyKey,
        effectiveFrom: form.effectiveFrom,
        payload,
        source: form.source,
        ...(form.note ? { note: form.note } : {}),
        ...(form.backdateReason ? { backdateReason: form.backdateReason } : {}),
      });
      setNotice(`Versi ${policyLabel(form.policyKey)} berlaku sejak ${form.effectiveFrom} dibuka.`);
      setForm((current) => ({ ...current, backdateReason: "" }));
      await load();
    } catch (cause) {
      setError(errorMessage(cause, "Versi kebijakan gagal dibuka."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {error ? <Banner tone="error" text={error} /> : null}
      {notice ? <Banner tone="notice" text={notice} /> : null}

      <section className="rounded-lg border bg-card p-4">
        <h2 className="text-sm font-semibold">Buka versi baru</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Versi tidak pernah diubah di tempat: membuka versi baru menutup versi sebelumnya sehari sebelum tanggal berlaku,
          supaya periode lama tetap dapat dihitung ulang dengan angka yang dipakai saat itu.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-sm">
            <span className="mb-1 block text-muted-foreground">Kunci kebijakan</span>
            <input
              value={form.policyKey}
              onChange={(event) => setForm({ ...form, policyKey: event.target.value.toUpperCase() })}
              placeholder="BPJS_KESEHATAN"
              className="h-9 w-full rounded-md border bg-background px-3 text-sm"
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-muted-foreground">Berlaku sejak</span>
            <input
              type="date"
              value={form.effectiveFrom}
              onChange={(event) => setForm({ ...form, effectiveFrom: event.target.value })}
              className="h-9 w-full rounded-md border bg-background px-3 text-sm"
            />
          </label>
          <label className="text-sm sm:col-span-2">
            <span className="mb-1 block text-muted-foreground">Isi kebijakan (JSON)</span>
            <textarea
              value={form.payload}
              onChange={(event) => setForm({ ...form, payload: event.target.value })}
              rows={8}
              className="w-full rounded-md border bg-background px-3 py-2 font-mono text-xs"
            />
          </label>
          <label className="text-sm sm:col-span-2">
            <span className="mb-1 block text-muted-foreground">Sumber (surat keputusan, peraturan)</span>
            <input
              value={form.source}
              onChange={(event) => setForm({ ...form, source: event.target.value })}
              className="h-9 w-full rounded-md border bg-background px-3 text-sm"
            />
          </label>
          <label className="text-sm sm:col-span-2">
            <span className="mb-1 block text-muted-foreground">Catatan (opsional)</span>
            <input
              value={form.note}
              onChange={(event) => setForm({ ...form, note: event.target.value })}
              className="h-9 w-full rounded-md border bg-background px-3 text-sm"
            />
          </label>
          <label className="text-sm sm:col-span-2">
            <span className="mb-1 block text-muted-foreground">
              Alasan berlaku mundur — hanya bila tanggal berlaku menyentuh periode yang sudah dihitung
            </span>
            <input
              value={form.backdateReason}
              onChange={(event) => setForm({ ...form, backdateReason: event.target.value })}
              className="h-9 w-full rounded-md border bg-background px-3 text-sm"
            />
          </label>
        </div>
        <button
          type="button"
          onClick={() => void submit()}
          disabled={busy || !form.policyKey || !form.source}
          className="mt-3 inline-flex h-9 items-center gap-2 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
          Buka versi
        </button>
      </section>

      <section className="rounded-lg border bg-card">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <h2 className="text-sm font-semibold">Versi tercatat</h2>
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value.toUpperCase())}
            placeholder="Saring kunci kebijakan"
            className="h-9 rounded-md border bg-background px-3 text-sm"
          />
        </header>
        {policies.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted-foreground">Belum ada versi kebijakan yang tercatat.</p>
        ) : (
          <ul className="divide-y text-sm">
            {policies.map((policy) => (
              <li key={policy.id} className="px-4 py-3">
                <p className="font-medium">{policyLabel(policy.policyKey)}</p>
                <p className="text-xs text-muted-foreground">
                  {policy.effectiveFrom} s.d. {policy.effectiveTo ?? "sekarang"} · {policy.source}
                  {policy.note ? ` · ${policy.note}` : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function LoanPanel() {
  const [loans, setLoans] = useState<PayrollLoan[]>([]);
  const [page, setPage] = useState(() => readUrlState().page);
  const [pageSize, setPageSize] = useState(() => readUrlState().pageSize);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [picked, setPicked] = useState<PayrollEmployment | null>(null);
  const [form, setForm] = useState({ grantedOn: today(), principal: "", instalment: "", note: "" });

  const load = useCallback(async () => {
    setError(null);
    try {
      const outcome = await listPayrollLoans({ page, pageSize });
      setLoans(outcome.loans);
      setTotal(outcome.total);
    } catch (cause) {
      setError(errorMessage(cause, "Register kasbon gagal dimuat."));
    }
  }, [page, pageSize]);

  useEffect(() => {
    void load();
    writeUrlState({ page, pageSize });
  }, [load, page, pageSize]);

  async function submit() {
    if (!picked) return;
    const principal = wholeNumber(form.principal);
    if (principal === "invalid" || principal === null || principal <= 0) {
      setError("Pokok kasbon harus bilangan bulat lebih dari nol.");
      return;
    }
    const instalment = wholeNumber(form.instalment);
    if (instalment === "invalid" || instalment === 0) {
      setError("Angsuran per bulan harus bilangan bulat lebih dari nol, atau dikosongkan.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await createPayrollLoan({
        employeeId: picked.employeeId,
        grantedOn: form.grantedOn,
        principal,
        instalment,
        ...(form.note ? { note: form.note } : {}),
      });
      setNotice(`Kasbon ${picked.fullName} tercatat.`);
      setForm({ grantedOn: today(), principal: "", instalment: "", note: "" });
      setPage(1);
      await load();
    } catch (cause) {
      setError(errorMessage(cause, "Kasbon gagal dicatat."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {error ? <Banner tone="error" text={error} /> : null}
      {notice ? <Banner tone="notice" text={notice} /> : null}

      <section className="rounded-lg border bg-card p-4">
        <h2 className="text-sm font-semibold">Catat kasbon</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Potongan angsuran diisi per periode saat periode masih dikumpulkan; hanya angsuran pada periode yang sudah
          disahkan yang mengurangi sisa.
        </p>
        <div className="mt-3 space-y-3">
          <EmploymentPicker label="Pegawai" picked={picked} onPick={setPicked} />
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-sm">
              <span className="mb-1 block text-muted-foreground">Tanggal kasbon</span>
              <input
                type="date"
                value={form.grantedOn}
                onChange={(event) => setForm({ ...form, grantedOn: event.target.value })}
                className="h-9 w-full rounded-md border bg-background px-3 text-sm"
              />
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-muted-foreground">Pokok</span>
              <input
                inputMode="numeric"
                value={form.principal}
                onChange={(event) => setForm({ ...form, principal: event.target.value })}
                className="h-9 w-full rounded-md border bg-background px-3 text-sm"
              />
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-muted-foreground">Angsuran per bulan (opsional)</span>
              <input
                inputMode="numeric"
                value={form.instalment}
                onChange={(event) => setForm({ ...form, instalment: event.target.value })}
                className="h-9 w-full rounded-md border bg-background px-3 text-sm"
              />
            </label>
          </div>
          <label className="block text-sm">
            <span className="mb-1 block text-muted-foreground">Catatan (opsional)</span>
            <input
              value={form.note}
              onChange={(event) => setForm({ ...form, note: event.target.value })}
              className="h-9 w-full rounded-md border bg-background px-3 text-sm"
            />
          </label>
        </div>
        <button
          type="button"
          onClick={() => void submit()}
          disabled={busy || !picked || !form.principal}
          className="mt-3 inline-flex h-9 items-center gap-2 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
          Catat kasbon
        </button>
      </section>

      <section className="rounded-lg border bg-card">
        <header className="border-b px-4 py-3">
          <h2 className="text-sm font-semibold">Register kasbon</h2>
        </header>
        {loans.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted-foreground">Belum ada kasbon pada halaman ini.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="sq-eyebrow bg-muted/50 text-left text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-2">Pegawai</th>
                  <th scope="col" className="px-4 py-2">Tanggal</th>
                  <th scope="col" className="px-4 py-2 text-right">Pokok</th>
                  <th scope="col" className="px-4 py-2 text-right">Terbayar</th>
                  <th scope="col" className="px-4 py-2 text-right">Sisa</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {loans.map((loan) => (
                  <tr key={loan.id}>
                    <td className="px-4 py-2">
                      {loan.fullName} · {loan.employeeNumber}
                      {loan.closedAt ? <span className="ml-2 text-xs text-muted-foreground">lunas</span> : null}
                    </td>
                    <td className="px-4 py-2">{loan.grantedOn}</td>
                    <td className="px-4 py-2 text-right">{formatRupiah(loan.principal)}</td>
                    <td className="px-4 py-2 text-right">{formatRupiah(loan.deducted)}</td>
                    <td className="px-4 py-2 text-right font-medium">{formatRupiah(loan.outstanding)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {total > 0 ? (
          <div className="border-t px-4 py-3">
            <PaginationBar
              page={page}
              pageSize={pageSize}
              total={total}
              onPageChange={setPage}
              onPageSizeChange={(next) => {
                setPageSize(next);
                setPage(1);
              }}
            />
          </div>
        ) : null}
      </section>
    </div>
  );
}

function ProfilePanel() {
  const [picked, setPicked] = useState<PayrollEmployment | null>(null);
  const [profiles, setProfiles] = useState<PayrollCompensationProfile[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState({
    effectiveFrom: today(),
    education: "",
    workPattern: "",
    teachingHoursPerWeek: "",
    pjMediaRatePerContent: "",
    spouseCount: "0",
    childCount: "0",
    registeredDependants: "0",
    bpjsSegment: "BELUM_TERDAFTAR",
    bankName: "",
    bankAccountNumber: "",
    bankAccountName: "",
    ptkpStatus: "",
    pph21Reporting: "carry" as Pph21ReportingChoice,
    pph21ExclusionReason: "",
    bpjsTk: "carry" as BpjsTkChoice,
    bpjsTkActiveFrom: "",
    bpjsTkPension: "carry" as BpjsTkPensionChoice,
    backdateReason: "",
  });

  // PAY-005: the readiness screen links here with ?employment=<id>, so that employee is
  // picked straight away instead of searched for again.
  useEffect(() => {
    const url = new URL(window.location.href);
    const employmentId = url.searchParams.get("employment");
    if (!employmentId) return;
    // Used once: coming back to the tab later must not pick the linked employee again.
    url.searchParams.delete("employment");
    window.history.replaceState(null, "", url);
    if (!/^[0-9a-f-]{36}$/i.test(employmentId)) return;
    let active = true;
    searchPayrollEmployments({ employmentId, pageSize: 1 })
      .then((outcome) => {
        const linked = outcome.employments[0];
        // Someone the operator picked meanwhile wins over the link.
        if (active && linked) setPicked((current) => current ?? linked);
      })
      .catch((cause: unknown) => {
        if (active) setError(errorMessage(cause, "Pegawai dari tautan tidak dapat dimuat."));
      });
    return () => {
      active = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!picked) {
      setProfiles([]);
      return;
    }
    setError(null);
    try {
      const outcome = await listCompensationProfiles(picked.employmentId);
      setProfiles(outcome.profiles);
    } catch (cause) {
      setError(errorMessage(cause, "Riwayat profil gagal dimuat."));
    }
  }, [picked]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit() {
    if (!picked) return;
    const teachingHours = wholeNumber(form.teachingHoursPerWeek);
    const pjMediaRate = wholeNumber(form.pjMediaRatePerContent);
    const spouse = wholeNumber(form.spouseCount);
    const child = wholeNumber(form.childCount);
    const dependants = wholeNumber(form.registeredDependants);
    if ([teachingHours, pjMediaRate, spouse, child, dependants].includes("invalid")) {
      setError("Jam mengajar, tarif per konten dan jumlah tanggungan harus bilangan bulat, atau dikosongkan.");
      return;
    }
    const pph21 = pph21ProfileFields(form.pph21Reporting, form.pph21ExclusionReason);
    if (!pph21.ok) {
      setError(pph21.message);
      return;
    }
    const bpjsTk = bpjsTkProfileFields(form.bpjsTk, form.bpjsTkActiveFrom, form.bpjsTkPension);
    if (!bpjsTk.ok) {
      setError(bpjsTk.message);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await openCompensationProfile(picked.employmentId, {
        effectiveFrom: form.effectiveFrom,
        education: form.education || null,
        workPattern: form.workPattern || null,
        teachingHoursPerWeek: teachingHours,
        // Left empty the rate is carried from the profile in force, like PTKP: clearing a rate
        // takes typing 0, so nobody drops a per-content honorarium by not filling a field.
        ...(pjMediaRate === null ? {} : { pjMediaRatePerContent: pjMediaRate }),
        spouseCount: spouse,
        childCount: child,
        registeredDependants: dependants,
        bpjsSegment: form.bpjsSegment,
        bankName: form.bankName || null,
        bankAccountNumber: form.bankAccountNumber || null,
        bankAccountName: form.bankAccountName || null,
        // Left empty, PTKP is carried from the profile in force rather than cleared.
        ...(form.ptkpStatus.trim() ? { ptkpStatus: form.ptkpStatus.trim() } : {}),
        ...pph21.fields,
        ...bpjsTk.fields,
        ...(form.backdateReason ? { backdateReason: form.backdateReason } : {}),
      });
      setNotice(`Profil ${picked.fullName} berlaku sejak ${form.effectiveFrom} dibuka.`);
      setForm((current) => ({ ...current, backdateReason: "" }));
      await load();
    } catch (cause) {
      setError(errorMessage(cause, "Profil gagal dibuka."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {error ? <Banner tone="error" text={error} /> : null}
      {notice ? <Banner tone="notice" text={notice} /> : null}

      <section className="rounded-lg border bg-card p-4">
        <h2 className="text-sm font-semibold">Pilih pegawai</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Profil kompensasi menentukan pendidikan, pola kerja, tanggungan, segmen BPJS, dan rekening tujuan transfer.
          Tanpa profil yang berlaku pada tanggal gajian, perhitungan menolak pegawai itu dengan blocker PROFILE_MISSING.
          Profil baru tidak menghapus apa pun: isian yang tidak ada di formulir ini — unit, jabatan, nilai kinerja,
          dibawa dari profil yang sedang berlaku, begitu juga status PTKP, tarif per konten Pj. Media dan
          pelaporan PPh21 bila dibiarkan kosong.
        </p>
        <div className="mt-3">
          <EmploymentPicker label="Pegawai" picked={picked} onPick={setPicked} />
        </div>
      </section>

      {picked ? (
        <>
          <section className="rounded-lg border bg-card">
            <header className="border-b px-4 py-3">
              <h2 className="text-sm font-semibold">Riwayat profil</h2>
            </header>
            {profiles.length === 0 ? (
              <p className="px-4 py-6 text-sm text-muted-foreground">
                Pegawai ini belum punya profil kompensasi. Buka satu di bawah sebelum periode dihitung.
              </p>
            ) : (
              <ul className="divide-y text-sm">
                {profiles.map((profile) => (
                  <li key={profile.id} className="px-4 py-3">
                    <p className="font-medium">
                      {profile.effectiveFrom} s.d. {profile.effectiveTo ?? "sekarang"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {profile.education ?? "pendidikan belum diisi"} · {profile.workPattern ?? "pola kerja belum diisi"} ·
                      BPJS {profile.bpjsSegment} · {profile.bankName ?? "bank belum diisi"}
                      {profile.bankAccountNumber ? " · rekening terisi" : " · rekening belum diisi"}
                      {" · PTKP "}{profile.ptkpStatus ?? "belum diisi"}
                      {" · Pj. Media "}
                      {profile.pjMediaRatePerContent && Number(profile.pjMediaRatePerContent) > 0
                        ? `Rp${profile.pjMediaRatePerContent}/konten`
                        : "tanpa tarif per konten"}
                      {" · BPJS TK "}
                      {profile.bpjsTkActiveFrom
                        ? `sejak ${profile.bpjsTkActiveFrom}${profile.bpjsTkPensionActive === false ? " tanpa JP" : ""}`
                        : "bukan peserta"}
                    </p>
                    {profile.pph21ReportExcluded ? (
                      <p className="text-xs text-amber-700 dark:text-amber-400">
                        Dikecualikan dari laporan PPh21: {profile.pph21ReportExclusionReason}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-lg border bg-card p-4">
            <h2 className="text-sm font-semibold">Buka profil baru</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="text-sm">
                <span className="mb-1 block text-muted-foreground">Berlaku sejak</span>
                <input
                  type="date"
                  value={form.effectiveFrom}
                  onChange={(event) => setForm({ ...form, effectiveFrom: event.target.value })}
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="mb-1 block text-muted-foreground">Pendidikan</span>
                <select
                  value={form.education}
                  onChange={(event) => setForm({ ...form, education: event.target.value })}
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                >
                  <option value="">Belum diisi</option>
                  {EDUCATION_LEVELS.map((level) => (
                    <option key={level} value={level}>{level}</option>
                  ))}
                </select>
              </label>
              <label className="text-sm">
                <span className="mb-1 block text-muted-foreground">Pola kerja</span>
                <select
                  value={form.workPattern}
                  onChange={(event) => setForm({ ...form, workPattern: event.target.value })}
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                >
                  <option value="">Belum diisi</option>
                  {WORK_PATTERNS.map((pattern) => (
                    <option key={pattern} value={pattern}>{pattern}</option>
                  ))}
                </select>
              </label>
              <label className="text-sm">
                <span className="mb-1 block text-muted-foreground">Jam mengajar per minggu (opsional)</span>
                <input
                  inputMode="numeric"
                  value={form.teachingHoursPerWeek}
                  onChange={(event) => setForm({ ...form, teachingHoursPerWeek: event.target.value })}
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="mb-1 block text-muted-foreground">Tarif per konten Pj. Media (rupiah, opsional)</span>
                <input
                  inputMode="numeric"
                  value={form.pjMediaRatePerContent}
                  onChange={(event) => setForm({ ...form, pjMediaRatePerContent: event.target.value })}
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                />
                <span className="mt-1 block text-xs text-muted-foreground">
                  Diisi untuk pegawai yang dibayar per konten. Perhitungan mengalikannya dengan input periode
                  “Jumlah konten Pj. Media”; insentif dalam rupiah tidak boleh diketik lagi untuk orang ini.
                  Dikosongkan, tarif profil yang sedang berlaku dibawa; isi 0 untuk menghapusnya.
                </span>
              </label>
              <label className="text-sm">
                <span className="mb-1 block text-muted-foreground">Jumlah istri/suami</span>
                <input
                  inputMode="numeric"
                  value={form.spouseCount}
                  onChange={(event) => setForm({ ...form, spouseCount: event.target.value })}
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="mb-1 block text-muted-foreground">Jumlah anak</span>
                <input
                  inputMode="numeric"
                  value={form.childCount}
                  onChange={(event) => setForm({ ...form, childCount: event.target.value })}
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="mb-1 block text-muted-foreground">Tanggungan terdaftar BPJS</span>
                <input
                  inputMode="numeric"
                  value={form.registeredDependants}
                  onChange={(event) => setForm({ ...form, registeredDependants: event.target.value })}
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="mb-1 block text-muted-foreground">Segmen BPJS</span>
                <select
                  value={form.bpjsSegment}
                  onChange={(event) => setForm({ ...form, bpjsSegment: event.target.value })}
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                >
                  {BPJS_SEGMENTS.map((segment) => (
                    <option key={segment} value={segment}>{segment}</option>
                  ))}
                </select>
              </label>
              <label className="text-sm">
                <span className="mb-1 block text-muted-foreground">BPJS Ketenagakerjaan</span>
                <select
                  value={form.bpjsTk}
                  onChange={(event) => setForm({ ...form, bpjsTk: event.target.value as BpjsTkChoice })}
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                >
                  <option value="carry">Tetap seperti profil berlaku</option>
                  <option value="join">Peserta sejak tanggal…</option>
                  <option value="stop">Bukan peserta</option>
                </select>
              </label>
              {form.bpjsTk === "join" ? (
                <label className="text-sm">
                  <span className="mb-1 block text-muted-foreground">Peserta BPJS Ketenagakerjaan sejak</span>
                  <input
                    type="date"
                    value={form.bpjsTkActiveFrom}
                    onChange={(event) => setForm({ ...form, bpjsTkActiveFrom: event.target.value })}
                    className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                  />
                </label>
              ) : null}
              <label className="text-sm">
                <span className="mb-1 block text-muted-foreground">Jaminan Pensiun (JP)</span>
                <select
                  value={form.bpjsTkPension}
                  onChange={(event) => setForm({ ...form, bpjsTkPension: event.target.value as BpjsTkPensionChoice })}
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                >
                  <option value="carry">Tetap seperti profil berlaku</option>
                  <option value="on">Dipungut</option>
                  <option value="off">Tidak dipungut (usia pensiun / tidak terdaftar)</option>
                </select>
              </label>
              <label className="text-sm">
                <span className="mb-1 block text-muted-foreground">Bank</span>
                <input
                  value={form.bankName}
                  onChange={(event) => setForm({ ...form, bankName: event.target.value })}
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="mb-1 block text-muted-foreground">Nomor rekening</span>
                <input
                  value={form.bankAccountNumber}
                  onChange={(event) => setForm({ ...form, bankAccountNumber: event.target.value })}
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                />
              </label>
              <label className="text-sm sm:col-span-2">
                <span className="mb-1 block text-muted-foreground">Nama pemilik rekening</span>
                <input
                  value={form.bankAccountName}
                  onChange={(event) => setForm({ ...form, bankAccountName: event.target.value })}
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="mb-1 block text-muted-foreground">Status PTKP (kosong = bawa dari profil berlaku)</span>
                <input
                  value={form.ptkpStatus}
                  maxLength={16}
                  placeholder="mis. TK/0, K/1"
                  onChange={(event) => setForm({ ...form, ptkpStatus: event.target.value })}
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="mb-1 block text-muted-foreground">Laporan PPh21</span>
                <select
                  value={form.pph21Reporting}
                  onChange={(event) =>
                    setForm({ ...form, pph21Reporting: event.target.value as Pph21ReportingChoice })
                  }
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                >
                  <option value="carry">Bawa dari profil berlaku</option>
                  <option value="reported">Dilaporkan</option>
                  <option value="excluded">Dikecualikan dari laporan</option>
                </select>
              </label>
              {form.pph21Reporting === "excluded" ? (
                <label className="text-sm sm:col-span-2">
                  <span className="mb-1 block text-muted-foreground">Alasan pengecualian laporan PPh21 (wajib)</span>
                  <input
                    value={form.pph21ExclusionReason}
                    maxLength={500}
                    onChange={(event) => setForm({ ...form, pph21ExclusionReason: event.target.value })}
                    className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                  />
                </label>
              ) : null}
              <label className="text-sm sm:col-span-2">
                <span className="mb-1 block text-muted-foreground">
                  Alasan berlaku mundur — hanya bila tanggal berlaku menyentuh periode yang sudah dihitung
                </span>
                <input
                  value={form.backdateReason}
                  onChange={(event) => setForm({ ...form, backdateReason: event.target.value })}
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                />
              </label>
            </div>
            <button
              type="button"
              onClick={() => void submit()}
              disabled={busy}
              className="mt-3 inline-flex h-9 items-center gap-2 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              Buka profil
            </button>
          </section>
        </>
      ) : null}
    </div>
  );
}

function Banner({ tone, text }: { tone: "error" | "notice"; text: string }) {
  if (tone === "error") {
    return (
      <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <p>{text}</p>
      </div>
    );
  }
  return <p className="rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground">{text}</p>;
}

export function AdminPayrollReferencePage() {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [resolved, setResolved] = useState(false);
  const [tab, setTab] = useState<Tab | null>(null);

  useEffect(() => {
    let active = true;
    void getCurrentSession()
      .then((value) => {
        if (!active) return;
        setSession(value);
        const allowed = permittedTabs(value);
        const fromUrl = readUrlState().tab;
        setTab(fromUrl && allowed.includes(fromUrl) ? fromUrl : (allowed[0] ?? null));
      })
      .finally(() => {
        if (active) setResolved(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const tabs = permittedTabs(session);

  return (
    <AdminShell
      active="payroll-reference"
      title="Data acuan payroll"
      description="Kebijakan berversi, kasbon, dan profil kompensasi yang dipakai setiap perhitungan periode."
    >
      <div className="space-y-6">
        <nav className="flex flex-wrap gap-2" aria-label="Bagian data acuan">
          {tabs.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTab(key);
                writeUrlState({ tab: key });
              }}
              className={
                "h-9 rounded-md border px-3 text-sm"
                + (tab === key ? " border-primary bg-primary/10 font-medium" : "")
              }
            >
              {TAB_LABELS[key]}
            </button>
          ))}
        </nav>

        {!resolved ? (
          <p className="text-sm text-muted-foreground">Memuat…</p>
        ) : tabs.length === 0 ? (
          <Banner
            tone="notice"
            text="Akun ini tidak memegang satu pun izin data acuan payroll. Kebijakan dibuka oleh Kepala Human Capital, kasbon oleh Keuangan."
          />
        ) : tab === "policies" ? (
          <PolicyPanel />
        ) : tab === "loans" ? (
          <LoanPanel />
        ) : tab === "profiles" ? (
          <ProfilePanel />
        ) : null}
      </div>
    </AdminShell>
  );
}
