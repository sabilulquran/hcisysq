import { getCurrentSession } from "@/lib/auth";
import { canManageRoleAssignments, hasPermission } from "@/lib/authorization";
import { Copy, KeyRound, ShieldCheck, UserPlus, UsersRound } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { PaginationBar } from "@/components/PaginationBar";
import { TemporaryReactivationPanel } from "@/components/employment/TemporaryReactivationPanel";
import { AdminShell } from "@/layouts/AdminShell";
import {
  AccountActivationApiError,
  createActivationLink,
  issueAccountActivation,
  prepareBoardAccount,
  readMailDeliveries,
  sendActivationInvitation,
  type ActivationInvitationResult,
} from "@/lib/accountActivation";
import { RiwayatKirimanSurel } from "@/components/RiwayatKirimanSurel";
import type { KirimanSurel } from "@/components/riwayatKiriman";
import { AdminApiError } from "@/lib/adminEmployees";
import {
  createRoleAssignment,
  getAccessAdmin,
  addRoleSeatLink,
  getRoleSeatChecks,
  previewRoleSeatLink,
  removeRoleAssignment,
  removeRoleSeatLink,
  updateAccountStatus,
  type AccessAdminResponse,
  type AccessRole,
  type RoleSeatChecksResponse,
} from "@/lib/adminOrgAccess";
import { RoleSeatPanel } from "@/components/access/RoleSeatPanel";
import { searchOrganizationPositions } from "@/lib/organizationReadModel";
import type { AuthSession } from "@/types/hcis";

function statusLabel(status: string) {
  if (status === "active") return "Aktif";
  if (status === "invited") return "Disiapkan";
  if (status === "suspended") return "Ditangguhkan";
  return "Nonaktif";
}

export function AdminAccessPage() {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [data, setData] = useState<AccessAdminResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    void getCurrentSession().then((current) => { if (mounted) setSession(current); });
    void getAccessAdmin()
      .then((result) => { if (mounted) setData(result); })
      .catch((cause: unknown) => {
        if (!mounted) return;
        setLoadError(cause instanceof AdminApiError ? cause.message : "Data akses tidak dapat dimuat.");
      });
    return () => {
      mounted = false;
    };
  }, []);

  return (
    <AdminShell
      active="access"
      title="Akun & Akses"
      description="Setiap pegawai mendapat layanan pegawai begitu akunnya aktif. Peran di bawah hanya untuk akses tambahan."
    >
      {loadError ? <div className="mb-4 rounded-2xl border border-danger-line bg-danger-soft p-4 text-sm text-danger-ink">{loadError}</div> : null}
      {data ? (
        <AdminAccessWorkspace session={session} data={data} onDataChange={setData} />
      ) : loadError ? null : (
        <p className="rounded-2xl border border-border/70 bg-surface-raised p-4 text-sm text-muted-foreground">Memuat data akses...</p>
      )}
    </AdminShell>
  );
}

type Scope = "own" | "unit" | "organization";

const SCOPE_LABELS: Record<Scope, string> = {
  organization: "Seluruh organisasi",
  unit: "Satu unit",
  own: "Diri sendiri",
};

// AUTH-011 §Scope per peran: the API says which scopes make a role work. Before it did, every role
// offered organization or unit, so that stays the fallback; "own" works for no role.
function roleScopes(role: AccessRole | undefined): Scope[] {
  return role?.allowedScopes?.length ? role.allowedScopes : ["organization", "unit"];
}

// AUTH-002-INVITE: what HC sees per channel after "Kirim aktivasi". Contacts arrive masked.
const EMAIL_RESULT: Record<ActivationInvitationResult["emailStatus"], string> = {
  sent: "Email Akun SQ terkirim",
  not_needed: "Akun SQ sudah punya kata sandi, email tidak diperlukan",
  failed: "Email gagal dikirim",
};
const WHATSAPP_RESULT: Record<string, string> = {
  pending: "WhatsApp sedang diproses",
  sent: "WhatsApp terkirim",
  dry_run: "WhatsApp hanya dicatat (mode uji, tidak dikirim sungguhan)",
  no_phone: "WhatsApp tidak terkirim: nomor HP pegawai kosong atau tidak valid",
  not_allowlisted: "WhatsApp tidak dikirim: mode uji, NIP belum ada di daftar penerima",
  failed: "WhatsApp gagal dikirim",
  skipped: "WhatsApp tidak dikirim karena email gagal",
};

function invitationSummaryLine(invitation: NonNullable<AccessAdminResponse["accounts"][number]["latestInvitation"]>) {
  const when = new Date(invitation.sentAt).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
  if (invitation.completedAt) return `Aktivasi selesai saat login pertama (dikirim ${when}).`;
  if (invitation.revokedAt) return `Aktivasi yang dikirim ${when} dicabut karena status akun diubah.`;
  return `Aktivasi dikirim ${when}: ${EMAIL_RESULT[invitation.emailStatus]}; ${WHATSAPP_RESULT[invitation.whatsappStatus] ?? invitation.whatsappStatus}.`;
}

