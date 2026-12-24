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

/** ACT-PAR-001: pasangan surel yang dikirim SQ Hub pada permintaan yang sama. */
export interface PasanganSurel {
  status: "sent" | "failed" | "not_applicable" | "unknown";
  maskedEmail: string | null;
}

export type HasilTautan =
  | { delivery: "handed_to_kirim"; maskedPhone: string; expiresAt: string; email?: PasanganSurel }
  | {
      delivery: "manual";
      maskedPhone: string;
      expiresAt: string;
      url: string;
      message: string;
      reason: string;
      email?: PasanganSurel;
    };

/**
 * ACT-PAR-001 — satu kalimat tentang pasangan surelnya.
 *
 * Keputusan owner 24 Des 2026: keduanya dikirim, dan yang dipakai lebih dulu mematikan pasangannya.
 * HC harus melihat keduanya; diam tentang surelnya akan membuat dialog ini terbaca seolah hanya
 * WhatsApp yang dikirim, yang justru keadaan lama.
 *
 * `unknown` sengaja tidak menghasilkan kalimat apa pun: SQ Hub yang menjawab belum mengenal
 * pengiriman paralel, dan menebak-nebak lebih buruk daripada diam.
 */
export function kalimatPasanganSurel(email: PasanganSurel | undefined): string[] {
  if (!email) return [];
  if (email.status === "sent") {
    const ke = email.maskedEmail ? ` ke ${email.maskedEmail}` : "";
    return [
      `Surel aktivasi juga diserahkan ke server surel${ke}. Yang dipakai lebih dulu mengaktifkan akunnya, dan tautan satunya langsung tidak berlaku.`,
    ];
  }
  if (email.status === "failed") {
    // Tanpa menyebut WhatsApp sama sekali: pada cabang "manual", WhatsApp-nya juga belum
    // terkirim, sehingga "hanya WhatsApp yang menjadi jalannya" akan menenangkan HC tentang
    // jalan yang sebenarnya belum ada.
    const ke = email.maskedEmail ? ` ke ${email.maskedEmail}` : "";
    return [`Surel aktivasi${ke} tidak terkirim, jadi tidak ada tautan kedua untuk pegawai ini.`];
  }
  if (email.status === "not_applicable") {
    return ["Akun ini tidak punya alamat surel, jadi tidak ada tautan kedua untuk pegawai ini."];
  }
  // Termasuk `unknown`, dan termasuk status apa pun yang ditambahkan SQ Hub nanti. Diam adalah
  // satu-satunya jawaban yang tidak mungkin salah: sebelumnya status tak dikenal jatuh ke kalimat
  // "akun ini tidak punya alamat surel" -- sebuah pernyataan tentang data pegawai yang bisa
  // membuat HC pergi menyunting berkas yang sebenarnya lengkap.
  return [];
}

/**
 * ACT-PAR-001 — kalimat tentang tautan mana yang gugur oleh penekanan tombol ini.
 *
 * Sejak pengiriman paralel, SQ Hub hanya mencabut tautan **di saluran yang sama**; pasangan
 * surelnya justru harus tetap hidup. Tetapi SQ Hub yang belum dirilis masih mencabut semuanya,
 * dan keadaan itulah yang terbaca sebagai `unknown`. Jadi klaimnya dipersempit hanya ketika
 * jawabannya membuktikan SQ Hub sudah mengenal pengiriman paralel.
 */
export function kalimatPencabutan(email: PasanganSurel | undefined): string {
  const tahu = email && email.status !== "unknown";
  return tahu
    ? "Tautan WhatsApp lain untuk pegawai ini, bila ada, sudah tidak berlaku."
    : "Tautan lain untuk pegawai ini, bila ada, sudah tidak berlaku.";
}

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
  if (hasil.delivery === "handed_to_kirim") {
    return {
      nada: "berhasil",
      judul: `Tautan aktivasi diserahkan ke Kirim untuk ${nama}`,
      kalimat: [
        // Bukan "terkirim". Yang diketahui hanyalah Kirim menerima antreannya; sampai atau
        // tidaknya ke WhatsApp pegawai tidak terlihat dari HCIS sama sekali. Ini aturan yang
        // sama dengan jalur surel, dan tidak boleh longgar hanya karena WhatsApp terasa pasti.
        `Kirim menerima pesannya untuk nomor ${hasil.maskedPhone} dan akan mengirimkannya.`,
        "Diterima Kirim belum berarti sampai ke WhatsApp pegawai: nomor yang tidak terdaftar di WhatsApp atau perangkat Kirim yang sedang mati membuat pesannya terbuang tanpa pemberitahuan.",
        `Tautan berlaku sampai ${waktuPanjang(hasil.expiresAt)} dan hanya bisa dipakai satu kali.`,
        "Tautannya tidak ditampilkan di sini: ia kredensial, dan tidak perlu melewati tangan siapa pun.",
        ...kalimatPasanganSurel(hasil.email),
        kalimatPencabutan(hasil.email),
      ],
      langkah: "Tidak ada yang perlu Anda salin. Bila pegawai mengatakan pesannya tidak datang, tanyakan ke Admin Platform apakah Kirim benar-benar mengirimkannya sebelum menekan tombol ini lagi — tiap penekanan menggugurkan tautan sebelumnya.",
    };
  }
  return {
    nada: "perhatian",
    judul: `Tautan untuk ${nama} dibuat, tetapi belum terkirim`,
    kalimat: [
      hasil.reason,
      `Nomor tujuan: ${hasil.maskedPhone}.`,
      `Tautan berlaku sampai ${waktuPanjang(hasil.expiresAt)} dan hanya bisa dipakai satu kali.`,
      ...kalimatPasanganSurel(hasil.email),
      kalimatPencabutan(hasil.email),
    ],
    langkah: "Salin pesan di bawah dan kirimkan sendiri lewat WhatsApp, hanya ke nomor pegawai itu.",
  };
}

