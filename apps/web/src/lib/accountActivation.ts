import type { KirimanSurel } from "@/lib/mailDelivery";

import type { InvitationEmailStatus, InvitationHubAccess, InvitationWhatsAppStatus } from "@/lib/adminOrgAccess";
import type { PrincipalType } from "@/types/hcis";

export class AccountActivationApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AccountActivationApiError";
  }
}

async function readJson<T>(response: Response): Promise<T> {
  if (response.ok) return (await response.json()) as T;
  const body = (await response.json().catch(() => null)) as
    | { code?: string; message?: string }
    | null;
  throw new AccountActivationApiError(
    response.status,
    body?.code ?? "ACCOUNT_ACTIVATION_REQUEST_FAILED",
    body?.message ?? "Permintaan aktivasi akun tidak dapat diproses.",
  );
}

export async function prepareBoardAccount(email: string): Promise<{
  id: string;
  email: string;
  principalType: "FOUNDATION_BOARD";
  status: "invited";
}> {
  const response = await fetch("/api/admin/access/board-accounts", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ email }),
  });
  return readJson(response);
}

export async function issueAccountActivation(accountId: string): Promise<{
  activationPath: string;
  expiresAt: string;
}> {
  const response = await fetch(`/api/admin/access/accounts/${accountId}/activation`, {
    method: "POST",
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  return readJson(response);
}

/**
 * Hasil penekanan tombol tautan WhatsApp.
 *
 * `delivery === "handed_to_kirim"`: Kirim sudah **menerima** pesannya (masuk antrean), dan
 * jawabannya **tidak memuat tautan sama sekali** -- keputusan owner 22 Des 2026. Tidak ada yang
 * bisa disalin, dan memang tidak perlu. Diterima Kirim belum berarti sampai ke WhatsApp pegawai.
 *
 * `delivery === "manual"`: pengiriman tidak terjadi; `reason` mengatakan mengapa, dan tautan
 * beserta pesannya ada supaya HC bisa menempelnya sendiri sebagai jalan cadangan.
 */
export type ActivationLinkResult =
  | {
      delivery: "handed_to_kirim";
      expiresAt: string;
      expiresInHours: number;
      maskedPhone: string;
      url?: undefined;
      message?: undefined;
      reason?: undefined;
      reasonCode?: undefined;
    }
  | {
      delivery: "manual";
      expiresAt: string;
      expiresInHours: number;
      maskedPhone: string;
      url: string;
      message: string;
      reason: string;
      reasonCode: string;
    };

/**
 * AUTH-003-WA: satu tautan aktivasi Akun SQ, dikirim sendiri lewat Kirim ke nomor WhatsApp
 * pegawai. Satu pegawai per panggilan; tidak ada jalur massal.
 */
export async function createActivationLink(accountId: string): Promise<ActivationLinkResult> {
  const response = await fetch(`/api/admin/access/accounts/${accountId}/activation-link`, {
    method: "POST",
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  return readJson(response);
}

export interface ActivationInvitationResult {
  invitationId: string;
  emailStatus: InvitationEmailStatus;
  whatsappStatus: Exclude<InvitationWhatsAppStatus, "pending">;
  hubAccess: InvitationHubAccess;
  maskedEmail: string;
  maskedPhone: string | null;
  emailLinkHours: number;
}

/** AUTH-002-INVITE: SQ Hub prepares the Akun SQ, Keycloak e-mails the link, HCIS sends WhatsApp. */
export async function sendActivationInvitation(accountId: string): Promise<ActivationInvitationResult> {
  const response = await fetch(`/api/admin/access/accounts/${accountId}/activation-invitation`, {
    method: "POST",
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  return readJson(response);
}

export async function getActivationPreview(token: string): Promise<{
  maskedEmail: string;
  principalType: Exclude<PrincipalType, "SUPER_ADMIN">;
  expiresAt: string;
}> {
  const response = await fetch("/api/auth/activation/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ token }),
  });
  return readJson(response);
}

export async function activateAccount(
  token: string,
  password: string,
): Promise<{
  status: "active";
  principalType: Exclude<PrincipalType, "SUPER_ADMIN">;
  message: string;
}> {
  const response = await fetch("/api/auth/activation/complete", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ token, password }),
  });
  return readJson(response);
}

/**
 * HUB-IMPL-028 §5: catatan kiriman surel milik Akun SQ, untuk menjawab "kenapa tidak sampai"
 * tanpa membuka cPanel. HCIS hanya meneruskannya; isinya sudah tersamar di Akun SQ.
 */
export async function readMailDeliveries(
  accountId: string,
): Promise<{ mode: string; deliveries: KirimanSurel[] }> {
  const response = await fetch(`/api/admin/access/accounts/${accountId}/mail-deliveries`, {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  return readJson(response);
}

/** AUTH-MON-001: di mana satu akun berdiri pada jalur aktivasi. */
export type ActivationMonitorState = "active" | "waiting" | "expired" | "never_sent" | "blocked";

export interface ActivationMonitorRow {
  accountId: string;
  employeeNumber: string | null;
  employeeName: string | null;
  unitName: string | null;
  status: string;
  state: ActivationMonitorState;
  akunSqPrepared: boolean;
  invitedAt: string | null;
  emailStatus: string | null;
  whatsappStatus: string | null;
  linkIssuedAt: string | null;
  /** Kapan tautan WhatsApp terakhir mati. Tautannya sendiri tidak pernah disimpan maupun dikirim. */
  linkExpiresAt: string | null;
  lastSentAt: string | null;
  activatedAt: string | null;
}

export interface ActivationMonitorResponse {
  rows: ActivationMonitorRow[];
  pagination: { page: number; pageSize: number; total: number; pageCount: number };
  summary: {
    employeesWithAccount: number;
    active: number;
    waiting: number;
    expired: number;
    neverSent: number;
    blocked: number;
    recentlyActive: number;
  };
  recentlyActiveDays: number;
  activationMethod: "link" | "invitation";
  /**
   * AUTH-MON-001: apakah pembacanya boleh mengirim aktivasi. Kepala HC membaca daftar yang sama
   * tanpa memegang `access.manage`; layar tidak menawarkan tombol yang pasti dijawab 403.
   */
  canManage: boolean;
}

export type ActivationMonitorScope = "needs_action" | "recently_active" | "all";

export async function getActivationMonitor(query: {
  scope?: ActivationMonitorScope;
  q?: string;
  page?: number;
  pageSize?: number;
} = {}): Promise<ActivationMonitorResponse> {
  const params = new URLSearchParams();
  if (query.scope) params.set("scope", query.scope);
  if (query.q?.trim()) params.set("q", query.q.trim());
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  const suffix = params.size ? `?${params.toString()}` : "";
  const response = await fetch(`/api/admin/access/activation-monitor${suffix}`, {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  return readJson<ActivationMonitorResponse>(response);
}

/**
 * AUTH-MON-001: satu kalimat per keadaan, yang mengatakan apa yang terjadi dan apa langkah
 * berikutnya. Dipisah dari komponennya supaya bisa diuji tanpa merender apa pun.
 */
export function ringkasanKeadaan(row: ActivationMonitorRow, sekarang: Date = new Date()): string {
  switch (row.state) {
    case "active":
      return row.activatedAt
        ? `Aktif sejak ${tanggalPendek(row.activatedAt)}.`
        : "Aktif. Waktu aktifnya tidak tercatat karena akun ini aktif sebelum pencatatan itu ada.";
    case "blocked":
      return row.status === "suspended"
        ? "Ditangguhkan. Aktivasi tidak berlaku selama masih ditangguhkan."
        : "Nonaktif. Aktivasi tidak berlaku selama masih nonaktif.";
    case "never_sent":
      return "Belum pernah dikirimi apa pun. Tekan Kirim aktivasi untuk menyiapkan Akun SQ-nya.";
    case "expired":
      // "tidak berlaku lagi", bukan "lewat masa berlakunya": undangan juga gugur ketika status
      // akun pernah berubah, dan itu belum tentu soal waktu.
      return "Yang terakhir dikirim sudah tidak berlaku lagi. Kirim ulang, atau buat tautan WhatsApp baru.";
    case "waiting": {
      // `linkExpiresAt` adalah tautan terakhir, hidup atau mati. Sebuah akun bisa "menunggu"
      // karena undangannya masih baru sementara tautannya sudah lama lewat; menyebut tanggal itu
      // akan menyuruh HC mengarahkan pegawai ke tautan yang tidak lagi bisa dibuka.
      const tautanMasihHidup =
        row.linkExpiresAt !== null && new Date(row.linkExpiresAt).getTime() > sekarang.getTime();
      return tautanMasihHidup && row.linkExpiresAt
        ? `Menunggu dibuka. Tautan WhatsApp-nya berlaku sampai ${tanggalPendek(row.linkExpiresAt)}.`
        : "Menunggu dibuka. Undangannya masih berlaku.";
    }
  }
}

function tanggalPendek(iso: string): string {
  return new Date(iso).toLocaleString("id-ID", {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

/** Lewat jalur apa yang terakhir dikirim, dan bagaimana hasilnya. */
export function jalurTerakhir(row: ActivationMonitorRow): string {
  // Tautan WhatsApp dan undangan Akun SQ adalah dua jalur yang berbeda, dan yang menentukan bukan
  // mana yang ada melainkan mana yang paling akhir: HC sering mengirim undangan dulu, lalu tautan.
  const pakaiTautan =
    row.linkIssuedAt !== null && (row.invitedAt === null || row.linkIssuedAt > row.invitedAt);
  if (pakaiTautan) return "Tautan WhatsApp (dikirim sendiri oleh HC)";
  if (row.invitedAt === null) return "—";
  const bagian: string[] = [];
  if (row.emailStatus) bagian.push(`surel ${row.emailStatus}`);
  if (row.whatsappStatus) bagian.push(`WhatsApp ${row.whatsappStatus}`);
  return bagian.length ? `Undangan Akun SQ — ${bagian.join(", ")}` : "Undangan Akun SQ";
}

/** Sudah berapa lama sebuah akun menggantung, dalam hari penuh. */
export function hariMenggantung(row: ActivationMonitorRow, sekarang: Date): number | null {
  const sejak = row.lastSentAt ?? null;
  if (!sejak) return null;
  return Math.floor((sekarang.getTime() - new Date(sejak).getTime()) / 86_400_000);
}

export interface ActivationBadge {
  recentlyActive: number;
  latestActivatedAt: string | null;
  days: number;
}

export async function getActivationBadge(): Promise<ActivationBadge> {
  const response = await fetch("/api/admin/access/activation-monitor/badge", {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  return readJson<ActivationBadge>(response);
}

/** Di mana HC menyimpan aktivasi terakhir yang sudah dilihatnya. Per peramban, per orang. */
export const AKTIVASI_DILIHAT_KEY = "hcis.aktivasi.baru-aktif-dilihat";

/**
 * AUTH-MON-001 bagian 2: tulisan lencana "baru aktif", atau null bila tidak ada yang baru.
 *
 * Yang menentukan padamnya bukan "pernah membuka halaman", melainkan "aktivasi terbaru sudah
 * pernah dilihat". Jadi aktivasi berikutnya menyalakannya lagi, dan membuka halaman berulang kali
 * tidak menyembunyikan apa pun yang belum dilihat.
 */
export function lencanaBaruAktif(info: ActivationBadge | null, dilihat: string | null): string | null {
  if (!info || info.recentlyActive <= 0 || !info.latestActivatedAt) return null;
  if (dilihat && dilihat >= info.latestActivatedAt) return null;
  return `${info.recentlyActive} baru aktif`;
}
