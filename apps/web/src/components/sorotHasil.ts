/**
 * UI-TOAST-001 — menarik pandangan ke kotak hasil yang muncul jauh dari tombolnya.
 *
 * Saudara dari toast: pemberitahuan singkat melayang, tetapi hasil yang panjang (tautan aktivasi,
 * ringkasan pengiriman) tetap berdiri sebagai kotak di atas halaman. Pada daftar yang panjang
 * pemakai tidak tahu ke mana harus melihat, jadi kotaknya mendatangi dia.
 */

import { useEffect, useRef } from "react";

/**
 * Apakah kotak perlu disorot lagi.
 *
 * `tanda` menandai satu kejadian, bukan satu kotak: menekan tombol dua kali pada pegawai yang
 * sama menghasilkan tanda baru — pada AUTH-003-WA tekanan kedua menggugurkan tautan pertama, jadi
 * itu wajib terlihat. Sebaliknya render ulang karena pencarian, paging, atau muat ulang daftar
 * membawa tanda yang sama dan tidak boleh merenggut pandangan pemakai.
 */
export function perluSorot(sebelumnya: string | null, sekarang: string | null): boolean {
  if (sekarang === null) return false;
  return sebelumnya !== sekarang;
}

/**
 * Pasang hasilnya pada sebuah simpul: tiap tanda baru menggulirkannya ke dalam pandangan dan
 * memberinya fokus. Simpulnya perlu `tabIndex={-1}` agar bisa menerima fokus.
 */
export function useSorotHasil<T extends HTMLElement>(tanda: string | null) {
  const simpul = useRef<T>(null);
  const terakhir = useRef<string | null>(null);

  useEffect(() => {
    const sorot = perluSorot(terakhir.current, tanda);
    terakhir.current = tanda;
    if (!sorot) return;
    const node = simpul.current;
    if (!node) return;
    // Hormati prefers-reduced-motion (docs/design/ui-guidelines.md §Accessibility).
    const diam = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    node.scrollIntoView?.({ behavior: diam ? "auto" : "smooth", block: "center" });
    // preventScroll: fokus tidak boleh melompati guliran halus yang baru saja dimulai.
    node.focus?.({ preventScroll: true });
  }, [tanda]);

  return simpul;
}
