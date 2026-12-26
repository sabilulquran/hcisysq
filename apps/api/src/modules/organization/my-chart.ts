// ORG-017 Paket 2: bagan organisasi yang boleh dilihat pegawai biasa.
// Spesifikasi: docs/domain/my-position.md §10 dan docs/domain/organization-designer-ux-spec.md §12.
//
// Murni: tidak ada HTTP, tidak ada database. Masukannya satu snapshot bagan terbit, keluarannya
// bentuk ringkas yang hanya memuat nama unit, nama jabatan, nama pejabat, dan jumlah anggota.
// Dua hal yang sengaja tidak ikut: identitas orang selain namanya (tidak ada employeeId, nomor
// pegawai, surel, atau status akun) dan kunci internal bagan (`stable_key`). Kunci di jawaban ini
// adalah nomor urut buatan ("u1", "p3") yang hanya berlaku untuk satu jawaban, sehingga tidak ada
// pengenal tetap yang bocor dan tidak ada yang bisa dipakai memanggil endpoint admin.

import type { OrganizationSnapshot } from "./domain.js";
import { isEffective } from "./jakarta-date.js";

/** ENG-LIST-001: bagan adalah satu objek editorial, tetapi tetap diberi batas keras. */
export const MY_CHART_UNIT_CAP = 600;
export const MY_CHART_POSITION_CAP = 2_000;

export interface MyChartUnit {
  key: string;
  name: string;
  parentKey: string | null;
  nodeType: string;
  memberCount: number;
  leaderPositionKey: string | null;
  visualRankOffset: number;
}

export interface MyChartPosition {
  key: string;
  unitKey: string;
  title: string;
  parentPositionKey: string | null;
  /** Null bila kursinya kosong, atau dipegang akun organ yang bukan pegawai. */
  holderName: string | null;
  filled: boolean;
  acting: boolean;
  visualRankOffset: number;
}

export interface MyChartView {
  units: MyChartUnit[];
  positions: MyChartPosition[];
  /** Di mana saya berada pada bagan ini; dua-duanya null bila saya belum tercatat. */
  me: { unitKey: string | null; positionKey: string | null };
  /** Benar bila batas keras di atas memotong bagan; halaman memberi tahu pembacanya. */
  truncated: boolean;
}

export interface BuildMyChartInput {
  snapshot: OrganizationSnapshot;
  employeeId: string;
  asOf: string;
  /** Nama pegawai menurut employeeId; route mengambilnya dalam satu query. */
  names: ReadonlyMap<string, string>;
}

