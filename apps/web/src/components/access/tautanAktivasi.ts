/**
 * AUTH-003-WA — tautan dan pesan aktivasi siap kirim.
 */

export type TautanAktivasi = {
  accountId: string;
  url: string;
  expiresAt: string;
  /** Teks WhatsApp siap kirim, atau null untuk tautan HCIS lokal. */
  message: string | null;
  maskedPhone: string | null;
};

/**
 * Tanda satu kejadian "tautan dibuat", untuk `useSorotHasil`.
 *
 * Alamatnya memuat token yang selalu baru, jadi tekanan kedua pada pegawai yang sama pun bertanda
 * lain — dan memang harus terlihat, karena tekanan itu menggugurkan tautan sebelumnya.
 */
export function tandaTautan(tautan: TautanAktivasi | null): string | null {
  return tautan ? `${tautan.accountId}|${tautan.url}` : null;
}