/**
 * Satu kalimat tentang pemberitahuan WhatsApp undangan, atau tidak sama sekali.
 *
 * Yang berhasil pun disebut, supaya HC tahu dua saluran dicoba. Yang gagal wajib disebut: tanpa
 * ini dialognya bernada "berhasil" dan diam tentang saluran yang justru paling bisa diandalkan.
 */
/** Status yang berarti pegawai tidak menerima pemberitahuan WhatsApp apa pun. */
const WHATSAPP_UNDANGAN_GAGAL = new Set(["failed", "no_phone", "not_allowlisted", "skipped"]);

function kalimatWhatsAppUndangan(status: string | null | undefined, maskedPhone: string | null | undefined): string[] {
  if (!status) return [];
  const ke = maskedPhone ? ` ke ${maskedPhone}` : "";
  const teks: Record<string, string> = {
    sent: `Pemberitahuan WhatsApp juga diserahkan ke Kirim${ke}.`,
    dry_run: "Pemberitahuan WhatsApp hanya dicatat (mode uji), tidak dikirim sungguhan.",
    no_phone: "Pemberitahuan WhatsApp tidak dikirim: nomor HP pegawai kosong atau bukan nomor Indonesia yang valid.",
    not_allowlisted: "Pemberitahuan WhatsApp tidak dikirim: NIP pegawai belum ada di daftar penerima yang diizinkan.",
    failed: "Pemberitahuan WhatsApp GAGAL dikirim, jadi pegawai hanya bisa tahu lewat surel.",
    skipped: "Pemberitahuan WhatsApp tidak dikirim karena surelnya gagal.",
    pending: "Pemberitahuan WhatsApp masih diproses.",
  };
  const kalimat = teks[status];
  return kalimat ? [kalimat] : [];
}

/** Hasil tombol Kirim aktivasi (surel lewat Akun SQ). */
export function isiDialogUndangan(input: {
  nama: string;
  emailStatus: string;
  maskedEmail: string;
  emailLinkHours: number;
  hubAccess: string;
  /** Status pemberitahuan WhatsApp undangan; `null` bila jawabannya tidak membawanya. */
  whatsappStatus?: string | null;
  maskedPhone?: string | null;
}): IsiDialog {
  // Peringatan ini mendahului segalanya: surel boleh saja terkirim rapi, tetapi orangnya tetap
  // tidak bisa masuk sampai Admin Platform mengembalikan aksesnya di Admin SQ.
  // Panel lama menyebut status WhatsApp undangan; dialog yang diam soal itu akan bernada
  // "berhasil" sementara pemberitahuannya gagal, dan HC baru tahu nanti dari baris akunnya.
  const wa = kalimatWhatsAppUndangan(input.whatsappStatus, input.maskedPhone);
  // Centang hijau di samping "WhatsApp GAGAL" adalah konflasi yang sama dengan yang diperbaiki di
  // tempat lain: satu saluran berhasil tidak membuat hasilnya berhasil seluruhnya.
  const waGagal = WHATSAPP_UNDANGAN_GAGAL.has(input.whatsappStatus ?? "");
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
        ...wa,
      ],
      langkah: "Minta Admin Platform memeriksa Akun SQ orang ini lebih dulu.",
    };
  }
  if (input.emailStatus === "not_needed") {
    return {
      nada: dicabut.length > 0 || waGagal ? "perhatian" : "berhasil",
      judul: `Akun SQ ${input.nama} sudah siap`,
      kalimat: [...dicabut, "Akun SQ pegawai ini sudah punya kata sandi, jadi tidak ada surel yang perlu dikirim.", ...wa],
      langkah: "Akun menjadi Aktif otomatis saat pegawai pertama kali masuk HCIS.",
    };
  }
  return {
    nada: dicabut.length > 0 || waGagal ? "perhatian" : "berhasil",
    judul: `Aktivasi untuk ${input.nama} dikirim`,
    kalimat: [
      ...dicabut,
      // Dikatakan apa adanya: yang diketahui HCIS adalah server surat menerimanya, bukan bahwa
      // surel itu sampai ke kotak masuk pegawai. Keduanya tidak sama, dan menyebutnya sama
      // membuat HC menunggu sesuatu yang mungkin tidak pernah datang.
      `Surel aktivasi diserahkan ke server surat untuk ${input.maskedEmail}. Diterima server surat belum tentu sampai ke kotak masuk pegawai.`,
      `Tautan di dalamnya berlaku ${input.emailLinkHours} jam.`,
      ...wa,
    ],
    langkah: "Bila dalam beberapa menit surelnya tidak sampai, pakai Buat tautan WhatsApp: tautannya dikirim langsung ke nomor pegawai.",
  };
}
