import { type ReactNode } from "react";

/**
 * Pembungkus bagian teknis yang panjang pada layar Diagnostik.
 *
 * Dipakai supaya kondisi mesin dan temuan penting terbaca lebih dulu, sementara
 * rincian teknisi tetap lengkap di balik satu panel berlabel. Memakai
 * `<details>`/`<summary>` bawaan browser, jadi dapat dibuka dengan keyboard
 * (Enter atau Spasi) tanpa penanganan fokus tambahan.
 *
 * Panel ini hanya mengatur tampilan: isi, aksi, izin, dan data di dalamnya tidak
 * disentuh.
 */
export function PanelTeknis({
  id,
  judul,
  ringkas,
  terbukaAwal = false,
  children,
}: {
  id?: string;
  judul: string;
  /** Satu kalimat: apa yang ada di dalam, supaya tidak perlu dibuka untuk menebak. */
  ringkas: string;
  terbukaAwal?: boolean;
  children: ReactNode;
}) {
  return (
    <details
      {...(id ? { id } : {})}
      open={terbukaAwal}
      className="group rounded-2xl border border-border/70 bg-surface-raised shadow-[var(--shadow-soft)]"
    >
      <summary className="cursor-pointer list-none rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-brand-heading">{judul}</h2>
          <span className="text-xs font-bold text-brand-primary-deep">
            <span className="group-open:hidden">Buka rincian</span>
            <span className="hidden group-open:inline">Tutup rincian</span>
          </span>
        </div>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">{ringkas}</p>
      </summary>
      <div className="border-t border-border/70 p-5">{children}</div>
    </details>
  );
}
