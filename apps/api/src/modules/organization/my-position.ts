// ORG-017 Paket 1: apa yang satu pegawai boleh tahu tentang kedudukannya sendiri di bagan.
// Spesifikasi: docs/domain/my-position.md.
//
// Murni: tidak ada HTTP, tidak ada database. Masukannya satu snapshot bagan terbit
// (`repository.loadEffectiveSnapshot`), keluarannya rantai ke atas, atasan, bawahan langsung, dan
// rekan setingkat — identitas orang masih berupa `employeeId`, karena nama diambil route dalam
// satu query. `toMyPositionView` lalu menukar id itu dengan nama dan **membuang id-nya**, sehingga
// jawaban yang sampai ke pegawai hanya memuat nama unit, nama jabatan, dan nama orang. Tidak ada
// nomor pegawai, surel, nomor telepon, atau status akun di jalur ini (P-02).

import type { OrganizationSnapshot } from "./domain.js";
import { isEffective } from "./jakarta-date.js";

/** ENG-LIST-001 (pengecualian dicatat di spec §6): satu layar, daftar orang di sekitar satu kursi. */
export const MY_POSITION_PEOPLE_CAP = 50;

/** Satu kursi pada rantai, atau satu orang di sekitar saya. */
export interface MyPositionSeat {
  unitNodeKey: string;
  unitName: string;
  positionKey: string | null;
  positionTitle: string | null;
  /** Null bila kursinya kosong, atau diduduki akun (ORG-013) yang bukan pegawai. */
  holderEmployeeId: string | null;
  /** PRIMARY, ACTING (Plt), atau null bila kursinya kosong. */
  holderKind: "PRIMARY" | "ACTING" | null;
}

export interface MyPositionChainStep extends MyPositionSeat {
  /** Benar pada satu langkah saja: kedudukan saya sendiri. */
  isMe: boolean;
  /** Benar pada kursi yang resolver sebut sebagai atasan langsung saya. */
  isDirectManager: boolean;
}

export interface MyPositionStructure {
  /** Saya punya keanggotaan unit atau jabatan pada bagan terbit. */
  placed: boolean;
  unit: { nodeKey: string; name: string; path: string[] } | null;
  position: { key: string; title: string } | null;
  /** Dari puncak ke saya; langkah terakhir selalu saya sendiri bila `placed`. */
  chain: MyPositionChainStep[];
  reports: MyPositionSeat[];
  reportsTotal: number;
  peers: MyPositionSeat[];
  peersTotal: number;
}

export interface BuildMyPositionInput {
  snapshot: OrganizationSnapshot;
  employeeId: string;
  asOf: string;
  /** Hasil resolver, hanya untuk menandai rantai. Tidak pernah menambah orang ke jawaban. */
  directManager?: { employeeId: string | null; positionKey: string | null } | undefined;
}

/** Berapa banyak langkah ke atas yang masih masuk akal; penjaga terhadap bagan yang melingkar. */
const MAX_CHAIN_STEPS = 24;

