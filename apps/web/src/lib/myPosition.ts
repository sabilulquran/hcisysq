// ORG-017 "Jabatan Saya" client. Semua aturan ada di API: siapa yang boleh membaca apa, rantai
// mana yang ditampilkan, dan rubrik mana yang berlaku. Modul ini hanya membentuk permintaan dan
// menamai nilai. Spesifikasi: docs/domain/my-position.md.

export interface MyPositionPerson {
  unitName: string;
  positionTitle: string | null;
  /** Null berarti kursinya kosong, atau dipegang akun organ yang bukan pegawai. */
  name: string | null;
  acting: boolean;
  filled: boolean;
  /** Kursi dipegang akun pengurus yayasan, bukan seorang pegawai. */
  heldByAccount: boolean;
}

export interface MyPositionChainStep extends MyPositionPerson {
  isMe: boolean;
  isDirectManager: boolean;
}

export interface MyPositionPlacement {
  placed: boolean;
  unit: { name: string; path: string[] } | null;
  position: { title: string } | null;
  /** Dari puncak sampai saya. */
  chain: MyPositionChainStep[];
  directManager: MyPositionPerson | null;
  reports: MyPositionPerson[];
  reportsTotal: number;
  peers: MyPositionPerson[];
  peersTotal: number;
}

export interface MyPositionRubricIndicator {
  label: string;
  description: string;
  weight: number;
}

export interface MyPosition {
  asOf: string;
  employeeName: string;
  /** Salah bila yayasan belum pernah menerbitkan bagan; layar lalu hanya menjelaskan itu. */
  published: boolean;
  position: MyPositionPlacement | null;
  rubric: { indicators: MyPositionRubricIndicator[] } | null;
  approvalChain: Array<{ name: string; sources: string[] }> | null;
  /** ORG-017 Paket 3. Null bila belum diterbitkan; bagian yang null tidak ditampilkan sama sekali. */
  foundation: FoundationDirection | null;
  unitDirection: UnitDirection | null;
  jobDescription: JobDescription | null;
}

/** Arah yayasan yang sudah diterbitkan Human Capital (ORG-017 Paket 3). */
export interface FoundationDirection {
  vision: string;
  mission: string[];
  values: Array<{ title: string; description: string }>;
}

export interface UnitDirection {
  vision: string;
  mission: string[];
}

export interface JobDescription {
  purpose: string;
  responsibilities: string[];
  authorities: string[];
  /** Ukuran khusus jabatan; catatan di bawah rubrik, bukan bobot penilaian (PERF-001 tetap). */
  targets: string[];
}

export class MyPositionRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null) {
    super(message);
  }
}

export async function getMyPosition(): Promise<MyPosition> {
  const response = await fetch("/api/employees/me/position", {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  const body = await response.json().catch(() => null) as MyPosition | { message?: string; code?: string } | null;
  if (!response.ok) {
    const problem = body as { message?: string; code?: string } | null;
    throw new MyPositionRequestError(
      problem?.message ?? "Jabatan Saya tidak dapat dimuat.",
      response.status,
      problem?.code ?? null,
    );
  }
  return body as MyPosition;
}

/** Nama kursi untuk dibaca: nama orang, "Plt" bila pelaksana tugas, atau keterangan kosong. */
export function seatHolderLabel(person: MyPositionPerson): string {
  if (person.name) return person.acting ? `${person.name} · Plt` : person.name;
  if (person.heldByAccount) return "Dijabat pengurus yayasan";
  return person.filled ? "Nama pejabat tidak tersedia" : "Belum ada pejabat";
}

/** Inisial untuk penanda bulat pada kartu rantai. */
export function initialsOf(name: string | null): string {
  if (!name) return "–";
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("");
}
