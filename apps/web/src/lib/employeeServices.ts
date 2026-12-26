import { QURAN_APP_URL } from "@/lib/sqCore";

export type EmployeeServiceStage = "available" | "discovery" | "planned" | "deferred";

export type EmployeeServiceCategory =
  | "time-attendance"
  | "leave"
  | "tasks"
  | "finance"
  | "development"
  | "employee-services"
  | "information";

export interface EmployeeServiceDefinition {
  key: string;
  label: string;
  description: string;
  featureIds: string[];
  stage: EmployeeServiceStage;
  category: EmployeeServiceCategory;
  href: string;
  details?: string[];
}

export const employeeServiceCategories: Array<{
  key: EmployeeServiceCategory;
  label: string;
  description: string;
}> = [
  { key: "time-attendance", label: "Waktu & Kehadiran", description: "Kehadiran harian, jadwal kerja, shift, dan tindak lanjut waktu kerja." },
  { key: "leave", label: "Cuti", description: "Pengajuan cuti, izin, dan informasi saldo hak cuti." },
  { key: "tasks", label: "Tugas & Persetujuan", description: "Hal yang memerlukan keputusan atau tindakan Anda." },
  { key: "finance", label: "Keuangan Saya", description: "Dokumen kompensasi dan layanan finansial pegawai." },
  { key: "development", label: "Kinerja & Pengembangan", description: "Kinerja, KPI, pelatihan, dan catatan pembelajaran." },
  { key: "employee-services", label: "Layanan Pegawai", description: "Administrasi pribadi, perjalanan, aset, dan fasilitas kerja." },
  { key: "information", label: "Informasi", description: "Pengumuman, notifikasi, dan pengingat organisasi." },
];

