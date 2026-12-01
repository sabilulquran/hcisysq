import { ArrowLeft } from "lucide-react";

/**
 * Jalan kembali ke Kehadiran dari layar transaksi (Clock In/Out, Tukar Shift).
 *
 * Sebelumnya baris ini berisi lima pill layanan. Di layar 342px ia membungkus
 * menjadi tiga baris setinggi 166px dan mendorong judul halaman ke y283, sehingga
 * aksi utama layar transaksi jatuh jauh di bawah lipatan — dan salah satu pill
 * mengulang judul halaman yang sedang dibuka.
 *
 * Kelima tujuan itu tetap ada di /app/attendance: Riwayat, Jadwal, dan Pengajuan
 * sebagai tabnya, Tukar Shift dan Clock In/Out sebagai tombolnya. Jadi satu tautan
 * kembali sudah cukup, dan layar transaksi bisa langsung menampilkan aksinya.
 */
export function EmployeeAttendanceNavigation() {
  return (
    <nav aria-label="Kembali ke kehadiran" className="mb-4">
      <a
        href="/app/attendance"
        className="-ml-2 inline-flex min-h-11 items-center gap-2 rounded-xl px-2 text-sm font-semibold text-muted-foreground hover:text-brand-primary-deep focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
        Kehadiran
      </a>
    </nav>
  );
}
