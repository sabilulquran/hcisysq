/**
 * SVC-001: keadaan tiap layanan pegawai, dibaca dari server.
 *
 * Katalog di `employeeServices.ts` memegang nama, penjelasan, dan tautan — hal-hal yang memang
 * milik layar. Apakah sebuah layanan benar-benar terbuka adalah aturan bisnis dan tetap tinggal di
 * server (AGENTS.md §4); berkas ini hanya membacanya. Layanan yang tidak disebut server terbaca
 * terbuka, jadi kegagalan permintaan ini tidak pernah mengunci apa pun secara keliru.
 *
 * Satu pengecualian (REWARD-001 R-20): kartu yang di katalog bertanda `awaitsServer` baru digambar
 * setelah server menjawab, dan tidak digambar bila jawabannya `HIDDEN`. Tanpa itu kartu yang
 * sedang disembunyikan akan berkedip muncul sebelum jawaban tiba, atau muncul saat permintaan gagal.
 */
export type EmployeeServiceState = "LOCKED" | "LIMITED" | "HIDDEN";

export interface EmployeeServiceStatus {
  key: string;
  state: EmployeeServiceState;
  code: string;
  /** Untuk pegawai: apa yang belum dapat dilakukan. */
  message: string;
  /** Untuk HC: apa yang membuka layanan ini. */
  requirement: string;
}

export type EmployeeServiceStatusMap = Record<string, EmployeeServiceStatus | undefined>;

export interface EmployeeServiceAnswer {
  /** `false` selama server belum menjawab, atau bila permintaannya gagal. */
  answered: boolean;
  statuses: EmployeeServiceStatusMap;
}

export const unansweredEmployeeServices: EmployeeServiceAnswer = { answered: false, statuses: {} };

export async function readEmployeeServices(): Promise<EmployeeServiceAnswer> {
  const response = await fetch("/api/me/services", {
    credentials: "include",
    headers: { Accept: "application/json" },
  }).catch(() => null);
  if (!response?.ok) return unansweredEmployeeServices;
  const body = await response.json().catch(() => null) as { services?: EmployeeServiceStatus[] } | null;
  if (!Array.isArray(body?.services)) return unansweredEmployeeServices;
  const statuses: EmployeeServiceStatusMap = {};
  for (const service of body.services) statuses[service.key] = service;
  return { answered: true, statuses };
}

export async function getEmployeeServiceStatuses(): Promise<EmployeeServiceStatusMap> {
  return (await readEmployeeServices()).statuses;
}

/**
 * Apakah kartu sebuah layanan digambar. Keputusannya milik server: `HIDDEN` menyembunyikan, dan
 * kartu bertanda `awaitsServer` menunggu jawaban itu lebih dulu.
 */
export function isEmployeeServiceShown(
  service: { key: string; awaitsServer?: boolean },
  answer: EmployeeServiceAnswer,
): boolean {
  if (answer.statuses[service.key]?.state === "HIDDEN") return false;
  return answer.answered || service.awaitsServer !== true;
}

export function employeeServiceStatusLabel(status: EmployeeServiceStatus | undefined) {
  if (!status) return null;
  return status.state === "LIMITED" ? "Sebagian dibuka" : "Belum dibuka";
}
