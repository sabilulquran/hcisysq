import { ArrowLeft, Copy, Network, ShieldCheck, UserRoundCheck } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

import { DetailDialog, useDialogParam } from "@/components/DetailDialog";
import { EmployeeDocumentsPanel } from "@/components/employee-documents/EmployeeDocumentsPanel";
import { LegacyManagerSourceNote, legacyManagerEditable } from "@/components/organization/LegacyManagerSource";
import { EmployeeJobClassificationCard } from "@/components/job-classifications/EmployeeJobClassificationCard";
import { EducationSkillsPanel } from "@/components/employment/EducationSkillsPanel";
import { FamilyAddressPanel } from "@/components/employment/FamilyAddressPanel";
import { EmploymentActionDialog } from "@/components/employment/EmploymentActionDialog";
import { LinkDocumentForm } from "@/components/employment/LinkDocumentForm";
import {
  EmploymentActionButtons,
  EmploymentContractPanel,
  PlacementCareerPanel,
} from "@/components/employment/EmploymentPanels";
import type { EmploymentActionType } from "@/lib/employment-actions";
import { AdminShell } from "@/layouts/AdminShell";
import {
  AccountActivationApiError,
  issueAccountActivation,
} from "@/lib/accountActivation";
import { AdminApiError, outsideHcisBadgeLabel } from "@/lib/adminEmployees";
import {
  getEmployeeDetail,
  prepareEmployeeAccount,
  updateDirectManager,
  updateEmployeeContact,
  type EmployeeDetailResponse,
} from "@/lib/adminOrgAccess";
import { getCurrentSession } from "@/lib/auth";
import { hasPermission } from "@/lib/authorization";
import {
  ACTION_LABEL,
  getEmployeeEmployment,
  getEmployeeEmploymentTimeline,
  viewFromError,
  type EmploymentSummary,
  type EmploymentTimelineItem,
  type EmploymentView,
} from "@/lib/employment";
import { Toast } from "@/components/Toast";
import { useSorotHasil } from "@/components/sorotHasil";
import { useKabar } from "@/components/useKabar";

export type EmployeeDetailTab = "ringkasan" | "kepegawaian" | "penempatan" | "pendidikan" | "keluarga" | "dokumen";

/**
 * `label` adalah nama lengkap bagian (dipakai sebagai nama aksesibel dan tooltip);
 * `singkat` yang tampil di chip supaya enam bagian tetap terbaca di layar 375px.
 */
const TABS: Array<{ key: EmployeeDetailTab; label: string; singkat: string }> = [
  { key: "ringkasan", label: "Ringkasan", singkat: "Ringkasan" },
  { key: "kepegawaian", label: "Kepegawaian & Kontrak", singkat: "Kepegawaian" },
  { key: "penempatan", label: "Penempatan & Karier", singkat: "Penempatan" },
  { key: "pendidikan", label: "Pendidikan & Keahlian", singkat: "Pendidikan" },
  { key: "keluarga", label: "Keluarga & Alamat", singkat: "Keluarga" },
  { key: "dokumen", label: "Dokumen", singkat: "Dokumen" },
];

/**
 * Tab bar. The employment tabs need employment.read; Pendidikan & Keahlian is
 * employee master data, so it follows employees.read.all instead (EMP-007
 * §5.1). The API authorizes either way. Dokumen follows employee_documents.read
 * only (EMP-011 D-08, D-09): personal scans are not part of the ordinary profile read.
 */
export function EmployeeDetailTabs({ active, canReadEmployment, canReadProfile = false, canReadDocuments = false, onSelect }: {
  active: EmployeeDetailTab;
  canReadEmployment: boolean;
  canReadProfile?: boolean;
  canReadDocuments?: boolean;
  onSelect: (tab: EmployeeDetailTab) => void;
}) {
  const visible = TABS.filter((tab) => {
    if (tab.key === "pendidikan" || tab.key === "keluarga") return canReadProfile;
    if (tab.key === "dokumen") return canReadDocuments;
    if (tab.key === "ringkasan") return true;
    return canReadEmployment;
  });
  if (!canReadEmployment && !canReadProfile && !canReadDocuments) return null;
  return (
    // Membungkus, bukan menggulir mendatar: di 375px keenam bagian tetap terlihat
    // sekaligus, sehingga tidak ada bagian yang tersembunyi di luar layar.
    <div role="tablist" aria-label="Bagian detail pegawai" className="mb-5 flex flex-wrap gap-1 rounded-2xl border border-border/70 bg-surface p-1">
      {visible.map((tab) => (
        <button
          key={tab.key}
          type="button"
          role="tab"
          aria-selected={active === tab.key}
          aria-label={tab.label}
          title={tab.label}
          onClick={() => onSelect(tab.key)}
          className={`rounded-xl px-3 py-2 text-sm font-bold sm:px-4 ${active === tab.key ? "bg-surface-raised text-brand-primary-deep shadow-[var(--shadow-soft)]" : "text-muted-foreground"}`}
        >
          {tab.singkat}
        </button>
      ))}
    </div>
  );
}

