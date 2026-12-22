// AUTH-MON-001: satu layar yang menjawab "siapa yang masih menggantung, dan sudah berapa lama".
// Sebelum ini jawabannya hanya bisa didapat dengan menggulir Akun & Akses satu akun per satu.
// Spec: docs/domain/account-activation.md §Pantauan aktivasi.

import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";

import { DialogHasilAktivasi } from "@/components/access/DialogHasilAktivasi";
import { isiDialogTautan, isiDialogUndangan, type IsiDialog } from "@/components/access/hasilAktivasi";
import { Toast } from "@/components/Toast";
import { useKabar } from "@/components/useKabar";
import { AdminShell } from "@/layouts/AdminShell";
import {
  AKTIVASI_DILIHAT_KEY,
  createActivationLink,
  getActivationMonitor,
  hariMenggantung,
  jalurTerakhir,
  ringkasanKeadaan,
  sendActivationInvitation,
  type ActivationMonitorResponse,
  type ActivationMonitorRow,
  type ActivationMonitorScope,
} from "@/lib/accountActivation";

const SCOPE_LABEL: Record<ActivationMonitorScope, string> = {
  needs_action: "Perlu ditindaklanjuti",
  recently_active: "Baru aktif",
  all: "Semua",
};

const STATE_LABEL: Record<ActivationMonitorRow["state"], string> = {
  active: "Aktif",
  waiting: "Menunggu dibuka",
  expired: "Kedaluwarsa",
  never_sent: "Belum dikirimi",
  blocked: "Tidak berlaku",
};

const STATE_TONE: Record<ActivationMonitorRow["state"], string> = {
  active: "bg-success-surface text-success-ink",
  waiting: "bg-info-surface text-info-ink",
  expired: "bg-warning-surface text-warning-ink",
  never_sent: "bg-muted text-muted-foreground",
  blocked: "bg-muted text-muted-foreground",
};

function waktu(value: string | null): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta",
  }).format(new Date(value));
}

