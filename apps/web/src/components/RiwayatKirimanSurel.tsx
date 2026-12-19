import { JENIS, kalimatKiriman, nadaKiriman, type KirimanSurel } from "./riwayatKiriman";

/** HUB-IMPL-028 §5 — tampilannya; kalimatnya ada di `riwayatKiriman.ts`. */

const GARIS: Record<"baik" | "belum-pasti" | "buruk", string> = {
  baik: "border-l-4 border-l-emerald-500",
  "belum-pasti": "border-l-4 border-l-amber-500",
  buruk: "border-l-4 border-l-rose-500",
};

function waktu(nilai: string): string {
  const tanggal = new Date(nilai);
  if (Number.isNaN(tanggal.getTime())) return nilai;
  return tanggal.toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
}

export function RiwayatKirimanSurel({ mode, kiriman }: { mode: string; kiriman: KirimanSurel[] }) {
  return (
    <div className="mt-3 rounded-xl border border-border bg-surface p-3">
      <h3 className="text-xs font-bold text-brand-heading">Riwayat kiriman surel</h3>
      {mode === "unavailable" ? (
        <p className="mt-1 text-2xs text-muted-foreground">
          Akun SQ sedang tidak menjawab, jadi riwayatnya belum bisa ditampilkan. Coba lagi nanti.
        </p>
      ) : null}
      {mode === "none" ? (
        <p className="mt-1 text-2xs text-muted-foreground">
          Akun ini belum punya Akun SQ, jadi belum ada surel aktivasi yang bisa tercatat.
          Kirim aktivasi dulu.
        </p>
      ) : null}
      {mode === "keycloak" ? (
        <p className="mt-1 text-2xs leading-4 text-muted-foreground">
          Surel masih dikirim oleh Akun SQ, jadi yang tercatat hanya bahwa permintaannya diserahkan.
          Balasan server surat baru tersimpan setelah pengiriman dipindahkan ke SQ Hub.
        </p>
      ) : null}
      {kiriman.length === 0 ? (
        <p className="mt-2 text-2xs text-muted-foreground">Belum ada surel yang tercatat untuk akun ini.</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {kiriman.map((item) => (
            <li key={item.id} className={`rounded-lg bg-surface-raised p-2.5 ${GARIS[nadaKiriman(item)]}`}>
              <p className="text-2xs font-bold text-foreground">
                {JENIS[item.kind]} ke {item.toMasked} · {waktu(item.occurredAt)}
              </p>
              <p className="mt-1 text-2xs leading-4 text-foreground">{kalimatKiriman(item)}</p>
              {item.serverReply ? (
                <p className="mt-1 break-words font-mono text-[10px] leading-4 text-muted-foreground">
                  Balasan server: {item.serverReply}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