export function buildMyPositionStructure(input: BuildMyPositionInput): MyPositionStructure {
  const { snapshot, employeeId, asOf } = input;
  const live = <T extends { active: boolean; effectiveFrom: string; effectiveTo: string | null }>(item: T) =>
    item.active && isEffective(item.effectiveFrom, item.effectiveTo, asOf);

  const nodes = snapshot.nodes.filter(live);
  const positions = snapshot.positions.filter(live);
  const nodeByKey = new Map(nodes.map((node) => [node.stableKey, node]));
  const positionByKey = new Map(positions.map((position) => [position.stableKey, position]));
  const bindings = snapshot.authorityBindings.filter((item) => isEffective(item.effectiveFrom, item.effectiveTo, asOf));
  const memberships = snapshot.memberships.filter((item) => isEffective(item.effectiveFrom, item.effectiveTo, asOf));
  const incumbencies = snapshot.incumbencies.filter((item) => isEffective(item.effectiveFrom, item.effectiveTo, asOf));

  const holderOf = (positionKey: string): { employeeId: string | null; kind: "PRIMARY" | "ACTING" } | null => {
    const held = incumbencies.filter((item) => item.positionKey === positionKey);
    const primary = held.find((item) => item.kind === "PRIMARY");
    if (primary) return { employeeId: primary.employeeId ?? null, kind: "PRIMARY" };
    const acting = held.find((item) => item.kind === "ACTING");
    return acting ? { employeeId: acting.employeeId ?? null, kind: "ACTING" } : null;
  };

  const seatOf = (positionKey: string): MyPositionSeat | null => {
    const position = positionByKey.get(positionKey);
    if (!position) return null;
    const holder = holderOf(positionKey);
    return {
      unitNodeKey: position.nodeKey,
      unitName: nodeByKey.get(position.nodeKey)?.name ?? "",
      positionKey: position.stableKey,
      positionTitle: position.title,
      holderEmployeeId: holder?.employeeId ?? null,
      holderKind: holder?.kind ?? null,
    };
  };

  /** Kursi pemimpin unit ini, memanjat ke unit induk persis seperti resolver ORG-004. */
  const leaderPositionOf = (nodeKey: string): string | null => {
    const seen = new Set<string>();
    let current: string | null = nodeKey;
    while (current && !seen.has(current)) {
      seen.add(current);
      const binding = bindings.find(
        (item) => item.subjectKind === "NODE" && item.subjectKey === current && item.bindingType === "LEADER",
      );
      if (binding && positionByKey.has(binding.targetPositionKey)) return binding.targetPositionKey;
      current = nodeByKey.get(current)?.parentNodeKey ?? null;
    }
    return null;
  };

  const unitPath = (nodeKey: string): string[] => {
    const names: string[] = [];
    const seen = new Set<string>();
    let current: string | null = nodeKey;
    while (current && !seen.has(current)) {
      seen.add(current);
      const node = nodeByKey.get(current);
      if (!node) break;
      names.unshift(node.name);
      current = node.parentNodeKey;
    }
    return names;
  };

  const membership = memberships.find((item) => item.employeeId === employeeId && item.isPrimary)
    ?? memberships.find((item) => item.employeeId === employeeId);
  const ownIncumbency = incumbencies.find((item) => item.employeeId === employeeId && item.kind === "PRIMARY")
    ?? incumbencies.find((item) => item.employeeId === employeeId);
  const myPosition = ownIncumbency ? positionByKey.get(ownIncumbency.positionKey) ?? null : null;
  const myNodeKey = myPosition?.nodeKey ?? (membership && nodeByKey.has(membership.nodeKey) ? membership.nodeKey : null);

  const empty: MyPositionStructure = {
    placed: false, unit: null, position: null, chain: [], reports: [], reportsTotal: 0, peers: [], peersTotal: 0,
  };
  if (!myNodeKey) return empty;

  // Rantai: dari saya ke atas, lalu dibalik. Dari sebuah jabatan naik lewat jabatan induknya;
  // bila tidak ada, lewat pemimpin unit induk. Tanpa jabatan, naik ke pemimpin unit sendiri.
  const upward: MyPositionChainStep[] = [];
  // Kursi saya selalu memuat saya, bukan pemegang PRIMARY-nya: satu kursi boleh punya pejabat
  // tetap dan Plt sekaligus (pejabatnya cuti panjang). Tanpa ini, seorang Plt akan melihat nama
  // pejabat tetap ditandai "Anda".
  const mine: MyPositionChainStep = myPosition
    ? {
        ...seatOf(myPosition.stableKey)!,
        holderEmployeeId: employeeId,
        holderKind: ownIncumbency?.kind ?? "PRIMARY",
        isMe: true,
        isDirectManager: false,
      }
    : {
        unitNodeKey: myNodeKey,
        unitName: nodeByKey.get(myNodeKey)?.name ?? "",
        positionKey: null,
        positionTitle: null,
        holderEmployeeId: employeeId,
        holderKind: "PRIMARY",
        isMe: true,
        isDirectManager: false,
      };
  upward.push(mine);

  const visited = new Set<string>(myPosition ? [myPosition.stableKey] : []);
  let cursorPositionKey: string | null = myPosition?.stableKey ?? null;
  let cursorNodeKey: string = myNodeKey;
  for (let step = 0; step < MAX_CHAIN_STEPS; step += 1) {
    let nextKey: string | null = null;
    if (cursorPositionKey) {
      const position = positionByKey.get(cursorPositionKey);
      if (position?.parentPositionKey && positionByKey.has(position.parentPositionKey)) {
        nextKey = position.parentPositionKey;
      } else {
        const parentNodeKey = nodeByKey.get(cursorNodeKey)?.parentNodeKey ?? null;
        nextKey = parentNodeKey ? leaderPositionOf(parentNodeKey) : null;
      }
    } else {
      nextKey = leaderPositionOf(cursorNodeKey);
    }
    if (!nextKey || visited.has(nextKey)) break;
    visited.add(nextKey);
    const seat = seatOf(nextKey);
    if (!seat) break;
    upward.push({ ...seat, isMe: false, isDirectManager: false });
    cursorPositionKey = nextKey;
    cursorNodeKey = seat.unitNodeKey;
  }

  const manager = input.directManager;
  if (manager) {
    const marked = upward.find((item) => !item.isMe && (
      (manager.positionKey !== null && item.positionKey === manager.positionKey)
      || (manager.employeeId !== null && item.holderEmployeeId === manager.employeeId)
    ));
    if (marked) marked.isDirectManager = true;
  }
  // Tanpa jawaban resolver, atasan adalah satu langkah di atas saya pada bagan.
  if (!upward.some((item) => item.isDirectManager) && upward.length > 1 && !manager) {
    upward[1]!.isDirectManager = true;
  }

  const chain = [...upward].reverse();

  const positionHolders = new Map<string, string>();
  for (const position of positions) {
    const holder = holderOf(position.stableKey);
    if (holder?.employeeId) positionHolders.set(holder.employeeId, position.stableKey);
  }
  const memberSeat = (nodeKey: string, memberId: string): MyPositionSeat => ({
    unitNodeKey: nodeKey,
    unitName: nodeByKey.get(nodeKey)?.name ?? "",
    positionKey: null,
    positionTitle: null,
    holderEmployeeId: memberId,
    holderKind: "PRIMARY",
  });

  const reports: MyPositionSeat[] = [];
  const peers: MyPositionSeat[] = [];
  if (myPosition) {
    for (const position of positions) {
      if (position.parentPositionKey === myPosition.stableKey) {
        const seat = seatOf(position.stableKey);
        if (seat) reports.push(seat);
      } else if (
        position.parentPositionKey !== null
        && position.parentPositionKey === myPosition.parentPositionKey
        && position.stableKey !== myPosition.stableKey
      ) {
        const seat = seatOf(position.stableKey);
        if (seat) peers.push(seat);
      }
    }
    // Anggota unit yang kepemimpinannya jatuh ke kursi saya dan belum memegang jabatan apa pun.
    for (const node of nodes) {
      if (leaderPositionOf(node.stableKey) !== myPosition.stableKey) continue;
      for (const item of memberships) {
        if (item.nodeKey !== node.stableKey || !item.isPrimary) continue;
        if (item.employeeId === employeeId || positionHolders.has(item.employeeId)) continue;
        reports.push(memberSeat(node.stableKey, item.employeeId));
      }
    }
  } else {
    for (const item of memberships) {
      if (item.nodeKey !== myNodeKey || !item.isPrimary) continue;
      if (item.employeeId === employeeId || positionHolders.has(item.employeeId)) continue;
      peers.push(memberSeat(myNodeKey, item.employeeId));
    }
  }

  // Urutan tetap supaya pemotongan pada `MY_POSITION_PEOPLE_CAP` selalu memilih baris yang sama:
  // yang memegang jabatan dulu, lalu anggota unit. Urutan yang dibaca orang (menurut nama) dipasang
  // di `toMyPositionView`, tempat namanya baru diketahui.
  const order = (a: MyPositionSeat, b: MyPositionSeat) =>
    Number(a.positionTitle === null) - Number(b.positionTitle === null)
    || (a.positionTitle ?? "").localeCompare(b.positionTitle ?? "")
    || (a.holderEmployeeId ?? "").localeCompare(b.holderEmployeeId ?? "");
  reports.sort(order);
  peers.sort(order);

  return {
    placed: true,
    unit: myNodeKey ? { nodeKey: myNodeKey, name: nodeByKey.get(myNodeKey)?.name ?? "", path: unitPath(myNodeKey) } : null,
    position: myPosition ? { key: myPosition.stableKey, title: myPosition.title } : null,
    chain,
    reports: reports.slice(0, MY_POSITION_PEOPLE_CAP),
    reportsTotal: reports.length,
    peers: peers.slice(0, MY_POSITION_PEOPLE_CAP),
    peersTotal: peers.length,
  };
}

