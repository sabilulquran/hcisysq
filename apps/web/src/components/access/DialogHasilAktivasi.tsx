// AUTH-003-WA §Dialog hasil — hasil tombol aktivasi berdiri di tengah layar, bukan di puncak
// halaman. Keputusan owner 22 Des 2026: "kalau di desktop masih munculnya di atas, bukan pop up".
//
// Di bawah 640 px ia merapat ke bawah layar seperti dialog lain di HCIS (EMP-005 S5B), karena di
// ponsel tengah layar jauh dari ibu jari.

import { CircleAlert, CircleCheck, Copy, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef } from "react";

import type { IsiDialog } from "@/components/access/hasilAktivasi";

const IKON = {
  berhasil: CircleCheck,
  perhatian: TriangleAlert,
  gagal: CircleAlert,
} as const;

const WARNA = {
  berhasil: "text-success-ink",
  perhatian: "text-warning-ink",
  gagal: "text-danger-ink",
} as const;

export interface DialogHasilAktivasiProps {
  isi: IsiDialog;
  /** Hanya pada jalur cadangan: pesan yang harus disalin HC sendiri. */
  salinan?: { message: string; onSalinTautan: () => void; onSalinPesan: () => void };
  /**
   * Pemilih CSS tombol yang membuka dialog ini, untuk mengembalikan fokus ke sana saat ditutup.
   *
   * Perlu pemilih, bukan sekadar `document.activeElement` saat dialog dipasang: tombolnya menjadi
   * `disabled` selama permintaan berjalan, peramban mem-blur-nya, dan yang tertangkap hanyalah
   * `<body>` -- memfokuskannya kembali tidak melakukan apa pun, jadi pemakai papan tombol
   * terlempar ke awal halaman **setiap kali**, bukan sesekali. Pemilih juga bertahan ketika
   * daftarnya dimuat ulang dan simpul lamanya diganti.
   */
  kembaliKe?: string;
  onTutup: () => void;
}

/** Yang bisa menerima fokus di dalam panel, berurutan sebagaimana Tab menelusurinya. */
function dapatFokus(panel: HTMLElement): HTMLElement[] {
  return Array.from(
    panel.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
  ).filter((node) => !node.hasAttribute("disabled"));
}

export function DialogHasilAktivasi({ isi, salinan, kembaliKe, onTutup }: DialogHasilAktivasiProps) {
  const panel = useRef<HTMLDivElement>(null);
  const pemanggil = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const aktif = document.activeElement;
    // `<body>` berarti tombolnya sudah di-blur karena menjadi disabled; pakai pemilihnya.
    pemanggil.current = aktif instanceof HTMLElement && aktif !== document.body ? aktif : null;
    panel.current?.focus();
    return () => {
      const tujuan = pemanggil.current
        ?? (kembaliKe ? document.querySelector<HTMLElement>(kembaliKe) : null);
      tujuan?.focus?.();
    };
  }, [kembaliKe]);

  useEffect(() => {
    const tekan = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // Hanya dialog teratas yang menanggapi; dua dialog bertumpuk tidak boleh hilang bersama
        // satu tekanan, karena yang di bawah tidak akan pernah terbaca.
        const simpul = panel.current;
        if (!simpul || !simpul.parentElement?.nextElementSibling) onTutup();
        return;
      }
      if (event.key !== "Tab") return;
      // Jebakan fokus. Tanpa ini Tab keluar dari panel ke tombol baris di belakang lapisan, dan
      // satu Enter di sana menekan "Buat tautan aktivasi" lagi -- menggugurkan tautan yang baru
      // saja diterima pegawai. `aria-modal` juga akan berbohong kepada pembaca layar.
      const simpul = panel.current;
      if (!simpul) return;
      const isi = dapatFokus(simpul);
      if (isi.length === 0) return;
      const awal = isi[0]!;
      const akhir = isi[isi.length - 1]!;
      const aktif = document.activeElement;
      if (event.shiftKey && (aktif === awal || aktif === simpul)) {
        event.preventDefault();
        akhir.focus();
      } else if (!event.shiftKey && aktif === akhir) {
        event.preventDefault();
        awal.focus();
      } else if (aktif instanceof Node && !simpul.contains(aktif)) {
        event.preventDefault();
        awal.focus();
      }
    };
    window.addEventListener("keydown", tekan);
    return () => window.removeEventListener("keydown", tekan);
  }, [onTutup]);

  const Ikon = IKON[isi.nada];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-6"
      // Menekan latar menutup dialog, seperti dialog lain. Hanya latar itu sendiri, bukan isinya.
      onMouseDown={(event) => { if (event.target === event.currentTarget) onTutup(); }}
    >
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={isi.judul}
        className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-t-2xl border border-border/70 bg-surface-raised p-5 shadow-[var(--shadow-soft)] outline-none sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <Ikon className={`mt-0.5 h-5 w-5 shrink-0 ${WARNA[isi.nada]}`} aria-hidden="true" />
            <h2 className="text-base font-bold text-brand-heading">{isi.judul}</h2>
          </div>
          <button
            type="button"
            onClick={onTutup}
            aria-label="Tutup"
            className="rounded-xl p-1 text-muted-foreground hover:bg-surface"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-3 space-y-2 text-sm leading-6 text-foreground">
          {isi.kalimat.map((kalimat) => <p key={kalimat}>{kalimat}</p>)}
        </div>
        {isi.langkah ? (
          <p className="mt-3 rounded-xl bg-surface p-3 text-sm font-semibold leading-6 text-brand-heading">
            {isi.langkah}
          </p>
        ) : null}

        {salinan ? (
          <div className="mt-4 border-t border-border/70 pt-4">
            <label className="text-xs font-bold text-brand-heading" htmlFor="dialog-pesan-aktivasi">
              Pesan siap kirim
            </label>
            <textarea
              id="dialog-pesan-aktivasi"
              readOnly
              rows={8}
              value={salinan.message}
              onFocus={(event) => event.currentTarget.select()}
              className="mt-1 w-full rounded-xl border border-border bg-surface p-3 text-xs"
            />
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={salinan.onSalinPesan}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-brand-primary px-4 text-sm font-bold text-brand-foreground"
              >
                <Copy className="h-4 w-4" aria-hidden="true" />
                Salin pesan
              </button>
              <button
                type="button"
                onClick={salinan.onSalinTautan}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-border px-4 text-sm font-bold text-brand-heading"
              >
                <Copy className="h-4 w-4" aria-hidden="true" />
                Salin tautan saja
              </button>
            </div>
          </div>
        ) : null}

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onTutup}
            className="h-10 rounded-xl border border-border px-4 text-sm font-bold text-brand-heading hover:bg-surface"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}
