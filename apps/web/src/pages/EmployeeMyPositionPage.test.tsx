import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MyCommitteesView } from "@/components/committees/MyCommitteesSection";
import type { MyCommittee, MyCommitteesOverview } from "@/lib/committees";
import { employeeServices } from "@/lib/employeeServices";
import type { MyPositionPlacement } from "@/lib/myPosition";
import {
  ApproverPreview,
  AssessmentMeasures,
  FoundationDirectionSection,
  JobDescriptionSection,
  PlacementSection,
  PositionChain,
  UnitDirectionSection,
} from "@/pages/EmployeeMyPositionPage";

// ORG-017 Paket 1. Nama orang di berkas ini karangan; tidak ada data pegawai sungguhan.

const seat = (positionTitle: string | null, name: string | null, extra: Partial<MyPositionPlacement["chain"][number]> = {}) => ({
  unitName: "SDIT Sabilul Qur'an",
  positionTitle,
  name,
  acting: false,
  filled: name !== null,
  heldByAccount: false,
  isMe: false,
  isDirectManager: false,
  ...extra,
});

const placement = (overrides: Partial<MyPositionPlacement> = {}): MyPositionPlacement => ({
  placed: true,
  unit: { name: "SDIT Sabilul Qur'an", path: ["Yayasan Sabilul Qur'an", "SDIT Sabilul Qur'an"] },
  position: { title: "Wakil Kepala Kurikulum" },
  chain: [
    seat("Ketua Yayasan", "Hasan Basri"),
    seat("Kepala Sekolah", "Nurul Hidayah", { isDirectManager: true }),
    seat("Wakil Kepala Kurikulum", "Ahmad Fauzi", { isMe: true }),
  ],
  directManager: { unitName: "SDIT Sabilul Qur'an", positionTitle: "Kepala Sekolah", name: "Nurul Hidayah", acting: false, filled: true, heldByAccount: false },
  reports: [],
  reportsTotal: 0,
  peers: [],
  peersTotal: 0,
  ...overrides,
});

describe("ORG-017 rantai jabatan", () => {
  it("menandai saya dan atasan langsung, dan menyebut unitnya", () => {
    const html = renderToStaticMarkup(<PositionChain chain={placement().chain} />);
    expect(html).toContain("Anda");
    expect(html).toContain("Atasan langsung");
    expect(html).toContain("Ketua Yayasan");
    expect(html).toContain("Nurul Hidayah");
  });

  it("kursi kosong tetap tampil sebagai kursi, bukan dihilangkan", () => {
    const html = renderToStaticMarkup(<PositionChain chain={[seat("Kepala Sekolah", null)]} />);
    expect(html).toContain("Kepala Sekolah");
    expect(html).toContain("Belum ada pejabat");
  });

  it("membedakan kursi pengurus yayasan dari kursi yang namanya tidak terbaca", () => {
    const organ = renderToStaticMarkup(
      <PositionChain chain={[seat("Ketua Yayasan", null, { filled: true, heldByAccount: true })]} />,
    );
    expect(organ).toContain("Dijabat pengurus yayasan");

    const unnamed = renderToStaticMarkup(
      <PositionChain chain={[seat("Ketua Yayasan", null, { filled: true })]} />,
    );
    expect(unnamed).toContain("Nama pejabat tidak tersedia");
    expect(unnamed).not.toContain("Dijabat pengurus yayasan");
  });

  it("pelaksana tugas disebut Plt", () => {
    const html = renderToStaticMarkup(<PositionChain chain={[seat("Kepala Sekolah", "Dewi Lestari", { acting: true })]} />);
    expect(html).toContain("Dewi Lestari · Plt");
  });

  it("pegawai tanpa jabatan disebut anggota unitnya, bukan kursi kosong", () => {
    const html = renderToStaticMarkup(<PositionChain chain={[seat(null, "Siti Aminah", { isMe: true })]} />);
    expect(html).toContain("Anggota SDIT Sabilul Qur&#x27;an");
    expect(html).not.toContain("Belum ada pejabat");
  });
});

