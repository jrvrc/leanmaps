export interface TraceEdge {
  id: string;
  from: string;
  to: string;
}

export type TraceMode = "none" | "cone" | "path";

export interface TraceHighlight {
  mode: TraceMode;
  selectedIds: string[];
  /** Sorted ids of every node that should stay bright. */
  highlightedNodeIds: string[];
  /** Sorted ids of projected edges that should stay bright. */
  highlightedEdgeIds: string[];
  /** Dependents (nodes that use the root), sorted. */
  upstream: string[];
  /** Dependencies (nodes the root uses), sorted. */
  downstream: string[];
  /** Ordered shortest dependency path for two selected nodes, if any. */
  path: string[] | null;
  /** Number of dependency hops on `path`. */
  hops: number | null;
}

const NONE_HIGHLIGHT: TraceHighlight = {
  mode: "none",
  selectedIds: [],
  highlightedNodeIds: [],
  highlightedEdgeIds: [],
  upstream: [],
  downstream: [],
  path: null,
  hops: null,
};

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function uniqueSorted(ids: Iterable<string>): string[] {
  return [...new Set(ids)].sort(compareStrings);
}

function buildAdjacency(edges: readonly TraceEdge[]): {
  outgoing: Map<string, string[]>;
  incoming: Map<string, string[]>;
} {
  const outgoing = new Map<string, Set<string>>();
  const incoming = new Map<string, Set<string>>();
  for (const edge of edges) {
    if (!outgoing.has(edge.from)) outgoing.set(edge.from, new Set());
    if (!incoming.has(edge.to)) incoming.set(edge.to, new Set());
    outgoing.get(edge.from)!.add(edge.to);
    incoming.get(edge.to)!.add(edge.from);
  }
  const sortMap = (map: Map<string, Set<string>>): Map<string, string[]> => {
    const sorted = new Map<string, string[]>();
    for (const [id, neighbors] of map) {
      sorted.set(id, [...neighbors].sort(compareStrings));
    }
    return sorted;
  };
  return { outgoing: sortMap(outgoing), incoming: sortMap(incoming) };
}

function reachable(startId: string, adjacency: ReadonlyMap<string, readonly string[]>): string[] {
  const seen = new Set<string>([startId]);
  const stack = [startId];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const next of adjacency.get(current) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        stack.push(next);
      }
    }
  }
  seen.delete(startId);
  return uniqueSorted(seen);
}

export interface TraceCone {
  rootId: string;
  /** Nodes that depend on root (what uses it). */
  upstream: string[];
  /** Nodes that root depends on (what it uses). */
  downstream: string[];
  /** Root plus both cones, sorted. */
  nodeIds: string[];
}

/** Compute the full upstream + downstream dependency cones of a single node. */
export function computeTraceCone(edges: readonly TraceEdge[], rootId: string): TraceCone {
  const { outgoing, incoming } = buildAdjacency(edges);
  const downstream = reachable(rootId, outgoing);
  const upstream = reachable(rootId, incoming);
  return {
    rootId,
    upstream,
    downstream,
    nodeIds: uniqueSorted([rootId, ...upstream, ...downstream]),
  };
}

/**
 * Deterministic shortest directed dependency path from source -> target,
 * following edges `from -> to` ("from uses to"). Returns node ids including
 * endpoints, or null when no directed path exists.
 */
export function shortestDependencyPath(
  edges: readonly TraceEdge[],
  sourceId: string,
  targetId: string,
): string[] | null {
  if (sourceId === targetId) return [sourceId];
  const { outgoing } = buildAdjacency(edges);
  const parent = new Map<string, string | null>([[sourceId, null]]);
  const queue = [sourceId];
  let head = 0;
  while (head < queue.length) {
    const current = queue[head]!;
    head += 1;
    for (const next of outgoing.get(current) ?? []) {
      if (parent.has(next)) continue;
      parent.set(next, current);
      if (next === targetId) {
        const path: string[] = [];
        let cursor: string | null = next;
        while (cursor !== null) {
          path.push(cursor);
          cursor = parent.get(cursor) ?? null;
        }
        path.reverse();
        return path;
      }
      queue.push(next);
    }
  }
  return null;
}

/**
 * Update the up-to-two-node trace selection with a clicked node:
 * first click picks a cone root, second click forms Source -> Target,
 * a click after that starts a fresh trace from the new node.
 */
export function updateTraceSelection(
  current: readonly string[],
  clickedId: string,
): string[] {
  const unique = current.filter((id, index) => current.indexOf(id) === index);
  if (unique.length === 0) return [clickedId];
  if (unique.length === 1) {
    if (unique[0] === clickedId) return [clickedId];
    return [unique[0], clickedId];
  }
  return [clickedId];
}

/**
 * Pure Trace / Directions projection over the currently visible projected edges.
 * One selected node highlights its full upstream + downstream cones; two
 * selected nodes highlight the shortest Source -> Target dependency path.
 */
export function computeTraceHighlight(
  edges: readonly TraceEdge[],
  selection: readonly string[],
): TraceHighlight {
  const selectedIds = selection.filter(
    (id, index) => selection.indexOf(id) === index,
  );
  if (selectedIds.length === 0) return NONE_HIGHLIGHT;

  if (selectedIds.length === 1) {
    const rootId = selectedIds[0]!;
    const cone = computeTraceCone(edges, rootId);
    const nodeSet = new Set(cone.nodeIds);
    const highlightedEdgeIds = uniqueSorted(
      edges
        .filter((edge) => nodeSet.has(edge.from) && nodeSet.has(edge.to))
        .map((edge) => edge.id),
    );
    return {
      mode: "cone",
      selectedIds,
      highlightedNodeIds: cone.nodeIds,
      highlightedEdgeIds,
      upstream: cone.upstream,
      downstream: cone.downstream,
      path: null,
      hops: null,
    };
  }

  const [sourceId, targetId] = [selectedIds[0]!, selectedIds[1]!];
  const path = shortestDependencyPath(edges, sourceId, targetId);
  if (!path) {
    return {
      mode: "path",
      selectedIds: selectedIds.slice(0, 2),
      highlightedNodeIds: uniqueSorted([sourceId, targetId]),
      highlightedEdgeIds: [],
      upstream: [],
      downstream: [],
      path: null,
      hops: null,
    };
  }
  const pathPairs = new Set<string>();
  for (let i = 0; i < path.length - 1; i += 1) {
    pathPairs.add(`${path[i]}\u0000${path[i + 1]}`);
  }
  const highlightedEdgeIds = uniqueSorted(
    edges
      .filter((edge) => pathPairs.has(`${edge.from}\u0000${edge.to}`))
      .map((edge) => edge.id),
  );
  return {
    mode: "path",
    selectedIds: [sourceId, targetId],
    highlightedNodeIds: uniqueSorted(path),
    highlightedEdgeIds,
    upstream: [],
    downstream: [],
    path,
    hops: path.length - 1,
  };
}

export type TraceTone = "root" | "upstream" | "downstream" | "path";
