import { CircleAlert, CircleCheck, X } from "lucide-react";
import { useEffect } from "react";

import { lamaTampilToast, peranToast, type Toast as IsiToast } from "@/components/umpanBalik";

/**
 * UI-TOAST-001 — satu pemberitahuan melayang di sudut layar.
 *
 * Melayang, bukan di puncak halaman: pada halaman panjang pemakai sudah menggulir jauh ke bawah
 * saat menekan tombol, dan pemberitahuan di puncak halaman tidak pernah dilihatnya.
 */
export function Toast({ toast, onTutup }: { toast: IsiToast | null; onTutup: () => void }) {
  return (
    <>
      <WilayahHidup toast={toast} />
      {/*
        `key` memakai id, bukan teks: pesan yang sama ditampilkan ulang harus terlihat sebagai
        kejadian baru — simpulnya diganti dan hitungan mundurnya diulang.
      */}
      {toast ? <SatuToast key={toast.id} toast={toast} onTutup={onTutup} /> : null}
    </>
  );
}

/**
 * Dua wilayah hidup yang **selalu terpasang**, satu per peran.
 *
 * Wilayah hidup harus sudah ada di DOM sebelum isinya berubah; simpul yang disisipkan bersama
 * teksnya kerap tidak diumumkan sama sekali. Tanpa ini, pemakai pembaca layar menekan "Salin
 * pesan" dan tidak mendapat umpan balik apa pun — persis cacat yang diperbaiki di sini, hanya
 * menimpa orang lain. Peranya tidak pernah berganti pada satu simpul, karena itu pun tidak
 * diumumkan dengan andal.
 *
 * `<span key>`: teks yang sama persis ditampilkan ulang mengganti simpul di dalam wilayahnya,
 * jadi tetap terbaca sebagai perubahan dan diumumkan lagi.
 */
function WilayahHidup({ toast }: { toast: IsiToast | null }) {
  const peran = toast ? peranToast(toast.nada) : null;
  return (
    <>
      <div className="sr-only" role="status">
        {toast && peran === "status" ? <span key={toast.id}>{toast.pesan}</span> : null}
      </div>
      <div className="sr-only" role="alert">
        {toast && peran === "alert" ? <span key={toast.id}>{toast.pesan}</span> : null}
      </div>
    </>
  );
}

function SatuToast({ toast, onTutup }: { toast: IsiToast; onTutup: () => void }) {
  useEffect(() => {
    const lama = lamaTampilToast(toast.nada, toast.pesan);
    if (lama === null) return;
    const jam = window.setTimeout(onTutup, lama);
    return () => window.clearTimeout(jam);
    // onTutup sengaja tidak diikutkan: pemanggil kerap membuatnya ulang tiap render, dan itu akan
    // mengulang hitungan mundur tanpa henti.
  }, [toast.nada, toast.pesan]); // eslint-disable-line react-hooks/exhaustive-deps

  const galat = toast.nada === "galat";
  const Ikon = galat ? CircleAlert : CircleCheck;
  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-[70] flex justify-center md:inset-x-auto md:bottom-5 md:right-5 md:block md:w-[26rem]">
      <div
        className={
          galat
            ? "pointer-events-auto flex w-full items-start gap-3 rounded-2xl border border-danger-line bg-danger-soft p-4 shadow-[var(--shadow-raised)]"
            : "pointer-events-auto flex w-full items-start gap-3 rounded-2xl border border-success-line bg-success-soft p-4 shadow-[var(--shadow-raised)]"
        }
      >
        <Ikon className={galat ? "mt-0.5 h-5 w-5 shrink-0 text-danger-ink" : "mt-0.5 h-5 w-5 shrink-0 text-success-ink"} aria-hidden="true" />
        {/* aria-hidden: teksnya sudah diumumkan lewat wilayah hidup, jangan sampai terbaca dua kali. */}
        <p aria-hidden="true" className={galat ? "min-w-0 flex-1 text-sm leading-5 text-danger-ink" : "min-w-0 flex-1 text-sm leading-5 text-success-ink"}>
          {toast.pesan}
        </p>
        <button
          type="button"
          onClick={onTutup}
          aria-label="Tutup pemberitahuan"
          className={galat ? "-m-1 shrink-0 rounded-lg p-1 text-danger-ink" : "-m-1 shrink-0 rounded-lg p-1 text-success-ink"}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