describe("ORG-017 aturan tampil dan sembunyi (§4)", () => {
  it("tanpa rubrik, bagian Ukuran penilaian tidak dirender sama sekali", () => {
    expect(renderToStaticMarkup(<AssessmentMeasures indicators={null} />)).toBe("");
    expect(renderToStaticMarkup(<AssessmentMeasures indicators={{ indicators: [] }} />)).toBe("");
  });

  it("tanpa rantai penyetuju, bagiannya tidak dirender sama sekali", () => {
    expect(renderToStaticMarkup(<ApproverPreview chain={null} />)).toBe("");
    expect(renderToStaticMarkup(<ApproverPreview chain={[]} />)).toBe("");
  });

  it("tidak pernah menampilkan teks contoh visi, misi, atau uraian jabatan", () => {
    const html = renderToStaticMarkup(<PlacementSection placement={placement()} />);
    for (const forbidden of ["Visi", "Misi", "Uraian jabatan", "belum diisi", "Contoh"]) {
      expect(html).not.toContain(forbidden);
    }
  });

  it("rubrik tampil dengan bobotnya", () => {
    const html = renderToStaticMarkup(
      <AssessmentMeasures indicators={{ indicators: [{ label: "Hasil kerja", description: "Mutu tugas pokok.", weight: 30 }] }} />,
    );
    expect(html).toContain("Hasil kerja");
    expect(html).toContain("30%");
  });

  it("penyetuju tampil berurutan dengan sebutan rungnya", () => {
    const html = renderToStaticMarkup(
      <ApproverPreview chain={[{ name: "Nurul Hidayah", sources: ["DIRECT_MANAGER"] }, { name: "Hasan Basri", sources: ["UNIT_APPROVER"] }]} />,
    );
    expect(html.indexOf("Nurul Hidayah")).toBeLessThan(html.indexOf("Hasan Basri"));
    expect(html).toContain("Atasan langsung");
    expect(html).toContain("Penyetuju unit");
  });
});

describe("ORG-017 pegawai yang belum ada di bagan", () => {
  it("tetap mendapat halaman, dengan keterangan dan tanpa rantai kosong", () => {
    const html = renderToStaticMarkup(<PlacementSection placement={placement({ placed: false, chain: [], position: null, unit: null, directManager: null })} />);
    expect(html).toContain("belum tercatat pada bagan organisasi");
    expect(html).toContain("Hubungi Human Capital");
  });

  it("bawahan dan rekan yang dipotong menyebut sisanya", () => {
    const html = renderToStaticMarkup(<PlacementSection placement={placement({
      reports: [{ unitName: "SDIT Sabilul Qur'an", positionTitle: null, name: "Dewi Lestari", acting: false, filled: true, heldByAccount: false }],
      reportsTotal: 51,
    })} />);
    expect(html).toContain("50 orang lainnya tidak ditampilkan");
  });
});

describe("ORG-017 penemuan layanan", () => {
  it("Jabatan Saya ada di katalog Semua Layanan dan menunjuk rutenya", () => {
    const service = employeeServices.find((item) => item.key === "my-position");
    expect(service?.href).toBe("/app/my-position");
    expect(service?.stage).toBe("available");
  });
});

