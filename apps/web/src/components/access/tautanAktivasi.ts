/**
 * AUTH-003-WA — tautan dan pesan aktivasi, pada jalur cadangan salin-manual saja.
 *
 * Sejak keputusan owner 22 Des 2026 tautannya dikirim sendiri lewat Kirim, dan pada jalur itu ia
 * tidak pernah sampai ke peramban. Bentuk ini hanya terisi ketika pengiriman gagal.
 */

export type TautanAktivasi = {
  accountId: string;
  url: string;
  expiresAt: string;
  /** Teks WhatsApp siap kirim, atau null untuk tautan HCIS lokal. */
  message: string | null;
  maskedPhone: string | null;
};
