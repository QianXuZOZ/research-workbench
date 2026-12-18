import {
  crossLinkRelationLabels,
  type ExploreFilterMode,
  type ExploreOrientation,
  type ResearchStep,
  type StepFeasibility,
  type StepLink,
} from "@/lib/explore-types";

export const TOPIC_ROOT_ID = "__topic__";

export interface LayoutNode {
  id: string;
  kind: "topic" | "step";
  x: number;
  y: number;
  width: number;
  height: number;
  depth: number;
  step?: ResearchStep;
  childCount: number;
  hiddenDescendantCount: number;
  collapsed: boolean;
}

export interface LayoutEdge {
  id: string;
  source: string;
  target: string;
  path: string;
  feasibility: StepFeasibility;
  pruned: boolean;
}

export interface LayoutCrossEdge {
  id: string;
  source: string;
  target: string;
  relation: string;
  label: string;
  path: string;
  mx: number;
  my: number;
}

export interface ExploreLayoutResult {
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  crossEdges: LayoutCrossEdge[];
  width: number;
  height: number;
  hiddenByFilterCount: number;
}

interface LayoutInput {
  topicTitle: string;
  steps: ResearchStep[];
  links: StepLink[];
  collapsedIds: Set<string>;
  filterMode: ExploreFilterMode;
  orientation: ExploreOrientation;
}

function sortSteps(list: ResearchStep[]) {
  return [...list].sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt));
}

function collectEligibleIds(
  steps: ResearchStep[],
  rawChildrenMap: Map<string, ResearchStep[]>,
  filterMode: ExploreFilterMode,
): Set<string> {
  if (filterMode === "all") {
    return new Set(steps.map((s) => s.id));
  }

  if (filterMode === "active") {
    const excluded = new Set<string>();
    const markPruned = (id: string) => {
      const queue = [id];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        if (excluded.has(cur)) continue;
        excluded.add(cur);
        for (const child of rawChildrenMap.get(cur) ?? []) queue.push(child.id);
      }
    };
    for (const s of steps) {
      if (s.decision === "prune") markPruned(s.id);
    }
    return new Set(steps.filter((s) => !excluded.has(s.id)).map((s) => s.id));
  }

  // "promising": keep high/medium/outline steps plus their ancestor chain to root.
  const stepMap = new Map(steps.map((s) => [s.id, s]));
  const eligible = new Set<string>();
  for (const s of steps) {
    if (s.decision === "prune") continue;
    const promising = s.feasibility === "high" || s.feasibility === "medium" || s.inPaperOutline;
    if (!promising) continue;
    let cursor: string | null = s.id;
    const guard = new Set<string>();
    while (cursor && !guard.has(cursor)) {
      guard.add(cursor);
      eligible.add(cursor);
      const node = stepMap.get(cursor);
      cursor = node?.parentId && stepMap.has(node.parentId) ? node.parentId : null;
    }
  }
  return eligible;
}

/**
 * Compute deterministic, non-overlapping tidy-tree coordinates and smooth Bezier curves.
 */