/** Setiap `employeeId` yang strukturnya sebut, supaya route mengambil namanya satu kali. */
export function employeeIdsOf(structure: MyPositionStructure): string[] {
  const ids = new Set<string>();
  for (const seat of [...structure.chain, ...structure.reports, ...structure.peers]) {
    if (seat.holderEmployeeId) ids.add(seat.holderEmployeeId);
  }
  return [...ids];
}

/** Bentuk publik: nama saja, tanpa satu pun `employeeId`. */
export interface MyPositionPerson {
  unitName: string;
  positionTitle: string | null;
  name: string | null;
  acting: boolean;
  /** Kursi ini ada isinya. */
  filled: boolean;
  /** Kursi dipegang akun pengurus yayasan (ORG-013), bukan seorang pegawai. Berbeda dengan kursi
   *  yang pegawainya ada tetapi namanya tidak terbaca; keduanya pernah tertulis sama. */
  heldByAccount: boolean;
}

export interface MyPositionChainView extends MyPositionPerson {
  isMe: boolean;
  isDirectManager: boolean;
}

export interface MyPositionView {
  placed: boolean;
  unit: { name: string; path: string[] } | null;
  position: { title: string } | null;
  chain: MyPositionChainView[];
  directManager: MyPositionPerson | null;
  reports: MyPositionPerson[];
  reportsTotal: number;
  peers: MyPositionPerson[];
  peersTotal: number;
}

