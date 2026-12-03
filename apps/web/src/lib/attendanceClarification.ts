/**
 * ATT-006-UX3: satu sumber kebenaran untuk klarifikasi kehadiran pegawai.
 *
 * Sebelum ini dua layar memegang aturannya sendiri: `/app/attendance` menolak membuka formulir
 * kecuali tanggalnya ada di Riwayat 30 hari **dan** berstatus terlambat/belum lengkap/tidak hadir,
 * sedangkan `/app/attendance/clock` membukanya untuk hari ini tanpa syarat apa pun. Dua gerbang
 * untuk satu fungsi: pegawai yang lupa scan hari ini ditolak di satu layar dan diterima di layar
 * lain, padahal server menerima keduanya.
 *
 * Aturan server hanyalah jendela tanggal (`apps/api/src/modules/attendance/manual-correction-window.ts`:
 * hari ini sampai `CLARIFICATION_LOOKBACK_DAYS` hari ke belakang); status sama sekali tidak dipakai.
 * Maka hanya satu aturan yang tersisa di sini, `clarificationWindowOpen`, dan kedua layar
 * memakainya. Penyaringan menurut status dihapus: jam yang salah pada hari berstatus "Hadir" pun
 * sah diklarifikasi, dan server memang menerimanya.
 */

/** Sama dengan `CLARIFICATION_LOOKBACK_DAYS` di API. */
export const CLARIFICATION_LOOKBACK_DAYS = 7;

/** Nilai `?klarifikasi=` yang berarti "hari kerja hari ini", dipakai tautan lama dari Clock In/Out. */
export const CLARIFICATION_TODAY_PARAM = "hari-ini";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function shiftDays(value: string, days: number) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * Tanggal yang dimaksud sebuah nilai `?klarifikasi=`. `hari-ini` dipetakan ke `today` agar tautan
 * lama tetap hidup; nilai yang bukan tanggal menghasilkan `null` sehingga pop-up tidak dibuka.
 */
export function resolveClarificationDate(raw: string | null, today: string): string | null {
  if (!raw) return null;
  if (raw === CLARIFICATION_TODAY_PARAM) return today;
  return ISO_DATE.test(raw) ? raw : null;
}

/** Aturan sebenarnya: hari ini sampai 7 hari ke belakang, persis seperti yang server terima. */
export function clarificationWindowOpen(workDate: string, today: string): boolean {
  return workDate <= today && workDate >= shiftDays(today, -CLARIFICATION_LOOKBACK_DAYS);
}

/** Satu pintu masuk klarifikasi: bagian Pengajuan pada Kehadiran. */
export const CLARIFICATION_ENTRY_HREF = "/app/attendance#pengajuan";

/** Tautan yang membuka formulir klarifikasi satu tanggal di pintu masuk itu. */
export function clarificationHref(workDate: string): string {
  return `/app/attendance?klarifikasi=${encodeURIComponent(workDate)}#pengajuan`;
}