export function computeExploreLayout({
  steps,
  links,
  collapsedIds,
  filterMode,
  orientation,
}: LayoutInput): ExploreLayoutResult {
  const stepMap = new Map(steps.map((s) => [s.id, s]));
  const rawChildrenMap = new Map<string, ResearchStep[]>();
  for (const step of sortSteps(steps)) {
    const parentKey = step.parentId && stepMap.has(step.parentId) ? step.parentId : TOPIC_ROOT_ID;
    const list = rawChildrenMap.get(parentKey) ?? [];
    list.push(step);
    rawChildrenMap.set(parentKey, list);
  }

  const eligibleIds = collectEligibleIds(steps, rawChildrenMap, filterMode);
  const hiddenByFilterCount = steps.length - eligibleIds.size;

  const childrenMap = new Map<string, ResearchStep[]>();
  for (const [parentKey, list] of rawChildrenMap) {
    const filtered = list.filter((s) => eligibleIds.has(s.id));
    if (filtered.length > 0) childrenMap.set(parentKey, filtered);
  }

  const descendantCountCache = new Map<string, number>();
  const countDescendants = (nodeId: string, seen = new Set<string>()): number => {
    if (descendantCountCache.has(nodeId)) return descendantCountCache.get(nodeId)!;
    if (seen.has(nodeId)) return 0;
    seen.add(nodeId);
    let total = 0;
    for (const child of childrenMap.get(nodeId) ?? []) {
      total += 1 + countDescendants(child.id, seen);
    }
    descendantCountCache.set(nodeId, total);
    return total;
  };

  const dims = orientation === "lr"
    ? {
        topicW: 260,
        topicH: 124,
        stepW: 252,
        stepH: 116,
        levelGap: 76,
        siblingGap: 20,
        pad: 56,
      }
    : {
        topicW: 280,
        topicH: 104,
        stepW: 236,
        stepH: 116,
        levelGap: 68,
        siblingGap: 22,
        pad: 56,
      };

  const cardSize = (id: string) => {
    if (id === TOPIC_ROOT_ID) return { width: dims.topicW, height: dims.topicH };
    return { width: dims.stepW, height: dims.stepH };
  };

  const visibleChildren = (id: string): ResearchStep[] => {
    if (collapsedIds.has(id)) return [];
    return childrenMap.get(id) ?? [];
  };

  // Subtree span along the cross-axis (Y for LR, X for TB).
  const spanMap = new Map<string, number>();
  const computeSpan = (id: string, seen = new Set<string>()): number => {
    if (spanMap.has(id)) return spanMap.get(id)!;
    if (seen.has(id)) return orientation === "lr" ? cardSize(id).height : cardSize(id).width;
    seen.add(id);
    const { width, height } = cardSize(id);
    const ownCross = orientation === "lr" ? height : width;
    const children = visibleChildren(id);
    if (children.length === 0) {
      spanMap.set(id, ownCross);
      return ownCross;
    }
    let childrenSpan = 0;
    for (let i = 0; i < children.length; i++) {
      childrenSpan += computeSpan(children[i].id, seen);
      if (i > 0) childrenSpan += dims.siblingGap;
    }
    const span = Math.max(ownCross, childrenSpan);
    spanMap.set(id, span);
    return span;
  };

  computeSpan(TOPIC_ROOT_ID);

  // Depth offsets along the primary axis.
  const maxDepthDim = (depth: number, id: string, maxByDepth: Map<number, number>, seen = new Set<string>()) => {
    if (seen.has(id)) return;
    seen.add(id);
    const { width, height } = cardSize(id);
    const primary = orientation === "lr" ? width : height;
    maxByDepth.set(depth, Math.max(maxByDepth.get(depth) ?? 0, primary));
    for (const child of visibleChildren(id)) {
      maxDepthDim(depth + 1, child.id, maxByDepth, seen);
    }
  };
  const maxByDepth = new Map<number, number>();
  maxDepthDim(0, TOPIC_ROOT_ID, maxByDepth);

  const depthStart = new Map<number, number>();
  let accPrimary = dims.pad;
  const maxDepth = Math.max(0, ...maxByDepth.keys());
  for (let d = 0; d <= maxDepth; d++) {
    depthStart.set(d, accPrimary);
    accPrimary += (maxByDepth.get(d) ?? 0) + dims.levelGap;
  }

  const nodes: LayoutNode[] = [];
  const nodeById = new Map<string, LayoutNode>();

  const placeNode = (id: string, depth: number, crossStart: number, seen = new Set<string>()) => {
    if (seen.has(id)) return;
    seen.add(id);
    const { width, height } = cardSize(id);
    const ownCross = orientation === "lr" ? height : width;
    const span = spanMap.get(id) ?? ownCross;
    const primaryCoord = depthStart.get(depth) ?? dims.pad;
    const crossCoord = crossStart + (span - ownCross) / 2;

    const x = orientation === "lr" ? primaryCoord : crossCoord;
    const y = orientation === "lr" ? crossCoord : primaryCoord;
    const allChildren = childrenMap.get(id) ?? [];
    const collapsed = collapsedIds.has(id) && allChildren.length > 0;
    const hiddenDescendantCount = collapsed ? countDescendants(id) : 0;

    const node: LayoutNode = {
      id,
      kind: id === TOPIC_ROOT_ID ? "topic" : "step",
      x,
      y,
      width,
      height,
      depth,
      step: id === TOPIC_ROOT_ID ? undefined : stepMap.get(id),
      childCount: allChildren.length,
      hiddenDescendantCount,
      collapsed,
    };
    nodes.push(node);
    nodeById.set(id, node);

    const vis = visibleChildren(id);
    if (vis.length === 0) return;

    let totalVisSpan = 0;
    for (let i = 0; i < vis.length; i++) {
      totalVisSpan += spanMap.get(vis[i].id) ?? ownCross;
      if (i > 0) totalVisSpan += dims.siblingGap;
    }
    let childCursor = crossStart + Math.max(0, (span - totalVisSpan) / 2);
    for (const child of vis) {
      const childSpan = spanMap.get(child.id) ?? ownCross;
      placeNode(child.id, depth + 1, childCursor, seen);
      childCursor += childSpan + dims.siblingGap;
    }
  };

  placeNode(TOPIC_ROOT_ID, 0, dims.pad);

  const edges: LayoutEdge[] = [];
  for (const node of nodes) {
    if (node.kind !== "step" || !node.step) continue;
    const parentId = node.step.parentId && nodeById.has(node.step.parentId) ? node.step.parentId : TOPIC_ROOT_ID;
    const parentNode = nodeById.get(parentId);
    if (!parentNode) continue;

    let path = "";
    if (orientation === "lr") {
      const x1 = parentNode.x + parentNode.width;
      const y1 = parentNode.y + parentNode.height / 2;
      const x2 = node.x;
      const y2 = node.y + node.height / 2;
      const dx = Math.max(32, (x2 - x1) * 0.5);
      path = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
    } else {
      const x1 = parentNode.x + parentNode.width / 2;
      const y1 = parentNode.y + parentNode.height;
      const x2 = node.x + node.width / 2;
      const y2 = node.y;
      const dy = Math.max(28, (y2 - y1) * 0.5);
      path = `M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`;
    }

    edges.push({
      id: `${parentId}->${node.id}`,
      source: parentId,
      target: node.id,
      path,
      feasibility: node.step.feasibility,
      pruned: node.step.decision === "prune",
    });
  }

  const crossEdges: LayoutCrossEdge[] = [];
  for (const link of links) {
    const src = nodeById.get(link.sourceId);
    const tgt = nodeById.get(link.targetId);
    if (!src || !tgt) continue;
    const x1 = src.x + src.width / 2;
    const y1 = src.y + src.height / 2;
    const x2 = tgt.x + tgt.width / 2;
    const y2 = tgt.y + tgt.height / 2;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dist = Math.hypot(dx, dy) || 1;
    const offset = Math.min(72, Math.max(28, dist * 0.18));
    const cx = (x1 + x2) / 2 - (dy / dist) * offset;
    const cy = (y1 + y2) / 2 + (dx / dist) * offset;
    const mx = 0.25 * x1 + 0.5 * cx + 0.25 * x2;
    const my = 0.25 * y1 + 0.5 * cy + 0.25 * y2;
    crossEdges.push({
      id: link.id,
      source: link.sourceId,
      target: link.targetId,
      relation: link.relation,
      label: crossLinkRelationLabels[link.relation] ?? link.relation,
      path: `M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`,
      mx,
      my,
    });
  }

  const maxX = Math.max(...nodes.map((n) => n.x + n.width), 320) + dims.pad;
  const maxY = Math.max(...nodes.map((n) => n.y + n.height), 240) + dims.pad;

  return {
    nodes,
    edges,
    crossEdges,
    width: maxX,
    height: maxY,
    hiddenByFilterCount,
  };
}