export const employeeServices: EmployeeServiceDefinition[] = [
  // ATT-006-UX3: Kehadiran, "Jadwal & Shift" dan "Keterlambatan" dulu tiga kartu yang membuka
  // halaman yang sama persis. Ketiganya menjadi satu kartu; kuncinya tetap dikenali lewat
  // `employeeServiceAliases`, jadi tautan dan penanda lama tidak putus.
  {
    key: "attendance", label: "Kehadiran Saya",
    description: "Riwayat jam masuk dan keluar, jadwal dua minggu, hasil keterlambatan, dan pengajuan Anda.",
    featureIds: ["ATT-001", "ATT-003", "ATT-007"], stage: "available", category: "time-attendance", href: "/app/attendance",
  },
  {
    key: "clock-in", label: "Clock In/Out",
    description: "Presensi dari HP dengan GPS dan foto langsung dari kamera.",
    featureIds: ["ATT-006"], stage: "available", category: "time-attendance", href: "/app/attendance/clock",
  },
  {
    key: "work-arrangements", label: "Tugas Luar, WFH & Ubah Jadwal",
    description: "Ubah cara atau jadwal kerja Anda sendiri: tugas di luar lokasi, WFH/WFA, atau penggantian shift tanpa rekan.",
    featureIds: ["ATT-015"], stage: "available", category: "time-attendance", href: "/app/attendance/arrangements",
  },
  {
    key: "shift-swap", label: "Tukar Shift dengan Rekan",
    description: "Bertukar shift dengan rekan satu unit pada tanggal yang sama; rekan menyetujui lebih dulu, lalu Human Capital.",
    featureIds: ["ATT-008"], stage: "available", category: "time-attendance", href: "/app/attendance/shift-swap",
  },
  {
    key: "attendance-clarification", label: "Klarifikasi Kehadiran",
    description: "Jelaskan atau usulkan perbaikan jam pada hari ini dan 7 hari sebelumnya.",
    featureIds: ["ATT-002"], stage: "available", category: "time-attendance", href: "/app/attendance#clarifications",
  },
  {
    key: "overtime", label: "Lembur Saya",
    description: "Ajukan lembur Anda sendiri dan jawab perintah lembur dari atasan. Persetujuan lembur tim ada di menu Tugas.",
    featureIds: ["ATT-007"], stage: "available", category: "time-attendance", href: "/app/attendance#overtime",
  },
  {
    key: "leave", label: "Cuti & Izin",
    description: "Ajukan dan pantau cuti serta izin yang tersedia untuk Anda.",
    featureIds: ["LEAVE-001"], stage: "available", category: "leave", href: "/app/leave",
  },
  {
    key: "leave-balance", label: "Saldo Cuti",
    description: "Lihat hak dan saldo cuti yang berlaku untuk Anda.",
    featureIds: ["LEAVE-002"], stage: "available", category: "leave", href: "/app/leave",
  },
  {
    key: "approvals", label: "Persetujuan",
    description: "Tindak lanjuti pengajuan yang membutuhkan keputusan Anda.",
    featureIds: ["APR-001"], stage: "available", category: "tasks", href: "/app/approvals",
  },
  {
    key: "payslips", label: "Slip Gaji",
    description: "Baca slip gaji yang sudah diterbitkan untuk akun Anda.",
    featureIds: ["PAY-002"], stage: "available", category: "finance", href: "/app/payslips",
  },
  {
    key: "reimbursement", label: "Reimbursement",
    description: "Klaim penggantian biaya kerja dengan bukti, dibayar Keuangan di luar slip gaji.",
    featureIds: ["REIMB-001"], stage: "available", category: "finance", href: "/app/reimbursements",
  },
  {
    key: "trip-advances", label: "Uang Muka Dinas",
    description: "Uang muka dan uang harian perjalanan dinas, beserta pertanggungjawabannya.",
    featureIds: ["TRIP-002"], stage: "available", category: "finance", href: "/app/trip-advances",
  },
  {
    key: "loan", label: "Pinjaman",
    description: "Ajukan pinjaman tanpa bunga dan pantau cicilan serta sisanya.",
    featureIds: ["LOAN-001"], stage: "available", category: "finance", href: "/app/loans",
  },
  {
    key: "performance", label: "Kinerja / KPI",
    description: "Penilaian diri, hasil penilaian kinerja, dan riwayatnya.",
    featureIds: ["PERF-001"], stage: "available", category: "development", href: "/app/performance",
  },
  {
    key: "training", label: "Pelatihan",
    description: "Jadwal pelatihan, riwayat, sertifikat, dan jam pelatihan Anda.",
    featureIds: ["TRAIN-001"], stage: "available", category: "development", href: "/app/training",
  },
  {
    key: "rewards", label: "Penghargaan",
    description: "Penerima penghargaan tilawah bulanan, riwayat penghargaan, dan sertifikat Anda.",
    featureIds: ["REWARD-001"], stage: "available", category: "development", href: "/app/rewards",
  },
  {
    key: "quran", label: "Al-Qur'an",
    description: "Buka aplikasi Al-Qur'an untuk membaca, menandai bacaan, dan melihat papan skor.",
    featureIds: ["REWARD-001"], stage: "available", category: "development", href: QURAN_APP_URL,
  },
  {
    key: "committees", label: "Kepanitiaan Saya",
    description: "Kepanitiaan yang Anda ikuti, susunan panitia, dan SK penetapannya.",
    featureIds: ["ORG-012"], stage: "available", category: "development", href: "/app/committees",
  },
  {
    key: "profile-change", label: "Profil Saya",
    description: "Profil kepegawaian lengkap, usulan perubahan data, dokumen pribadi per jenis, serta Perjanjian Kerja dan SK.",
    featureIds: ["EMP-013", "EMP-003", "EMP-011"], stage: "available", category: "employee-services", href: "/app/profile",
  },
  {
    key: "my-position", label: "Jabatan Saya",
    description: "Kedudukan Anda pada bagan organisasi, atasan dan rekan kerja, serta ukuran penilaian jabatan Anda.",
    featureIds: ["ORG-017"], stage: "available", category: "employee-services", href: "/app/my-position",
  },
  {
    key: "organization-chart", label: "Bagan Organisasi",
    description: "Seluruh unit dan jabatan yayasan, dengan jalur Anda sendiri dan unduhan gambarnya.",
    featureIds: ["ORG-017"], stage: "available", category: "employee-services", href: "/app/organization",
  },
  {
    key: "documents", label: "Dokumen",
    description: "Surat keterangan dan dokumen kepegawaian.",
    featureIds: ["DOC-001", "DOC-002"], stage: "available", category: "employee-services", href: "/app/documents",
  },
  {
    key: "letters", label: "Nomor Surat",
    description: "Ambil nomor surat keluar unit atau panitia bila Anda diberi akses oleh Human Capital.",
    featureIds: ["DOC-003"], stage: "available", category: "employee-services", href: "/app/letters",
  },
  {
    key: "meeting-calendar", label: "Kalender & Rapat",
    description: "Kalender rapat yayasan, cuti, dan dinas; undang rekan rapat tanpa jadwal bentrok.",
    featureIds: ["CAL-001"], stage: "available", category: "employee-services", href: "/app/calendar",
  },
  {
    key: "business-travel", label: "Perjalanan Dinas",
    description: "Ajukan dan pantau perjalanan atau penugasan dinas.",
    featureIds: ["TRIP-001"], stage: "available", category: "employee-services", href: "/app/trips",
  },
  {
    key: "checklists", label: "Tugas Checklist",
    description: "Tugas untuk Anda dari checklist pegawai baru, serah terima jabatan, atau pegawai keluar.",
    featureIds: ["EMP-014"], stage: "available", category: "employee-services", href: "/app/checklists",
  },
  {
    key: "assets", label: "Asset Saya",
    description: "Lihat aset organisasi yang menjadi tanggung jawab Anda.",
    featureIds: ["ASSET-001"], stage: "available", category: "employee-services", href: "/app/services/assets",
  },
  {
    key: "announcements", label: "Pengumuman",
    description: "Informasi dan pengumuman penting dari organisasi.",
    featureIds: ["NOTIF-002"], stage: "available", category: "information", href: "/app/announcements",
  },
  {
    key: "notifications", label: "Notifikasi",
    description: "Semua pemberitahuan HCIS untuk Anda.",
    featureIds: ["NOTIF-004"], stage: "available", category: "information", href: "/app/notifications",
  },
  {
    key: "employee-card", label: "Kartu Pegawai",
    description: "Kartu identitas digital dengan QR cek keaslian, dan lapor bila kartu hilang.",
    featureIds: ["EMP-012"], stage: "available", category: "information", href: "/app/employee-card",
  },
  {
    key: "help", label: "Pusat Bantuan",
    description: "Panduan singkat tiap layanan, tanya-jawab, dan kontak Human Capital.",
    featureIds: ["HELP-001"], stage: "available", category: "information", href: "/app/help",
  },
  {
    key: "reminders", label: "Pengingat",
    description: "Pengingat terjadwal untuk persetujuan, tenggat, kontrak, dan sertifikat; atur WhatsApp di Notifikasi.",
    featureIds: ["NOTIF-003"], stage: "available", category: "information", href: "/app/notifications",
  },
];

/**
 * ATT-006-UX3: kunci layanan yang dulu berdiri sendiri dan kini menyatu. Dipertahankan agar
 * tautan, penanda halaman dan notifikasi lama yang menyebut kuncinya tetap menemukan kartunya.
 */
export const employeeServiceAliases: Record<string, string> = {
  "work-schedule": "attendance",
  lateness: "attendance",
};

export function getEmployeeService(key: string) {
  const canonical = employeeServiceAliases[key] ?? key;
  return employeeServices.find((service) => service.key === canonical) ?? null;
}

export function employeeServiceStageLabel(stage: EmployeeServiceStage) {
  if (stage === "available") return "Tersedia";
  if (stage === "deferred") return "Tahap berikutnya";
  if (stage === "planned") return "Direncanakan";
  return "Dalam perencanaan";
}