/** Jabatan dulu, lalu anggota unit; di dalam masing-masing menurut abjad nama. */
function byTitleThenName(a: MyPositionPerson, b: MyPositionPerson): number {
  return Number(a.positionTitle === null) - Number(b.positionTitle === null)
    || (a.positionTitle ?? "").localeCompare(b.positionTitle ?? "")
    || (a.name ?? "").localeCompare(b.name ?? "");
}

export function toMyPositionView(
  structure: MyPositionStructure,
  names: ReadonlyMap<string, string>,
): MyPositionView {
  const person = (seat: MyPositionSeat): MyPositionPerson => ({
    unitName: seat.unitName,
    positionTitle: seat.positionTitle,
    name: seat.holderEmployeeId ? names.get(seat.holderEmployeeId) ?? null : null,
    acting: seat.holderKind === "ACTING",
    filled: seat.holderKind !== null,
    heldByAccount: seat.holderKind !== null && seat.holderEmployeeId === null,
  });
  const chain = structure.chain.map((step) => ({
    ...person(step), isMe: step.isMe, isDirectManager: step.isDirectManager,
  }));
  const manager = structure.chain.find((step) => step.isDirectManager);
  return {
    placed: structure.placed,
    unit: structure.unit ? { name: structure.unit.name, path: structure.unit.path } : null,
    position: structure.position ? { title: structure.position.title } : null,
    chain,
    directManager: manager ? person(manager) : null,
    reports: structure.reports.map(person).sort(byTitleThenName),
    reportsTotal: structure.reportsTotal,
    peers: structure.peers.map(person).sort(byTitleThenName),
    peersTotal: structure.peersTotal,
  };
}