export function buildMyChartView(input: BuildMyChartInput): MyChartView {
  const { snapshot, employeeId, asOf, names } = input;
  const live = <T extends { active: boolean; effectiveFrom: string; effectiveTo: string | null }>(item: T) =>
    item.active && isEffective(item.effectiveFrom, item.effectiveTo, asOf);

  const liveNodes = snapshot.nodes.filter(live);
  const livePositions = snapshot.positions.filter(live);
  const memberships = snapshot.memberships.filter((item) => isEffective(item.effectiveFrom, item.effectiveTo, asOf));
  const incumbencies = snapshot.incumbencies.filter((item) => isEffective(item.effectiveFrom, item.effectiveTo, asOf));
  const bindings = snapshot.authorityBindings.filter((item) => isEffective(item.effectiveFrom, item.effectiveTo, asOf));

  // Urutan tetap (menurut nama) supaya pemotongan pada batas keras selalu memilih baris yang sama.
  const nodes = [...liveNodes].sort((a, b) => a.name.localeCompare(b.name) || a.stableKey.localeCompare(b.stableKey));
  const keptNodes = nodes.slice(0, MY_CHART_UNIT_CAP);
  const nodeKeyOf = new Map<string, string>();
  keptNodes.forEach((node, index) => nodeKeyOf.set(node.stableKey, `u${index + 1}`));

  const positions = [...livePositions]
    .filter((position) => nodeKeyOf.has(position.nodeKey))
    .sort((a, b) => a.title.localeCompare(b.title) || a.stableKey.localeCompare(b.stableKey));
  const keptPositions = positions.slice(0, MY_CHART_POSITION_CAP);
  const positionKeyOf = new Map<string, string>();
  keptPositions.forEach((position, index) => positionKeyOf.set(position.stableKey, `p${index + 1}`));

  const holderOf = (positionKey: string) => {
    const held = incumbencies.filter((item) => item.positionKey === positionKey);
    const primary = held.find((item) => item.kind === "PRIMARY");
    if (primary) return { employeeId: primary.employeeId ?? null, acting: false };
    const acting = held.find((item) => item.kind === "ACTING");
    return acting ? { employeeId: acting.employeeId ?? null, acting: true } : null;
  };

  /** Kursi pemimpin yang benar-benar melekat pada unit ini sendiri, tanpa memanjat ke induk. */
  const leaderOf = (nodeStableKey: string): string | null => {
    const binding = bindings.find(
      (item) => item.subjectKind === "NODE" && item.subjectKey === nodeStableKey && item.bindingType === "LEADER",
    );
    const key = binding ? positionKeyOf.get(binding.targetPositionKey) : undefined;
    return key ?? null;
  };

  const units: MyChartUnit[] = keptNodes.map((node) => {
    const parentKey = node.parentNodeKey ? nodeKeyOf.get(node.parentNodeKey) ?? null : null;
    return {
      key: nodeKeyOf.get(node.stableKey)!,
      name: node.name,
      parentKey,
      nodeType: node.nodeType,
      memberCount: memberships.filter((item) => item.nodeKey === node.stableKey && item.isPrimary).length,
      leaderPositionKey: leaderOf(node.stableKey),
      visualRankOffset: node.visualRankOffset,
    };
  });

  const chartPositions: MyChartPosition[] = keptPositions.map((position) => {
    const holder = holderOf(position.stableKey);
    const parent = position.parentPositionKey ? positionKeyOf.get(position.parentPositionKey) ?? null : null;
    return {
      key: positionKeyOf.get(position.stableKey)!,
      unitKey: nodeKeyOf.get(position.nodeKey)!,
      title: position.title,
      parentPositionKey: parent,
      holderName: holder?.employeeId ? names.get(holder.employeeId) ?? null : null,
      filled: holder !== null,
      acting: holder?.acting ?? false,
      visualRankOffset: position.visualRankOffset,
    };
  });

  const ownIncumbency = incumbencies.find((item) => item.employeeId === employeeId && item.kind === "PRIMARY")
    ?? incumbencies.find((item) => item.employeeId === employeeId);
  const myPosition = ownIncumbency
    ? livePositions.find((position) => position.stableKey === ownIncumbency.positionKey) ?? null
    : null;
  const membership = memberships.find((item) => item.employeeId === employeeId && item.isPrimary)
    ?? memberships.find((item) => item.employeeId === employeeId);
  const myNodeStableKey = myPosition?.nodeKey ?? membership?.nodeKey ?? null;

  return {
    units,
    positions: chartPositions,
    me: {
      unitKey: myNodeStableKey ? nodeKeyOf.get(myNodeStableKey) ?? null : null,
      positionKey: myPosition ? positionKeyOf.get(myPosition.stableKey) ?? null : null,
    },
    truncated: nodes.length > keptNodes.length || positions.length > keptPositions.length,
  };
}

/** Setiap employeeId yang namanya dibutuhkan jawaban ini, supaya route mengambilnya satu kali. */
export function chartEmployeeIds(snapshot: OrganizationSnapshot, asOf: string): string[] {
  const ids = new Set<string>();
  for (const item of snapshot.incumbencies) {
    if (!isEffective(item.effectiveFrom, item.effectiveTo, asOf)) continue;
    if (item.employeeId) ids.add(item.employeeId);
  }
  return [...ids];
}