// ORG-017 Paket 3: bagian yang isinya belum diterbitkan tidak ditampilkan sama sekali — tanpa
// contoh dan tanpa kalimat "belum diisi". Teks di bawah ini karangan.
describe("ORG-017 Paket 3 bagian isi yang diterbitkan", () => {
  it("arah yayasan, arah unit, dan uraian jabatan hilang seluruhnya selama belum terbit", () => {
    expect(renderToStaticMarkup(<FoundationDirectionSection direction={null} />)).toBe("");
    expect(renderToStaticMarkup(<UnitDirectionSection direction={null} unitName="SDIT Sabilul Qur'an" />)).toBe("");
    expect(renderToStaticMarkup(<JobDescriptionSection description={null} />)).toBe("");
  });

  it("arah yayasan menampilkan visi, misi bernomor, dan nilai dengan penjelasannya", () => {
    const html = renderToStaticMarkup(
      <FoundationDirectionSection
        direction={{
          vision: "Menjadi rumah tahfiz",
          mission: ["Mendidik", "Melayani"],
          values: [{ title: "Amanah", description: "Dapat dipercaya" }],
        }}
      />,
    );
    expect(html).toContain("Arah yayasan");
    expect(html).toContain("Menjadi rumah tahfiz");
    expect(html).toContain("list-decimal");
    expect(html).toContain("Amanah");
    expect(html).toContain("Dapat dipercaya");
  });

  it("arah unit memakai nama unitnya sendiri pada judul", () => {
    const html = renderToStaticMarkup(
      <UnitDirectionSection direction={{ vision: "Sekolah penghafal", mission: [] }} unitName="SDIT Contoh" />,
    );
    expect(html).toContain("Arah SDIT Contoh");
    expect(html).toContain("Sekolah penghafal");
  });

  it("uraian jabatan hanya menampilkan daftar yang ada isinya", () => {
    const html = renderToStaticMarkup(
      <JobDescriptionSection
        description={{ purpose: "Mengajar dengan sabar", responsibilities: ["Menyiapkan bahan ajar"], authorities: [], targets: [] }}
      />,
    );
    expect(html).toContain("Mengajar dengan sabar");
    expect(html).toContain("Tanggung jawab utama");
    expect(html).not.toContain("Wewenang");
  });

  it("ukuran khusus jabatan tampil di bawah rubrik sebagai catatan, bukan sebagai bobot", () => {
    const rubric = { indicators: [{ label: "Hasil kerja", description: "", weight: 30 }] };
    const html = renderToStaticMarkup(
      <AssessmentMeasures indicators={rubric} targets={["Kehadiran murid di atas 90%"]} />,
    );
    expect(html).toContain("Ukuran khusus jabatan Anda");
    expect(html).toContain("Kehadiran murid di atas 90%");
    expect(html).toContain("Tidak mengubah perhitungan nilai di atas");
    // Satu-satunya persentase tetap milik rubrik.
    expect(html.match(/%/g)).toHaveLength(2);

    const without = renderToStaticMarkup(<AssessmentMeasures indicators={rubric} targets={[]} />);
    expect(without).not.toContain("Ukuran khusus jabatan Anda");
  });
});