export function AdminActivationMonitorPage() {
  const [data, setData] = useState<ActivationMonitorResponse | null>(null);
  const [scope, setScope] = useState<ActivationMonitorScope>("needs_action");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [busyAccount, setBusyAccount] = useState<string | null>(null);
  // UI-TOAST-001: hasil tindakan melayang di sudut layar, bukan spanduk di puncak halaman yang
  // tidak akan terlihat oleh HC yang sudah menggulir jauh ke bawah.
  const { toast, setError, hapusKabar } = useKabar();
  // AUTH-003-WA: hasil tindakan berdiri di tengah layar. Pada daftar sepanjang ini HC sudah
  // menggulir jauh ke bawah saat menekan tombolnya, dan hasil di puncak halaman tidak terlihat.
  const [hasil, setHasil] = useState<{ accountId: string; isi: IsiDialog } | null>(null);

  const load = async (next: { scope?: ActivationMonitorScope; q?: string; page?: number } = {}) => {
    setLoading(true);
    try {
      const answer = await getActivationMonitor({
        scope: next.scope ?? scope,
        q: next.q ?? q,
        page: next.page ?? page,
      });
      setData(answer);
      // Lencana "baru aktif" padam ketika HC benar-benar melihat siapa yang aktif, yaitu pada
      // saringan "Baru aktif" atau "Semua" -- bukan sekadar membuka halaman ini, yang bawaannya
      // justru menyembunyikan yang sudah aktif. Disimpan per peramban: tiap admin punya
      // "sudah dilihat"-nya sendiri.
      const terbaru = answer.rows.map((row) => row.activatedAt).filter((value): value is string => value !== null);
      if (terbaru.length > 0) {
        const tertinggi = terbaru.reduce((a, b) => (a > b ? a : b));
        const sebelumnya = window.localStorage.getItem(AKTIVASI_DILIHAT_KEY);
        if (!sebelumnya || sebelumnya < tertinggi) window.localStorage.setItem(AKTIVASI_DILIHAT_KEY, tertinggi);
      }
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Daftar pantauan aktivasi tidak dapat dimuat.");
    } finally {
      setLoading(false);
    }
  };

  // Sekali saat halaman dibuka. `load` sengaja tidak jadi dependensi: ia dibuat ulang tiap render,
  // jadi memasukkannya akan memuat ulang daftar ini tanpa henti.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load({}); }, []);

  const gantiScope = (next: ActivationMonitorScope) => {
    setScope(next);
    setPage(1);
    void load({ scope: next, page: 1 });
  };

  const cari = (event: React.FormEvent) => {
    event.preventDefault();
    setPage(1);
    void load({ page: 1 });
  };

  const jalankan = async (row: ActivationMonitorRow, aksi: "invitation" | "link") => {
    setBusyAccount(row.accountId);
    try {
      const nama = row.employeeName ?? row.employeeNumber ?? "pegawai ini";
      if (aksi === "invitation") {
        const jawaban = await sendActivationInvitation(row.accountId);
        setHasil({ accountId: row.accountId, isi: isiDialogUndangan({
          nama,
          emailStatus: jawaban.emailStatus,
          maskedEmail: jawaban.maskedEmail,
          emailLinkHours: jawaban.emailLinkHours,
          hubAccess: jawaban.hubAccess,
          whatsappStatus: jawaban.whatsappStatus,
          maskedPhone: jawaban.maskedPhone,
        }) });
      } else {
        const jawaban = await createActivationLink(row.accountId);
        if (jawaban.delivery === "handed_to_kirim") {
          setHasil({ accountId: row.accountId, isi: isiDialogTautan(nama, jawaban) });
        } else {
          // Tautan dan pesannya tidak ditampilkan di layar ini: ia kredensial, dan daftar ini
          // dibuka di layar yang bisa dilihat orang lain. Menyalinnya dilakukan dari Akun &
          // akses, yang membuka pegawai itu sendirian.
          setHasil({ accountId: row.accountId, isi: {
            nada: "perhatian",
            judul: `Tautan untuk ${nama} dibuat, tetapi belum terkirim`,
            kalimat: [
              jawaban.reason,
              `Nomor tujuan: ${jawaban.maskedPhone}.`,
              // Tautan yang baru dibuat ini tidak dapat disalin dari layar ini dan karena itu
              // terbuang. Dikatakan terus terang, supaya HC tidak menekan tombolnya berkali-kali.
              "Tautan yang baru dibuat ini tidak dapat disalin dari halaman ini, jadi ia terbuang.",
            ],
            langkah: "Buka Akun & akses untuk pegawai ini dan tekan tombol yang sama di sana. Bila di sana pengirimannya berhasil, tidak ada yang perlu disalin; bila gagal lagi, pesannya muncul untuk disalin.",
          } });
        }
      }
      await load({});
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Tindakan tidak dapat dijalankan.");
    } finally {
      setBusyAccount(null);
    }
  };

  const ringkasan = data?.summary;
  const sekarang = new Date();

  return (
    <AdminShell
      active="activation"
      title="Pantauan aktivasi"
      description="Siapa yang sudah bisa masuk, siapa yang masih menunggu, dan sudah berapa lama. Angkanya menghitung seluruh pegawai aktif yang punya akun, bukan hanya yang tampak di halaman ini."
    >
      <Toast toast={toast} onTutup={hapusKabar} />
      {hasil ? (
        <DialogHasilAktivasi
          isi={hasil.isi}
          kembaliKe={`[data-aksi-akun="${hasil.accountId}"]`}
          onTutup={() => setHasil(null)}
        />
      ) : null}

      {ringkasan ? (
        <section className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: "Sudah aktif", value: ringkasan.active, tone: "text-success-ink" },
            { label: "Menunggu dibuka", value: ringkasan.waiting, tone: "text-info-ink" },
            { label: "Kedaluwarsa", value: ringkasan.expired, tone: "text-warning-ink" },
            { label: "Belum pernah dikirimi", value: ringkasan.neverSent, tone: "text-brand-heading" },
          ].map((kartu) => (
            <article key={kartu.label} className="rounded-2xl border border-border/75 bg-surface-raised p-4">
              <p className="sq-eyebrow text-muted-foreground">{kartu.label}</p>
              <p className={`mt-2 text-3xl font-bold ${kartu.tone}`}>{kartu.value}</p>
            </article>
          ))}
        </section>
      ) : null}

      {ringkasan && ringkasan.recentlyActive > 0 ? (
        <p className="mb-5 rounded-2xl border border-success-border bg-success-surface px-4 py-3 text-sm font-semibold text-success-ink">
          {ringkasan.recentlyActive} akun baru aktif dalam {data?.recentlyActiveDays ?? 7} hari terakhir.{" "}
          <button type="button" className="underline" onClick={() => gantiScope("recently_active")}>
            Lihat siapa saja
          </button>
        </p>
      ) : null}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {(Object.keys(SCOPE_LABEL) as ActivationMonitorScope[]).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => gantiScope(key)}
            aria-pressed={scope === key}
            className={`rounded-full px-4 py-2 text-sm font-semibold ${
              scope === key ? "bg-brand-primary-deep text-white" : "bg-muted text-muted-foreground"
            }`}
          >
            {SCOPE_LABEL[key]}
          </button>
        ))}
        <form onSubmit={cari} className="ml-auto flex items-center gap-2">
          <label className="sr-only" htmlFor="cari-pegawai">Cari nama atau NIP</label>
          <input
            id="cari-pegawai"
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="Cari nama atau NIP"
            className="rounded-xl border border-border/75 px-3 py-2 text-sm"
          />
          <button type="submit" className="rounded-xl bg-muted px-3 py-2 text-sm font-semibold">Cari</button>
        </form>
      </div>

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Memuat…
        </p>
      ) : !data || data.rows.length === 0 ? (
        <p className="rounded-2xl border border-border/75 bg-surface-raised p-6 text-sm text-muted-foreground">
          {scope === "needs_action"
            ? "Tidak ada yang perlu ditindaklanjuti. Semua pegawai berakun sudah aktif."
            : "Tidak ada yang cocok dengan saringan ini."}
        </p>
      ) : (
        <ul className="space-y-3">
          {data.rows.map((row) => {
            const hari = hariMenggantung(row, sekarang);
            return (
              <li key={row.accountId} className="rounded-2xl border border-border/75 bg-surface-raised p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-bold text-brand-heading">{row.employeeName ?? "(tanpa nama)"}</p>
                    <p className="text-xs text-muted-foreground">
                      {row.employeeNumber ?? "tanpa NIP"}{row.unitName ? ` · ${row.unitName}` : ""}
                    </p>
                  </div>
                  <span className={`rounded-full px-3 py-1 text-xs font-bold ${STATE_TONE[row.state]}`}>
                    {STATE_LABEL[row.state]}
                  </span>
                </div>
                <p className="mt-3 text-sm leading-6 text-muted-foreground">
                  {ringkasanKeadaan(row, sekarang)}
                </p>
                <dl className="mt-3 grid gap-x-6 gap-y-1 text-xs text-muted-foreground sm:grid-cols-2">
                  <div className="flex gap-2">
                    <dt className="font-semibold">Terakhir dikirim</dt>
                    <dd>{waktu(row.lastSentAt)}{hari !== null ? ` · ${hari} hari lalu` : ""}</dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="font-semibold">Lewat</dt>
                    <dd>{jalurTerakhir(row)}</dd>
                  </div>
                  {row.activatedAt ? (
                    <div className="flex gap-2">
                      <dt className="font-semibold">Aktif sejak</dt>
                      <dd>{waktu(row.activatedAt)}</dd>
                    </div>
                  ) : null}
                  {row.linkExpiresAt ? (
                    <div className="flex gap-2">
                      <dt className="font-semibold">Tautan berlaku sampai</dt>
                      <dd>{waktu(row.linkExpiresAt)}</dd>
                    </div>
                  ) : null}
                </dl>
                {row.state !== "active" && row.state !== "blocked" && data.canManage ? (
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyAccount === row.accountId}
                      onClick={() => void jalankan(row, "invitation")}
                      data-aksi-akun={row.accountId}
                      className="rounded-xl bg-brand-primary-deep px-3 py-2 text-sm font-bold text-white disabled:opacity-60"
                    >
                      {busyAccount === row.accountId ? "Mengirim…" : "Kirim aktivasi"}
                    </button>
                    {data.activationMethod === "invitation" && row.akunSqPrepared ? (
                      <button
                        type="button"
                        disabled={busyAccount === row.accountId}
                        onClick={() => void jalankan(row, "link")}
                        data-aksi-akun={row.accountId}
                        className="rounded-xl border border-border/75 px-3 py-2 text-sm font-bold text-brand-heading disabled:opacity-60"
                      >
                        Buat tautan WhatsApp baru
                      </button>
                    ) : null}
                    <a
                      href="/admin/access"
                      className="rounded-xl px-3 py-2 text-sm font-bold text-brand-primary-deep underline"
                    >
                      Buka di Akun &amp; akses
                    </a>
                  </div>
                ) : null}
                {row.state !== "active" && row.state !== "blocked" && !data.canManage ? (
                  <p className="mt-4 text-xs leading-5 text-muted-foreground">
                    Pengiriman aktivasi dikerjakan administrator Human Capital.
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {data && data.pagination.pageCount > 1 ? (
        <nav className="mt-6 flex items-center justify-between text-sm">
          <button
            type="button"
            disabled={data.pagination.page <= 1}
            onClick={() => { const next = data.pagination.page - 1; setPage(next); void load({ page: next }); }}
            className="rounded-xl bg-muted px-3 py-2 font-semibold disabled:opacity-50"
          >
            Sebelumnya
          </button>
          <span className="text-muted-foreground">
            Halaman {data.pagination.page} dari {data.pagination.pageCount} · {data.pagination.total} akun
          </span>
          <button
            type="button"
            disabled={data.pagination.page >= data.pagination.pageCount}
            onClick={() => { const next = data.pagination.page + 1; setPage(next); void load({ page: next }); }}
            className="rounded-xl bg-muted px-3 py-2 font-semibold disabled:opacity-50"
          >
            Berikutnya
          </button>
        </nav>
      ) : null}
    </AdminShell>
  );
}
