import {
  AlertTriangle,
  BriefcaseBusiness,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Download,
  FoldVertical,
  Maximize2,
  Plus,
  Route,
  Search,
  Sparkles,
  UserCheck,
  UsersRound,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";

import type {
  OrganizationNode,
  OrganizationPosition,
} from "@/lib/organizationDesigner";
import { downloadChartImage } from "@/lib/organizationChartDownload";
import { chartImageFileName, initialsOfName, organizationChartSvg } from "@/lib/organizationChartImage";
import {
  organizationNodeTypeLabel,
  organizationSeatEditability,
  organizationUnitHeadcount,
} from "@/lib/organizationLanguage";
import {
  buildOrganizationTree,
  type OrganizationLayoutPosition,
  type OrganizationTreeNode,
} from "@/lib/organizationTree";
import { cn } from "@/lib/utils";

export type OrganizationSelection =
  | { kind: "node"; key: string }
  | { kind: "position"; key: string }
  | null;

/** ORG-017 Paket 2: di mana pembacanya sendiri berada, bila diketahui. */
export interface OrganizationChartViewer {
  nodeKey: string | null;
  positionKey: string | null;
}

/** Warna per tingkat, selalu berpasangan dengan teks tingkat sehingga warna tidak berdiri sendiri. */
const LEVEL_TONE = [
  "bg-brand-primary text-brand-foreground",
  "bg-info-ink text-surface-raised",
  "bg-success-ink text-surface-raised",
  "bg-warning-ink text-surface-raised",
];

function PositionCard({
  position,
  isLeader,
  selected,
  isMe,
  readOnly,
  onSelect,
}: {
  position: OrganizationLayoutPosition;
  isLeader: boolean;
  selected: boolean;
  isMe: boolean;
  readOnly: boolean;
  onSelect: () => void;
}) {
  const acting = position.actingIncumbent;
  const primary = position.primaryIncumbent;
  const vacant = !primary && !acting;
  const editability = organizationSeatEditability(position);
  const holder = acting
    ? `${acting.employeeName} · Plt`
    : primary?.employeeName ?? "Kosong · belum ada pejabat";

  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }}
      data-me-position={isMe ? "true" : undefined}
      className={cn(
        "w-full rounded-xl border px-2.5 py-2 text-left transition-colors",
        selected
          ? "border-brand-primary bg-brand-primary-pale/60 ring-2 ring-brand-primary/15"
          : isMe
            ? "border-brand-primary bg-brand-primary-pale/40"
            : vacant
              ? "border-dashed border-warning-line bg-warning-soft/60 hover:border-warning-line"
              : "border-border/70 bg-surface/70 hover:border-brand-primary/40",
      )}
    >
      <span className="flex items-start justify-between gap-2">
        <span className="min-w-0">
          <span className="block truncate text-2xs font-bold text-brand-heading">
            {position.title}
          </span>
          <span
            className={cn(
              "mt-0.5 block truncate text-2xs",
              vacant ? "font-semibold text-warning-ink" : "text-muted-foreground",
            )}
          >
            {holder}
          </span>
        </span>
        {vacant ? (
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning-ink" aria-hidden="true" />
        ) : acting ? (
          <UserCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-info-ink" aria-hidden="true" />
        ) : (
          <BriefcaseBusiness className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-primary-deep" aria-hidden="true" />
        )}
      </span>
      {isMe ? (
        <span className="mt-1.5 inline-flex rounded-full bg-brand-primary px-2 py-0.5 text-2xs font-bold text-brand-foreground">
          Anda
        </span>
      ) : null}
      {position.visualRankOffset > 0 ? (
        <span className="mt-1.5 ml-1 inline-flex rounded-full bg-info-soft px-2 py-0.5 text-2xs font-semibold text-info-ink">
          Tampilan: turun {position.visualRankOffset} tingkat
        </span>
      ) : null}
      {isLeader ? (
        <span className="mt-1.5 ml-1 inline-flex rounded-full bg-brand-primary-pale px-2 py-0.5 text-2xs font-semibold text-brand-primary-deep">
          Pemimpin unit
        </span>
      ) : null}
      {!readOnly && editability.badge ? (
        <span
          title={editability.reason ?? undefined}
          className="mt-1.5 ml-1 inline-flex rounded-full bg-muted px-2 py-0.5 text-2xs font-semibold text-muted-foreground"
        >
          {editability.badge}
        </span>
      ) : null}
    </button>
  );
}