// ORG-012 D-21 (keputusan owner 2027-01-02): Kepanitiaan adalah bagian terakhir Jabatan Saya.
describe("ORG-012 bagian Kepanitiaan di Jabatan Saya", () => {
  const committee = (overrides: Partial<MyCommittee> = {}): MyCommittee => ({
    id: "c1", name: "Panitia SPMB 2027/2028", category: "ADMISSION", description: null, organizer: null,
    startOn: "2027-01-05", endOn: "2027-06-30", status: "ACTIVE", activatedAt: "2027-01-04T02:00:00Z",
    completedAt: null, cancelledAt: null, cancelReason: null, decreeNumber: "003/SKP/YSQ/I/2027",
    role: "SECRETARY", section: null, joinedOn: "2027-01-05", leftOn: null,
    ...overrides,
  });
  const paged = (items: MyCommittee[], total = items.length) =>
    ({ data: { items, pagination: { page: 1, pageSize: 25, total, pageCount: Math.max(1, Math.ceil(total / 25)) } }, loading: false, error: null });
  const idle = { data: null, loading: false, error: null };
  const overview = (overrides: Partial<MyCommitteesOverview> = {}): MyCommitteesOverview => ({
    year: 2027, currentTotal: 1, historyTotal: 0, participation: { total: 1, asChair: 0, asCore: 1, ongoing: 1 }, ...overrides,
  });
  const view = (props: Partial<Parameters<typeof MyCommitteesView>[0]>) => renderToStaticMarkup(
    <MyCommitteesView overview={overview()} current={idle} history={idle} historyOpen={false} selectedId={null}
      onToggleHistory={() => undefined} onOpen={() => undefined} onCurrentPage={() => undefined} onHistoryPage={() => undefined}
      {...props} />,
  );

  it("tidak dirender sama sekali bagi yang bukan panitia, atau selama ringkasannya belum ada", () => {
    expect(view({ overview: null })).toBe("");
    expect(view({ overview: overview({ currentTotal: 0, historyTotal: 0, participation: { total: 0, asChair: 0, asCore: 0, ongoing: 0 } }) })).toBe("");
  });

  it("panitia melihat nama kegiatan, perannya, periode, nomor SK, dan rekap tahunnya", () => {
    const html = view({ current: paged([committee(), committee({ id: "c2", name: "Panitia Wisuda 2027", category: "GRADUATION", role: "SECTION_COORDINATOR", section: "Seksi Acara", decreeNumber: null })]), overview: overview({ currentTotal: 2, participation: { total: 2, asChair: 0, asCore: 1, ongoing: 2 } }) });
    expect(html).toContain('id="kepanitiaan"');
    expect(html).toContain("Sedang berjalan");
    expect(html).toContain("Panitia SPMB 2027/2028");
    expect(html).toContain("Sekretaris");
    expect(html).toContain("SK 003/SKP/YSQ/I/2027");
    expect(html).toContain("Koordinator Seksi · Seksi Acara");
    expect(html).toContain("Tahun 2027: 2 kepanitiaan, 1 sebagai pengurus inti lainnya.");
    // Tanpa riwayat, tombol riwayat tidak ada.
    expect(html).not.toContain("Riwayat (");
  });

  it("riwayat tertutup sampai dibuka, dan menyebut jumlahnya", () => {
    const closed = view({ current: paged([committee()]), overview: overview({ historyTotal: 3 }) });
    expect(closed).toContain("Riwayat (3)");
    expect(closed).toContain('aria-expanded="false"');
    expect(closed).not.toContain("Panitia Ujian Lalu");
    const open = view({
      current: paged([committee()]), overview: overview({ historyTotal: 3 }), historyOpen: true,
      history: paged([committee({ id: "c9", name: "Panitia Ujian Lalu", status: "CANCELLED", leftOn: "2026-05-01" })], 3),
    });
    expect(open).toContain('aria-expanded="true"');
    expect(open).toContain("Panitia Ujian Lalu");
    expect(open).toContain("Dibatalkan");
  });

  it("yang hanya punya riwayat tetap mendapat bagiannya, tanpa judul Sedang berjalan", () => {
    const html = view({
      overview: overview({ currentTotal: 0, historyTotal: 1, participation: { total: 0, asChair: 0, asCore: 0, ongoing: 0 } }),
      historyOpen: true, history: paged([committee({ status: "COMPLETED", leftOn: "2026-06-30" })]),
    });
    expect(html).toContain("Kepanitiaan");
    expect(html).not.toContain("Sedang berjalan");
    expect(html).toContain("Selesai");
    // Tidak ada yang dihitung tahun ini, jadi baris rekap tidak ada.
    expect(html).not.toContain("Tahun 2027");
  });

  it("daftar yang gagal dimuat mengatakannya, bukan tampil kosong", () => {
    const html = view({ current: { data: null, loading: false, error: "Kepanitiaan tidak dapat dimuat." } });
    expect(html).toContain('role="alert"');
    expect(html).toContain("Kepanitiaan tidak dapat dimuat.");
  });

  it("tidak pernah menampilkan nomor pegawai atau kontak", () => {
    const html = view({ current: paged([committee()]) });
    expect(html).not.toMatch(/NIP|@|08\d{8}/);
  });
});
