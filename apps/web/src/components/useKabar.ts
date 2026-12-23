/**
 * UI-TOAST-001 — satu kabar tindakan untuk satu layar.
 *
 * Menggantikan pasangan `useState` untuk `notice` dan `error` yang dulu dirender sebagai spanduk
 * di puncak halaman. Nama setter-nya sengaja tidak berubah, supaya memindahkan sebuah halaman ke
 * pola ini hanya menyentuh dua baris dan tidak satu pun penanganannya.
 */

import { useCallback, useRef, useState } from "react";

import { toastBerikutnya, toastSesudahDikosongkan, type NadaToast, type Toast } from "@/components/umpanBalik";

export function useKabar() {
  const [toast, setToast] = useState<Toast | null>(null);
  // Nomornya di luar state toast, supaya tetap naik walau toast sempat dikosongkan: pesan yang
  // sama persis sesudah tindakan kedua wajib tampil lagi, bukan diabaikan React.
  const nomor = useRef(0);

  // Ketiga setter ini tidak pernah berganti identitas, seperti setter `useState` yang mereka
  // gantikan, supaya memasukkannya ke daftar dependency sebuah useCallback/useEffect tidak
  // membuat apa pun berjalan ulang.
  const beri = useCallback((nada: NadaToast, pesan: string | null) => {
    if (pesan === null) {
      setToast((sekarang) => toastSesudahDikosongkan(sekarang, nada));
      return;
    }
    const berikut = toastBerikutnya(nomor.current, nada, pesan);
    nomor.current = berikut.id;
    setToast(berikut);
  }, []);
  const setNotice = useCallback((pesan: string | null) => beri("berhasil", pesan), [beri]);
  const setError = useCallback((pesan: string | null) => beri("galat", pesan), [beri]);
  const hapusKabar = useCallback(() => setToast(null), []);

  return {
    toast,
    /** Nilai lama, untuk halaman yang masih membacanya di tempat lain. */
    notice: toast?.nada === "berhasil" ? toast.pesan : null,
    error: toast?.nada === "galat" ? toast.pesan : null,
    setNotice,
    setError,
    hapusKabar,
  };
}
