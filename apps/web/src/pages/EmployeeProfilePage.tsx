// EMP-013 (docs/domain/employee-profile.md): "Profil Saya", the employee's own full employment
// profile in HCIS. Top: main, sensitive and contact information (P-02, P-03, P-04). Then the
// employment summary (D-17), education and skills, personal documents per type (EMP-011 D-18),
// published PK/SK (EMP-010 §4.5.5) and the data-change proposals.
//
// EMP-003 P2-4 is unchanged (P-06): the employee proposes an address or contact change and one HC
// officer decides; nothing here edits the employee master. Every rule and every visibility
// decision is the API's; the employee is always taken from the session.

import { useEffect, useState, type FormEvent, type ReactNode } from "react";

import { DetailDialog, useDialogParam } from "@/components/DetailDialog";
import { DialogMessages } from "@/components/DetailDialogParts";
import { MyDocumentTypesOverview } from "@/components/employee-documents/MyDocumentsSection";
import { MyDataChanges } from "@/components/employment/DataChangePanels";
import { MyDecisionDocumentsSection } from "@/components/employment/MyDecisionDocumentsSection";
import { AppShell } from "@/layouts/AppShell";
import {
  ACTION_LABEL,
  CATEGORY_LABEL,
  EmploymentApiError,
  STATE_LABEL,
  formatDate,
  viewFromError,
  type EmploymentView,
} from "@/lib/employment";
import {
  TARGET_LABEL,
  cancelMyDataChange,
  getMyDataChanges,
  submitDataChange,
  type DataChangeRequest,
  type DataChangeTarget,
} from "@/lib/employeeDataChanges";
import { employeeShellUser } from "@/lib/employeeIdentity";
import { getEmployeeLeaveSummary, type EmployeeLeaveSummary } from "@/lib/employeeLeave";
import {
  COMPLETION_STATUS_LABEL,
  EDUCATION_LEVEL_LABEL,
  SKILL_CATEGORY_LABEL,
  VERIFICATION_STATUS_LABEL,
} from "@/lib/employeeProfile";
import { RELATION_LABEL, addressText, getMyEmployment, getMyProfile, type MyEmployment, type MyProfile } from "@/lib/myProfile";

const field = "w-full rounded-xl border border-border/70 bg-surface px-3 py-2 text-sm";
const primaryButton = "rounded-xl bg-brand-primary-deep px-4 py-2 text-sm font-bold text-white disabled:opacity-60";
const quietButton = "rounded-xl border border-border/70 px-3 py-1.5 text-xs font-bold text-muted-foreground";

/** Each form opens as a pop-up named in the URL: ?usulan=alamat or ?usulan=kontak. */
const TARGET_PARAM: Record<string, DataChangeTarget> = { alamat: "ALAMAT", kontak: "KONTAK" };
const paramFor = (target: DataChangeTarget) => target.toLowerCase();

interface AddressDraft {
  kind: "DOMISILI" | "KTP";
  addressLine: string;
  village: string;
  district: string;
  city: string;
  province: string;
  postalCode: string;
  validFrom: string;
}

const EMPTY_ADDRESS: AddressDraft = {
  kind: "DOMISILI",
  addressLine: "",
  village: "",
  district: "",
  city: "",
  province: "",
  postalCode: "",
  validFrom: "",
};

function blankToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

export function viewFromDataChangeError(cause: unknown): EmploymentView<never> {
  if (cause instanceof EmploymentApiError) {
    if (cause.status === 403) return { kind: "forbidden" };
    return { kind: "error", message: cause.message };
  }
  return { kind: "error", message: "Usulan perubahan data tidak dapat dimuat. Periksa koneksi lalu coba lagi." };
}

const card = "space-y-3 rounded-2xl border border-border/70 bg-surface-raised p-4";

function Card({ id, title, note, action, children }: { id: string; title: string; note?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className={card}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id={id} className="text-base font-bold text-brand-heading">{title}</h2>
          {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** ENG-LIST-001-C: a capped list says so (EMP-013 §4). */
export function TruncatedNotice({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <p className="mt-1 text-xs text-muted-foreground" role="note">
      Menampilkan 50 baris pertama. Hubungi HC untuk daftar lengkap.
    </p>
  );
}

/** Label/value pairs; empty values read "—" so a missing fact is visible, never hidden. */
function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs font-semibold text-muted-foreground">{label}</dt>
          <dd className="break-words text-foreground">{value === null || value === undefined || value === "" ? "—" : value}</dd>
        </div>
      ))}
    </dl>
  );
}

