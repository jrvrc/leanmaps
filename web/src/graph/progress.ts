import type { Cluster, Graph, GraphNode } from "../types";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ProgressCount {
  done: number;
  total: number;
}

export interface ProgressSummary {
  overall: ProgressCount;
  byClusterId: Record<string, ProgressCount>;
}

const STORAGE_PREFIX = "proofzoom.understood.v1";
// Retained read fallback for progress stored before the repository rename.
const LEGACY_STORAGE_PREFIX = "leanmaps.understood.v1";

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function feedHash(hash: number, text: string): number {
  let h = hash;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** Deterministic FNV-1a identity hash over graph-level content. */
export function graphIdentityHash(graph: Graph): string {
  let h = 0x811c9dc5;
  h = feedHash(h, graph.schemaVersion);
  h = feedHash(h, "\u0000");
  h = feedHash(h, graph.generator);
  h = feedHash(h, "\u0000");
  h = feedHash(h, graph.target);
  for (const node of graph.nodes) {
    h = feedHash(h, "\u0000");
    h = feedHash(h, node.id);
  }
  for (const edge of graph.edges) {
    h = feedHash(h, "\u0001");
    h = feedHash(h, edge.id);
  }
  for (const cluster of graph.clusters) {
    h = feedHash(h, "\u0002");
    h = feedHash(h, cluster.id);
  }
  return h.toString(16).padStart(8, "0");
}

export function progressStorageKey(graph: Graph): string {
  return `${STORAGE_PREFIX}:${graph.target}:${graphIdentityHash(graph)}`;
}

function legacyProgressStorageKey(graph: Graph): string {
  return `${LEGACY_STORAGE_PREFIX}:${graph.target}:${graphIdentityHash(graph)}`;
}

/**
 * Trackable nodes are project-relevant declarations (not L3 step nodes,
 * external library nodes, or folded plumbing boilerplate).
 */
export function isTrackableNode(node: GraphNode): boolean {
  return node.role !== "step" && node.role !== "external" && !node.isPlumbing && node.role !== "plumbing";
}

export function trackableNodeIds(graph: Graph): string[] {
  return graph.nodes
    .filter(isTrackableNode)
    .map((node) => node.id)
    .sort(compareStrings);
}

function sanitizeUnderstoodIds(graph: Graph, ids: Iterable<string>): Set<string> {
  const trackable = new Set(trackableNodeIds(graph));
  const result = new Set<string>();
  for (const id of ids) {
    if (typeof id === "string" && trackable.has(id)) result.add(id);
  }
  return result;
}

export function loadUnderstoodIds(
  storage: StorageLike | null | undefined,
  graph: Graph,
): Set<string> {
  if (!storage) return new Set();
  try {
    const raw =
      storage.getItem(progressStorageKey(graph)) ??
      storage.getItem(legacyProgressStorageKey(graph));
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return sanitizeUnderstoodIds(graph, parsed);
    }
    if (parsed && typeof parsed === "object") {
      const keys = Object.entries(parsed as Record<string, unknown>)
        .filter(([, value]) => value === true)
        .map(([key]) => key);
      return sanitizeUnderstoodIds(graph, keys);
    }
    return new Set();
  } catch {
    return new Set();
  }
}

export function saveUnderstoodIds(
  storage: StorageLike | null | undefined,
  graph: Graph,
  ids: Iterable<string>,
): void {
  if (!storage) return;
  const sanitized = [...sanitizeUnderstoodIds(graph, ids)].sort(compareStrings);
  try {
    const key = progressStorageKey(graph);
    if (sanitized.length === 0) {
      storage.removeItem(key);
      storage.removeItem(legacyProgressStorageKey(graph));
    } else {
      storage.setItem(key, JSON.stringify(sanitized));
      storage.removeItem(legacyProgressStorageKey(graph));
    }
  } catch {
    // localStorage may be unavailable or full; tracking still works in memory.
  }
}

export function clearUnderstoodIds(
  storage: StorageLike | null | undefined,
  graph: Graph,
): void {
  if (!storage) return;
  try {
    storage.removeItem(progressStorageKey(graph));
    storage.removeItem(legacyProgressStorageKey(graph));
  } catch {
    // Ignore storage failures.
  }
}

export function toggleUnderstoodId(
  current: ReadonlySet<string>,
  nodeId: string,
): Set<string> {
  const next = new Set(current);
  if (next.has(nodeId)) next.delete(nodeId);
  else next.add(nodeId);
  return next;
}

export function computeProgressSummary(
  graph: Graph,
  understood: ReadonlySet<string>,
): ProgressSummary {
  const trackable = new Set(trackableNodeIds(graph));
  let overallDone = 0;
  for (const id of trackable) {
    if (understood.has(id)) overallDone += 1;
  }
  const byClusterId: Record<string, ProgressCount> = {};
  for (const cluster of graph.clusters) {
    let total = 0;
    let done = 0;
    for (const memberId of cluster.memberIds) {
      if (!trackable.has(memberId)) continue;
      total += 1;
      if (understood.has(memberId)) done += 1;
    }
    byClusterId[cluster.id] = { done, total };
  }
  return {
    overall: { done: overallDone, total: trackable.size },
    byClusterId,
  };
}

export function clusterProgress(
  cluster: Cluster,
  summary: ProgressSummary,
): ProgressCount {
  return summary.byClusterId[cluster.id] ?? { done: 0, total: 0 };
}