/**
 * AUTH-002-INVITE: what the activation result panel says. A total failure is not drawn as calmly
 * as a success, and it does not close with the sentence about the account activating on first
 * sign-in -- that sign-in is exactly what cannot happen.
 */
export function ringkasanHasilAktivasi(
  emailStatus: string,
  accountName: string,
): { gagal: boolean; judul: string; saranEmail: string; penutup: string | null } {
  if (emailStatus === "failed") {
    return {
      gagal: true,
      judul: `Aktivasi ${accountName} GAGAL — ia belum bisa masuk`,
      // "Coba kirim ulang nanti" sent HC into a repeat that takes the same path and fails the
      // same way; the account is reachable only once someone looks at Akun SQ.
      saranEmail: ". Mengirim ulang kemungkinan besar gagal dengan cara yang sama, jadi minta Admin Platform memeriksa Akun SQ orang ini dulu."
        + " Jangan menyetel akun ini Aktif sebagai jalan pintas: itu tidak memberinya kata sandi, jadi ia tetap tidak bisa masuk.",
      penutup: null,
    };
  }
  return {
    gagal: false,
    judul: `Aktivasi untuk ${accountName}`,
    saranEmail: ".",
    penutup: "Akun menjadi Aktif otomatis saat pegawai pertama kali masuk HCIS dengan Akun SQ.",
  };
}

/**
 * AUTH-002-INVITE: whether setting this account Aktif needs HC to be warned first. True only for
 * an employee still waiting on an Akun SQ invitation: there, Aktif changes HCIS and nothing else
 * -- Akun SQ still holds no password -- while revoking the invitation that was the way in.
 */
export function perluPeringatanSetelAktif(
  account: Pick<AccessAdminResponse["accounts"][number], "principalType" | "status">,
  status: string,
  usesInvitation: boolean,
): boolean {
  return status === "active"
    && usesInvitation
    && account.principalType === "EMPLOYEE"
    && account.status === "invited";
}

/**
 * AUTH-003-WA: the WhatsApp activation link sits beside "Kirim aktivasi", never in place of it.
 * It is a fallback for an employee whose Akun SQ already exists -- "Kirim aktivasi" is what makes
 * it -- but whose activation e-mail did not arrive.
 */
export function bolehBuatTautanWhatsApp(
  account: Pick<AccessAdminResponse["accounts"][number], "principalType" | "status" | "akunSqPrepared">,
  usesInvitation: boolean,
): boolean {
  return usesInvitation
    && account.principalType === "EMPLOYEE"
    && account.status === "invited"
    && account.akunSqPrepared === true;
}

/** AUTH-003-WA: what HC reads about a contact. "Belum diketahui" when Akun SQ could not answer. */
export function labelVerifikasiKontak(
  contacts: { emailVerified: boolean; whatsappVerified: boolean } | null | undefined,
): { whatsapp: string; email: string } | null {
  if (!contacts) return null;
  return {
    whatsapp: contacts.whatsappVerified ? "WhatsApp terverifikasi" : "WhatsApp belum terverifikasi",
    email: contacts.emailVerified ? "Email terverifikasi" : "Email belum terverifikasi",
  };
}

function accountLabel(account: AccessAdminResponse["accounts"][number]) {
  return `${account.employeeName ?? account.email} · ${account.unitName ?? "Tanpa unit"}`;
}

