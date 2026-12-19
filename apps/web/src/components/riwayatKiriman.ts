/**
 * HUB-IMPL-028 §5 — catatan kiriman surel Akun SQ, dibaca dari panel HC.
 *
 * Yang paling penting di sini adalah kejujuran tentang batasnya: "diserahkan ke Akun SQ" bukan
 * "terkirim". Kebingungan itulah yang membuat kami buta pada kasus 17-18 Desember 2026.
 *
 * HCIS tidak menyimpan apa pun dari ini; isinya sudah tersamar di Akun SQ.
 */

export interface KirimanSurel {
  id: string;
  kind: "activation" | "email_verification" | "test";
  toMasked: string;
  transport: "smtp" | "keycloak" | "log";
  status: "sent" | "rejected" | "failed" | "handed_to_keycloak";
  serverReply: string | null;
  errorCode: string | null;
  occurredAt: string;
}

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
    return `Server surat menerima surel ini${kode}. Diterima server bukan berarti sudah dibaca pegawai; bisa jadi masuk folder spam.`;
  }
  if (kiriman.status === "rejected") {
    return `Server surat menolak surel ini${kode}. Alamatnya perlu diperiksa, lalu kirim ulang.`;
  }
  return `Pengiriman tidak berhasil${kode}. Coba kirim ulang; bila terus gagal, server suratnya yang bermasalah.`;
}

export function nadaKiriman(kiriman: KirimanSurel): "baik" | "belum-pasti" | "buruk" {
  if (kiriman.status === "rejected" || kiriman.status === "failed") return "buruk";
  if (kiriman.transport === "keycloak" || kiriman.transport === "log") return "belum-pasti";
  return "baik";
}
