import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Network,
  Search,
  ShieldCheck,
  UsersRound,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { DetailDialog, useDialogParam } from "@/components/DetailDialog";
import { AnnualLeaveLedger } from "@/components/leave/AnnualLeaveLedger";
import { AnnualQuotaRuleVersions } from "@/components/leave/AnnualQuotaRuleVersions";
import { AdminShell } from "@/layouts/AdminShell";
import { AdminApiError } from "@/lib/adminEmployees";
import {
  getLeaveApprovalPreview,
  getLeaveConfiguration,
  type LeaveApprovalPreviewResponse,
  type LeaveConfigurationResponse,
  type LeaveEntitlementGroup,
  updateLeaveEntitlementGroup,
  updateUnitLeaveApprover,
} from "@/lib/adminLeave";
import { formatQuotaDate } from "@/lib/employeeLeave";
import { jakartaToday } from "@/lib/performance";

function percent(done: number, total: number) {
  if (!total) return 0;
  return Math.round((done / total) * 100);
}

export function AdminLeaveConfigurationPage() {
  const [data, setData] = useState<LeaveConfigurationResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [savingKey, setSavingKey] = useState<string | null>(null);
  // "Cek chain" opens the employee's preview as a pop-up kept in the URL (`?pratinjau=<employeeId>`).
  const [previewEmployeeId, openPreview, closePreview] = useDialogParam("pratinjau");
  const [preview, setPreview] = useState<LeaveApprovalPreviewResponse | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  // LEAVE-012: a rule version added or removed reloads the configuration it is shown from.
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let mounted = true;
    void getLeaveConfiguration()
      .then((result) => {
        if (!mounted) return;
        setData(result);
        // A reload after a change clears an error an earlier reload left (review LEAVE-012 #17).
        setError(null);
      })
      .catch((cause: unknown) => {
        if (!mounted) return;
        setError(
          cause instanceof AdminApiError
            ? cause.message
            : "Konfigurasi cuti tidak dapat dimuat.",
        );
      });
    return () => {
      mounted = false;
    };
  }, [reloadKey]);

  const filteredEmployees = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    if (!keyword) return data?.employees ?? [];
    return (data?.employees ?? []).filter((employee) =>
      [employee.fullName, employee.employeeNumber, employee.unitName, employee.positionName]
        .filter(Boolean)
        .some((value) => value!.toLowerCase().includes(keyword)),
    );
  }, [data?.employees, search]);

  const updateApprover = async (unitId: string, employeeId: string | null) => {
    if (!data) return;
    const key = `unit:${unitId}`;
    setSavingKey(key);
    setError(null);
    try {
      await updateUnitLeaveApprover(unitId, employeeId);
      const approver = data.employees.find((employee) => employee.id === employeeId);
      setData({
        ...data,
        units: data.units.map((unit) =>
          unit.id === unitId
            ? {
                ...unit,
                approverEmployeeId: employeeId,
                approverName: approver?.fullName ?? null,
              }
            : unit,
        ),
        summary: {
          ...data.summary,
          unitApproverConfigured: data.units.filter((unit) =>
            unit.id === unitId ? employeeId !== null : unit.approverEmployeeId !== null,
          ).length,
        },
      });
    } catch (cause) {
      setError(
        cause instanceof AdminApiError
          ? cause.message
          : "Penyetuju unit tidak dapat disimpan.",
      );
    } finally {
      setSavingKey(null);
    }
  };

  const updateGroup = async (
    employeeId: string,
    group: LeaveEntitlementGroup | null,
  ) => {
    if (!data) return;
    const key = `employee:${employeeId}`;
    setSavingKey(key);
    setError(null);
    try {
      await updateLeaveEntitlementGroup(employeeId, group);
      const employees = data.employees.map((employee) =>
        employee.id === employeeId
          ? { ...employee, leaveEntitlementGroup: group }
          : employee,
      );
      setData({
        ...data,
        employees,
        summary: {
          ...data.summary,
          entitlementGroupConfigured: employees.filter(
            (employee) => employee.leaveEntitlementGroup !== null,
          ).length,
        },
      });
    } catch (cause) {
      setError(
        cause instanceof AdminApiError
          ? cause.message
          : "Kelompok hak cuti tidak dapat disimpan.",
      );
    } finally {
      setSavingKey(null);
    }
  };

  useEffect(() => {
    if (!previewEmployeeId) {
      setPreview(null);
      setPreviewError(null);
      return;
    }
    let active = true;
    setPreview(null);
    setPreviewError(null);
    setPreviewLoading(true);
    void getLeaveApprovalPreview(previewEmployeeId)
      .then((result) => {
        if (active) setPreview(result);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setPreviewError(
          cause instanceof AdminApiError
            ? cause.message
            : "Urutan penyetuju tidak dapat dimuat.",
        );
      })
      .finally(() => {
        if (active) setPreviewLoading(false);
      });
    return () => {
      active = false;
    };
  }, [previewEmployeeId]);

  // LEAVE-011 (review #460): a correction changes "Tersedia sekarang", so the figures are read
  // again — quietly, without closing the dialog or the ledger that posted it.
  const refreshPreview = () => {
    if (!previewEmployeeId) return;
    void getLeaveApprovalPreview(previewEmployeeId)
      .then((result) => setPreview(result))
      .catch(() => undefined);
  };

  const employeeName = (employeeId: string) =>
    data?.employees.find((employee) => employee.id === employeeId)?.fullName ?? employeeId;

  const activeUnits = data?.units.filter((unit) => unit.activeEmployeeCount > 0) ?? [];
  const summary = data?.summary;
  /** LEAVE-003 R2: the Cuti Tahunan quota rule as the API reports it. */
  const annualQuota = data?.annualQuota ?? null;
  const unitCoverage = percent(
    activeUnits.filter((unit) => unit.approverEmployeeId).length,
    activeUnits.length,
  );
  const managerCoverage = percent(
    summary?.directManagerConfigured ?? 0,
    summary?.activeEmployees ?? 0,
  );
  const groupCoverage = percent(
    summary?.entitlementGroupConfigured ?? 0,
    summary?.activeEmployees ?? 0,
  );

  return (
    <AdminShell
      active="leave"
      title="Konfigurasi Cuti"
      description="Siapkan penyetuju unit dan kelompok hak cuti, lalu periksa urutan penyetuju sebelum cuti dibuka untuk pegawai."
    >
      {error ? (
        <div className="mb-5 rounded-2xl border border-danger-line bg-danger-soft p-4 text-sm text-danger-ink">
          {error}
        </div>
      ) : null}

      <section className="grid gap-3 sm:grid-cols-3">
        <article className="rounded-2xl border border-border/70 bg-surface-raised p-5 shadow-[var(--shadow-soft)]">
          <Network className="h-5 w-5 text-brand-primary-deep" aria-hidden="true" />
          <p className="mt-4 text-2xl font-bold text-brand-heading">{unitCoverage}%</p>
          <p className="mt-1 text-sm font-semibold">Penyetuju unit siap</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {activeUnits.filter((unit) => unit.approverEmployeeId).length} dari {activeUnits.length} unit aktif.
          </p>
        </article>
        <article className="rounded-2xl border border-border/70 bg-surface-raised p-5 shadow-[var(--shadow-soft)]">
          <UsersRound className="h-5 w-5 text-brand-primary-deep" aria-hidden="true" />
          <p className="mt-4 text-2xl font-bold text-brand-heading">{managerCoverage}%</p>
          <p className="mt-1 text-sm font-semibold">Atasan langsung siap</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {summary?.directManagerConfigured ?? 0} dari {summary?.activeEmployees ?? 0} pegawai aktif.
          </p>
          {/*
            ORG-004 D-R6: unit yang sudah berjalan di atas bagan tidak membaca kolom atasan lama,
            jadi angka ini menghitungnya sebagai siap dan mengatakan dari mana asalnya. Tanpa
            kalimat ini, layar menyuruh HC mengisi kolom yang tidak akan dibaca siapa pun.

            Mode rollout disimpan per kunci workflow, dan angka ini dihitung untuk Cuti Tahunan —
            kunci yang layar ini urus. Kalimatnya menyebut itu, karena alur lain (cuti terencana,
            lembur, perjalanan dinas) dapat berjalan `LEGACY` pada orang yang sama dan masih
            membaca kolom atasannya.
          */}
          {summary?.structureRouted ? (
            <p className="mt-1 text-xs font-semibold text-brand-primary-deep">
              {summary.structureRouted} di antaranya mengikuti bagan Struktur Organisasi untuk Cuti Tahunan, jadi kolom atasannya tidak dibaca alur itu. Alur lain yang masih memakai pengaturan lama tetap membacanya.
            </p>
          ) : null}
        </article>
        <article className="rounded-2xl border border-border/70 bg-surface-raised p-5 shadow-[var(--shadow-soft)]">
          <ShieldCheck className="h-5 w-5 text-brand-primary-deep" aria-hidden="true" />
          <p className="mt-4 text-2xl font-bold text-brand-heading">{groupCoverage}%</p>
          <p className="mt-1 text-sm font-semibold">Kelompok hak cuti siap</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Pendidikan atau non-pendidikan diatur langsung di sini, tidak ditebak dari jabatan.
          </p>
        </article>
      </section>

      <section className="mt-5 rounded-2xl border border-border/70 bg-surface-raised p-5 shadow-[var(--shadow-soft)]">
        <div className="flex items-start gap-3">
          <CalendarDays className="mt-0.5 h-5 w-5 text-brand-primary-deep" aria-hidden="true" />
          <div>
            <h2 className="text-base font-bold text-brand-heading">Cuti Tahunan YSQ</h2>
            {/*
              LEAVE-003 R2: the rule is read from the API, never written into this page, so the
              screen cannot say one thing while submission enforces another.
            */}
            <p className="mt-1 text-sm text-muted-foreground">
              Hak tetap ditampilkan {annualQuota?.entitlementDays ?? 12} hari per tahun. Pemakaian dibatasi{" "}
              {annualQuota
                ? annualQuota.scheme === "SEMESTER"
                  ? `${annualQuota.periodLimitDays} hari per semester Jan-Jun dan Jul-Des`
                  : `${annualQuota.periodLimitDays} hari per periode Jan-Mar, Apr-Jun, Jul-Sep, dan Okt-Des`
                : "per periode kuota yang berlaku"}{" "}
              setelah genap 12 bulan kerja.
            </p>
            <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold">
              <span className="rounded-full bg-brand-primary-pale px-3 py-1.5 text-brand-primary-deep">
                {annualQuota?.entitlementDays ?? 12} hari / tahun
              </span>
              <span className="rounded-full bg-muted px-3 py-1.5">
                {annualQuota
                  ? annualQuota.scheme === "SEMESTER"
                    ? `${annualQuota.periodLimitDays} hari / semester`
                    : `${annualQuota.periodLimitDays} hari / periode`
                  : "Kuota per periode"}
              </span>
              <span className="rounded-full bg-muted px-3 py-1.5">H-7</span>
              <span className="rounded-full bg-muted px-3 py-1.5">HC diberi tahu</span>
              <span className="rounded-full bg-muted px-3 py-1.5">Sisa tidak otomatis dibawa ke tahun berikutnya</span>
            </div>
            {annualQuota?.rules && annualQuota.source === "TABLE" ? (
              <AnnualQuotaRuleVersions
                rules={annualQuota.rules}
                currentEffectiveFrom={annualQuota.currentEffectiveFrom ?? null}
                today={jakartaToday()}
                onChanged={() => setReloadKey((key) => key + 1)}
              />
            ) : annualQuota ? (
              <p className="mt-3 text-xs leading-5 text-muted-foreground">
                {annualQuota.semesterEffectiveFrom === null
                  ? "Aturan termin belum tersedia sebagai data kebijakan, jadi aturan tiga bulan yang dipakai. Hubungi tim pengelola HCIS agar aturannya bisa dikelola dari layar ini."
                  : annualQuota.scheme === "SEMESTER"
                    ? `Aturan semester berlaku untuk tanggal cuti sejak ${formatQuotaDate(annualQuota.semesterEffectiveFrom)}. Pengajuan yang tanggal cutinya lebih awal tetap memakai aturan tiga bulan.`
                    : `Aturan semester mulai berlaku untuk tanggal cuti sejak ${formatQuotaDate(annualQuota.semesterEffectiveFrom)}. Sampai saat itu aturan tiga bulan yang dipakai.`}
              </p>
            ) : null}
          </div>
        </div>
      </section>

      <section className="mt-5 overflow-hidden rounded-2xl border border-border/70 bg-surface-raised shadow-[var(--shadow-soft)]">
        <div className="border-b border-border/70 px-5 py-4">
          <h2 className="text-base font-bold text-brand-heading">Penyetuju Unit</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Kepala unit biasanya menjadi penyetuju. Bila jabatannya kosong, pilih Kabid, Direktur, atau pegawai yang memang diberi kewenangan. HCIS tidak mencari penggantinya sendiri.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[48rem] text-left text-sm">
            <thead className="bg-surface text-xs text-muted-foreground">
              <tr>
                <th className="px-5 py-3 font-semibold">Unit</th>
                <th className="px-5 py-3 text-right font-semibold">Pegawai aktif</th>
                <th className="px-5 py-3 font-semibold">Penyetuju unit saat ini</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {activeUnits.map((unit) => (
                <tr key={unit.id}>
                  <td className="px-5 py-3 font-semibold">{unit.name}</td>
                  <td className="px-5 py-3 text-right text-muted-foreground">{unit.activeEmployeeCount}</td>
                  <td className="px-5 py-3">
                    {unit.approverSuperseded ? (
                      // ORG-004 D-R11: tidak ada lagi alur yang membaca kolom ini untuk pegawai unit
                      // ini; server menolak perubahannya, jadi pilihan tidak ditawarkan.
                      <p className="text-xs leading-5 text-muted-foreground" data-testid="unit-approver-structure">
                        <span className="font-semibold text-foreground">Dari bagan organisasi.</span>{" "}
                        Ubah penyetuju lewat Struktur Organisasi.
                      </p>
                    ) : (
                    <select
                      value={unit.approverEmployeeId ?? ""}
                      disabled={savingKey === `unit:${unit.id}`}
                      onChange={(event) =>
                        void updateApprover(unit.id, event.target.value || null)
                      }
                      className="h-10 w-full rounded-xl border border-border bg-surface-raised px-3 text-sm outline-none focus:border-brand-primary"
                    >
                      <option value="">Belum diatur</option>
                      {(data?.employees ?? []).map((employee) => (
                        <option key={employee.id} value={employee.id}>
                          {employee.fullName} — {employee.unitName ?? "Tanpa unit"}
                        </option>
                      ))}
                    </select>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-5 overflow-hidden rounded-2xl border border-border/70 bg-surface-raised shadow-[var(--shadow-soft)]">
        <div className="flex flex-col gap-3 border-b border-border/70 px-5 py-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-base font-bold text-brand-heading">Klasifikasi Hak Cuti Pegawai Aktif</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Tenaga non-pendidikan memakai Cuti Tahunan individual; tenaga pendidikan mengikuti cuti akademik sebagai pemenuhan hak tahunannya.
            </p>
          </div>
          <label className="relative block w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Cari pegawai, unit, jabatan..."
              className="h-10 w-full rounded-xl border border-border bg-surface-raised pl-9 pr-3 text-sm outline-none focus:border-brand-primary"
            />
          </label>
        </div>
        <div className="max-h-[38rem] overflow-auto">
          <table className="w-full min-w-[64rem] text-left text-sm">
            <thead className="sticky top-0 bg-surface text-xs text-muted-foreground">
              <tr>
                <th className="px-5 py-3 font-semibold">Pegawai</th>
                <th className="px-5 py-3 font-semibold">Unit / Jabatan</th>
                <th className="px-5 py-3 font-semibold">Atasan langsung</th>
                <th className="px-5 py-3 font-semibold">Kelompok hak</th>
                <th className="px-5 py-3 text-right font-semibold">Lihat urutan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {filteredEmployees.map((employee) => (
                <tr key={employee.id}>
                  <td className="px-5 py-3">
                    <p className="font-semibold text-brand-heading">{employee.fullName}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{employee.employeeNumber}</p>
                  </td>
                  <td className="px-5 py-3">
                    <p>{employee.unitName ?? "—"}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{employee.positionName ?? "—"}</p>
                  </td>
                  <td className="px-5 py-3 text-muted-foreground">
                    {employee.directManagerName ?? (
                      <span className="inline-flex items-center gap-1 text-warning-ink">
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" /> Belum diatur
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-3">
                    <select
                      value={employee.leaveEntitlementGroup ?? ""}
                      disabled={savingKey === `employee:${employee.id}`}
                      onChange={(event) =>
                        void updateGroup(
                          employee.id,
                          (event.target.value || null) as LeaveEntitlementGroup | null,
                        )
                      }
                      className="h-9 rounded-xl border border-border bg-surface-raised px-3 text-sm outline-none focus:border-brand-primary"
                    >
                      <option value="">Belum diatur</option>
                      <option value="education">Tenaga pendidikan</option>
                      <option value="non_education">Tenaga non-pendidikan</option>
                    </select>
                  </td>
                  <td className="px-5 py-3 text-right">
                    <button
                      type="button"
                      disabled={previewLoading}
                      onClick={() => openPreview(employee.id)}
                      className="inline-flex h-9 items-center rounded-xl border border-border bg-surface-raised px-3 text-xs font-semibold hover:bg-muted/60 disabled:opacity-60"
                    >
                      Cek chain
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {previewEmployeeId ? (
        <DetailDialog
          title={preview ? `Urutan penyetuju — ${preview.employee.fullName}` : "Urutan penyetuju cuti"}
          description={preview ? (
            <span className="inline-flex items-center gap-1.5">
              {preview.warnings.length === 0 ? (
                <CheckCircle2 className="h-4 w-4 text-brand-primary-deep" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-4 w-4 text-warning-ink" aria-hidden="true" />
              )}
              {preview.warnings.length === 0 ? "Tanpa peringatan." : `${preview.warnings.length} peringatan.`}
            </span>
          ) : undefined}
          onClose={closePreview}
          wide
        >
          {previewError ? (
            <div className="rounded-2xl border border-danger-line bg-danger-soft p-4 text-sm text-danger-ink">{previewError}</div>
          ) : !preview || previewLoading ? (
            <p className="text-sm text-muted-foreground">Memuat urutan penyetuju…</p>
          ) : (
            <>
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="rounded-xl bg-surface p-4">
                  <p className="sq-eyebrow text-muted-foreground">Persetujuan Cuti Tahunan</p>
                  <div className="mt-3 space-y-2 text-sm">
                    {preview.approvalChain.length ? (
                      preview.approvalChain.map((step, index) => (
                        <div key={step.employeeId} className="flex items-center gap-2">
                          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-primary-pale text-xs font-bold text-brand-primary-deep">{index + 1}</span>
                          <span className="font-semibold">{employeeName(step.employeeId)}</span>
                          <span className="text-xs text-muted-foreground">{step.sources.join(" + ")}</span>
                        </div>
                      ))
                    ) : (
                      <p className="text-muted-foreground">Chain belum dapat dibentuk.</p>
                    )}
                  </div>
                </div>

                <div className="rounded-xl bg-surface p-4">
                  <p className="sq-eyebrow text-muted-foreground">Hak dan ketersediaan</p>
                  {preview.annualLeave ? (
                    <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
                      <div>
                        <p className="text-xs text-muted-foreground">Hak tahunan</p>
                        <p className="mt-1 font-bold text-brand-heading">{preview.annualLeave.annualEntitlementDays} hari / tahun</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Tersedia sekarang</p>
                        <p className="mt-1 font-bold text-brand-heading">{preview.annualLeave.availableNowDays} hari</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Berhak sejak</p>
                        <p className="mt-1 font-semibold">{preview.annualLeave.eligibleFrom}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Periode saat ini</p>
                        <p className="mt-1 font-semibold">{preview.annualLeave.currentPeriodKey}</p>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-3 text-sm text-muted-foreground">Tanggal mulai kerja belum tersedia.</p>
                  )}
                </div>
              </div>

              {/* LEAVE-011: the ledger behind the balance, and HC's correction when allowed. */}
              {preview.annualLeave && preview.employee.leaveEntitlementGroup === "non_education" ? (
                <div className="mt-4 rounded-xl bg-surface p-4">
                  <AnnualLeaveLedger employeeId={preview.employee.id} onAdjusted={refreshPreview} />
                </div>
              ) : null}

              {preview.warnings.length ? (
                <div className="mt-4 space-y-2">
                  {preview.warnings.map((warning) => (
                    <div key={warning.code} className="rounded-xl border border-warning-line bg-warning-soft px-4 py-3 text-sm text-warning-ink">
                      <span className="font-semibold">{warning.code}</span> — {warning.message}
                    </div>
                  ))}
                </div>
              ) : null}
            </>
          )}
        </DetailDialog>
      ) : null}
    </AdminShell>
  );
}
