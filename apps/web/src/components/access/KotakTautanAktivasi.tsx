import { Copy } from "lucide-react";

import { tandaTautan, type TautanAktivasi } from "@/components/access/tautanAktivasi";
import { useSorotHasil } from "@/components/sorotHasil";

/**
 * AUTH-003-WA §Kotak tautan — tautan aktivasi dan pesan WhatsApp siap kirim.
 *
 * Begitu tautan baru dibuat, kotak ini menggulirkan dirinya ke dalam pandangan dan mengambil
 * fokus, supaya pemakai tahu ke mana harus melihat tanpa menggulir mencarinya.
 */
export function KotakTautanAktivasi({
  tautan,
  onSalinTautan,
  onSalinPesan,
}: {
  tautan: TautanAktivasi;
  onSalinTautan: () => void;
  onSalinPesan: () => void;
}) {
  const kotak = useSorotHasil<HTMLElement>(tandaTautan(tautan));

  return (
    <section
      ref={kotak}
      tabIndex={-1}
      aria-labelledby="judul-tautan-aktivasi"
      className="mb-5 rounded-2xl border border-brand-primary/30 bg-brand-primary-pale p-4"
    >
      <p id="judul-tautan-aktivasi" className="text-sm font-bold text-brand-heading">
        Tautan aktivasi — tampil sekali di sesi ini
      </p>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        Berlaku sampai {new Date(tautan.expiresAt).toLocaleString("id-ID")}. Membuat link baru akan menonaktifkan link sebelumnya.
      </p>
      {tautan.message ? (
        <p className="mt-1 text-xs font-semibold leading-5 text-brand-heading">
          Tautan ini memberi kemampuan membuat kata sandi Akun SQ. Kirim hanya ke nomor WhatsApp pegawai itu
          sendiri{tautan.maskedPhone ? ` (${tautan.maskedPhone})` : ""}, satu per satu.
        </p>
      ) : null}
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <input
          readOnly
          value={tautan.url}
          onFocus={(event) => event.currentTarget.select()}
          className="h-10 min-w-0 flex-1 rounded-xl border border-border bg-surface-raised px-3 text-xs"
          aria-label="Tautan aktivasi"
        />
        <button
          type="button"
          onClick={onSalinTautan}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-brand-primary px-4 text-sm font-bold text-brand-foreground"
        >
          <Copy className="h-4 w-4" aria-hidden="true" />
          Salin tautan
        </button>
      </div>
      {tautan.message ? (
        <div className="mt-3">
          <label className="text-xs font-bold text-brand-heading" htmlFor="pesan-aktivasi">
            Pesan siap kirim
          </label>
          <textarea
            id="pesan-aktivasi"
            readOnly
            rows={9}
            value={tautan.message}
            onFocus={(event) => event.currentTarget.select()}
            className="mt-1 w-full rounded-xl border border-border bg-surface-raised p-3 text-xs"
          />
          <button
            type="button"
            onClick={onSalinPesan}
            className="mt-2 inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-brand-primary/40 bg-surface-raised px-4 text-sm font-bold text-brand-primary-deep"
          >
            <Copy className="h-4 w-4" aria-hidden="true" />
            Salin pesan
          </button>
        </div>
      ) : null}
    </section>
  );
}
