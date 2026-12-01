import { ChevronDown } from "lucide-react";
import { useRef } from "react";

import { cn } from "@/lib/utils";

/**
 * Navigasi bagian di dalam satu halaman, untuk layar sempit dan lebar.
 *
 * Di 320 dan 375 px deretan tab membungkus: tujuh bagian mesin fingerprint menjadi
 * tiga baris (152 px), delapan bagian Struktur Organisasi menjadi empat baris
 * (202 px). Seperlima sampai seperempat layar habis sebelum isi halaman mulai.
 *
 * Penggantinya adalah pemilih bagian: satu tombol setinggi 44 px yang menyebut
 * bagian yang sedang dibuka dan membuka daftar seluruh tujuan. Gulir mendatar
 * sengaja TIDAK dipakai — `docs/development/route-redesign-audit-2026-11-30.md`
 * temuan 1 mencatatnya sebagai cacat karena tujuan paling kanan tidak terlihat.
 *
 * Di layar lebar tiap halaman tetap memakai deretan tabnya sendiri, jadi tampilan
 * desktop tidak berubah. `<details>` dipakai apa adanya: Enter dan Spasi sudah
 * membukanya, seluruh isinya masuk urutan Tab, dan tidak ada tujuan yang hilang
 * dari DOM.
 */

const KELAS_RINGKASAN =
  "flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-sm font-semibold text-brand-heading focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden";
// `max-h-[60vh]` dengan gulir tegak: pada layar pendek seperti 360x640, daftar delapan
// bagian lebih tinggi dari ruang di bawah tombolnya, sehingga butir terakhir tidak
// terjangkau bila daftarnya dipotong begitu saja.
const KELAS_DAFTAR =
  "absolute z-20 mt-1 max-h-[60vh] w-full overflow-y-auto overscroll-contain rounded-xl border border-border bg-surface-raised shadow-[var(--shadow-soft)]";

const kelasPilihan = (terpilih: boolean) => cn(
  "flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
  terpilih ? "bg-brand-primary-pale text-brand-primary-deep" : "text-muted-foreground hover:bg-muted hover:text-brand-heading",
);

export interface ButirBagian {
  key: string;
  label: string;
  /** Diisi bila bagian ini adalah alamat tersendiri; kosong bila hanya mengganti keadaan. */
  href?: string;
  icon?: React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
}

/**
 * Pemilih bagian untuk layar sempit. Dipakai bersama oleh navigasi berbasis alamat
 * dan oleh tab yang hanya mengganti keadaan, supaya perilakunya persis sama.
 */
export function PemilihBagian({
  items,
  active,
  label,
  prefiks = "Bagian",
  onSelect,
  className,
}: {
  items: ReadonlyArray<ButirBagian>;
  active: string;
  /** Nama strip untuk pembaca layar, misalnya "Bagian mesin fingerprint". */
  label: string;
  /** Kata di depan nilai aktif pada tombol. Penyaring memakai "Status", bukan "Bagian". */
  prefiks?: string;
  /** Hanya untuk tab keadaan; butir dengan `href` selalu dirender sebagai tautan. */
  onSelect?: (key: string) => void;
  className?: string;
}) {
  const pemilih = useRef<HTMLDetailsElement | null>(null);
  const aktif = items.find((i) => i.key === active);
  const tutup = () => { if (pemilih.current) pemilih.current.open = false; };
  // Menutup daftar sambil fokus masih di dalamnya membuat fokus jatuh ke body:
  // pengguna keyboard kehilangan tempatnya. Untuk pilihan berbasis keadaan,
  // fokus dikembalikan ke tombol pemilih. Tautan tidak disentuh — halaman memang
  // berpindah, dan tombol Kembali browser harus tetap bekerja apa adanya.
  const tutupDanFokus = () => {
    const el = pemilih.current;
    tutup();
    el?.querySelector("summary")?.focus();
  };

  return (
    <details
      ref={pemilih}
      className={cn("group relative sm:hidden", className)}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !pemilih.current?.open) return;
        tutupDanFokus();
      }}
    >
      <summary className={KELAS_RINGKASAN} aria-label={`${label}: ${aktif?.label ?? `pilih ${prefiks.toLowerCase()}`}`}>
        <span className="min-w-0 truncate">
          <span className="text-muted-foreground">{prefiks}: </span>
          {aktif?.label ?? `Pilih ${prefiks.toLowerCase()}`}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <ul className={KELAS_DAFTAR} aria-label={label}>
        {items.map((item) => {
          const Icon = item.icon;
          const terpilih = item.key === active;
          const isi = (
            <>
              {Icon ? <Icon className="h-4 w-4" aria-hidden="true" /> : null}
              {item.label}
            </>
          );
          return (
            <li key={item.key}>
              {item.href ? (
                <a href={item.href} aria-current={terpilih ? "page" : undefined} className={kelasPilihan(terpilih)}>
                  {isi}
                </a>
              ) : (
                <button
                  type="button"
                  aria-current={terpilih ? "true" : undefined}
                  onClick={() => { onSelect?.(item.key); tutupDanFokus(); }}
                  className={kelasPilihan(terpilih)}
                >
                  {isi}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/** Navigasi bagian berbasis alamat: pemilih di layar sempit, strip bergaris di layar lebar. */
export function SectionNav({
  items,
  active,
  label,
  className,
}: {
  items: ReadonlyArray<ButirBagian & { href: string }>;
  active: string;
  label: string;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <PemilihBagian items={items} active={active} label={label} />
      <nav aria-label={label} className="hidden flex-wrap gap-1 border-b border-border/80 sm:flex">
        {items.map((item) => {
          const Icon = item.icon;
          const selected = item.key === active;
          return (
            <a
              key={item.key}
              href={item.href}
              aria-current={selected ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-3 text-sm font-semibold transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected
                  ? "border-brand-primary text-brand-primary-deep"
                  : "border-transparent text-muted-foreground hover:text-brand-heading",
              )}
            >
              {Icon ? <Icon className="h-4 w-4" aria-hidden="true" /> : null}
              {item.label}
            </a>
          );
        })}
      </nav>
    </div>
  );
}

/** Tab yang mengganti keadaan, bukan alamat: pemilih di layar sempit, deret pil di layar lebar. */
export function SectionTabs({
  items,
  active,
  label,
  onSelect,
  className,
}: {
  items: ReadonlyArray<{ key: string; label: string }>;
  active: string;
  label: string;
  onSelect: (key: string) => void;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <PemilihBagian items={items} active={active} label={label} onSelect={onSelect} />
      <nav aria-label={label} className="hidden flex-wrap gap-2 sm:flex">
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            aria-current={item.key === active ? "page" : undefined}
            onClick={() => onSelect(item.key)}
            className={cn(
              "min-h-11 rounded-xl border px-3 text-xs font-bold",
              item.key === active
                ? "border-brand-primary bg-brand-primary-pale/60 text-brand-primary-deep"
                : "border-border bg-surface-raised hover:bg-muted",
            )}
          >
            {item.label}
          </button>
        ))}
      </nav>
    </div>
  );
}
