// ORG-017 "Jabatan Saya": di mana saya berdiri pada bagan, siapa atasan dan rekan saya, dengan
// apa kerja saya diukur, dan siapa yang menyetujui pengajuan saya.
// Spesifikasi: docs/domain/my-position.md.
//
// Bagian yang datanya belum ada **tidak ditampilkan sama sekali** (§4): tanpa teks contoh, tanpa
// "belum diisi". Visi, misi, nilai, dan uraian jabatan masuk pada Paket 3, lewat layar pengisian
// Human Capital; sampai itu ada, layar ini diam tentangnya.

import { ArrowUp, ClipboardList, Compass, Loader2, Network, Scale, Stamp, UsersRound } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { MyCommitteesSection } from "@/components/committees/MyCommitteesSection";
import { AppShell } from "@/layouts/AppShell";
import { approvalSourcesLabel } from "@/lib/approvalSources";
import { employeeShellUser } from "@/lib/employeeIdentity";
import { getEmployeeLeaveSummary, type EmployeeLeaveSummary } from "@/lib/employeeLeave";
import {
  getMyPosition,
  initialsOf,
  MyPositionRequestError,
  seatHolderLabel,
  type MyPosition,
  type MyPositionChainStep,
  type MyPositionPerson,
  type MyPositionPlacement,
} from "@/lib/myPosition";
import { cn } from "@/lib/utils";

const CARD = "rounded-3xl border border-border/75 bg-surface-raised shadow-[var(--shadow-soft)]";

/** Satu nada per tingkat, berulang pada bagan yang dalam; tidak pernah satu-satunya penanda. */
const LEVEL_TONE = [
  "bg-brand-primary text-brand-foreground",
  "bg-brand-primary-pale text-brand-primary-deep",
  "bg-info-soft text-info-ink",
  "bg-muted text-muted-foreground",
];

export function PositionChain({ chain }: { chain: MyPositionChainStep[] }) {
  if (!chain.length) return null;
  return (
    <ol className="space-y-0" aria-label="Jalur jabatan saya dari puncak">
      {chain.map((step, index) => (
        <li key={`${step.positionTitle ?? "anggota"}-${index}`}>
          {index > 0 ? (
            <span aria-hidden="true" className="ml-5 block h-4 w-px bg-brand-primary/35" />
          ) : null}
          <div
            className={cn(
              "flex min-h-11 items-start gap-3 rounded-2xl border p-3",
              step.isMe
                ? "border-brand-primary bg-brand-primary-pale/50"
                : step.isDirectManager
                  ? "border-info-line bg-info-soft/60"
                  : "border-border/70 bg-surface",
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xs font-bold",
                LEVEL_TONE[Math.min(index, LEVEL_TONE.length - 1)],
              )}
            >
              {initialsOf(step.name)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold text-brand-heading">
                {step.positionTitle ?? `Anggota ${step.unitName}`}
              </span>
              <span className="mt-0.5 block text-xs text-muted-foreground">
                {seatHolderLabel(step)}
                {step.positionTitle ? ` · ${step.unitName}` : ""}
              </span>
              {/* Lencana ikut kolom teks, bukan kolom kanan: pada lebar 375 kolom kanan memaksa
                  judul dan nama membungkus menjadi tiga baris. */}
              {step.isMe ? (
                <span className="mt-1.5 inline-flex rounded-full bg-brand-primary px-2.5 py-1 text-2xs font-bold text-brand-foreground">Anda</span>
              ) : step.isDirectManager ? (
                <span className="mt-1.5 inline-flex rounded-full bg-info-soft px-2.5 py-1 text-2xs font-bold text-info-ink">Atasan langsung</span>
              ) : null}
            </span>
          </div>
        </li>
      ))}
    </ol>
  );
}

function PeopleList({ people, total, empty }: { people: MyPositionPerson[]; total: number; empty: string }) {
  if (!people.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <>
      <ul className="space-y-1.5">
        {people.map((person, index) => (
          <li key={`${person.name ?? "kosong"}-${index}`} className="rounded-xl border border-border/60 bg-surface px-3 py-2">
            <span className="block text-sm font-semibold text-brand-heading">{seatHolderLabel(person)}</span>
            <span className="text-xs text-muted-foreground">{person.positionTitle ?? `Anggota ${person.unitName}`}</span>
          </li>
        ))}
      </ul>
      {total > people.length ? (
        <p className="mt-2 text-xs text-muted-foreground">{total - people.length} orang lainnya tidak ditampilkan di sini.</p>
      ) : null}
    </>
  );
}

export function WorkRelations({ placement }: { placement: MyPositionPlacement }) {
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <div>
        <h3 className="text-sm font-bold text-brand-heading">Atasan langsung</h3>
        <p className="mt-1.5 text-sm text-muted-foreground">
          {placement.directManager
            ? `${seatHolderLabel(placement.directManager)}${placement.directManager.positionTitle ? ` · ${placement.directManager.positionTitle}` : ""}`
            : "Belum dapat ditentukan dari bagan. Hubungi Human Capital."}
        </p>
      </div>
      <div>
        <h3 className="text-sm font-bold text-brand-heading">Langsung di bawah saya</h3>
        <div className="mt-1.5">
          <PeopleList people={placement.reports} total={placement.reportsTotal} empty="Tidak ada." />
        </div>
      </div>
      <div>
        <h3 className="text-sm font-bold text-brand-heading">Rekan setingkat</h3>
        <div className="mt-1.5">
          <PeopleList people={placement.peers} total={placement.peersTotal} empty="Tidak ada." />
        </div>
      </div>
    </div>
  );
}

