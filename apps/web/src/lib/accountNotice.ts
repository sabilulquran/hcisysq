/**
 * SQ-GATE §5 (SQ Hub HUB-IMPL-025): the one-time notice that the Akun SQ account in this browser
 * changed and HCIS followed it. The server sets `hcis_kabar_akun=1` at the callback, readable by
 * the page because it carries nothing but `1` — never a name, never an identifier.
 */

export const ACCOUNT_NOTICE_COOKIE_NAME = "hcis_kabar_akun";
/** §5: the notice goes away on its own after this long. */
export const ACCOUNT_NOTICE_VISIBLE_MS = 8_000;

export function hasAccountNotice(cookieHeader: string | undefined | null): boolean {
  if (!cookieHeader) return false;
  return cookieHeader
    .split(";")
    .map((chunk) => chunk.trim())
    .some((chunk) => chunk === `${ACCOUNT_NOTICE_COOKIE_NAME}=1`);
}

/** Shown once: the cookie is dropped as soon as the page has read it. */
export function clearAccountNoticeCookie(): void {
  if (typeof document === "undefined") return;
  document.cookie = `${ACCOUNT_NOTICE_COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax`;
}

export function accountNoticeText(application = "HCIS"): string {
  return `Akun SQ di peramban ini berganti, jadi ${application} mengikutinya.`;
}

/**
 * §5: the notice may name the person and nothing else. Given no directory name it says so
 * plainly rather than reaching for a username, an e-mail, a NIP or a NIK.
 */
export function accountNoticeTitle(directoryName: string | null): string {
  return directoryName ? `Anda sekarang masuk sebagai ${directoryName}.` : "Akun yang dipakai di peramban ini berganti.";
}
