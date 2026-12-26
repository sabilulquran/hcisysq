// ORG-017 Paket 2: "Bagan Organisasi" untuk pegawai — bagan yang sama dengan layar admin, dengan
// komponen yang sama, tetapi hanya untuk dilihat. Spesifikasi: docs/domain/my-position.md §10.
//
// Tidak ada tombol yang mengubah apa pun di sini, dan isinya memang sempit: nama unit, nama
// jabatan, nama pejabat, dan jumlah anggota. Pegawai tidak perlu izin admin untuk membukanya.

import { Loader2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { OrganizationChart } from "@/components/organization/OrganizationChart";
import { AppShell } from "@/layouts/AppShell";
import { employeeShellUser } from "@/lib/employeeIdentity";
import { getEmployeeLeaveSummary, type EmployeeLeaveSummary } from "@/lib/employeeLeave";
import {
  EmployeeChartRequestError,
  getEmployeeOrganizationChart,
  toChartNodes,
  toChartPositions,
  type EmployeeOrganizationChart,
} from "@/lib/employeeOrganizationChart";
import { cn } from "@/lib/utils";

const CARD = "rounded-3xl border border-border/75 bg-surface-raised shadow-[var(--shadow-soft)]";

export function ChartLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border/70 bg-surface-raised px-5 py-3 text-2xs text-muted-foreground">
      <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm border border-brand-primary bg-brand-primary-pale" /> Jabatan terisi</span>
      <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm border border-dashed border-warning-line bg-warning-soft" /> Jabatan kosong</span>
      <span className="inline-flex items-center gap-1.5">Plt = pelaksana tugas</span>
      <span className="inline-flex items-center gap-1.5">Anggota = pegawai yang ditempatkan di unit; jabatan terisi dihitung terpisah</span>
    </div>
  );
}

export function EmployeeOrganizationPage() {
  const [employee, setEmployee] = useState<EmployeeLeaveSummary["employee"] | null>(null);
  const [data, setData] = useState<EmployeeOrganizationChart | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);

  const user = useMemo(() => employeeShellUser(employee), [employee]);
  const nodes = useMemo(() => (data ? toChartNodes(data) : []), [data]);
  const positions = useMemo(() => (data ? toChartPositions(data) : []), [data]);

  useEffect(() => {
    void getEmployeeLeaveSummary().then((value) => setEmployee(value.employee)).catch(() => undefined);
    void getEmployeeOrganizationChart()
      .then(setData)
      .catch((cause: unknown) => {
        if (cause instanceof EmployeeChartRequestError && cause.status === 403) setForbidden(true);
        else setError(cause instanceof Error ? cause.message : "Bagan organisasi tidak dapat dimuat.");
      })
      .finally(() => setLoading(false));
  }, []);

  return (
    <AppShell user={user} activeItem="Jabatan Saya">
      <section className="mx-auto max-w-6xl">
        <p className="sq-eyebrow text-brand-primary-deep">Layanan Pegawai</p>
        <h1 className="mt-1 text-2xl font-bold text-brand-heading sm:text-3xl">Bagan Organisasi</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
          Seluruh unit dan jabatan yayasan apa adanya. Gunakan "Temukan saya" untuk melompat ke unit Anda,
          atau "Jalur saya saja" untuk melihat jalur Anda ke atas.
        </p>

        {forbidden ? (
          <div role="alert" className="mt-5 rounded-2xl border border-warning-line bg-warning-soft p-4 text-sm text-warning-ink">
            Akun Anda belum terhubung ke data pegawai aktif, jadi bagan belum dapat ditampilkan.
          </div>
        ) : null}
        {error ? (
          <div role="alert" className="mt-5 rounded-2xl border border-danger-line bg-danger-soft p-4 text-sm text-danger-ink">{error}</div>
        ) : null}

        {loading ? (
          <div className={cn(CARD, "mt-5 flex items-center gap-2 px-5 py-8 text-sm text-muted-foreground")}>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Memuat...
          </div>
        ) : null}

        {data && !data.published ? (
          <div className={cn(CARD, "mt-5 p-5 text-sm leading-6 text-muted-foreground")}>
            Bagan organisasi belum diterbitkan.
          </div>
        ) : null}

        {data?.truncated ? (
          <p className="mt-5 rounded-2xl border border-warning-line bg-warning-soft p-4 text-sm text-warning-ink">
            Bagan ini terlalu besar untuk ditampilkan utuh, jadi sebagian unit tidak ikut tergambar.
          </p>
        ) : null}

        {data?.published ? (
          <div className={cn(CARD, "mt-5 overflow-hidden")}>
            <OrganizationChart
              nodes={nodes}
              positions={positions}
              selection={null}
              onSelect={() => undefined}
              canEdit={false}
              onStart={() => undefined}
              readOnly
              me={{ nodeKey: data.me.unitKey, positionKey: data.me.positionKey }}
              imageTitle="Bagan organisasi Yayasan Sabilul Qur'an"
              asOf={data.asOf}
            />
            <ChartLegend />
          </div>
        ) : null}
      </section>
    </AppShell>
  );
}
