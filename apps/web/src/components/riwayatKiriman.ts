/**
 * HUB-IMPL-028 §5 — catatan kiriman surel Akun SQ, dibaca dari panel HC.
 *
 * Yang paling penting di sini adalah kejujuran tentang batasnya: "diserahkan ke Akun SQ" bukan
 * "terkirim". Kebingungan itulah yang membuat kami buta pada kasus 17-18 Desember 2026.
 *
 * HCIS tidak menyimpan apa pun dari ini; isinya sudah tersamar di Akun SQ.
 */

import type { KirimanSurel } from "@/lib/mailDelivery";

export type { KirimanSurel };

export const JENIS: Record<KirimanSurel["kind"], string> = {
  activation: "Tautan aktivasi",
  email_verification: "Verifikasi alamat surel",
  test: "Surel uji",
};

export function kalimatKiriman(kiriman: KirimanSurel): string {
  if (kiriman.transport === "log") return "Mode uji: tidak ada surel yang benar-benar dikirim.";
  if (kiriman.transport === "keycloak") {
    return kiriman.status === "handed_to_keycloak"
      ? "Diserahkan ke Akun SQ untuk dikirim. Akun SQ tidak menyimpan balasan server surat, jadi sampai atau tidaknya tidak terlihat dari sini."
      : "Akun SQ menolak permintaan pengiriman; tidak ada surel yang berangkat.";
  }
  const kode = kiriman.errorCode ? ` (${kiriman.errorCode})` : "";
  if (kiriman.status === "sent") {
    // Dua hal yang berbeda, dan layar ini tidak boleh menyebutnya sama (keluhan owner 22 Des
    // 2026): yang diketahui adalah server surat **kita** menerima surel ini. Apakah ia sampai ke
    // kotak masuk pegawai tidak terlihat dari sini sama sekali -- pada 22 Des 2026 satu surel
    // dijawab 250 OK dan tetap tidak pernah muncul di kotak masuk penerimanya.
    return `Server surat kita menerima surel ini${kode}, lalu meneruskannya. Itu belum berarti sampai ke kotak masuk pegawai: bisa tertahan di server penerima atau masuk folder spam, dan kejadian itu tidak tercatat di mana pun.`;
  }
  if (kiriman.status === "rejected") {
    return `Server surat menolak surel ini${kode}. Alamatnya perlu diperiksa, lalu kirim ulang.`;
  }
  return `Pengiriman tidak berhasil${kode}. Coba kirim ulang; bila terus gagal, server suratnya yang bermasalah.`;
}

/**
 * Warna garis di tepi catatan.
 *
 * `sent` **tidak** hijau. Hijau terbaca "sampai", padahal yang diketahui hanya bahwa server surat
 * kita menerimanya; hijau itulah yang membuat HC berhenti mencari ketika surel tidak sampai.
 *
 * Akibatnya tidak ada catatan kiriman yang hijau sama sekali, dan itu memang benar: satu-satunya
 * bukti sebuah surel sampai adalah tautannya dipakai, dan itu tidak tercatat di sini melainkan di
 * Akun SQ. "baik" dipertahankan di tipenya untuk saat bukti itu kelak dibaca dari sana.
 */
export function nadaKiriman(kiriman: KirimanSurel): "baik" | "belum-pasti" | "buruk" {
  if (kiriman.status === "rejected" || kiriman.status === "failed") return "buruk";
  return "belum-pasti";
}