/** Daftar bernomor atau bertitik dengan judul kecil; dipakai tiga bagian ORG-017 Paket 3. */
function DirectionList({ label, items, ordered }: { label: string; items: string[]; ordered?: boolean }) {
  if (items.length === 0) return null;
  const Tag = ordered ? "ol" : "ul";
  return (
    <div className="mt-3">
      <h3 className="text-sm font-bold text-brand-heading">{label}</h3>
      <Tag className={cn("mt-1 space-y-1 pl-5 text-sm leading-6 text-muted-foreground", ordered ? "list-decimal" : "list-disc")}>
        {items.map((item, index) => <li key={`${label}-${index}`}>{item}</li>)}
      </Tag>
    </div>
  );
}

/**
 * Bagian 2: arah yayasan. Seluruhnya tidak ditampilkan selama Human Capital belum menerbitkannya —
 * tanpa contoh dan tanpa kalimat "belum diisi" (keputusan Paket 1, dilanjutkan di Paket 3).
 */
export function FoundationDirectionSection({ direction }: { direction: MyPosition["foundation"] }) {
  if (!direction) return null;
  return (
    <section className={cn(CARD, "mt-4 p-5")} aria-labelledby="arah-yayasan">
      <div className="flex items-center gap-2">
        <Compass className="h-4 w-4 text-brand-primary-deep" aria-hidden="true" />
        <h2 id="arah-yayasan" className="text-lg font-bold text-brand-heading">Arah yayasan</h2>
      </div>
      {direction.vision ? <p className="mt-2 text-sm leading-6 text-foreground">{direction.vision}</p> : null}
      <DirectionList label="Misi" items={direction.mission} ordered />
      {direction.values.length > 0 ? (
        <div className="mt-3">
          <h3 className="text-sm font-bold text-brand-heading">Nilai</h3>
          <ul className="mt-1 space-y-2">
            {direction.values.map((value, index) => (
              <li key={`nilai-${index}`} className="rounded-2xl border border-border/60 bg-surface p-3">
                <p className="text-sm font-bold text-brand-heading">{value.title}</p>
                {value.description ? (
                  <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{value.description}</p>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

/** Bagian 3: arah unit kerja saya. */
export function UnitDirectionSection({ direction, unitName }: {
  direction: MyPosition["unitDirection"]; unitName: string | null;
}) {
  if (!direction) return null;
  return (
    <section className={cn(CARD, "mt-4 p-5")} aria-labelledby="arah-unit">
      <div className="flex items-center gap-2">
        <Compass className="h-4 w-4 text-brand-primary-deep" aria-hidden="true" />
        <h2 id="arah-unit" className="text-lg font-bold text-brand-heading">
          {unitName ? `Arah ${unitName}` : "Arah unit kerja saya"}
        </h2>
      </div>
      {direction.vision ? <p className="mt-2 text-sm leading-6 text-foreground">{direction.vision}</p> : null}
      <DirectionList label="Misi" items={direction.mission} ordered />
    </section>
  );
}

/** Bagian 4: uraian jabatan. "Hubungan kerja" tetap diturunkan dari bagan, bukan diketik. */
export function JobDescriptionSection({ description }: { description: MyPosition["jobDescription"] }) {
  if (!description) return null;
  return (
    <section className={cn(CARD, "mt-4 p-5")} aria-labelledby="uraian-jabatan">
      <div className="flex items-center gap-2">
        <ClipboardList className="h-4 w-4 text-brand-primary-deep" aria-hidden="true" />
        <h2 id="uraian-jabatan" className="text-lg font-bold text-brand-heading">Uraian jabatan</h2>
      </div>
      {description.purpose ? <p className="mt-2 text-sm leading-6 text-foreground">{description.purpose}</p> : null}
      <DirectionList label="Tanggung jawab utama" items={description.responsibilities} />
      <DirectionList label="Wewenang" items={description.authorities} />
    </section>
  );
}

export function AssessmentMeasures({ indicators, targets }: {
  indicators: MyPosition["rubric"];
  /** Ukuran khusus jabatan (ORG-017 Paket 3): catatan di bawah rubrik; PERF-001 tidak berubah. */
  targets?: string[];
}) {
  if (!indicators?.indicators.length) return null;
  return (
    <section className={cn(CARD, "mt-4 p-5")} aria-labelledby="ukuran-penilaian">
      <div className="flex items-center gap-2">
        <Scale className="h-4 w-4 text-brand-primary-deep" aria-hidden="true" />
        <h2 id="ukuran-penilaian" className="text-lg font-bold text-brand-heading">Ukuran penilaian</h2>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        Hal yang dinilai pada jabatan Anda, beserta bobotnya. Penilaian sendiri dilakukan di menu Kinerja.
      </p>
      <ul className="mt-3 space-y-2">
        {indicators.indicators.map((indicator) => (
          <li key={indicator.label} className="rounded-2xl border border-border/60 bg-surface p-3">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-sm font-bold text-brand-heading">{indicator.label}</span>
              <span className="shrink-0 text-sm font-bold text-brand-primary-deep">{indicator.weight}%</span>
            </div>
            {indicator.description ? (
              <p className="mt-1 text-xs leading-5 text-muted-foreground">{indicator.description}</p>
            ) : null}
          </li>
        ))}
      </ul>
      {targets && targets.length > 0 ? (
        <div className="mt-4 rounded-2xl border border-border/60 bg-muted/40 p-3">
          <h3 className="text-sm font-bold text-brand-heading">Ukuran khusus jabatan Anda</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Catatan dari Human Capital. Tidak mengubah perhitungan nilai di atas.
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-6 text-muted-foreground">
            {targets.map((target, index) => <li key={`target-${index}`}>{target}</li>)}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

export function ApproverPreview({ chain }: { chain: MyPosition["approvalChain"] }) {
  if (!chain?.length) return null;
  return (
    <section className={cn(CARD, "mt-4 p-5")} aria-labelledby="penyetuju">
      <div className="flex items-center gap-2">
        <Stamp className="h-4 w-4 text-brand-primary-deep" aria-hidden="true" />
        <h2 id="penyetuju" className="text-lg font-bold text-brand-heading">Pengajuan saya disetujui siapa</h2>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        Urutan penyetuju cuti tahunan Anda hari ini. Pengajuan lain menampilkan penyetujunya sendiri sebelum dikirim.
      </p>
      <ol className="mt-3 space-y-1.5">
        {chain.map((step, index) => (
          <li key={`${step.name}-${index}`} className="flex min-h-11 items-center gap-3 rounded-xl border border-border/60 bg-surface px-3 py-2">
            <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-primary-pale text-xs font-bold text-brand-primary-deep">
              {index + 1}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-brand-heading">{step.name}</span>
              <span className="text-xs text-muted-foreground">{approvalSourcesLabel(step.sources) || "Penyetuju"}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function PlacementSection({ placement }: { placement: MyPositionPlacement }) {
  if (!placement.placed) {
    return (
      <section className={cn(CARD, "mt-4 p-5")}>
        <h2 className="text-lg font-bold text-brand-heading">Posisi saya di struktur</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Anda belum tercatat pada bagan organisasi yang berlaku, jadi jalur jabatan Anda belum dapat ditampilkan.
          Hubungi Human Capital agar unit dan jabatan Anda dicatat.
        </p>
      </section>
    );
  }
  return (
    <section className={cn(CARD, "mt-4 p-5")} aria-labelledby="posisi-saya">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ArrowUp className="h-4 w-4 text-brand-primary-deep" aria-hidden="true" />
          <h2 id="posisi-saya" className="text-lg font-bold text-brand-heading">Posisi saya di struktur</h2>
        </div>
        {/* ORG-017 Paket 2: dua tampilan yang sama isinya — jalur saya di sini, bagan penuh di
            halaman Bagan Organisasi. */}
        <div className="inline-flex rounded-xl border border-border bg-surface p-0.5" role="group" aria-label="Tampilan bagan">
          <span className="inline-flex min-h-11 items-center rounded-lg bg-brand-primary px-3 text-xs font-bold text-brand-foreground">
            Jalur saya
          </span>
          <a
            href="/app/organization"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-xs font-bold text-muted-foreground hover:bg-muted"
          >
            <Network className="h-3.5 w-3.5" aria-hidden="true" />
            Seluruh bagan
          </a>
        </div>
      </div>
      {placement.unit ? (
        <p className="mt-1 text-sm text-muted-foreground">{placement.unit.path.join(" › ")}</p>
      ) : null}
      <div className="mt-4">
        <PositionChain chain={placement.chain} />
      </div>
      <div className="mt-5 border-t border-border/60 pt-4">
        <div className="flex items-center gap-2">
          <UsersRound className="h-4 w-4 text-brand-primary-deep" aria-hidden="true" />
          <h2 className="text-base font-bold text-brand-heading">Hubungan kerja</h2>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">Diturunkan dari bagan, bukan diketik.</p>
        <div className="mt-3">
          <WorkRelations placement={placement} />
        </div>
      </div>
    </section>
  );
}

export function EmployeeMyPositionPage() {
  const [employee, setEmployee] = useState<EmployeeLeaveSummary["employee"] | null>(null);
  const [data, setData] = useState<MyPosition | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);

  const user = useMemo(() => employeeShellUser(employee), [employee]);

  useEffect(() => {
    void getEmployeeLeaveSummary().then((value) => setEmployee(value.employee)).catch(() => undefined);
    void getMyPosition()
      .then(setData)
      .catch((cause: unknown) => {
        if (cause instanceof MyPositionRequestError && cause.status === 403) setForbidden(true);
        else setError(cause instanceof Error ? cause.message : "Jabatan Saya tidak dapat dimuat.");
      })
      .finally(() => setLoading(false));
  }, []);

  return (
    <AppShell user={user} activeItem="Jabatan Saya">
      <section className="mx-auto max-w-4xl">
        <p className="sq-eyebrow text-brand-primary-deep">Layanan Pegawai</p>
        <h1 className="mt-1 text-2xl font-bold text-brand-heading sm:text-3xl">Jabatan Saya</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
          Kedudukan Anda pada bagan organisasi yang berlaku, hubungan kerja Anda, dan ukuran penilaiannya.
        </p>

        {forbidden ? (
          <div role="alert" className="mt-5 rounded-2xl border border-warning-line bg-warning-soft p-4 text-sm text-warning-ink">
            Akun Anda belum terhubung ke data pegawai aktif, jadi jabatan Anda belum dapat ditampilkan.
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
            Bagan organisasi belum diterbitkan, jadi kedudukan Anda belum dapat ditampilkan.
          </div>
        ) : null}

        {data?.published && data.position ? <PlacementSection placement={data.position} /> : null}
        {/* Arah yayasan tidak bergantung pada bagan, jadi ia tampil juga saat bagan belum terbit. */}
        {data ? <FoundationDirectionSection direction={data.foundation} /> : null}
        {data?.published ? (
          <UnitDirectionSection direction={data.unitDirection} unitName={data.position?.unit?.name ?? null} />
        ) : null}
        {data?.published ? <JobDescriptionSection description={data.jobDescription} /> : null}
        {data?.published ? (
          <AssessmentMeasures indicators={data.rubric} targets={data.jobDescription?.targets ?? []} />
        ) : null}
        {data?.published ? <ApproverPreview chain={data.approvalChain} /> : null}
        {/* ORG-012 D-21: kepanitiaan tidak bergantung pada bagan, jadi bagiannya tampil juga saat
            bagan belum terbit. Akun yang bukan pegawai sudah mendapat keterangannya di atas. */}
        {forbidden ? null : <MyCommitteesSection />}
      </section>
    </AppShell>
  );
}