function accountStatusLabel(status: string | null) {
  if (status === "active") return "Aktif";
  if (status === "invited") return "Menunggu aktivasi";
  if (status === "suspended") return "Ditangguhkan";
  if (status === "inactive") return "Nonaktif";
  return "Belum ada akun";
}

/**
 * EMP-005 S2B §13.9: the contact and reporting line of a record outside HCIS
 * management, shown as text. The edit forms are not rendered at all; the API
 * refuses the write anyway (EMPLOYEE_OUTSIDE_HCIS_READ_ONLY).
 */
export function OutsideHcisReadOnlyMaster({
  employee,
}: {
  employee: Pick<
    EmployeeDetailResponse["employee"],
    "email" | "phone" | "managerFullName" | "managerEmployeeNumber" | "managementScope" | "managementScopeReason"
  >;
}) {
  const badge = outsideHcisBadgeLabel(employee) ?? "Di luar pengelolaan HCIS";
  return (
    <div className="mt-5 rounded-2xl border border-border/70 bg-surface p-4">
      <span className="inline-flex rounded-full bg-muted px-2.5 py-1 text-xs font-bold text-muted-foreground">{badge}</span>
      <dl className="mt-3 grid gap-x-5 gap-y-3 sm:grid-cols-2">
        <div>
          <dt className="text-xs font-semibold text-muted-foreground">Email</dt>
          <dd className="mt-1 break-all text-sm font-semibold text-foreground">{employee.email ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold text-muted-foreground">Nomor HP</dt>
          <dd className="mt-1 text-sm font-semibold text-foreground">{employee.phone ?? "—"}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-xs font-semibold text-muted-foreground">Atasan langsung</dt>
          <dd className="mt-1 text-sm font-semibold text-foreground">
            {employee.managerFullName
              ? `${employee.managerFullName}${employee.managerEmployeeNumber ? ` · ${employee.managerEmployeeNumber}` : ""}`
              : "Belum ditetapkan"}
          </dd>
        </div>
      </dl>
      <p className="mt-3 text-xs leading-5 text-muted-foreground">Data ini hanya dapat dibaca; tidak ada yang dapat diubah dari halaman ini.</p>
    </div>
  );
}

/**
 * AUTH-002-INVITE / AUTH-003-WA — apa yang boleh ditawarkan kartu "Akun & akses" di layar ini.
 *
 * Tautan kata sandi HCIS adalah jalur lama. Di mode Akun SQ, API menolaknya untuk setiap akun
 * pegawai (`ACTIVATION_USES_INVITATION`), jadi tombolnya tidak pernah bisa berhasil: yang terlihat
 * hanyalah penolakan, dan dulu penolakan itu juga menelan pemuatan ulang sesudah akun dibuat.
 * Aktivasi yang sebenarnya ada di Akun & Akses, dan hanya layar itu yang tahu kapan tautan
 * WhatsApp boleh muncul (Akun SQ-nya sudah disiapkan).
 */
export function bolehBuatTautanKataSandiHcis(input: {
  activationMethod?: "link" | "invitation";
  accountStatus: "invited" | "active" | "suspended" | "inactive" | null;
  outsideHcis: boolean;
}): boolean {
  // Modenya harus diketahui dan harus `link`. Selama jawabannya belum tiba, bidangnya kosong, dan
  // halaman ini sudah dirender -- tidak ada layar tunggu. Menawarkan jalur lama pada saat itu
  // berarti menampilkan tombol dan janji "berlaku 24 jam" yang justru dibuang perbaikan ini.
  // Salah ke arah ini hanya menyembunyikan tombol development sekejap; salah ke arah sebaliknya
  // mengembalikan tombol yang di production tidak pernah bisa berhasil.
  if (input.activationMethod !== "link") return false;
  if (input.outsideHcis) return false;
  return input.accountStatus === "invited";
}

export function AdminEmployeeDetailPage({ employeeId }: { employeeId: string }) {
  const [data, setData] = useState<EmployeeDetailResponse | null>(null);
  const [managerId, setManagerId] = useState("");
  // ENG-LIST-001: pemilih berisi pegawai harus dapat dicari, bukan digulir saja.
  const [cariAtasan, setCariAtasan] = useState("");
  const [accountEmail, setAccountEmail] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [activationLink, setActivationLink] = useState<{
    url: string;
    expiresAt: string;
  } | null>(null);
  const [savingContact, setSavingContact] = useState(false);
  const [savingManager, setSavingManager] = useState(false);
  const [preparingAccount, setPreparingAccount] = useState(false);
  const [issuingActivation, setIssuingActivation] = useState(false);
  // UI-TOAST-001: kabar tindakan melayang, bukan spanduk di puncak halaman.
  const { toast, setNotice, setError, hapusKabar } = useKabar();
  // Tombol "Buat tautan aktivasi" berdiri jauh di bawah, kotak hasilnya di puncak halaman: tarik
  // pandangan ke sana, sama seperti di Akun & Akses. Tiap tautan baru menghasilkan tanda baru.
  const kotakTautan = useSorotHasil<HTMLElement>(activationLink ? activationLink.url : null);
  // EMP-011: the document worklist links straight to ?tab=dokumen. The open tab stays in the URL so a
  // link to a pop-up inside a tab (for example `?tab=pendidikan&pendidikan=<id>`) opens that tab too.
  const [tab, setTab] = useState<EmployeeDetailTab>(() => {
    const requested = new URLSearchParams(window.location.search).get("tab");
    return TABS.find((entry) => entry.key === requested)?.key ?? "ringkasan";
  });
  const selectTab = (next: EmployeeDetailTab) => {
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    window.history.replaceState(window.history.state, "", url);
  };
  const [canReadEmployment, setCanReadEmployment] = useState(false);
  const [canManageEmployment, setCanManageEmployment] = useState(false);
  const [canReadProfile, setCanReadProfile] = useState(false);
  const [canManageProfile, setCanManageProfile] = useState(false);
  const [canReadDocuments, setCanReadDocuments] = useState(false);
  const [canManageDocuments, setCanManageDocuments] = useState(false);
  // ORG-011: the classification card needs the catalog permission, held by HC admin/lead only.
  const [canReadClassifications, setCanReadClassifications] = useState(false);
  const [employmentAction, setEmploymentAction] = useState<EmploymentActionType | "PLACEMENT_END" | null>(null);
  const [endingPlacementId, setEndingPlacementId] = useState<string | null>(null);
  const [employmentView, setEmploymentView] = useState<EmploymentView<EmploymentSummary> | null>(null);
  const [timelineView, setTimelineView] = useState<EmploymentView<EmploymentTimelineItem[]>>({ kind: "loading" });
  // "Tautkan dokumen" opens as a pop-up kept in the URL (`?tautkan=<actionId>`).
  const [linkingActionId, openLinking, closeLinking] = useDialogParam("tautkan");
  const linkingAction = linkingActionId && timelineView.kind === "ready"
    ? timelineView.data.find((item) => item.id === linkingActionId) ?? null
    : null;

  useEffect(() => {
    let mounted = true;
    void getCurrentSession().then((session) => {
      if (!mounted) return;
      setCanReadEmployment(hasPermission(session, "employment.read"));
      setCanManageEmployment(hasPermission(session, "employment.manage"));
      setCanReadProfile(hasPermission(session, "employees.read.all"));
      setCanManageProfile(hasPermission(session, "employees.manage"));
      setCanReadDocuments(hasPermission(session, "employee_documents.read"));
      setCanManageDocuments(hasPermission(session, "employee_documents.manage"));
      setCanReadClassifications(hasPermission(session, "job_classifications.read"));
    });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (tab === "ringkasan" || tab === "pendidikan" || tab === "keluarga" || tab === "dokumen" || employmentView !== null) return;
    setEmploymentView({ kind: "loading" });
    void getEmployeeEmployment(employeeId)
      .then((data) => setEmploymentView({ kind: "ready", data }))
      .catch((cause: unknown) => setEmploymentView(viewFromError(cause)));
    void getEmployeeEmploymentTimeline(employeeId)
      .then((data) => setTimelineView({ kind: "ready", data: data.items }))
      .catch((cause: unknown) => setTimelineView(viewFromError(cause)));
  }, [tab, employmentView, employeeId]);

  const applyResult = (result: EmployeeDetailResponse) => {
    setData(result);
    setManagerId(result.employee.managerEmployeeId ?? "");
    setAccountEmail(result.employee.accountEmail ?? result.employee.email ?? "");
    setContactEmail(result.employee.email ?? "");
    setContactPhone(result.employee.phone ?? "");
  };

  const reload = async () => {
    applyResult(await getEmployeeDetail(employeeId));
  };

  useEffect(() => {
    let mounted = true;
    void getEmployeeDetail(employeeId)
      .then((result) => {
        if (!mounted) return;
        applyResult(result);
      })
      .catch((cause: unknown) => {
        if (!mounted) return;
        setError(
          cause instanceof AdminApiError ? cause.message : "Detail pegawai tidak dapat dimuat.",
        );
      });
    return () => {
      mounted = false;
    };
  }, [setError, employeeId]);

  const saveContact = async (event: FormEvent) => {
    event.preventDefault();
    setSavingContact(true);
    setError(null);
    setNotice(null);
    try {
      await updateEmployeeContact(employeeId, {
        email: contactEmail.trim() ? contactEmail.trim() : null,
        phone: contactPhone.trim() ? contactPhone.trim() : null,
      });
      setNotice("Kontak pegawai berhasil diperbarui. Email akun untuk masuk, bila sudah ada, tidak ikut berubah.");
      await reload();
    } catch (cause) {
      setError(cause instanceof AdminApiError ? cause.message : "Kontak pegawai gagal diperbarui.");
    } finally {
      setSavingContact(false);
    }
  };

  const saveManager = async (event: FormEvent) => {
    event.preventDefault();
    setSavingManager(true);
    setError(null);
    setNotice(null);
    try {
      await updateDirectManager(employeeId, managerId || null);
      setNotice("Atasan langsung berhasil diperbarui.");
      await reload();
    } catch (cause) {
      setError(cause instanceof AdminApiError ? cause.message : "Atasan langsung gagal diperbarui.");
    } finally {
      setSavingManager(false);
    }
  };

  const issueActivation = async (accountId: string) => {
    setIssuingActivation(true);
    setError(null);
    setNotice(null);
    try {
      const result = await issueAccountActivation(accountId);
      setActivationLink({
        url: new URL(result.activationPath, window.location.origin).toString(),
        expiresAt: result.expiresAt,
      });
      setNotice("Tautan aktivasi siap dibagikan. Tautan sebelumnya untuk akun ini otomatis tidak berlaku.");
    } catch (cause) {
      setError(
        cause instanceof AccountActivationApiError
          ? cause.message
          : "Tautan aktivasi gagal dibuat.",
      );
    } finally {
      setIssuingActivation(false);
    }
  };

  const prepareAccount = async () => {
    setPreparingAccount(true);
    setError(null);
    setNotice(null);
    try {
      const account = await prepareEmployeeAccount({
        employeeId,
        ...(accountEmail.trim() ? { email: accountEmail.trim() } : {}),
      });
      if (pakaiAkunSq) {
        // Di mode Akun SQ tidak ada tautan kata sandi HCIS untuk dibuat: memintanya di sini hanya
        // menghasilkan penolakan, dan dulu penolakan itu memakan `reload()` di bawahnya, sehingga
        // akun yang sudah jadi tidak pernah muncul di layar.
        setNotice("Akun pegawai disiapkan. Lanjutkan dengan Kirim aktivasi di Akun & akses.");
      } else {
        const activation = await issueAccountActivation(account.id);
        setActivationLink({
          url: new URL(activation.activationPath, window.location.origin).toString(),
          expiresAt: activation.expiresAt,
        });
        setNotice("Akun pegawai disiapkan dan tautan aktivasi siap dibagikan.");
      }
      await reload();
    } catch (cause) {
      if (cause instanceof AccountActivationApiError || cause instanceof AdminApiError) {
        setError(cause.message);
      } else {
        setError("Akun pegawai gagal disiapkan.");
      }
    } finally {
      setPreparingAccount(false);
    }
  };

  const copyActivation = async () => {
    if (!activationLink) return;
    try {
      await navigator.clipboard.writeText(activationLink.url);
      setNotice("Tautan aktivasi disalin.");
    } catch {
      setNotice("Pilih dan salin tautan aktivasi secara manual.");
    }
  };

  const employee = data?.employee;
  const kataCari = cariAtasan.trim().toLowerCase();
  const semuaKandidat = data?.managerCandidates ?? [];
  const cocokPencarian = semuaKandidat.filter((candidate) =>
    !kataCari
    || candidate.fullName.toLowerCase().includes(kataCari)
    || candidate.employeeNumber.toLowerCase().includes(kataCari)
    || (candidate.unitName ?? "").toLowerCase().includes(kataCari));
  /**
   * Pilihan yang sedang aktif harus selalu ada di dalam daftar, meskipun kata
   * pencarian tidak mencocokkannya. Tanpa ini `<select>` jatuh ke "Belum
   * ditetapkan" sementara `managerId` masih memegang kandidat lama, sehingga
   * Simpan mengirim nilai yang berbeda dari yang terlihat.
   */
  const kandidatTerpilih = managerId
    ? semuaKandidat.find((candidate) => candidate.id === managerId) ?? null
    : null;
  const kandidatAtasan = kandidatTerpilih && !cocokPencarian.some((c) => c.id === managerId)
    ? [kandidatTerpilih, ...cocokPencarian]
    : cocokPencarian;
  // Nilai tersimpan yang tidak ada di daftar kandidat sama sekali tetap harus terlihat.
  const atasanTakDikenal = Boolean(managerId) && !kandidatTerpilih;
  // S2B §8.7: a marked record is read-only, so no tab offers a write control.
  const outsideHcis = employee?.managementScope === "OUTSIDE_HCIS";
  /**
   * AUTH-002-INVITE / AUTH-003-WA: di mode Akun SQ, tautan kata sandi HCIS selalu ditolak oleh
   * API, jadi menawarkannya di sini berarti menawarkan tombol yang tidak pernah bisa berhasil.
   * Aktivasinya ada di Akun & Akses: Kirim aktivasi, lalu tautan WhatsApp bila surelnya tidak sampai.
   */
  const pakaiAkunSq = data?.activationMethod !== "link";

  return (
    <AdminShell
      active="employees"
      title={employee?.fullName ?? "Detail Pegawai"}
      description={employee ? `${employee.employeeNumber} · ${employee.unitName ?? "Tanpa unit"} · ${employee.positionName ?? "Tanpa jabatan"}` : "Memuat data pegawai..."}
    >
      <a href="/admin/employees" className="mb-4 inline-flex items-center gap-2 text-sm font-semibold text-brand-primary-deep">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Kembali ke daftar pegawai
      </a>

      <Toast toast={toast} onTutup={hapusKabar} />

      {activationLink ? (
        <section ref={kotakTautan} tabIndex={-1} className="mb-5 rounded-2xl border border-brand-primary/30 bg-brand-primary-pale p-4">
          <p className="text-sm font-bold text-brand-heading">Tautan aktivasi</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Berlaku sampai {new Date(activationLink.expiresAt).toLocaleString("id-ID")}. Tautan hanya ditampilkan pada sesi halaman ini.
          </p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <input
              readOnly
              value={activationLink.url}
              onFocus={(event) => event.currentTarget.select()}
              className="h-10 min-w-0 flex-1 rounded-xl border border-border bg-surface-raised px-3 text-xs"
              aria-label="Tautan aktivasi"
            />
            <button
              type="button"
              onClick={() => void copyActivation()}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-brand-primary px-4 text-sm font-bold text-brand-foreground"
            >
              <Copy className="h-4 w-4" aria-hidden="true" />
              Salin tautan
            </button>
          </div>
        </section>
      ) : null}

      {/* EMP-005 S2B §8.7: say it plainly. Without this the edit forms below
          invite a write the API answers with a bare 409. */}
      {employee?.managementScope === "OUTSIDE_HCIS" ? (
        <section role="status" className="mb-5 rounded-2xl border border-warning-line bg-warning-soft p-4 text-sm text-warning-ink">
          <p className="font-bold">Di luar pengelolaan HCIS</p>
          <p className="mt-1">
            Data ini hanya dapat dibaca
            {employee.managementScopeReason === "BUMY" ? " (BUMY)" : ""}
            {employee.managementScopeReason === "PENGURUS_YAYASAN" ? " (Pengurus Yayasan)" : ""}
            . Riwayatnya tetap tersimpan dan tetap terbaca; perubahan apa pun ditolak.
          </p>
          {employee.managementScopeNote ? (
            <p className="mt-1">Catatan HC: {employee.managementScopeNote}</p>
          ) : null}
        </section>
      ) : null}

      <EmployeeDetailTabs
        active={tab}
        canReadEmployment={canReadEmployment}
        canReadProfile={canReadProfile}
        canReadDocuments={canReadDocuments}
        onSelect={selectTab}
      />

      {tab === "dokumen" ? (
        <EmployeeDocumentsPanel employeeId={employeeId} canManage={canManageDocuments} />
      ) : null}

      {tab === "pendidikan" ? (
        <EducationSkillsPanel employeeId={employeeId} canManage={canManageProfile && !outsideHcis} />
      ) : null}

      {tab === "keluarga" ? (
        <FamilyAddressPanel employeeId={employeeId} canManage={canManageProfile && !outsideHcis} />
      ) : null}

      {tab === "kepegawaian" ? (
        <EmploymentContractPanel
          view={employmentView ?? { kind: "loading" }}
          actions={
            employmentView?.kind === "ready" ? (
              <EmploymentActionButtons
                mode={employmentView.data.mode}
                state={employmentView.data.state}
                canManage={canManageEmployment && !outsideHcis}
                onStart={setEmploymentAction}
              />
            ) : null
          }
        />
      ) : null}
      {employmentAction ? (
        <EmploymentActionDialog
          employeeId={employeeId}
          employeeName={employee?.fullName ?? "Pegawai"}
          actionType={employmentAction}
          {...(endingPlacementId ? { placementId: endingPlacementId } : {})}
          onClose={() => {
            setEmploymentAction(null);
            setEndingPlacementId(null);
          }}
          onRecorded={(message) => {
            setEmploymentAction(null);
            setEndingPlacementId(null);
            setNotice(message);
            // Reload the derived state: the action moved it.
            setEmploymentView(null);
            setTimelineView({ kind: "loading" });
          }}
        />
      ) : null}
      {tab === "penempatan" ? (
        <PlacementCareerPanel
          view={employmentView ?? { kind: "loading" }}
          timeline={timelineView}
          onLinkDocument={
            canManageEmployment && !outsideHcis && employmentView?.kind === "ready" && employmentView.data.mode === "AUTHORITATIVE"
              ? (item) => openLinking(item.id)
              : undefined
          }
          onEndAdditional={
            canManageEmployment && !outsideHcis && employmentView?.kind === "ready" && employmentView.data.mode === "AUTHORITATIVE"
              ? (placementId) => {
                  setEndingPlacementId(placementId);
                  setEmploymentAction("PLACEMENT_END");
                }
              : undefined
          }
          actions={
            employmentView?.kind === "ready" ? (
              <EmploymentActionButtons
                mode={employmentView.data.mode}
                state={employmentView.data.state}
                canManage={canManageEmployment && !outsideHcis}
                group="career"
                hasPrimaryPlacement={employmentView.data.current.primaryPlacement !== null}
                onStart={setEmploymentAction}
              />
            ) : null
          }
        />
      ) : null}
      {tab === "penempatan" && canReadClassifications ? (
        <div className="mt-4"><EmployeeJobClassificationCard employeeId={employeeId} /></div>
      ) : null}
      {/* "Tautkan dokumen" opens over the timeline; the row and its button stay where they are. */}
      {tab === "penempatan" && linkingAction && canManageEmployment && !outsideHcis
        && employmentView?.kind === "ready" && employmentView.data.mode === "AUTHORITATIVE" ? (
        <DetailDialog
          title="Tautkan dokumen dasar"
          description={ACTION_LABEL[linkingAction.actionType] ?? linkingAction.actionType}
          onClose={closeLinking}
        >
          <LinkDocumentForm
            employeeId={employeeId}
            actionId={linkingAction.id}
            actionLabel={ACTION_LABEL[linkingAction.actionType] ?? linkingAction.actionType}
            onClose={closeLinking}
            onLinked={(message) => {
              closeLinking();
              setNotice(message);
              setTimelineView({ kind: "loading" });
              setEmploymentView(null);
            }}
          />
        </DetailDialog>
      ) : null}

      {tab === "ringkasan" ? (<>
      <section className="grid gap-5 xl:grid-cols-[1.2fr_0.8fr]">
        <article className="rounded-2xl border border-border/70 bg-surface-raised p-5 shadow-[var(--shadow-soft)]">
          <div className="flex items-center gap-3">
            <UserRoundCheck className="h-5 w-5 text-brand-primary-deep" aria-hidden="true" />
            <h2 className="text-base font-bold text-brand-heading">Data pokok pegawai</h2>
          </div>
          <dl className="mt-5 grid gap-x-5 gap-y-4 sm:grid-cols-2">
            {[
              ["Status", employee?.status ?? "—"],
              ["Status kepegawaian", employee?.employmentStatus ?? "—"],
              ["Unit", employee?.unitName ?? "—"],
              ["Jabatan", employee?.positionName ?? "—"],
              ["Pendidikan", employee?.education ?? "—"],
              ["TMT", employee?.startedOn ?? "—"],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs font-semibold text-muted-foreground">{label}</dt>
                <dd className="mt-1 text-sm font-semibold text-foreground">{value}</dd>
              </div>
            ))}
          </dl>

          {outsideHcis && employee ? (
            <OutsideHcisReadOnlyMaster employee={employee} />
          ) : (
          <>
          <dl className="mt-4 grid gap-x-5 gap-y-4 border-t border-border/70 pt-4 sm:grid-cols-2">
            <div>
              <dt className="text-xs font-semibold text-muted-foreground">Email terverifikasi</dt>
              <dd className="mt-1 break-all text-sm font-semibold text-foreground">{employee?.email ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-muted-foreground">Nomor HP terverifikasi</dt>
              <dd className="mt-1 text-sm font-semibold text-foreground">{employee?.phone ?? "—"}</dd>
            </div>
          </dl>
          {/* Fakta dibaca lebih sering daripada diubah: form ubah dilipat supaya di
              layar kecil kartu ini tidak menjadi tumpukan panjang. */}
          <details className="group mt-4 rounded-2xl border border-border/70 bg-surface">
            <summary className="cursor-pointer list-none rounded-2xl px-4 py-3 text-sm font-bold text-brand-primary-deep">
              Ubah kontak terverifikasi
            </summary>
          <form onSubmit={saveContact} className="border-t border-border/70 p-4">
            <p className="text-xs leading-5 text-muted-foreground">
              Gunakan setelah Admin memastikan email/nomor HP kepada pegawai. Perubahan ini tidak mengubah email akun untuk masuk.
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold text-muted-foreground">
                Email
                <input
                  type="email"
                  value={contactEmail}
                  onChange={(event) => setContactEmail(event.target.value)}
                  placeholder="pegawai@contoh.id"
                  className="mt-1 h-10 w-full rounded-xl border border-border bg-surface-raised px-3 text-sm text-foreground outline-none focus:border-brand-primary"
                />
              </label>
              <label className="text-xs font-semibold text-muted-foreground">
                Nomor HP
                <input
                  value={contactPhone}
                  onChange={(event) => setContactPhone(event.target.value)}
                  placeholder="08xxxxxxxxxx"
                  className="mt-1 h-10 w-full rounded-xl border border-border bg-surface-raised px-3 text-sm text-foreground outline-none focus:border-brand-primary"
                />
              </label>
            </div>
            <button
              type="submit"
              disabled={savingContact || !employee}
              className="mt-3 h-10 rounded-xl bg-brand-primary px-4 text-sm font-bold text-brand-foreground disabled:opacity-50"
            >
              {savingContact ? "Menyimpan..." : "Simpan kontak"}
            </button>
          </form>
          </details>
          </>
          )}
        </article>

        {outsideHcis ? null : (

        <article className="rounded-2xl border border-border/70 bg-surface-raised p-5 shadow-[var(--shadow-soft)]">
          <div className="flex items-center gap-3">
            <Network className="h-5 w-5 text-brand-primary-deep" aria-hidden="true" />
            <h2 className="text-base font-bold text-brand-heading">Atasan langsung</h2>
          </div>
          {/* Yang berlaku sekarang dibaca lebih dulu; sebelumnya hanya terbaca
              dengan membuka daftar pilihan. */}
          <p className="mt-3 text-sm font-semibold text-foreground">
            {employee?.managerFullName
              ? `${employee.managerFullName}${employee.managerEmployeeNumber ? ` · ${employee.managerEmployeeNumber}` : ""}`
              : "Belum ditetapkan"}
          </p>
          <LegacyManagerSourceNote source={data?.managerSource} />
          {legacyManagerEditable(data?.managerSource) ? (
          <>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            Atasan langsung dipakai untuk menentukan jalur persetujuan pegawai ini.
            Pilihan yang membuat rantai atasan berputar akan ditolak saat disimpan.
          </p>
          <details className="group mt-4 rounded-2xl border border-border/70 bg-surface">
            <summary className="cursor-pointer list-none rounded-2xl px-4 py-3 text-sm font-bold text-brand-primary-deep">
              Ubah atasan langsung
            </summary>
          <form onSubmit={saveManager} className="space-y-3 border-t border-border/70 p-4">
            <label className="block text-xs font-semibold text-muted-foreground">
              Cari pegawai
              <input
                value={cariAtasan}
                onChange={(event) => setCariAtasan(event.target.value)}
                placeholder="Nama atau NIP"
                className="mt-1 h-10 w-full rounded-xl border border-border bg-surface-raised px-3 text-sm outline-none focus:border-brand-primary"
              />
            </label>
            <select
              value={managerId}
              onChange={(event) => setManagerId(event.target.value)}
              aria-label="Atasan langsung"
              size={kandidatAtasan.length > 8 ? 8 : undefined}
              className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-brand-primary"
            >
              <option value="">Belum ditetapkan</option>
              {atasanTakDikenal ? (
                <option value={managerId}>
                  {employee?.managerFullName ?? "Atasan yang tersimpan"}
                  {employee?.managerEmployeeNumber ? ` · ${employee.managerEmployeeNumber}` : ""}
                </option>
              ) : null}
              {kandidatAtasan.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.fullName} · {candidate.employeeNumber} · {candidate.unitName ?? "Tanpa unit"}
                  {candidate.id === managerId ? " — terpilih" : ""}
                </option>
              ))}
            </select>
            {cariAtasan.trim() && cocokPencarian.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                Tidak ada pegawai yang cocok dengan pencarian itu.
                {managerId ? " Pilihan yang sedang aktif tetap ditampilkan di daftar." : ""}
              </p>
            ) : null}
            <button
              type="submit"
              disabled={savingManager || !employee}
              className="h-10 rounded-xl bg-brand-primary px-4 text-sm font-bold text-brand-foreground disabled:opacity-50"
            >
              {savingManager ? "Menyimpan..." : "Simpan atasan langsung"}
            </button>
          </form>
          </details>
          </>
          ) : null}
        </article>
        )}
      </section>

      <section className="mt-5 grid gap-5 xl:grid-cols-[0.8fr_1.2fr]">
        <article className="rounded-2xl border border-border/70 bg-surface-raised p-5 shadow-[var(--shadow-soft)]">
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-5 w-5 text-brand-primary-deep" aria-hidden="true" />
            <h2 className="text-base font-bold text-brand-heading">Akun & akses</h2>
          </div>
          <p className="mt-3 text-sm font-semibold">{accountStatusLabel(employee?.accountStatus ?? null)}</p>
          {employee?.accountId ? (
            <>
              <p className="mt-1 break-all text-sm text-muted-foreground">{employee.accountEmail}</p>
              {bolehBuatTautanKataSandiHcis({
                ...(data?.activationMethod ? { activationMethod: data.activationMethod } : {}),
                accountStatus: employee.accountStatus,
                outsideHcis,
              }) ? (
                <button
                  type="button"
                  onClick={() => void issueActivation(employee.accountId!)}
                  disabled={issuingActivation}
                  className="mt-4 h-10 rounded-xl bg-brand-primary px-4 text-sm font-bold text-brand-foreground disabled:opacity-50"
                >
                  {issuingActivation ? "Membuat tautan..." : "Buat tautan aktivasi"}
                </button>
              ) : null}
              {employee.accountStatus === "invited" && !outsideHcis && pakaiAkunSq ? (
                <p className="mt-4 text-xs leading-5 text-muted-foreground">
                  Aktivasinya dijalankan dari <a href="/admin/access" className="font-semibold text-brand-primary-deep">Akun &amp; akses</a>:
                  tekan <strong>Kirim aktivasi</strong> lebih dulu supaya Akun SQ pegawai ini dibuat. Bila emailnya tidak
                  sampai, tombol <strong>Buat tautan aktivasi (untuk WhatsApp)</strong> muncul di sana.
                </p>
              ) : null}
              <a href="/admin/access" className="mt-4 block text-sm font-semibold text-brand-primary-deep">
                Kelola peran →
              </a>
            </>
          ) : outsideHcis ? (
            <p className="mt-2 text-xs leading-5 text-muted-foreground">Akun tidak disiapkan untuk data di luar pengelolaan HCIS.</p>
          ) : (
            <div className="mt-4 space-y-3">
              <input
                value={accountEmail}
                onChange={(event) => setAccountEmail(event.target.value)}
                placeholder="email@contoh.id"
                type="email"
                className="h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm outline-none focus:border-brand-primary"
              />
              <button
                type="button"
                onClick={() => void prepareAccount()}
                disabled={preparingAccount || employee?.status !== "active"}
                className="h-10 rounded-xl bg-brand-primary px-4 text-sm font-bold text-brand-foreground disabled:opacity-50"
              >
                {preparingAccount ? "Menyiapkan..." : pakaiAkunSq ? "Siapkan akun" : "Siapkan akun & tautan aktivasi"}
              </button>
              {pakaiAkunSq ? (
                <p className="text-xs leading-5 text-muted-foreground">
                  Akun dibuat dengan status <strong>menunggu aktivasi</strong>. Langkah berikutnya ada di{" "}
                  <a href="/admin/access" className="font-semibold text-brand-primary-deep">Akun &amp; akses</a>:
                  tekan <strong>Kirim aktivasi</strong> supaya Akun SQ pegawai ini dibuat, lalu pegawai membuat kata sandinya sendiri.
                </p>
              ) : (
                <p className="text-xs leading-5 text-muted-foreground">
                  Akun dibuat dengan status <strong>menunggu aktivasi</strong>. Tautan aktivasi berlaku 24 jam dan kata sandi dibuat langsung oleh pegawai.
                </p>
              )}
            </div>
          )}
        </article>

        <article className="rounded-2xl border border-border/70 bg-surface-raised p-5 shadow-[var(--shadow-soft)]">
          <h2 className="text-base font-bold text-brand-heading">Peran tambahan</h2>
          <p className="mt-1 text-xs text-muted-foreground">Layanan pegawai dimiliki semua pegawai, jadi tidak ditampilkan di sini. Yang tercatat hanya peran tambahan.</p>
          <div className="mt-4 space-y-3">
            {data?.assignments.length ? data.assignments.map((assignment) => (
              <div key={assignment.id} className="rounded-xl border border-border/70 bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-bold">{assignment.roleName}</p>
                  <span className="rounded-full bg-brand-primary-pale px-2.5 py-1 text-xs font-bold text-brand-primary-deep">
                    {assignment.scopeType === "unit" ? assignment.organizationalUnitName : assignment.scopeType === "organization" ? "Seluruh organisasi" : "Diri sendiri"}
                  </span>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {assignment.startsOn ?? "mulai sekarang"} → {assignment.endsOn ?? "tanpa batas akhir"}
                  {assignment.reason ? ` · ${assignment.reason}` : ""}
                </p>
              </div>
            )) : (
              <p className="rounded-xl bg-surface p-4 text-sm text-muted-foreground">Belum ada peran tambahan.</p>
            )}
          </div>
        </article>
      </section>
      </>) : null}
    </AdminShell>
  );
}