function PositionLane({
  position,
  isLeader,
  selected,
  isMe,
  readOnly,
  onSelect,
}: {
  position: OrganizationLayoutPosition;
  isLeader: boolean;
  selected: boolean;
  isMe: boolean;
  readOnly: boolean;
  onSelect: () => void;
}) {
  const offsetHeight = position.visualRankOffset * 40;
  const connectorHeight = (position.parentPositionKey ? 16 : 0) + offsetHeight;

  return (
    <div
      className="relative"
      data-position-key={position.stableKey}
      data-parent-position-key={position.parentPositionKey ?? undefined}
      data-structural-depth={position.structuralDepth}
      data-visual-band={position.visualDepth}
      data-visual-rank-offset={position.visualRankOffset}
    >
      {connectorHeight > 0 ? (
        <span
          aria-hidden="true"
          className={cn(
            "mx-auto block w-px",
            position.parentPositionKey ? "bg-brand-primary/35" : "bg-transparent",
          )}
          style={{ height: `${connectorHeight}px` }}
          data-connector-kind={position.parentPositionKey ? "position" : undefined}
          data-connector-from={position.parentPositionKey ?? undefined}
          data-connector-to={position.parentPositionKey ? position.stableKey : undefined}
        />
      ) : null}
      <PositionCard
        position={position}
        isLeader={isLeader}
        selected={selected}
        isMe={isMe}
        readOnly={readOnly}
        onSelect={onSelect}
      />
    </div>
  );
}

interface BranchContext {
  selection: OrganizationSelection;
  onSelect: (selection: Exclude<OrganizationSelection, null>) => void;
  /** ORG-008-5: expansion is held by the chart so "Ciutkan semua" can reach every branch at once. */
  expandedOf: (nodeKey: string) => boolean;
  onToggleCollapse: (nodeKey: string) => void;
  /** Keys that matched the search; null when nothing is being searched for. */
  matches: ReadonlySet<string> | null;
  me: OrganizationChartViewer | undefined;
  readOnly: boolean;
  activeKey: string | null;
  onActivate: (nodeKey: string) => void;
}

