/**
 * AUTH-003-WA §Dialog hasil — apa yang dikatakan dialog hasil aktivasi.
 *
 * Keputusan owner 22 Des 2026, kata-katanya: "kalau di desktop masih munculnya di atas, bukan pop
 * up". Hasil yang muncul di puncak halaman tidak terlihat oleh HC yang sudah menggulir jauh ke
 * bawah, dan ia menyimpulkan tombolnya tidak berbuat apa-apa -- keluhan yang sama sudah pernah ia
 * sampaikan. Jawabannya: hasil berdiri di tengah layar dan harus ditutup.
 *
 * Teksnya dipisahkan dari komponennya supaya dapat diuji tanpa DOM: repo ini tidak memakai jsdom.
 */

export type HasilTautan =
  | { delivery: "sent"; maskedPhone: string; expiresAt: string }
  | {
      delivery: "manual";
      maskedPhone: string;
      expiresAt: string;
      url: string;
      message: string;
      reason: string;
    };

export interface IsiDialog {
  nada: "berhasil" | "perhatian" | "gagal";
  judul: string;
  /** Kalimat-kalimat utama, berurutan. */
  kalimat: string[];
  /** Apa yang harus dilakukan HC berikutnya; null bila tidak ada. */
  langkah: string | null;
}

function waktuPanjang(iso: string): string {
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "long", timeStyle: "short", timeZone: "Asia/Jakarta",
  }).format(new Date(iso));
}

/**
 * Hasil tombol tautan WhatsApp.
 *
 * Pada jalur berhasil tidak ada tautan yang ditampilkan, dan dialog mengatakan alasannya: ia
 * kredensial, dan pegawai sudah memegangnya. Tanpa kalimat itu HC akan mencari kotak salin yang
 * dulu selalu muncul dan mengira ada yang salah.
 */
export function isiDialogTautan(nama: string, hasil: HasilTautan): IsiDialog {
  if (hasil.delivery === "sent") {
    return {
      nada: "berhasil",
      judul: `Tautan aktivasi terkirim ke ${nama}`,
      kalimat: [
        `Dikirim lewat WhatsApp ke ${hasil.maskedPhone}.`,
        `Berlaku sampai ${waktuPanjang(hasil.expiresAt)} dan hanya bisa dipakai satu kali.`,
        "Tautannya tidak ditampilkan di sini: ia kredensial, dan pegawai sudah menerimanya sendiri.",
        "Tautan lain untuk pegawai ini, bila ada, sudah tidak berlaku.",
      ],
      langkah: "Tidak ada yang perlu Anda salin atau kirim.",
    };
  }
  return {
    nada: "perhatian",
    judul: `Tautan untuk ${nama} dibuat, tetapi belum terkirim`,
    kalimat: [
      hasil.reason,
      `Nomor tujuan: ${hasil.maskedPhone}.`,
      `Tautan berlaku sampai ${waktuPanjang(hasil.expiresAt)} dan hanya bisa dipakai satu kali.`,
      "Tautan lain untuk pegawai ini, bila ada, sudah tidak berlaku.",
    ],
    langkah: "Salin pesan di bawah dan kirimkan sendiri lewat WhatsApp, hanya ke nomor pegawai itu.",
  };
}

/** Hasil tombol Kirim aktivasi (surel lewat Akun SQ). */
export function isiDialogUndangan(input: {
  nama: string;
  emailStatus: string;
  maskedEmail: string;
  emailLinkHours: number;
  hubAccess: string;
}): IsiDialog {
  // Peringatan ini mendahului segalanya: surel boleh saja terkirim rapi, tetapi orangnya tetap
  // tidak bisa masuk sampai Admin Platform mengembalikan aksesnya di Admin SQ.
  const dicabut = input.hubAccess === "revoked"
    ? ["Akses HCIS orang ini di Admin SQ pernah dicabut. Admin Platform perlu memberi akses lagi sebelum ia bisa masuk."]
    : [];
  if (input.emailStatus === "failed") {
    return {
      nada: "gagal",
      judul: `Aktivasi ${input.nama} GAGAL — ia belum bisa masuk`,
      kalimat: [
        ...dicabut,
        `Akun SQ tidak dapat mengirim surel aktivasi ke ${input.maskedEmail}.`,
        // Mengirim ulang menempuh jalan yang sama dan gagal dengan cara yang sama.
        "Mengirim ulang kemungkinan besar gagal dengan cara yang sama.",
        "Jangan menyetel akun ini Aktif sebagai jalan pintas: itu tidak memberinya kata sandi, jadi ia tetap tidak bisa masuk.",
      ],
      langkah: "Minta Admin Platform memeriksa Akun SQ orang ini lebih dulu.",
    };
  }
  if (input.emailStatus === "not_needed") {
    return {
      nada: dicabut.length > 0 ? "perhatian" : "berhasil",
      judul: `Akun SQ ${input.nama} sudah siap`,
      kalimat: [...dicabut, "Akun SQ pegawai ini sudah punya kata sandi, jadi tidak ada surel yang perlu dikirim."],
      langkah: "Akun menjadi Aktif otomatis saat pegawai pertama kali masuk HCIS.",
    };
  }
  return {
    nada: dicabut.length > 0 ? "perhatian" : "berhasil",
    judul: `Aktivasi untuk ${input.nama} dikirim`,
    kalimat: [
      ...dicabut,
      // Dikatakan apa adanya: yang diketahui HCIS adalah server surat menerimanya, bukan bahwa
      // surel itu sampai ke kotak masuk pegawai. Keduanya tidak sama, dan menyebutnya sama
      // membuat HC menunggu sesuatu yang mungkin tidak pernah datang.
      `Surel aktivasi diserahkan ke server surat untuk ${input.maskedEmail}. Diterima server surat belum tentu sampai ke kotak masuk pegawai.`,
      `Tautan di dalamnya berlaku ${input.emailLinkHours} jam.`,
    ],
    langkah: "Bila dalam beberapa menit surelnya tidak sampai, pakai Buat tautan WhatsApp: tautannya dikirim langsung ke nomor pegawai.",
  };
}