// UI eligibility only: controls follow the backend authorization context; the API stays authoritative.
export function AdminAccessWorkspace({ session, data, onDataChange }: {
  session: AuthSession | null;
  data: AccessAdminResponse;
  onDataChange: (data: AccessAdminResponse) => void;
}) {
  const canPrepareBoard = hasPermission(session, "access.governance.manage");
  const canManageRoles = canManageRoleAssignments(session);
  const canGrantReactivation = hasPermission(session, "access.accounts.temporary_reactivate");
  // The account list is searched and paged on the server (ENG-LIST-001), so the account for a new
  // role is picked from its card instead of a dropdown of every account.
  const [selectedAccount, setSelectedAccount] = useState<{ id: string; label: string } | null>(null);
  const selectedAccountId = selectedAccount?.id ?? "";
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [listLoading, setListLoading] = useState(false);
  const listRequest = useRef(0);
  const firstQuery = useRef(true);
  const [roleId, setRoleId] = useState(() => data.roles[0]?.id ?? "");
  const [scopeType, setScopeType] = useState<Scope>(() => roleScopes(data.roles[0])[0]!);
  const selectedRole = data.roles.find((role) => role.id === roleId);
  const scopes = roleScopes(selectedRole);
  // A role that works only one way gets that scope. Derived, not stored, so switching roles or
  // reloading the role list never renders or submits a scope the role refuses.
  const effectiveScope: Scope = scopes.includes(scopeType) ? scopeType : scopes[0]!;
  const [unitId, setUnitId] = useState(() => data.units[0]?.id ?? "");
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [reason, setReason] = useState("");
  const [boardEmail, setBoardEmail] = useState("");
  const [activationLink, setActivationLink] = useState<{
    accountId: string;
    url: string;
    expiresAt: string;
    /** AUTH-003-WA: the ready-to-send WhatsApp text, or null for a local HCIS link. */
    message: string | null;
    maskedPhone: string | null;
  } | null>(null);
  // HUB-IMPL-028: riwayat kiriman surel satu akun, dibuka atas permintaan HC.
  const [riwayatKiriman, setRiwayatKiriman] = useState<{
    accountId: string;
    mode: string;
    kiriman: KirimanSurel[];
  } | null>(null);
  const [invitationResult, setInvitationResult] = useState<{
    accountName: string;
    result: ActivationInvitationResult;
  } | null>(null);
  const usesInvitation = data.activationMethod === "invitation";
  const [busy, setBusy] = useState(false);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [seatChecks, setSeatChecks] = useState<RoleSeatChecksResponse | null>(null);
  const [seatError, setSeatError] = useState<string | null>(null);

  // AUTH-015: refreshed with every role change, so a grant or removal shows its effect at once.
  const reloadSeatChecks = async () => {
    try {
      setSeatChecks(await getRoleSeatChecks());
      setSeatError(null);
    } catch (cause) {
      setSeatError(cause instanceof AdminApiError ? cause.message : "Peran yang mengikuti jabatan tidak dapat dimuat.");
    }
  };

  useEffect(() => {
    void reloadSeatChecks();
  }, []);

  const loadAccounts = async (next: { q: string; includeInactive: boolean; page: number }) => {
    const request = ++listRequest.current;
    setListLoading(true);
    try {
      let result = await getAccessAdmin(next);
      // A change can empty the last page (an account deactivated while inactive ones are hidden).
      if (result.accounts.length === 0 && next.page > 1 && result.pagination.pageCount < next.page) {
        result = await getAccessAdmin({ ...next, page: result.pagination.pageCount });
      }
      if (request !== listRequest.current) return;
      if (result.pagination.page !== page) setPage(result.pagination.page);
      onDataChange(result);
      if (!roleId) setRoleId(result.roles[0]?.id ?? "");
      if (!unitId) setUnitId(result.units[0]?.id ?? "");
    } catch (cause) {
      if (request === listRequest.current) {
        setError(cause instanceof AdminApiError ? cause.message : "Daftar akun tidak dapat dimuat.");
      }
    } finally {
      if (request === listRequest.current) setListLoading(false);
    }
  };

  // The parent already loaded the first page; later searches and pages are fetched here.
  useEffect(() => {
    if (firstQuery.current) {
      firstQuery.current = false;
      return;
    }
    void loadAccounts({ q: search, includeInactive, page });
  }, [search, includeInactive, page]); // eslint-disable-line react-hooks/exhaustive-deps

  const reload = async () => {
    await loadAccounts({ q: search, includeInactive, page });
    await reloadSeatChecks();
  };

  const visibleAccounts = data.accounts;

  const publishActivationLink = async (accountId: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await issueAccountActivation(accountId);
      setActivationLink({
        accountId,
        url: new URL(result.activationPath, window.location.origin).toString(),
        expiresAt: result.expiresAt,
        message: null,
        maskedPhone: null,
      });
      setNotice("Tautan aktivasi baru dibuat. Tautan sebelumnya untuk akun ini otomatis tidak berlaku.");
    } catch (cause) {
      setError(
        cause instanceof AccountActivationApiError
          ? cause.message
          : "Tautan aktivasi gagal dibuat.",
      );
    } finally {
      setBusy(false);
    }
  };

  const sendInvitation = async (account: AccessAdminResponse["accounts"][number]) => {
    const name = account.employeeName ?? account.email;
    if (!window.confirm(`Kirim aktivasi Akun SQ ke email dan WhatsApp ${name}?`)) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    setInvitationResult(null);
    try {
      const result = await sendActivationInvitation(account.id);
      setInvitationResult({ accountName: name, result });
      await reload();
    } catch (cause) {
      setError(cause instanceof AccountActivationApiError ? cause.message : "Aktivasi gagal dikirim.");
    } finally {
      setBusy(false);
    }
  };

  const submitBoardAccount = async (event: FormEvent) => {
    event.preventDefault();
    if (!boardEmail.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const account = await prepareBoardAccount(boardEmail.trim());
      if (usesInvitation) {
        // AUTH-002: with Akun SQ an Organ Yayasan account is activated by mapping its Akun SQ
        // identity, never by a local password link.
        setBoardEmail("");
        setNotice(
          "Akun Organ Yayasan disiapkan. Aktivasinya lewat Akun SQ: identitas Akun SQ dipetakan oleh Admin Platform, lalu status diubah menjadi Aktif.",
        );
        await reload();
        return;
      }
      const activation = await issueAccountActivation(account.id);
      setActivationLink({
        accountId: account.id,
        url: new URL(activation.activationPath, window.location.origin).toString(),
        expiresAt: activation.expiresAt,
        message: null,
        maskedPhone: null,
      });
      setBoardEmail("");
      setNotice("Akun Organ Yayasan disiapkan dan tautan aktivasi siap dibagikan.");
      await reload();
    } catch (cause) {
      setError(
        cause instanceof AccountActivationApiError
          ? cause.message
          : "Akun Organ Yayasan gagal disiapkan.",
      );
    } finally {
      setBusy(false);
    }
  };

  /**
   * AUTH-003-WA: the fallback when the activation e-mail does not arrive. HC makes the link here
   * and sends it over WhatsApp itself, to that employee's own number, one at a time.
   */
  /**
   * HUB-IMPL-028 §5: jawaban atas "kenapa surelnya tidak sampai", tanpa membuka cPanel. Dibaca
   * per akun saat HC memintanya, bukan ikut dimuat untuk seluruh halaman.
   */
  const bukaRiwayatKiriman = async (accountId: string) => {
    if (riwayatKiriman?.accountId === accountId) {
      setRiwayatKiriman(null);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const hasil = await readMailDeliveries(accountId);
      setRiwayatKiriman({ accountId, mode: hasil.mode, kiriman: hasil.deliveries });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Riwayat kiriman surel tidak dapat dibaca.");
    } finally {
      setBusy(false);
    }
  };

  const publishWhatsAppLink = async (account: AccessAdminResponse["accounts"][number]) => {
    const name = account.employeeName ?? account.email;
    if (!window.confirm(
      `Buat tautan aktivasi untuk ${name}?\n\nTautan ini memberi kemampuan membuat kata sandi Akun SQ, jadi kirimkan hanya ke nomor WhatsApp pegawai itu sendiri.`,
    )) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await createActivationLink(account.id);
      setActivationLink({
        accountId: account.id,
        url: result.url,
        expiresAt: result.expiresAt,
        message: result.message,
        maskedPhone: result.maskedPhone,
      });
      setNotice(
        `Tautan aktivasi dibuat. Kirim ke ${result.maskedPhone} sendiri lewat WhatsApp; tautan sebelumnya untuk akun ini sudah tidak berlaku.`,
      );
    } catch (cause) {
      setError(
        cause instanceof AccountActivationApiError ? cause.message : "Tautan aktivasi gagal dibuat.",
      );
    } finally {
      setBusy(false);
    }
  };

  const copyActivationMessage = async () => {
    if (!activationLink?.message) return;
    try {
      await navigator.clipboard.writeText(activationLink.message);
      setNotice("Pesan aktivasi disalin. Tempelkan ke WhatsApp pegawai itu sendiri.");
    } catch {
      setNotice("Pilih dan salin pesan aktivasi secara manual.");
    }
  };

  const copyActivationLink = async () => {
    if (!activationLink) return;
    try {
      await navigator.clipboard.writeText(activationLink.url);
      setNotice("Tautan aktivasi disalin.");
    } catch {
      setNotice("Pilih dan salin tautan aktivasi secara manual.");
    }
  };

  const submitAssignment = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedAccountId || !roleId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await createRoleAssignment(selectedAccountId, {
        roleId,
        scopeType: effectiveScope,
        organizationalUnitId: effectiveScope === "unit" ? unitId : null,
        startsOn: startsOn || null,
        endsOn: endsOn || null,
        reason: reason.trim() || null,
      });
      setNotice("Peran berhasil ditambahkan.");
      setReason("");
      await reload();
    } catch (cause) {
      setError(cause instanceof AdminApiError ? cause.message : "Peran gagal disimpan.");
    } finally {
      setBusy(false);
    }
  };

  const changeStatus = async (
    accountId: string,
    status: "invited" | "active" | "suspended" | "inactive",
  ) => {
    const account = data.accounts.find((candidate) => candidate.id === accountId);
    if (account && perluPeringatanSetelAktif(account, status, usesInvitation)) {
      const confirmed = window.confirm(
        "Menyetel Aktif tidak memberi pegawai ini kata sandi di Akun SQ."
        + " Kecuali ia memang sudah punya kata sandi di sana, ia tetap tidak bisa masuk:"
        + " yang memberinya cara masuk hanya email pembuat kata sandi dari \"Kirim aktivasi\"."
        + "\n\nAktivasi yang masih berjalan juga akan dicabut. Tetap setel Aktif?",
      );
      if (!confirmed) {
        await reload();
        return;
      }
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await updateAccountStatus(accountId, status);
      if (status === "inactive" && accountId === selectedAccountId) setSelectedAccount(null);
      setNotice("Status akun berhasil diperbarui.");
      await reload();
    } catch (cause) {
      setError(cause instanceof AdminApiError ? cause.message : "Status akun gagal diperbarui.");
    } finally {
      setBusy(false);
    }
  };

  const removeAssignment = async (assignmentId: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await removeRoleAssignment(assignmentId);
      setNotice("Peran berhasil dicabut.");
      await reload();
    } catch (cause) {
      setError(cause instanceof AdminApiError ? cause.message : "Peran gagal dicabut.");
    } finally {
      setBusy(false);
    }
  };

  // AUTH-015: a link grants the role to the seat holder, so the account list is reloaded too.
  const changeSeatLink = async (action: () => Promise<unknown>, done: string, failed: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
      setNotice(done);
      await reload();
      return true;
    } catch (cause) {
      setError(cause instanceof AdminApiError ? cause.message : failed);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const summary = data.summary;
  const summaryCards = [
    { label: "Semua akun", value: summary.accounts, icon: UsersRound },
    { label: "Akun aktif", value: summary.active, icon: ShieldCheck },
    { label: "Disiapkan", value: summary.invited, icon: UserPlus },
    {
      label: "Pegawai aktif tanpa akun",
      value: summary.unaccountedActiveEmployees,
      icon: KeyRound,
    },
  ];

  return (
    <>
      {error ? <div className="mb-4 rounded-2xl border border-danger-line bg-danger-soft p-4 text-sm text-danger-ink">{error}</div> : null}
      {notice ? <div className="mb-4 rounded-2xl border border-success-line bg-success-soft p-4 text-sm text-success-ink">{notice}</div> : null}

      {invitationResult ? (
        <section
          className={
            ringkasanHasilAktivasi(invitationResult.result.emailStatus, invitationResult.accountName).gagal
              ? "mb-5 rounded-2xl border border-danger-line bg-danger-soft p-4"
              : "mb-5 rounded-2xl border border-brand-primary/30 bg-brand-primary-pale p-4"
          }
          aria-live="polite"
        >
          <p className={ringkasanHasilAktivasi(invitationResult.result.emailStatus, invitationResult.accountName).gagal ? "text-sm font-bold text-danger-ink" : "text-sm font-bold text-brand-heading"}>
            {ringkasanHasilAktivasi(invitationResult.result.emailStatus, invitationResult.accountName).judul}
          </p>
          <ul className="mt-2 space-y-1 text-xs leading-5 text-foreground">
            <li>
              {EMAIL_RESULT[invitationResult.result.emailStatus]}
              {invitationResult.result.emailStatus === "sent"
                ? ` ke ${invitationResult.result.maskedEmail}. Tautan pembuat kata sandi berlaku ${invitationResult.result.emailLinkHours} jam.`
                : ringkasanHasilAktivasi(invitationResult.result.emailStatus, invitationResult.accountName).saranEmail}
            </li>
            <li>
              {WHATSAPP_RESULT[invitationResult.result.whatsappStatus]}
              {invitationResult.result.whatsappStatus === "sent" && invitationResult.result.maskedPhone
                ? ` ke ${invitationResult.result.maskedPhone}.`
                : "."}
            </li>
            {invitationResult.result.hubAccess === "revoked" ? (
              <li className="font-semibold text-danger-ink">
                Akses HCIS orang ini di Admin SQ pernah dicabut. Admin Platform perlu memberi akses lagi sebelum ia bisa masuk.
              </li>
            ) : null}
          </ul>
          {ringkasanHasilAktivasi(invitationResult.result.emailStatus, invitationResult.accountName).penutup ? (
            <p className="mt-2 text-xs text-muted-foreground">
              {ringkasanHasilAktivasi(invitationResult.result.emailStatus, invitationResult.accountName).penutup}
            </p>
          ) : null}
        </section>
      ) : null}

      {activationLink ? (
        <section className="mb-5 rounded-2xl border border-brand-primary/30 bg-brand-primary-pale p-4">
          <p className="text-sm font-bold text-brand-heading">Tautan aktivasi — tampil sekali di sesi ini</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Berlaku sampai {new Date(activationLink.expiresAt).toLocaleString("id-ID")}. Membuat link baru akan menonaktifkan link sebelumnya.
          </p>
          {activationLink.message ? (
            <p className="mt-1 text-xs font-semibold leading-5 text-brand-heading">
              Tautan ini memberi kemampuan membuat kata sandi Akun SQ. Kirim hanya ke nomor WhatsApp pegawai itu
              sendiri{activationLink.maskedPhone ? ` (${activationLink.maskedPhone})` : ""}, satu per satu.
            </p>
          ) : null}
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
              onClick={() => void copyActivationLink()}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-brand-primary px-4 text-sm font-bold text-brand-foreground"
            >
              <Copy className="h-4 w-4" aria-hidden="true" />
              Salin tautan
            </button>
          </div>
          {activationLink.message ? (
            <div className="mt-3">
              <label className="text-xs font-bold text-brand-heading" htmlFor="pesan-aktivasi">
                Pesan siap kirim
              </label>
              <textarea
                id="pesan-aktivasi"
                readOnly
                rows={9}
                value={activationLink.message}
                onFocus={(event) => event.currentTarget.select()}
                className="mt-1 w-full rounded-xl border border-border bg-surface-raised p-3 text-xs"
              />
              <button
                type="button"
                onClick={() => void copyActivationMessage()}
                className="mt-2 inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-brand-primary/40 bg-surface-raised px-4 text-sm font-bold text-brand-primary-deep"
              >
                <Copy className="h-4 w-4" aria-hidden="true" />
                Salin pesan
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {summaryCards.map(({ label, value, icon: Icon }) => (
          <article key={label} className="rounded-2xl border border-border/70 bg-surface-raised p-4 shadow-[var(--shadow-soft)]">
            <Icon className="h-4 w-4 text-brand-primary-deep" aria-hidden="true" />
            <p className="mt-3 text-2xl font-bold text-brand-heading">{value}</p>
            <p className="mt-1 text-xs font-semibold text-muted-foreground">{label}</p>
          </article>
        ))}
      </section>

      <RoleSeatPanel
        data={seatChecks}
        error={seatError}
        canManage={canManageRoles}
        busy={busy}
        onAdd={(roleKey, positionKey, reason) => changeSeatLink(
          () => addRoleSeatLink({ roleKey, positionKey, reason }), "Peran kini mengikuti jabatan itu.", "Tautan gagal disimpan.")}
        onRemove={(roleKey, positionKey, reason) => changeSeatLink(
          () => removeRoleSeatLink(roleKey, positionKey, reason), "Tautan peran dan jabatan dilepas.", "Tautan gagal dilepas.")}
        onPreview={async (roleKey, positionKey) => {
          try {
            return (await previewRoleSeatLink({ roleKey, positionKey, reason: "pratinjau" })).holders;
          } catch (cause) {
            setError(cause instanceof AdminApiError ? cause.message : "Pemegang jabatan tidak dapat dimuat.");
            return null;
          }
        }}
        onSearchPositions={async (query) => (await searchOrganizationPositions({ q: query || undefined })).items}
      />

      {canPrepareBoard ? (
      <section className="mt-5 rounded-2xl border border-border/70 bg-surface-raised p-5 shadow-[var(--shadow-soft)]">
        <h2 className="text-base font-bold text-brand-heading">Akun Organ Yayasan</h2>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          Akun ini terpisah dari data pegawai. Setelah aktif, akun ini masuk ke dashboard Organ Yayasan.
        </p>
        <form onSubmit={submitBoardAccount} className="mt-4 flex flex-col gap-3 sm:flex-row">
          <input
            type="email"
            value={boardEmail}
            onChange={(event) => setBoardEmail(event.target.value)}
            placeholder="email@contoh.id"
            className="h-10 min-w-0 flex-1 rounded-xl border border-border bg-surface px-3 text-sm"
          />
          <button
            type="submit"
            disabled={busy || !boardEmail.trim()}
            className="h-10 rounded-xl bg-brand-primary px-4 text-sm font-bold text-brand-foreground disabled:opacity-50"
          >
            {usesInvitation ? "Siapkan akun" : "Siapkan akun & tautan aktivasi"}
          </button>
        </form>
      </section>
      ) : null}

      {canManageRoles ? (
      <section className="mt-5 rounded-2xl border border-border/70 bg-surface-raised p-5 shadow-[var(--shadow-soft)]">
        <h2 className="text-base font-bold text-brand-heading">Tambah peran</h2>
        <p className="mt-1 text-xs text-muted-foreground">Pilih akun dan perannya. Cakupan peran diisi otomatis bila hanya ada satu yang berfungsi.</p>
        <form onSubmit={submitAssignment} className="mt-4 grid gap-3 lg:grid-cols-3">
          <div className="flex h-10 items-center rounded-xl border border-border bg-surface px-3 text-sm" aria-live="polite">
            {selectedAccount ? (
              <span className="truncate font-semibold text-brand-heading">{selectedAccount.label}</span>
            ) : (
              <span className="text-muted-foreground">Pilih akun dari daftar di bawah</span>
            )}
          </div>
          <select value={roleId} onChange={(event) => setRoleId(event.target.value)} className="h-10 rounded-xl border border-border bg-surface px-3 text-sm">
            {data.roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
          </select>
          {scopes.length > 1 ? (
            <select value={effectiveScope} onChange={(event) => setScopeType(event.target.value as Scope)} aria-label="Cakupan peran" className="h-10 rounded-xl border border-border bg-surface px-3 text-sm">
              {scopes.map((scope) => <option key={scope} value={scope}>{SCOPE_LABELS[scope]}</option>)}
            </select>
          ) : (
            <div className="flex h-10 items-center rounded-xl border border-border bg-muted px-3 text-sm text-muted-foreground" aria-live="polite">
              Berlaku untuk {SCOPE_LABELS[effectiveScope].toLowerCase()}
            </div>
          )}
          {effectiveScope === "unit" ? (
            <select value={unitId} onChange={(event) => setUnitId(event.target.value)} className="h-10 rounded-xl border border-border bg-surface px-3 text-sm">
              <option value="">Pilih unit</option>
              {data.units.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
            </select>
          ) : <div />}
          {selectedRole?.description ? (
            <p className="text-xs leading-5 text-muted-foreground lg:col-span-3">{selectedRole.description}</p>
          ) : null}
          <input type="date" value={startsOn} onChange={(event) => setStartsOn(event.target.value)} className="h-10 rounded-xl border border-border bg-surface px-3 text-sm" aria-label="Tanggal mulai peran" />
          <input type="date" value={endsOn} onChange={(event) => setEndsOn(event.target.value)} className="h-10 rounded-xl border border-border bg-surface px-3 text-sm" aria-label="Tanggal selesai peran" />
          <input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Alasan / mandat (opsional)" className="h-10 rounded-xl border border-border bg-surface px-3 text-sm lg:col-span-2" />
          <button type="submit" disabled={busy || !selectedAccountId || !roleId} className="h-10 rounded-xl bg-brand-primary px-4 text-sm font-bold text-brand-foreground disabled:opacity-50">
            Tambah peran
          </button>
        </form>
      </section>
      ) : (
      <section className="mt-5 rounded-2xl border border-border/70 bg-surface-raised p-5 text-xs leading-5 text-muted-foreground shadow-[var(--shadow-soft)]">
        Peran tambahan hanya dapat diberikan atau dicabut oleh Super Admin. Daftar di bawah menampilkan peran yang berlaku.
      </section>
      )}

      <section className="mt-5 space-y-3">
        <div className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-surface-raised p-4 shadow-[var(--shadow-soft)] sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-bold text-brand-heading">Daftar akun</p>
            <p className="mt-1 text-xs text-muted-foreground">Akun nonaktif disembunyikan, tetapi riwayatnya tetap disimpan.</p>
          </div>
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              setSearch(searchInput.trim());
              setPage(1);
            }}
          >
            <input
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Cari nama, NIP, atau email"
              className="h-9 w-56 rounded-xl border border-border bg-surface px-3 text-xs"
              aria-label="Cari akun"
            />
            <button type="submit" disabled={listLoading} className="h-9 rounded-xl border border-border bg-surface px-3 text-xs font-bold disabled:opacity-50">Cari</button>
            <label className="flex shrink-0 items-center gap-2 text-xs font-semibold text-muted-foreground">
              <input
                type="checkbox"
                checked={includeInactive}
                onChange={(event) => {
                  setIncludeInactive(event.target.checked);
                  setPage(1);
                }}
              />
              Tampilkan nonaktif
            </label>
          </form>
        </div>
        {visibleAccounts.length === 0 ? (
          <p className="rounded-2xl border border-border/70 bg-surface-raised p-5 text-sm text-muted-foreground">Tidak ada akun yang cocok.</p>
        ) : null}
        {visibleAccounts.map((account) => (
          <article key={account.id} className="rounded-2xl border border-border/70 bg-surface-raised p-5 shadow-[var(--shadow-soft)]">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-bold text-brand-heading">{account.employeeName ?? account.email}</h2>
                  <span className="rounded-full bg-muted px-2.5 py-1 text-2xs font-bold text-foreground">{account.principalType}</span>
                  <span className="rounded-full bg-brand-primary-pale px-2.5 py-1 text-2xs font-bold text-brand-primary-deep">{statusLabel(account.status)}</span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{account.email}{account.employeeNumber ? ` · ${account.employeeNumber}` : ""}{account.unitName ? ` · ${account.unitName}` : ""}</p>
                {account.latestInvitation ? (
                  <p className="mt-1 text-xs text-muted-foreground">{invitationSummaryLine(account.latestInvitation)}</p>
                ) : null}
                {account.principalType === "EMPLOYEE" && labelVerifikasiKontak(account.contacts) ? (
                  <p className="mt-1 flex flex-wrap gap-2 text-2xs font-bold">
                    <span className={account.contacts?.whatsappVerified ? "rounded-full bg-brand-primary-pale px-2.5 py-1 text-brand-primary-deep" : "rounded-full bg-muted px-2.5 py-1 text-muted-foreground"}>
                      {labelVerifikasiKontak(account.contacts)!.whatsapp}
                    </span>
                    <span className={account.contacts?.emailVerified ? "rounded-full bg-brand-primary-pale px-2.5 py-1 text-brand-primary-deep" : "rounded-full bg-muted px-2.5 py-1 text-muted-foreground"}>
                      {labelVerifikasiKontak(account.contacts)!.email}
                    </span>
                  </p>
                ) : null}
              </div>
              {account.principalType !== "SUPER_ADMIN" ? (
                <div className="flex flex-wrap gap-2">
                  {canManageRoles && account.principalType === "EMPLOYEE" && account.status !== "inactive" ? (
                    <button
                      type="button"
                      onClick={() => setSelectedAccount({ id: account.id, label: accountLabel(account) })}
                      disabled={busy || selectedAccountId === account.id}
                      className="h-9 rounded-xl border border-brand-primary/30 bg-surface-raised px-3 text-xs font-bold text-brand-primary-deep disabled:opacity-50"
                    >
                      {selectedAccountId === account.id ? "Dipilih untuk peran" : "Pilih untuk peran"}
                    </button>
                  ) : null}
                  {account.status === "invited" && usesInvitation && account.principalType === "EMPLOYEE" ? (
                    <button
                      type="button"
                      onClick={() => void sendInvitation(account)}
                      disabled={busy}
                      className="h-9 rounded-xl bg-brand-primary px-3 text-xs font-bold text-brand-foreground disabled:opacity-50"
                    >
                      {account.latestInvitation && !account.latestInvitation.revokedAt ? "Kirim ulang aktivasi" : "Kirim aktivasi"}
                    </button>
                  ) : null}
                  {usesInvitation && account.principalType === "EMPLOYEE" ? (
                    <button
                      type="button"
                      onClick={() => void bukaRiwayatKiriman(account.id)}
                      disabled={busy}
                      className="h-9 rounded-xl border border-border bg-surface-raised px-3 text-xs font-bold text-foreground disabled:opacity-50"
                    >
                      {riwayatKiriman?.accountId === account.id ? "Tutup riwayat kiriman" : "Riwayat kiriman surel"}
                    </button>
                  ) : null}
                  {bolehBuatTautanWhatsApp(account, usesInvitation) ? (
                    <button
                      type="button"
                      onClick={() => void publishWhatsAppLink(account)}
                      disabled={busy}
                      className="h-9 rounded-xl border border-brand-primary/40 bg-surface-raised px-3 text-xs font-bold text-brand-primary-deep disabled:opacity-50"
                    >
                      Buat tautan aktivasi (untuk WhatsApp)
                    </button>
                  ) : null}
                  {account.status === "invited" && !usesInvitation ? (
                    <button
                      type="button"
                      onClick={() => void publishActivationLink(account.id)}
                      disabled={busy}
                      className="h-9 rounded-xl bg-brand-primary px-3 text-xs font-bold text-brand-foreground disabled:opacity-50"
                    >
                      Buat tautan aktivasi
                    </button>
                  ) : null}
                  <select
                    value={account.status}
                    onChange={(event) => void changeStatus(account.id, event.target.value as "invited" | "active" | "suspended" | "inactive")}
                    disabled={busy}
                    className="h-9 rounded-xl border border-border bg-surface px-3 text-xs font-semibold"
                  >
                    <option value="invited">Disiapkan</option>
                    <option value="active">Aktif</option>
                    <option value="suspended">Ditangguhkan</option>
                    <option value="inactive">Nonaktif</option>
                  </select>
                </div>
              ) : null}
            </div>

            {riwayatKiriman?.accountId === account.id ? (
              <RiwayatKirimanSurel mode={riwayatKiriman.mode} kiriman={riwayatKiriman.kiriman} />
            ) : null}

            {account.assignments.length ? (
              <div className="mt-4 flex flex-wrap gap-2">
                {account.assignments.map((assignment) => (
                  <div key={assignment.id} className="flex items-center gap-2 rounded-xl border border-border/70 bg-surface px-3 py-2 text-xs">
                    <span className="font-bold">{assignment.roleName}</span>
                    <span className="text-muted-foreground">· {assignment.scopeType === "unit" ? assignment.organizationalUnitName : SCOPE_LABELS[assignment.scopeType as Scope] ?? assignment.scopeType}</span>
                    {canManageRoles ? (
                      <button type="button" onClick={() => void removeAssignment(assignment.id)} disabled={busy} className="ml-1 font-bold text-danger-ink disabled:opacity-50">Cabut</button>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-4 text-xs text-muted-foreground">Tidak ada peran tambahan.</p>
            )}
            {/* AUTH-015: roles held through a seat, apart from direct grants and not revocable here. */}
            {account.seatRoles?.length ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {account.seatRoles.map((seatRole) => (
                  <div key={`${seatRole.roleKey}-${seatRole.positionKey}`} className="rounded-xl border border-dashed border-border px-3 py-2 text-xs">
                    <span className="font-bold">{seatRole.roleName}</span>
                    <span className="text-muted-foreground"> · dari jabatan {seatRole.kind === "ACTING" ? "Plt " : ""}{seatRole.positionTitle}{seatRole.unitName ? ` (${seatRole.unitName})` : ""}</span>
                    {seatRole.effective ? null : <span className="text-warning-ink"> · belum berlaku sampai akun aktif</span>}
                  </div>
                ))}
              </div>
            ) : null}

            {/* EMP-005 D-15: only a former employee account can be opened again for a while. */}
            {canGrantReactivation && account.principalType === "EMPLOYEE" && account.status !== "suspended" ? (
              <TemporaryReactivationPanel accountId={account.id} />
            ) : null}
          </article>
        ))}
        {data.pagination ? (
          <div className="overflow-hidden rounded-2xl border border-border/70 bg-surface-raised">
            <PaginationBar
              page={data.pagination.page}
              pageSize={data.pagination.pageSize}
              total={data.pagination.total}
              onPageChange={setPage}
            />
          </div>
        ) : null}
      </section>

      <section className="mt-5 rounded-2xl border border-border/70 bg-surface-raised p-5 shadow-[var(--shadow-soft)]">
        <h2 className="text-base font-bold text-brand-heading">Daftar peran</h2>
        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          {data.roles.map((role) => (
            <div key={role.id} className="rounded-xl bg-surface p-4">
              <p className="text-sm font-bold">{role.name}</p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">{role.description ?? "—"}</p>
              <p className="mt-2 text-2xs font-semibold text-brand-primary-deep">{role.permissions.join(" · ") || "Belum ada izin"}</p>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
