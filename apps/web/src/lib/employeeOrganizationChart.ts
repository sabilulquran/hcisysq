// ORG-017 Paket 2: bagan organisasi versi pegawai. Semua aturan ada di API; modul ini hanya
// membentuk permintaan, menamai nilai, dan menerjemahkan jawaban yang sempit itu ke bentuk yang
// dipakai komponen bagan bersama. Spesifikasi: docs/domain/my-position.md §10.

import type { OrganizationNode, OrganizationPosition } from "@/lib/organizationDesigner";

export interface EmployeeChartUnit {
  key: string;
  name: string;
  parentKey: string | null;
  nodeType: string;
  memberCount: number;
  leaderPositionKey: string | null;
  visualRankOffset: number;
}

export interface EmployeeChartPosition {
  key: string;
  unitKey: string;
  title: string;
  parentPositionKey: string | null;
  holderName: string | null;
  filled: boolean;
  acting: boolean;
  visualRankOffset: number;
}

export interface EmployeeOrganizationChart {
  asOf: string;
  /** Salah bila yayasan belum pernah menerbitkan bagan. */
  published: boolean;
  units: EmployeeChartUnit[];
  positions: EmployeeChartPosition[];
  me: { unitKey: string | null; positionKey: string | null };
  truncated: boolean;
}

export class EmployeeChartRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null) {
    super(message);
  }
}

export async function getEmployeeOrganizationChart(): Promise<EmployeeOrganizationChart> {
  const response = await fetch("/api/employees/me/organization-chart", {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  const body = await response.json().catch(() => null) as EmployeeOrganizationChart | { message?: string; code?: string } | null;
  if (!response.ok) {
    const problem = body as { message?: string; code?: string } | null;
    throw new EmployeeChartRequestError(
      problem?.message ?? "Bagan organisasi tidak dapat dimuat.",
      response.status,
      problem?.code ?? null,
    );
  }
  return body as EmployeeOrganizationChart;
}

const PLACEHOLDER_DATE = "1970-01-01";

/**
 * Jawaban pegawai dibawa ke bentuk yang dibaca komponen bagan bersama. Bidang yang hanya berarti
 * di layar admin (tanggal berlaku, kode integrasi, kebijakan kekosongan, id baris) diisi nilai
 * netral: tampilan pegawai tidak pernah menampilkannya, dan API memang tidak mengirimkannya.
 */
export function toChartNodes(chart: EmployeeOrganizationChart): OrganizationNode[] {
  return chart.units.map((unit) => ({
    id: unit.key,
    stableKey: unit.key,
    name: unit.name,
    nodeType: unit.nodeType,
    parentNodeKey: unit.parentKey,
    active: true,
    effectiveFrom: PLACEHOLDER_DATE,
    effectiveTo: null,
    visualRankOffset: unit.visualRankOffset,
    integrationCode: null,
    memberCount: unit.memberCount,
    leaderPositionKey: unit.leaderPositionKey,
  }));
}

export function toChartPositions(chart: EmployeeOrganizationChart): OrganizationPosition[] {
  return chart.positions.map((position) => ({
    id: position.key,
    stableKey: position.key,
    nodeKey: position.unitKey,
    title: position.title,
    parentPositionKey: position.parentPositionKey,
    singleIncumbent: true,
    vacancyPolicy: "CLIMB_TO_PARENT" as const,
    active: true,
    effectiveFrom: PLACEHOLDER_DATE,
    effectiveTo: null,
    visualRankOffset: position.visualRankOffset,
    primaryIncumbent: position.filled && !position.acting
      ? holder(position)
      : null,
    actingIncumbent: position.filled && position.acting
      ? holder(position)
      : null,
  }));
}

/** Kursi terisi yang namanya tidak dikirim (dipegang akun organ) tetap terbaca sebagai terisi. */
function holder(position: EmployeeChartPosition) {
  return {
    employeeId: "",
    employeeName: position.holderName ?? "Dijabat pengurus yayasan",
    effectiveFrom: PLACEHOLDER_DATE,
    effectiveTo: null,
  };
}