function TreeBranch({
  item,
  context,
  parentKey,
  isFirst,
  isLast,
}: {
  item: OrganizationTreeNode;
  context: BranchContext;
  parentKey?: string;
  isFirst: boolean;
  isLast: boolean;
}) {
  const { selection, onSelect, expandedOf, onToggleCollapse, matches, me, readOnly, activeKey, onActivate } = context;
  const expanded = expandedOf(item.stableKey);
  const selected = selection?.kind === "node" && selection.key === item.stableKey;
  const hasDetails = item.positions.length > 0 || item.children.length > 0;
  const headcount = organizationUnitHeadcount(item.memberCount, item.positions);
  const nodeOffsetHeight = item.visualRankOffset * 48;
  const connectorHeight = (parentKey ? 28 : 0) + nodeOffsetHeight;
  const matched = matches?.has(item.stableKey) ?? false;
  const isMine = me?.nodeKey === item.stableKey;
  const tone = LEVEL_TONE[item.structuralDepth % LEVEL_TONE.length]!;

  return (
    <li
      className="relative flex flex-col items-center px-3"
      role="treeitem"
      aria-expanded={hasDetails ? expanded : undefined}
      aria-selected={selected || undefined}
      aria-label={`${item.name}, ${organizationNodeTypeLabel(item.nodeType)}`}
      tabIndex={activeKey === item.stableKey ? 0 : -1}
      data-node-key={item.stableKey}
      data-parent-node-key={item.parentNodeKey ?? undefined}
      data-structural-depth={item.structuralDepth}
      data-visual-band={item.visualDepth}
      data-visual-rank-offset={item.visualRankOffset}
      data-me-node={isMine ? "true" : undefined}
      data-has-children={hasDetails ? "true" : undefined}
    >
      {/* Siku: potongan mendatar kiri dan kanan berhenti tepat di kartu terluar, sehingga garisnya
          tidak menjulur melewati anak pertama dan terakhir seperti sebelumnya. */}
      {parentKey && !isFirst ? (
        <span aria-hidden="true" className="absolute left-[-0.75rem] right-1/2 top-0 h-px bg-brand-primary/40" data-elbow="left" />
      ) : null}
      {parentKey && !isLast ? (
        <span aria-hidden="true" className="absolute left-1/2 right-[-0.75rem] top-0 h-px bg-brand-primary/40" data-elbow="right" />
      ) : null}
      {connectorHeight > 0 ? (
        <span
          aria-hidden="true"
          className={cn("block w-px", parentKey ? "bg-brand-primary/40" : "bg-transparent")}
          style={{ height: `${connectorHeight}px` }}
          data-connector-kind={parentKey ? "node" : undefined}
          data-connector-from={parentKey}
          data-connector-to={parentKey ? item.stableKey : undefined}
        />
      ) : null}
      <article
        onClick={() => {
          onActivate(item.stableKey);
          onSelect({ kind: "node", key: item.stableKey });
        }}
        data-search-match={matched ? "true" : undefined}
        className={cn(
          "w-64 rounded-2xl border bg-surface-raised p-3 shadow-[var(--shadow-soft)] transition-colors",
          selected
            ? "border-brand-primary ring-2 ring-brand-primary/15"
            : isMine
              ? "border-brand-primary ring-2 ring-brand-primary/25"
              : matched
                ? "border-info-line ring-2 ring-info-line/30"
                : "border-border/70 hover:border-brand-primary/40",
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2">
            <span
              aria-hidden="true"
              className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-2xs font-bold", tone)}
            >
              {initialsOfName(item.name)}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-xs font-bold text-brand-heading">{item.name}</span>
              <span className="mt-0.5 block text-2xs text-muted-foreground" data-unit-headcount>
                {organizationNodeTypeLabel(item.nodeType)} · {headcount.members} · {headcount.seats}
              </span>
            </span>
          </div>
          {hasDetails ? (
            <button
              type="button"
              aria-label={expanded ? `Ciutkan ${item.name}` : `Buka ${item.name}`}
              onClick={(event) => {
                event.stopPropagation();
                onToggleCollapse(item.stableKey);
              }}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
            >
              {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>
          ) : null}
        </div>

        <div className="mt-2 flex flex-wrap gap-1">
          {isMine ? (
            <span className="inline-flex rounded-full bg-brand-primary px-2 py-0.5 text-2xs font-bold text-brand-foreground">
              Unit saya
            </span>
          ) : null}
          {matched ? (
            <span className="inline-flex rounded-full bg-info-soft px-2 py-0.5 text-2xs font-semibold text-info-ink">
              Hasil cari
            </span>
          ) : null}
          {item.children.length > 0 ? (
            <span className="inline-flex rounded-full bg-muted px-2 py-0.5 text-2xs font-semibold text-muted-foreground">
              {item.children.length} unit di bawah
            </span>
          ) : null}
        </div>

        {headcount.note ? (
          <p className="mt-2 text-2xs leading-4 text-muted-foreground">{headcount.note}</p>
        ) : null}

        {item.visualRankOffset > 0 ? (
          <div className="mt-2 rounded-lg bg-info-soft px-2 py-1.5 text-2xs leading-4 text-info-ink">
            Tampilan kotak ini diturunkan {item.visualRankOffset} tingkat. Hubungan sebenarnya tetap mengikuti garis induk dan tidak memengaruhi persetujuan.
          </div>
        ) : null}

        {expanded && item.positions.length > 0 ? (
          <div className="mt-2 space-y-1.5 border-t border-border/60 pt-2">
            {item.positions.map((position) => (
              <PositionLane
                key={position.stableKey}
                position={position}
                isLeader={item.leaderPositionKey === position.stableKey}
                selected={selection?.kind === "position" && selection.key === position.stableKey}
                isMe={me?.positionKey === position.stableKey}
                readOnly={readOnly}
                onSelect={() => onSelect({ kind: "position", key: position.stableKey })}
              />
            ))}
          </div>
        ) : null}
      </article>

      {expanded && item.children.length > 0 ? (
        <div className="relative mt-8 flex flex-col items-center" data-child-level-of={item.stableKey}>
          <span aria-hidden="true" className="h-7 w-px bg-brand-primary/40" />
          <ol
            className="flex items-start justify-center gap-6"
            role="group"
            data-layout-axis="horizontal"
            data-sibling-parent={item.stableKey}
          >
            {item.children.map((child, index) => (
              <TreeBranch
                key={child.stableKey}
                item={child}
                context={context}
                parentKey={item.stableKey}
                isFirst={index === 0}
                isLast={index === item.children.length - 1}
              />
            ))}
          </ol>
        </div>
      ) : null}
    </li>
  );
}

/** ORG-008-5: every unit under one, so focusing a unit keeps its branch whole. */
function descendantsOf(nodes: OrganizationNode[], nodeKey: string): Set<string> {
  const keys = new Set([nodeKey]);
  let added = true;
  while (added) {
    added = false;
    for (const node of nodes) {
      if (node.parentNodeKey && keys.has(node.parentNodeKey) && !keys.has(node.stableKey)) {
        keys.add(node.stableKey);
        added = true;
      }
    }
  }
  return keys;
}

/** ORG-017: unit saya dan setiap unit di atasnya, untuk tombol "Jalur saya saja". */
export function ancestorPathOf(nodes: OrganizationNode[], nodeKey: string | null): Set<string> {
  const path = new Set<string>();
  if (!nodeKey) return path;
  const byKey = new Map(nodes.map((node) => [node.stableKey, node]));
  let current: string | null = nodeKey;
  while (current && !path.has(current)) {
    path.add(current);
    current = byKey.get(current)?.parentNodeKey ?? null;
  }
  return path;
}

/**
 * ORG-008-5 (gap S-5): units and positions whose name matches, plus every unit above a hit, so a
 * match deep in the structure is reachable rather than hidden inside a collapsed branch.
 */
function searchMatches(
  nodes: OrganizationNode[],
  positions: OrganizationPosition[],
  query: string,
): Set<string> | null {
  const needle = query.trim().toLowerCase();
  if (!needle) return null;
  const direct = new Set<string>();
  for (const node of nodes) {
    if (node.name.toLowerCase().includes(needle)) direct.add(node.stableKey);
  }
  for (const position of positions) {
    const holder = position.primaryIncumbent?.employeeName ?? position.actingIncumbent?.employeeName ?? "";
    if (position.title.toLowerCase().includes(needle) || holder.toLowerCase().includes(needle)) {
      direct.add(position.nodeKey);
    }
  }
  const byKey = new Map(nodes.map((node) => [node.stableKey, node]));
  const withAncestors = new Set(direct);
  for (const key of direct) {
    let parent = byKey.get(key)?.parentNodeKey ?? null;
    while (parent && !withAncestors.has(parent)) {
      withAncestors.add(parent);
      parent = byKey.get(parent)?.parentNodeKey ?? null;
    }
  }
  return withAncestors;
}

/**
 * ORG-008-5 (decision O-10): below 768px the horizontal chart is replaced by a nested list that
 * folds open and closed. ORG-017 Paket 2 made it obey the same search and the same fold state as
 * the laptop view, so the toolbar on a phone is no longer decorative.
 */
function MobileBranch({
  item,
  context,
}: {
  item: OrganizationTreeNode;
  context: BranchContext;
}) {
  const { onSelect, expandedOf, onToggleCollapse, matches, me, activeKey, onActivate } = context;
  const headcount = organizationUnitHeadcount(item.memberCount, item.positions);
  const expanded = expandedOf(item.stableKey);
  const hasDetails = item.positions.length > 0 || item.children.length > 0;
  const matched = matches?.has(item.stableKey) ?? false;
  const isMine = me?.nodeKey === item.stableKey;

  return (
    <li
      className="border-l border-border/60 pl-3"
      role="treeitem"
      aria-expanded={hasDetails ? expanded : undefined}
      tabIndex={activeKey === item.stableKey ? 0 : -1}
      data-node-key={item.stableKey}
      data-me-node={isMine ? "true" : undefined}
      data-has-children={hasDetails ? "true" : undefined}
    >
      <button
        type="button"
        tabIndex={-1}
        onClick={() => {
          onActivate(item.stableKey);
          if (hasDetails) onToggleCollapse(item.stableKey);
          else onSelect({ kind: "node", key: item.stableKey });
        }}
        className={cn(
          "flex min-h-11 w-full items-center gap-2 py-2 text-left text-sm font-bold text-brand-heading",
          matched ? "text-info-ink" : null,
        )}
      >
        {hasDetails ? (
          expanded ? <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" /> : <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
        ) : (
          <span className="h-4 w-4 shrink-0" aria-hidden="true" />
        )}
        <span className="min-w-0">
          <span className="block">{item.name}</span>
          <span className="block text-2xs font-semibold text-muted-foreground" data-unit-headcount>
            {organizationNodeTypeLabel(item.nodeType)} &middot; {headcount.members} &middot; {headcount.seats}
          </span>
        </span>
        {isMine ? (
          <span className="ml-auto shrink-0 rounded-full bg-brand-primary px-2 py-0.5 text-2xs font-bold text-brand-foreground">Unit saya</span>
        ) : matched ? (
          <span className="ml-auto shrink-0 rounded-full bg-info-soft px-2 py-0.5 text-2xs font-semibold text-info-ink">Hasil cari</span>
        ) : null}
      </button>
      {expanded && headcount.note ? <p className="mb-2 text-2xs leading-4 text-muted-foreground">{headcount.note}</p> : null}
      {expanded && item.positions.length > 0 ? (
        <ul className="mb-2 space-y-1">
          {item.positions.map((position) => (
            <li key={position.stableKey}>
              <button
                type="button"
                onClick={() => onSelect({ kind: "position", key: position.stableKey })}
                data-me-position={me?.positionKey === position.stableKey ? "true" : undefined}
                className={cn(
                  "min-h-11 w-full rounded-lg border px-3 py-2 text-left text-xs",
                  me?.positionKey === position.stableKey
                    ? "border-brand-primary bg-brand-primary-pale/40"
                    : position.primaryIncumbent || position.actingIncumbent
                      ? "border-border/60 bg-surface"
                      : "border-dashed border-warning-line bg-warning-soft/60",
                )}
              >
                <span className="block font-bold text-brand-heading">{position.title}</span>
                <span className="text-2xs text-muted-foreground">
                  {position.actingIncumbent
                    ? `${position.actingIncumbent.employeeName} · Plt`
                    : position.primaryIncumbent?.employeeName ?? "Kosong · belum ada pejabat"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {expanded && item.children.length > 0 ? (
        <ul className="space-y-1" role="group">
          {item.children.map((child) => (
            <MobileBranch key={child.stableKey} item={child} context={context} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** Tombol kecil yang bentuknya sama di seluruh bilah alat. */
function ToolButton({
  onClick,
  children,
  pressed,
  title,
}: {
  onClick: () => void;
  children: React.ReactNode;
  pressed?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      title={title}
      className={cn(
        "inline-flex h-11 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold",
        pressed ? "border-brand-primary bg-brand-primary-pale text-brand-primary-deep" : "border-border hover:bg-muted",
      )}
    >
      {children}
    </button>
  );
}


/** Urutan baca pohon: setiap unit yang sedang terlihat, beserta induk dan keadaan lipatannya. */
export function flattenVisibleBranches(
  roots: OrganizationTreeNode[],
  expandedOf: (nodeKey: string) => boolean,
): Array<{ key: string; parentKey: string | null; hasChildren: boolean; expanded: boolean }> {
  const rows: Array<{ key: string; parentKey: string | null; hasChildren: boolean; expanded: boolean }> = [];
  const walk = (item: OrganizationTreeNode, parentKey: string | null) => {
    const hasChildren = item.children.length > 0 || item.positions.length > 0;
    const expanded = expandedOf(item.stableKey);
    rows.push({ key: item.stableKey, parentKey, hasChildren, expanded });
    if (expanded) item.children.forEach((child) => walk(child, item.stableKey));
  };
  roots.forEach((root) => walk(root, null));
  return rows;
}

export function OrganizationChart({
  nodes,
  positions,
  selection,
  onSelect,
  canEdit,
  onStart,
  onSeedFromLegacy,
  readOnly = false,
  me,
  imageTitle = "Bagan organisasi",
  asOf,
}: {
  nodes: OrganizationNode[];
  positions: OrganizationPosition[];
  selection: OrganizationSelection;
  onSelect: (selection: Exclude<OrganizationSelection, null>) => void;
  canEdit: boolean;
  onStart: () => void;
  /** ORG-008-7 (O-3): offered only when the session may also write incumbents and authority. */
  onSeedFromLegacy?: (() => void) | undefined;
  /** ORG-017 Paket 2: tampilan pegawai — tidak ada tombol yang mengubah apa pun. */
  readOnly?: boolean;
  me?: OrganizationChartViewer | undefined;
  imageTitle?: string;
  asOf?: string | undefined;
}) {
  const [query, setQuery] = useState("");
  const [focusNodeKey, setFocusNodeKey] = useState("");
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [zoom, setZoom] = useState(1);
  const [pathOnly, setPathOnly] = useState(false);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const matches = useMemo(() => searchMatches(nodes, positions, query), [nodes, positions, query]);
  const myPath = useMemo(() => ancestorPathOf(nodes, me?.nodeKey ?? null), [nodes, me?.nodeKey]);

  const visibleNodes = useMemo(() => {
    let result = nodes;
    if (pathOnly && myPath.size > 0) result = result.filter((node) => myPath.has(node.stableKey));
    if (focusNodeKey) {
      const keys = descendantsOf(result, focusNodeKey);
      result = result
        .filter((node) => keys.has(node.stableKey))
        // The focused unit becomes the root of what is drawn.
        .map((node) => (node.stableKey === focusNodeKey ? { ...node, parentNodeKey: null } : node));
    }
    if (pathOnly && myPath.size > 0 && result.length > 0) {
      // Jalur saya berakhir di unit saya, jadi unit paling atas pada jalur itu menjadi akarnya.
      const keys = new Set(result.map((node) => node.stableKey));
      result = result.map((node) => (node.parentNodeKey && keys.has(node.parentNodeKey) ? node : { ...node, parentNodeKey: null }));
    }
    return result;
  }, [nodes, focusNodeKey, pathOnly, myPath]);

  const visiblePositions = useMemo(() => {
    const keys = new Set(visibleNodes.map((node) => node.stableKey));
    return positions.filter((position) => keys.has(position.nodeKey));
  }, [positions, visibleNodes]);

  const roots = useMemo(
    () => buildOrganizationTree(visibleNodes, visiblePositions),
    [visibleNodes, visiblePositions],
  );

  const toggleCollapse = (nodeKey: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(nodeKey)) next.delete(nodeKey);
      else next.add(nodeKey);
      return next;
    });
  };

  // Pencarian membuka cabang yang tertutup: sebuah hasil tidak boleh bersembunyi di balik lipatan.
  const expandedOf = (nodeKey: string) => (matches?.has(nodeKey) ? true : !collapsed.has(nodeKey));

  const findMe = () => {
    if (!me?.nodeKey) return;
    setPathOnly(false);
    setFocusNodeKey("");
    setCollapsed((current) => {
      const next = new Set(current);
      for (const key of ancestorPathOf(nodes, me.nodeKey)) next.delete(key);
      return next;
    });
    window.setTimeout(() => {
      const target = canvasRef.current?.querySelector('[data-me-node="true"]');
      target?.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
    }, 0);
  };

  const fitToScreen = () => {
    const canvas = canvasRef.current;
    const content = contentRef.current;
    if (!canvas || !content) return;
    // `scrollWidth` kotak isi adalah lebar tata letaknya sendiri, belum dikali perbesaran; itulah
    // ukuran yang harus dibandingkan dengan lebar kanvas.
    const natural = content.scrollWidth;
    const ratio = natural > 0 ? (canvas.clientWidth - 24) / natural : 1;
    setZoom(Math.min(1, Math.max(0.4, Math.round(ratio * 20) / 20)));
  };

  const downloadImage = () => {
    const svg = organizationChartSvg(roots, {
      title: imageTitle,
      subtitle: asOf ? `Keadaan ${asOf}` : undefined,
    });
    void downloadChartImage(svg, chartImageFileName(imageTitle, asOf ?? new Date().toISOString().slice(0, 10)));
  };

  if (nodes.length === 0) {
    return (
      <div className="flex min-h-[20rem] items-center justify-center p-6 text-center">
        <div className="max-w-md">
          <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-primary-pale text-brand-primary-deep">
            <UsersRound className="h-7 w-7" aria-hidden="true" />
          </span>
          <h2 className="mt-5 text-xl font-bold text-brand-heading">
            {readOnly ? "Bagan organisasi belum terbit" : "Belum ada struktur"}
          </h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            {readOnly
              ? "Belum ada bagan yang diterbitkan. Human Capital akan memberi tahu bila sudah ada."
              : onSeedFromLegacy
                ? "Mulai dari unit, penempatan, dan atasan yang sudah tercatat di HCIS, lalu tinjau; atau susun sendiri dari unit paling atas."
                : "Mulai dari unit paling atas, lalu tambahkan unit, jabatan, dan anggota secara bertahap."}
          </p>
          {readOnly ? null : (
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              {onSeedFromLegacy ? (
                <button
                  type="button"
                  onClick={onSeedFromLegacy}
                  className="inline-flex h-11 items-center gap-2 rounded-xl bg-brand-primary px-4 text-sm font-bold text-brand-foreground shadow-sm hover:bg-brand-primary-deep"
                >
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  Mulai dari data yang sudah ada
                </button>
              ) : null}
              <button
                type="button"
                onClick={onStart}
                className={cn(
                  "inline-flex h-11 items-center gap-2 rounded-xl px-4 text-sm font-bold",
                  onSeedFromLegacy
                    ? "border border-border bg-surface-raised hover:bg-muted"
                    : "bg-brand-primary text-brand-foreground shadow-sm hover:bg-brand-primary-deep",
                )}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                {onSeedFromLegacy ? "Mulai dari kosong" : canEdit ? "Tambah unit pertama" : "Mulai perubahan struktur"}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const needle = query.trim().toLowerCase();
  const matchCount = matches
    ? nodes.filter((node) => node.name.toLowerCase().includes(needle)).length
      + positions.filter((position) => {
        const holder = position.primaryIncumbent?.employeeName ?? position.actingIncumbent?.employeeName ?? "";
        return position.title.toLowerCase().includes(needle) || holder.toLowerCase().includes(needle);
      }).length
    : 0;

  // WAI-ARIA tree: satu unit saja yang bisa dijangkau Tab, lalu tombol panah berpindah di dalamnya.
  const rows = flattenVisibleBranches(roots, expandedOf);
  const currentKey = rows.some((row) => row.key === activeKey) ? activeKey : rows[0]?.key ?? null;

  const focusBranch = (container: HTMLElement | null, nodeKey: string) => {
    setActiveKey(nodeKey);
    const target = container?.querySelector<HTMLElement>(`[role="treeitem"][data-node-key="${CSS.escape(nodeKey)}"]`);
    target?.focus();
  };

  const onTreeKeyDown = (event: React.KeyboardEvent<HTMLUListElement | HTMLOListElement>) => {
    const keys = ["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Home", "End", "Enter", " "];
    if (!keys.includes(event.key) || !currentKey) return;
    const container = event.currentTarget as HTMLElement;
    const index = rows.findIndex((row) => row.key === currentKey);
    const row = rows[index];
    if (!row) return;
    event.preventDefault();
    if (event.key === "ArrowDown") focusBranch(container, rows[Math.min(index + 1, rows.length - 1)]!.key);
    else if (event.key === "ArrowUp") focusBranch(container, rows[Math.max(index - 1, 0)]!.key);
    else if (event.key === "Home") focusBranch(container, rows[0]!.key);
    else if (event.key === "End") focusBranch(container, rows[rows.length - 1]!.key);
    else if (event.key === "ArrowRight") {
      if (row.hasChildren && !row.expanded) toggleCollapse(row.key);
      else if (rows[index + 1]?.parentKey === row.key) focusBranch(container, rows[index + 1]!.key);
    } else if (event.key === "ArrowLeft") {
      if (row.hasChildren && row.expanded) toggleCollapse(row.key);
      else if (row.parentKey) focusBranch(container, row.parentKey);
    } else {
      onSelect({ kind: "node", key: row.key });
    }
  };

  const context: BranchContext = {
    selection,
    onSelect,
    expandedOf,
    onToggleCollapse: toggleCollapse,
    matches,
    me,
    readOnly,
    activeKey: currentKey,
    onActivate: setActiveKey,
  };

  return (
    <div>
      <div className="flex flex-col gap-2 border-b border-border/70 bg-surface-raised px-4 py-3 lg:flex-row lg:items-center">
        <span className="relative block min-w-[14rem] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Cari unit, jabatan, atau nama pejabat..."
            aria-label="Cari di bagan"
            className="h-11 w-full rounded-xl border border-border bg-surface-raised pl-9 pr-3 text-sm outline-none focus:border-brand-primary"
          />
        </span>
        <span className="flex flex-wrap items-center gap-2">
          {me?.nodeKey ? (
            <ToolButton onClick={findMe} title="Bawa tampilan ke unit saya">
              <Crosshair className="h-3.5 w-3.5" aria-hidden="true" /> Temukan saya
            </ToolButton>
          ) : null}
          {me?.nodeKey ? (
            <ToolButton onClick={() => setPathOnly((value) => !value)} pressed={pathOnly}>
              <Route className="h-3.5 w-3.5" aria-hidden="true" /> {pathOnly ? "Seluruh bagan" : "Jalur saya saja"}
            </ToolButton>
          ) : null}
          <select
            value={focusNodeKey}
            onChange={(event) => setFocusNodeKey(event.target.value)}
            aria-label="Fokus unit"
            className="h-11 rounded-xl border border-border bg-surface-raised px-3 text-xs font-bold"
          >
            <option value="">Seluruh struktur</option>
            {nodes.map((node) => <option key={node.stableKey} value={node.stableKey}>{node.name}</option>)}
          </select>
          {focusNodeKey ? (
            <ToolButton onClick={() => setFocusNodeKey("")}>
              <Crosshair className="h-3.5 w-3.5" aria-hidden="true" /> Tampilkan semua
            </ToolButton>
          ) : null}
          <ToolButton onClick={() => setCollapsed(collapsed.size > 0 ? new Set() : new Set(nodes.map((node) => node.stableKey)))}>
            <FoldVertical className="h-3.5 w-3.5" aria-hidden="true" />
            {collapsed.size > 0 ? "Buka semua" : "Ciutkan semua"}
          </ToolButton>
          <ToolButton onClick={downloadImage}>
            <Download className="h-3.5 w-3.5" aria-hidden="true" /> Unduh gambar
          </ToolButton>
          {/* Perbesar, perkecil, dan "Pas layar" hanya berarti pada bagan mendatar di layar lebar;
              pada ponsel yang tampil adalah daftar bertingkat, jadi tombolnya tidak ditampilkan. */}
          <span className="hidden items-center gap-1 md:inline-flex">
            <ToolButton onClick={fitToScreen}>
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" /> Pas layar
            </ToolButton>
            <button type="button" aria-label="Perkecil" onClick={() => setZoom((value) => Math.max(0.4, Math.round((value - 0.1) * 10) / 10))} className="flex h-11 w-11 items-center justify-center rounded-xl border border-border hover:bg-muted">
              <ZoomOut className="h-4 w-4" aria-hidden="true" />
            </button>
            <button type="button" aria-label="Perbesar" onClick={() => setZoom((value) => Math.min(1.4, Math.round((value + 0.1) * 10) / 10))} className="flex h-11 w-11 items-center justify-center rounded-xl border border-border hover:bg-muted">
              <ZoomIn className="h-4 w-4" aria-hidden="true" />
            </button>
          </span>
        </span>
      </div>

      {query.trim() ? (
        <p className="border-b border-border/70 bg-info-soft px-5 py-2 text-xs text-info-ink">
          {matchCount === 0
            ? "Tidak ada unit, jabatan, atau pejabat yang cocok."
            : `${matchCount} hasil ditandai. Unit di atasnya ikut dibuka agar hasilnya terlihat.`}
        </p>
      ) : null}

      {pathOnly ? (
        <p className="border-b border-border/70 bg-brand-primary-pale px-5 py-2 text-xs font-semibold text-brand-primary-deep">
          Hanya jalur Anda ke atas yang ditampilkan.
        </p>
      ) : null}

      {/* Below 768px the horizontal chart is unreadable, so a nested list takes its place (O-10). */}
      <ul className="space-y-1 p-4 md:hidden" role="tree" aria-label="Bagan organisasi" onKeyDown={onTreeKeyDown} data-chart-view="mobile">
        {roots.map((root) => <MobileBranch key={root.stableKey} item={root} context={context} />)}
      </ul>

      {/* Hanya kanvas ini yang menggeser; halamannya sendiri tidak pernah melebar ke samping. */}
      <div ref={canvasRef} className="hidden max-h-[72vh] overflow-auto p-5 sm:p-7 md:block" data-chart-view="desktop">
        <div ref={contentRef} className="w-max" style={{ transform: `scale(${zoom})`, transformOrigin: "top left" }} data-chart-zoom={zoom}>
          <ol className="flex items-start justify-center gap-8" role="tree" aria-label="Bagan organisasi" onKeyDown={onTreeKeyDown} data-layout-axis="horizontal" data-root-level>
            {roots.map((root, index) => (
              <TreeBranch
                key={root.stableKey}
                item={root}
                context={context}
                isFirst={index === 0}
                isLast={index === roots.length - 1}
              />
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}
