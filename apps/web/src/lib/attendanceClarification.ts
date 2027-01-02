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
 *
 * ATT-011 §10.2a (keputusan owner 2027-01-02): server kini juga menolak hari libur dan tanggal
 * tanpa jadwal kerja (`CLARIFICATION_DAY_OFF`). Layar membaca keadaan jadwal yang dikirim server
 * untuk tanggal itu lewat `clarificationDayOpen` supaya tidak menawarkan tombol yang pasti ditolak;
 * aturannya sendiri tetap milik server.
 */

/** Sama dengan `CLARIFICATION_LOOKBACK_DAYS` di API. */
export const CLARIFICATION_LOOKBACK_DAYS = 7;

/** Nilai `?klarifikasi=` yang berarti "hari kerja hari ini", dipakai tautan lama dari Clock In/Out. */
export const CLARIFICATION_TODAY_PARAM = "hari-ini";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Tanggal kalender yang benar-benar ada. Pola `ISO_DATE` saja meloloskan 2026-11-31, dan karena
 * jendela klarifikasi dibandingkan sebagai string, tanggal itu lolos ke formulir: judul pop-up
 * menampilkan "1 Des" (JavaScript menggulungnya) sementara yang dikirim tetap 2026-11-31, dan
 * server menolaknya saat dicor ke `date`.
 */
function realDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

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
  return realDate(raw) ? raw : null;
}

/** Aturan sebenarnya: hari ini sampai 7 hari ke belakang, persis seperti yang server terima. */
export function clarificationWindowOpen(workDate: string, today: string): boolean {
  return workDate <= today && workDate >= shiftDays(today, -CLARIFICATION_LOOKBACK_DAYS);
}

/**
 * Hari libur atau tanggal tanpa jadwal (`off`) tidak dapat diklarifikasi. Keadaan yang belum
 * diketahui layar (`undefined`) dibiarkan terbuka: server yang memutuskan saat formulir dikirim.
 */
export function clarificationDayOpen(scheduleState: "scheduled" | "off" | "configuration_error" | undefined): boolean {
  return scheduleState !== "off";
}

/** Tautan yang membuka formulir klarifikasi satu tanggal di satu-satunya pintu masuknya. */
export function clarificationHref(workDate: string): string {
  return `/app/attendance?klarifikasi=${encodeURIComponent(workDate)}#pengajuan`;
}