type ProfileView = { kind: "loading" } | { kind: "forbidden" } | { kind: "error"; message: string } | { kind: "ready"; data: MyProfile };

export function EmployeeProfilePage() {
  const [employee, setEmployee] = useState<EmployeeLeaveSummary["employee"] | null>(null);
  const [profile, setProfile] = useState<ProfileView>({ kind: "loading" });
  const [employment, setEmployment] = useState<EmploymentView<MyEmployment>>({ kind: "loading" });
  const [view, setView] = useState<EmploymentView<DataChangeRequest[]>>({ kind: "loading" });
  const [reloadToken, setReloadToken] = useState(0);
  const [proposal, showProposal, closeProposal] = useDialogParam("usulan");
  const target: DataChangeTarget | null = proposal ? TARGET_PARAM[proposal] ?? null : null;
  const [address, setAddress] = useState<AddressDraft>({ ...EMPTY_ADDRESS });
  const [contact, setContact] = useState({ email: "", phone: "", clearEmail: false, clearPhone: false });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    void getEmployeeLeaveSummary()
      .then((summary) => { if (mounted) setEmployee(summary.employee); })
      .catch(() => undefined);
    void getMyEmployment()
      .then((data) => { if (mounted) setEmployment({ kind: "ready", data }); })
      .catch((cause: unknown) => { if (mounted) setEmployment(viewFromError(cause)); });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    let mounted = true;
    void getMyProfile()
      .then((data) => { if (mounted) setProfile({ kind: "ready", data }); })
      .catch((cause: unknown) => {
        if (!mounted) return;
        if (cause instanceof EmploymentApiError && cause.status === 403) setProfile({ kind: "forbidden" });
        else setProfile({ kind: "error", message: cause instanceof Error ? cause.message : "Profil tidak dapat dimuat." });
      });
    return () => { mounted = false; };
  }, [reloadToken]);

  useEffect(() => {
    let mounted = true;
    setView({ kind: "loading" });
    void getMyDataChanges()
      .then((data) => { if (mounted) setView({ kind: "ready", data: data.rows }); })
      .catch((cause: unknown) => { if (mounted) setView(viewFromDataChangeError(cause)); });
    return () => { mounted = false; };
  }, [reloadToken]);

  async function run(work: () => Promise<void>, fallback: string) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (cause) {
      setError(cause instanceof EmploymentApiError ? cause.message : fallback);
    } finally {
      setBusy(false);
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!target) return;
    const payload: Record<string, unknown> = target === "ALAMAT"
      ? {
        kind: address.kind,
        addressLine: address.addressLine.trim(),
        village: blankToNull(address.village),
        district: blankToNull(address.district),
        city: address.city.trim(),
        province: blankToNull(address.province),
        postalCode: blankToNull(address.postalCode),
        validFrom: address.validFrom,
      }
      // Only the fields the employee actually filled, or explicitly asked to
      // clear. A blank box is "leave this alone": sending it as null made
      // accepting the proposal delete a contact detail nobody had touched.
      : {
        ...(contact.clearEmail ? { email: null } : contact.email.trim() ? { email: contact.email.trim() } : {}),
        ...(contact.clearPhone ? { phone: null } : contact.phone.trim() ? { phone: contact.phone.trim() } : {}),
      };
    void run(async () => {
      await submitDataChange(target, payload);
      setNotice("Usulan terkirim dan menunggu keputusan Human Capital.");
      closeProposal();
      setAddress({ ...EMPTY_ADDRESS });
      setContact({ email: "", phone: "", clearEmail: false, clearPhone: false });
      setReloadToken((token) => token + 1);
    }, "Usulan tidak dapat dikirim.");
  };

  const data = profile.kind === "ready" ? profile.data : null;
  const canPropose = data?.canPropose ?? false;
  const proposeButton = (option: DataChangeTarget) => (canPropose ? (
    <button type="button" className={quietButton} onClick={() => showProposal(paramFor(option))}>
      Ajukan perubahan {TARGET_LABEL[option].toLowerCase()}
    </button>
  ) : null);

  return (
    <AppShell user={employeeShellUser(employee)} activeItem="Profil Saya">
      <div className="grid gap-5">
        <header>
          <h1 className="text-xl font-bold text-brand-heading">Profil Saya</h1>
          {data ? (
            <p className="text-sm text-muted-foreground">
              {data.main.fullName} · NIP {data.main.employeeNumber}
              {data.main.unitName || data.main.positionName ? ` · ${[data.main.positionName, data.main.unitName].filter(Boolean).join(", ")}` : ""}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">Data kepegawaian Anda di HCIS.</p>
          )}
          <p className="mt-1 text-xs text-muted-foreground">
            Kata sandi, keamanan, dan sesi login diatur di Akun SQ (menu akun → Pengaturan Akun SQ).
          </p>
        </header>

        {notice && !target ? <p role="status" className="rounded-2xl border border-border/70 bg-surface p-4 text-sm">{notice}</p> : null}
        {error && !target ? <p role="alert" className="rounded-2xl border border-danger-line bg-danger-soft p-4 text-sm text-danger-ink">{error}</p> : null}
        {profile.kind === "loading" ? <p className="text-sm text-muted-foreground">Memuat profil…</p> : null}
        {profile.kind === "forbidden" ? <p className="text-sm text-muted-foreground">Profil kepegawaian hanya tersedia untuk akun pegawai.</p> : null}
        {profile.kind === "error" ? <p role="alert" className="text-sm text-danger-ink">{profile.message}</p> : null}

        {data ? (
          <div className="grid gap-4 lg:grid-cols-3">
            <Card id="profile-main" title="Informasi utama">
              <Facts rows={[
                ["Nama", data.main.fullName],
                ["NIP", data.main.employeeNumber],
                ["Unit", data.main.unitName],
                ["Jabatan", data.main.positionName ?? data.main.structuralPosition ?? data.main.functionalPosition],
                ["Status kepegawaian", data.main.employmentStatus],
                ["Jenis pegawai", data.main.employmentType],
                ["Mulai bekerja", data.main.startedOn ? formatDate(data.main.startedOn) : null],
                ["Atasan langsung", data.main.managerName],
              ]} />
              {data.main.managementScope === "OUTSIDE_HCIS" ? (
                <p className="text-xs text-muted-foreground">Data Anda di luar pengelolaan HCIS dan hanya dapat dibaca.</p>
              ) : null}
            </Card>

            <Card
              id="profile-sensitive"
              title="Informasi sensitif"
              note="Hanya Anda dan petugas HC yang berwenang dapat melihat bagian ini."
            >
              <Facts rows={[
                ...data.sensitive.identityNumbers.map((item): [string, ReactNode] => [
                  `Nomor ${item.label}`,
                  item.numberMasked ?? (item.onFile ? "Tersimpan tanpa nomor" : null),
                ]),
                ["Alamat sesuai KTP", addressText(data.sensitive.ktpAddress)],
              ]} />
              <div>
                <p className="text-xs font-semibold text-muted-foreground">Keluarga dan tanggungan</p>
                {data.sensitive.family.length === 0 ? (
                  <p className="text-sm">—</p>
                ) : (
                  <ul className="mt-1 space-y-1 text-sm">
                    {data.sensitive.family.map((member, index) => (
                      <li key={`${member.fullName}-${index}`}>
                        {member.fullName} · {RELATION_LABEL[member.relation] ?? member.relation}
                        {member.birthDate ? ` · lahir ${formatDate(member.birthDate)}` : ""}
                        {member.isDependent ? " · tanggungan" : ""}
                      </li>
                    ))}
                  </ul>
                )}
                <TruncatedNotice show={data.sensitive.familyTruncated} />
              </div>
              <p className="text-xs text-muted-foreground">
                Nomor lengkap ada di berkas dokumen pribadi. Perubahan alamat KTP diajukan lewat usulan alamat; keluarga dicatat oleh HC.
              </p>
              <div className="flex flex-wrap gap-2">{proposeButton("ALAMAT")}</div>
            </Card>

            <Card id="profile-contact" title="Kontak">
              <Facts rows={[
                ["Email", data.contact.email],
                ["Telepon", data.contact.phone],
                ["Alamat domisili", addressText(data.contact.domicileAddress)],
              ]} />
              <div>
                <p className="text-xs font-semibold text-muted-foreground">Kontak darurat</p>
                {data.contact.emergencyContacts.length === 0 ? (
                  <p className="text-sm">—</p>
                ) : (
                  <ul className="mt-1 space-y-1 text-sm">
                    {data.contact.emergencyContacts.map((person, index) => (
                      <li key={`${person.fullName}-${index}`}>
                        {person.fullName} · {RELATION_LABEL[person.relation] ?? person.relation}{person.phone ? ` · ${person.phone}` : ""}
                      </li>
                    ))}
                  </ul>
                )}
                <TruncatedNotice show={data.contact.emergencyContactsTruncated} />
              </div>
              <div className="flex flex-wrap gap-2">{proposeButton("KONTAK")}{proposeButton("ALAMAT")}</div>
            </Card>
          </div>
        ) : null}

        {target ? (
          <DetailDialog title={target === "ALAMAT" ? "Usulan alamat" : "Usulan kontak"} onClose={closeProposal}>
            <DialogMessages error={error} />
            {target === "ALAMAT" ? (
              <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
                <label className="block text-sm">
                  <span className="mb-1 block font-bold text-brand-heading">Jenis</span>
                  <select className={field} value={address.kind} onChange={(event) => setAddress({ ...address, kind: event.target.value as AddressDraft["kind"] })}>
                    <option value="DOMISILI">Domisili</option>
                    <option value="KTP">Sesuai KTP</option>
                  </select>
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block font-bold text-brand-heading">Berlaku sejak</span>
                  <input className={field} type="date" required value={address.validFrom} onChange={(event) => setAddress({ ...address, validFrom: event.target.value })} />
                </label>
                <label className="sm:col-span-2 block text-sm">
                  <span className="mb-1 block font-bold text-brand-heading">Alamat</span>
                  <textarea className={field} rows={2} required value={address.addressLine} onChange={(event) => setAddress({ ...address, addressLine: event.target.value })} />
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block font-bold text-brand-heading">Desa/kelurahan</span>
                  <input className={field} value={address.village} onChange={(event) => setAddress({ ...address, village: event.target.value })} />
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block font-bold text-brand-heading">Kecamatan</span>
                  <input className={field} value={address.district} onChange={(event) => setAddress({ ...address, district: event.target.value })} />
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block font-bold text-brand-heading">Kota/kabupaten</span>
                  <input className={field} required value={address.city} onChange={(event) => setAddress({ ...address, city: event.target.value })} />
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block font-bold text-brand-heading">Provinsi</span>
                  <input className={field} value={address.province} onChange={(event) => setAddress({ ...address, province: event.target.value })} />
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block font-bold text-brand-heading">Kode pos</span>
                  <input className={field} inputMode="numeric" value={address.postalCode} onChange={(event) => setAddress({ ...address, postalCode: event.target.value })} />
                </label>
                <div className="flex flex-wrap gap-2 sm:col-span-2">
                  <button type="submit" className={primaryButton} disabled={busy}>Kirim usulan</button>
                  <button type="button" className={quietButton} onClick={closeProposal}>Batal</button>
                </div>
              </form>
            ) : null}

            {target === "KONTAK" ? (
              <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
                <div className="block text-sm">
                  <label>
                    <span className="mb-1 block font-bold text-brand-heading">Email baru</span>
                    <input
                      className={field}
                      type="email"
                      disabled={contact.clearEmail}
                      value={contact.email}
                      onChange={(event) => setContact({ ...contact, email: event.target.value })}
                    />
                  </label>
                  <label className="mt-2 flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={contact.clearEmail}
                      onChange={(event) => setContact({ ...contact, clearEmail: event.target.checked })}
                    />
                    Usulkan agar email dihapus
                  </label>
                </div>
                <div className="block text-sm">
                  <label>
                    <span className="mb-1 block font-bold text-brand-heading">Telepon baru</span>
                    <input
                      className={field}
                      disabled={contact.clearPhone}
                      value={contact.phone}
                      onChange={(event) => setContact({ ...contact, phone: event.target.value })}
                    />
                  </label>
                  <label className="mt-2 flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={contact.clearPhone}
                      onChange={(event) => setContact({ ...contact, clearPhone: event.target.checked })}
                    />
                    Usulkan agar nomor telepon dihapus
                  </label>
                </div>
                <p className="sm:col-span-2 text-xs text-muted-foreground">
                  Kotak yang dibiarkan kosong tidak diubah. Untuk menghapus sebuah data, centang pilihan di bawahnya.
                </p>
                <div className="flex flex-wrap gap-2 sm:col-span-2">
                  <button type="submit" className={primaryButton} disabled={busy}>Kirim usulan</button>
                  <button type="button" className={quietButton} onClick={closeProposal}>Batal</button>
                </div>
              </form>
            ) : null}
          </DetailDialog>
        ) : null}

        <Card id="profile-employment" title="Kepegawaian">
          {employment.kind === "loading" ? <p className="text-sm text-muted-foreground">Memuat…</p> : null}
          {employment.kind === "disabled" ? <p className="text-sm text-muted-foreground">Riwayat kepegawaian belum diaktifkan.</p> : null}
          {employment.kind === "forbidden" ? <p className="text-sm text-muted-foreground">Ringkasan kepegawaian hanya untuk akun pegawai.</p> : null}
          {employment.kind === "error" ? <p role="alert" className="text-sm text-danger-ink">{employment.message}</p> : null}
          {employment.kind === "ready" ? (
            <>
              <Facts rows={[
                ["Status", STATE_LABEL[employment.data.state]],
                ["Status kepegawaian", employment.data.current?.category ? CATEGORY_LABEL[employment.data.current.category] : null],
                ["Masa kontrak", employment.data.current?.termFrom
                  ? `${formatDate(employment.data.current.termFrom)} – ${employment.data.current.termTo ? formatDate(employment.data.current.termTo) : "tidak terbatas"}`
                  : null],
                ["Jabatan saat ini", [employment.data.current?.jobTitleLabel, employment.data.current?.unitName].filter(Boolean).join(", ")],
              ]} />
              {employment.data.timeline.length ? (
                <ol className="space-y-1 border-l border-border pl-3 text-sm">
                  {employment.data.timeline.map((item, index) => (
                    <li key={index} className={item.state === "REVERSED" ? "text-muted-foreground line-through" : ""}>
                      {ACTION_LABEL[item.actionType] ?? item.actionType} · {formatDate(item.effectiveOn)}
                      {item.jobTitleLabel ? ` · ${item.jobTitleLabel}` : ""}
                      {item.documents.length ? ` · ${item.documents.map((document) => document.number).join(", ")}` : ""}
                    </li>
                  ))}
                </ol>
              ) : null}
            </>
          ) : null}
        </Card>

        {data ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <Card id="profile-education" title="Pendidikan">
              {data.education.rows.length === 0 ? <p className="text-sm text-muted-foreground">Belum ada riwayat pendidikan.</p> : (
                <ul className="space-y-2 text-sm">
                  {data.education.rows.map((row, index) => (
                    <li key={index}>
                      <span className="font-semibold">{EDUCATION_LEVEL_LABEL[row.level as keyof typeof EDUCATION_LEVEL_LABEL] ?? row.level}</span>
                      {` · ${row.institutionName}`}{row.major ? ` · ${row.major}` : ""}
                      <span className="block text-xs text-muted-foreground">
                        {COMPLETION_STATUS_LABEL[row.completionStatus as keyof typeof COMPLETION_STATUS_LABEL] ?? row.completionStatus}
                        {row.completedYear ? ` ${row.completedYear}` : ""} · {VERIFICATION_STATUS_LABEL[row.verificationStatus]}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <TruncatedNotice show={data.education.truncated} />
            </Card>
            <Card id="profile-skills" title="Keahlian & sertifikat">
              {data.skills.rows.length === 0 ? <p className="text-sm text-muted-foreground">Belum ada keahlian atau sertifikat.</p> : (
                <ul className="space-y-2 text-sm">
                  {data.skills.rows.map((row, index) => (
                    <li key={index}>
                      <span className="font-semibold">{row.name}</span>
                      {` · ${SKILL_CATEGORY_LABEL[row.category as keyof typeof SKILL_CATEGORY_LABEL] ?? row.category}`}
                      <span className="block text-xs text-muted-foreground">
                        {[row.kind === "SERTIFIKAT" ? row.issuer : null, row.expiresOn ? `berlaku s.d. ${formatDate(row.expiresOn)}` : null,
                          VERIFICATION_STATUS_LABEL[row.verificationStatus]].filter(Boolean).join(" · ")}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <TruncatedNotice show={data.skills.truncated} />
            </Card>
          </div>
        ) : null}

        <MyDocumentTypesOverview />
        <MyDecisionDocumentsSection />

        <MyDataChanges
          view={view}
          busy={busy}
          onCancel={(requestId) => void run(async () => {
            await cancelMyDataChange(requestId);
            setNotice("Usulan dibatalkan.");
            setReloadToken((token) => token + 1);
          }, "Usulan tidak dapat dibatalkan.")}
        />
      </div>
    </AppShell>
  );
}
