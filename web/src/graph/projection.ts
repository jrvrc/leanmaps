import type { Cluster, Graph, GraphEdge, GraphNode } from "../types";
import {
  chapterSubtitle,
  displayClusterLabel,
  partLabelFromClusterId,
} from "./display";
import { isTrackableNode } from "./progress";

export type MapLayerMode = "proof" | "statement" | "both";
export type LayerMode = MapLayerMode | "files";

export interface ProjectionOptions {
  graph: Graph;
  layer: MapLayerMode;
  showPlumbing: boolean;
  showTransitive: boolean;
  showExternal: boolean;
  /** Show L3 internal proof-step nodes inside their owning declaration's cluster. */
  showSteps?: boolean;
  /** Optional source-file filter (normalized file path or module key). */
  fileFilter?: string | null;
  expandedClusterIds: Iterable<string> | ReadonlySet<string>;
}

export function nodeFileKey(node: GraphNode): string {
  const sourceFile = node.source?.file;
  if (sourceFile && sourceFile.trim().length > 0) return sourceFile.replace(/\\/g, "/");
  return node.module || node.id;
}

/**
 * Canonical file key per node. Project-local declarations without an explicit
 * source span (for example compiler-generated auxiliary lemmas) inherit the
 * source file of another declaration in the same module instead of forming a
 * spurious separate file node.
 */
export function buildNodeFileKeyMap(graph: Graph): Map<string, string> {
  const moduleFile = new Map<string, string>();
  for (const node of graph.nodes) {
    if (!node.isProjectLocal || node.role === "step") continue;
    const file = node.source?.file;
    if (!file || file.trim().length === 0 || !node.module) continue;
    const normalized = file.replace(/\\/g, "/");
    const existing = moduleFile.get(node.module);
    if (!existing || normalized < existing) moduleFile.set(node.module, normalized);
  }
  const result = new Map<string, string>();
  for (const node of graph.nodes) {
    const base = nodeFileKey(node);
    const mapped =
      node.source?.file && node.source.file.trim().length > 0
        ? base
        : node.module
          ? moduleFile.get(node.module)
          : undefined;
    result.set(node.id, mapped ?? base);
  }
  return result;
}

export interface ProjectedDeclarationNode {
  id: string;
  kind: "declaration";
  parentContainerId: string | null;
  node: GraphNode;
  isTarget: boolean;
  isStep: boolean;
  containsSorry: boolean;
  containsNonStandardAxiom: boolean;
  containsNativeDecide: boolean;
}

export type ReadableUnit = "lemma" | "lemmas" | "key";

export interface ProjectedClusterSummaryNode {
  id: string;
  kind: "cluster-summary";
  parentContainerId: string | null;
  cluster: Cluster;
  rootId: string;
  rootNode: GraphNode | null;
  label: string;
  partLabel: string | null;
  subtitle: string;
  memberCount: number;
  readableCount: number;
  readableUnit: ReadableUnit;
  prominence: number;
  containsSorry: boolean;
  containsNonStandardAxiom: boolean;
  containsNativeDecide: boolean;
}

export interface ProjectedFileNode {
  id: string;
  kind: "file";
  parentContainerId: string | null;
  fileKey: string;
  label: string;
  file: string;
  module: string;
  modules: string[];
  folder: string;
  declarations: string[];
  declarationCount: number;
  containsSorry: boolean;
  containsNonStandardAxiom: boolean;
  containsNativeDecide: boolean;
  isTargetFile: boolean;
  prominence: number;
}

export type ProjectedNode =
  | ProjectedDeclarationNode
  | ProjectedClusterSummaryNode
  | ProjectedFileNode;

export interface ProjectedContainer {
  id: string;
  kind: "cluster-container";
  clusterId: string;
  parentContainerId: string | null;
  rootId: string;
  rootNode: GraphNode | null;
  label: string;
  partLabel: string | null;
  depth: number;
  memberCount: number;
  readableCount: number;
  readableUnit: ReadableUnit;
  /** Purely a pass-through wrapper around a single visible child cluster. */
  passThrough: boolean;
  prominence: number;
  containsSorry: boolean;
  containsNonStandardAxiom: boolean;
  containsNativeDecide: boolean;
}

export interface ProjectedFolderContainer {
  id: string;
  kind: "folder-container";
  parentContainerId: string | null;
  path: string;
  label: string;
  depth: number;
  fileCount: number;
  childFolderCount: number;
}

export type AnyProjectedContainer = ProjectedContainer | ProjectedFolderContainer;

export interface ProjectedEdge {
  id: string;
  from: string;
  to: string;
  kind: "proof" | "type";
  /** Number of underlying graph edges represented by this (possibly bundled) edge. */
  count: number;
  /** Exact sorted ids of the represented graph edges. */
  edgeIds: string[];
  transitiveCount: number;
  hasTransitive: boolean;
  sourceIsCluster: boolean;
  targetIsCluster: boolean;
  isFileEdge?: boolean;
}

export interface ProjectionStats {
  totalNodes: number;
  totalEdges: number;
  renderedDeclarationNodes: number;
  collapsedClusterNodes: number;
  expandedContainers: number;
  totalPlumbingCount: number;
  foldedPlumbingCount: number;
  hiddenExternalCount: number;
  totalStepCount: number;
  renderedStepCount: number;
  hiddenStepCount: number;
  projectedEdgeCount: number;
  bundledEdgeCount: number;
  representedOriginalEdgeCount: number;
  fileCount?: number;
  folderCount?: number;
}

export interface ProjectionWarnings {
  containsSorry: boolean;
  containsNonStandardAxiom: boolean;
  containsNativeDecide: boolean;
}

export interface ProjectedGraph {
  layer: LayerMode;
  showPlumbing: boolean;
  showTransitive: boolean;
  showExternal: boolean;
  showSteps: boolean;
  expandedClusterIds: string[];
  containers: AnyProjectedContainer[];
  nodes: ProjectedNode[];
  edges: ProjectedEdge[];
  /** Original node id -> rendered declaration/summary id, or null when filtered out. */
  representativeByNodeId: Record<string, string | null>;
  stats: ProjectionStats;
  warnings: ProjectionWarnings;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeExpanded(
  expanded: Iterable<string> | ReadonlySet<string>,
): Set<string> {
  if (expanded instanceof Set) return new Set(expanded);
  return new Set(expanded);
}

/**
 * Target, axioms, sorry declarations and sorryAx are always kept visible,
 * regardless of the plumbing / external visibility filters.
 */
export function isProtectedNode(graph: Graph, node: GraphNode): boolean {
  const isSorry =
    node.hasSorry || node.role === "sorry" || node.name === "sorryAx" || node.id === "sorryAx";
  const isAxiom =
    node.role === "axiom" || node.declarationKind === "axiom";
  return (
    node.id === graph.target ||
    node.name === graph.target ||
    isSorry ||
    isAxiom ||
    node.usesNativeDecide
  );
}

export function isNodeVisible(graph: Graph, node: GraphNode, options: {
  showPlumbing: boolean;
  showExternal: boolean;
  showSteps?: boolean;
}): boolean {
  if (node.role === "step") return options.showSteps === true;
  if (isProtectedNode(graph, node)) return true;
  if (node.isPlumbing || node.role === "plumbing") return options.showPlumbing;
  if (node.role === "external") return options.showExternal;
  return true;
}

export function edgeMatchesLayer(edge: GraphEdge, layer: LayerMode): boolean {
  if (layer === "proof") return edge.kind === "proof";
  if (layer === "statement") return edge.kind === "type";
  return true;
}

function isClusterVisible(cluster: Cluster, visibleNodeIds: ReadonlySet<string>): boolean {
  return cluster.memberIds.some((id) => visibleNodeIds.has(id));
}

function buildChildrenByParent(clusters: readonly Cluster[]): Map<string, string[]> {
  const children = new Map<string, string[]>();
  for (const cluster of clusters) {
    children.set(cluster.id, []);
  }
  for (const cluster of clusters) {
    if (cluster.parentClusterId !== null && children.has(cluster.parentClusterId)) {
      children.get(cluster.parentClusterId)!.push(cluster.id);
    }
  }
  for (const list of children.values()) {
    list.sort(compareStrings);
  }
  return children;
}

function descendantsOf(
  clusterId: string,
  childrenByParent: ReadonlyMap<string, readonly string[]>,
): string[] {
  const out: string[] = [];
  const stack = [...(childrenByParent.get(clusterId) ?? [])];
  while (stack.length > 0) {
    const id = stack.pop()!;
    out.push(id);
    for (const child of childrenByParent.get(id) ?? []) stack.push(child);
  }
  return out.sort(compareStrings);
}

export function allClusterIds(graph: Graph): string[] {
  return graph.clusters.map((cluster) => cluster.id).sort(compareStrings);
}

/**
 * L1 shows the root theorem frame expanded with its immediate chapter
 * clusters collapsed (L2 individual nodes remain visible where they are not
 * part of a deeper chapter).
 */
export function collapseToL1ExpandedClusterIds(graph: Graph): string[] {
  return graph.clusters
    .filter((cluster) => cluster.parentClusterId === null)
    .map((cluster) => cluster.id)
    .sort(compareStrings);
}

export function expandAllClusterIds(graph: Graph): string[] {
  return allClusterIds(graph);
}

/** Threshold above which expanding all chapters should warn before rendering. */
export const LARGE_EXPANSION_DOM_NODE_THRESHOLD = 350;

/** Number of React Flow DOM nodes a projection would render (cards + containers). */
export function projectedDomNodeCount(projected: ProjectedGraph): number {
  return projected.nodes.length + projected.containers.length;
}

/**
 * Toggle one cluster inline. Collapsing a cluster also collapses all of its
 * descendant chapters; expanding a cluster reveals its direct children
 * collapsed.
 */
export function toggleClusterExpansion(
  graph: Graph,
  expandedClusterIds: Iterable<string> | ReadonlySet<string>,
  clusterId: string,
): string[] {
  const expanded = normalizeExpanded(expandedClusterIds);
  const clusterIds = new Set(graph.clusters.map((cluster) => cluster.id));
  if (!clusterIds.has(clusterId)) {
    return [...expanded].sort(compareStrings);
  }
  const childrenByParent = buildChildrenByParent(graph.clusters);
  const descendants = descendantsOf(clusterId, childrenByParent);
  if (expanded.has(clusterId)) {
    expanded.delete(clusterId);
    for (const id of descendants) expanded.delete(id);
  } else {
    // Drop any stale descendant state so the newly opened chapter starts at
    // its immediate, collapsed level.
    for (const id of descendants) expanded.delete(id);
    expanded.add(clusterId);
  }
  return [...expanded].sort(compareStrings);
}

interface EdgeAccumulator {
  from: string;
  to: string;
  kind: "proof" | "type";
  edgeIds: string[];
  transitiveCount: number;
}

export function projectGraph(options: ProjectionOptions): ProjectedGraph {
  const {
    graph,
    layer,
    showPlumbing,
    showTransitive,
    showExternal,
  } = options;
  const showSteps = options.showSteps === true;
  const fileFilter = options.fileFilter?.trim() ? options.fileFilter.trim() : null;
  const fileKeyByNode = fileFilter === null ? null : buildNodeFileKeyMap(graph);
  const expandedSet = normalizeExpanded(options.expandedClusterIds);

  const nodeMap = new Map<string, GraphNode>();
  for (const node of graph.nodes) nodeMap.set(node.id, node);

  const clusters = [...graph.clusters].sort((a, b) => compareStrings(a.id, b.id));
  const clusterMap = new Map<string, Cluster>();
  for (const cluster of clusters) clusterMap.set(cluster.id, cluster);
  const childrenByParent = buildChildrenByParent(clusters);

  const clusterInfoById = new Map<
    string,
    {
      label: string;
      partLabel: string | null;
      subtitle: string;
      readableCount: number;
      readableUnit: ReadableUnit;
    }
  >();
  for (const cluster of clusters) {
    const trackable = cluster.memberIds
      .map((id) => nodeMap.get(id))
      .filter((node): node is GraphNode => Boolean(node))
      .filter(isTrackableNode);
    const allLemmas =
      trackable.length > 0 &&
      trackable.every((node) => node.role === "theorem" || node.role === "lemma");
    const readableUnit: ReadableUnit = allLemmas
      ? trackable.length === 1
        ? "lemma"
        : "lemmas"
      : "key";
    clusterInfoById.set(cluster.id, {
      label: displayClusterLabel(cluster, nodeMap),
      partLabel: partLabelFromClusterId(cluster.id),
      subtitle: chapterSubtitle(cluster, nodeMap),
      readableCount: trackable.length,
      readableUnit,
    });
  }

  // Deepest chapter owning each node.
  const deepestClusterByNode = new Map<string, Cluster>();
  for (const cluster of clusters) {
    for (const memberId of cluster.memberIds) {
      const existing = deepestClusterByNode.get(memberId);
      if (!existing || cluster.depth > existing.depth) {
        deepestClusterByNode.set(memberId, cluster);
      }
    }
  }

  const directMembers = new Map<string, string[]>();
  for (const cluster of clusters) {
    const nested = new Set<string>();
    for (const childId of childrenByParent.get(cluster.id) ?? []) {
      const child = clusterMap.get(childId);
      if (!child) continue;
      for (const id of child.memberIds) nested.add(id);
    }
    directMembers.set(
      cluster.id,
      cluster.memberIds
        .filter((id) => nodeMap.has(id) && !nested.has(id))
        .sort(compareStrings),
    );
  }

  const visibleNodeIds = new Set<string>();
  const hiddenByPlumbing: GraphNode[] = [];
  const hiddenExternal: GraphNode[] = [];
  let totalPlumbingCount = 0;
  let totalStepCount = 0;
  let hiddenStepCount = 0;
  for (const node of graph.nodes) {
    if (node.isPlumbing || node.role === "plumbing") totalPlumbingCount += 1;
    if (node.role === "step") totalStepCount += 1;
    const visible =
      isNodeVisible(graph, node, { showPlumbing, showExternal, showSteps }) &&
      (fileFilter === null || fileKeyByNode?.get(node.id) === fileFilter);
    if (visible) {
      visibleNodeIds.add(node.id);
    } else if (node.role === "step") {
      hiddenStepCount += 1;
    } else if (node.isPlumbing || node.role === "plumbing") {
      hiddenByPlumbing.push(node);
    } else if (node.role === "external") {
      hiddenExternal.push(node);
    }
  }

  const containers: ProjectedContainer[] = [];
  const projectedNodes: ProjectedNode[] = [];
  const representative = new Map<string, string | null>();
  for (const node of graph.nodes) representative.set(node.id, null);

  const emitDeclaration = (node: GraphNode, parentContainerId: string | null) => {
    const projected: ProjectedDeclarationNode = {
      id: node.id,
      kind: "declaration",
      parentContainerId,
      node,
      isTarget: node.id === graph.target || node.name === graph.target,
      isStep: node.role === "step",
      containsSorry:
        node.hasSorry || node.role === "sorry" || node.name === "sorryAx" || node.id === "sorryAx",
      containsNonStandardAxiom: node.nonStandardAxioms.length > 0,
      containsNativeDecide: node.usesNativeDecide,
    };
    projectedNodes.push(projected);
    representative.set(node.id, node.id);
  };

  const emitClusterSummary = (cluster: Cluster, parentContainerId: string | null) => {
    const rootNode = nodeMap.get(cluster.rootId) ?? null;
    const info = clusterInfoById.get(cluster.id)!;
    const projected: ProjectedClusterSummaryNode = {
      id: cluster.id,
      kind: "cluster-summary",
      parentContainerId,
      cluster,
      rootId: cluster.rootId,
      rootNode,
      label: info.label,
      partLabel: info.partLabel,
      subtitle: info.subtitle,
      memberCount: cluster.memberIds.length,
      readableCount: info.readableCount,
      readableUnit: info.readableUnit,
      prominence: rootNode?.prominence ?? 0,
      containsSorry: cluster.containsSorry,
      containsNonStandardAxiom: cluster.containsNonStandardAxiom,
      containsNativeDecide: cluster.containsNativeDecide,
    };
    projectedNodes.push(projected);
    for (const memberId of [...cluster.memberIds].sort(compareStrings)) {
      if (visibleNodeIds.has(memberId)) representative.set(memberId, cluster.id);
    }
  };

  const visitCluster = (cluster: Cluster, parentContainerId: string | null) => {
    if (!isClusterVisible(cluster, visibleNodeIds)) return;
    if (expandedSet.has(cluster.id)) {
      const rootNode = nodeMap.get(cluster.rootId) ?? null;
      const info = clusterInfoById.get(cluster.id)!;
      containers.push({
        id: cluster.id,
        kind: "cluster-container",
        clusterId: cluster.id,
        parentContainerId,
        rootId: cluster.rootId,
        rootNode,
        label: info.label,
        partLabel: info.partLabel,
        depth: cluster.depth,
        memberCount: cluster.memberIds.length,
        readableCount: info.readableCount,
        readableUnit: info.readableUnit,
        passThrough: false,
        prominence: rootNode?.prominence ?? 0,
        containsSorry: cluster.containsSorry,
        containsNonStandardAxiom: cluster.containsNonStandardAxiom,
        containsNativeDecide: cluster.containsNativeDecide,
      });
      for (const memberId of directMembers.get(cluster.id) ?? []) {
        if (!visibleNodeIds.has(memberId)) continue;
        const node = nodeMap.get(memberId);
        if (node) emitDeclaration(node, cluster.id);
      }
      for (const childId of childrenByParent.get(cluster.id) ?? []) {
        const child = clusterMap.get(childId);
        if (!child) continue;
        if (expandedSet.has(child.id)) {
          visitCluster(child, cluster.id);
        } else if (isClusterVisible(child, visibleNodeIds)) {
          emitClusterSummary(child, cluster.id);
        }
      }
    } else {
      emitClusterSummary(cluster, parentContainerId);
    }
  };

  const topLevelClusters = clusters
    .filter((cluster) => cluster.parentClusterId === null)
    .sort((a, b) => compareStrings(a.id, b.id));
  for (const cluster of topLevelClusters) visitCluster(cluster, null);

  for (const node of graph.nodes) {
    if (deepestClusterByNode.has(node.id)) continue;
    if (!visibleNodeIds.has(node.id)) continue;
    emitDeclaration(node, null);
  }

  // Detect purely single-child pass-through wrappers after visibility filtering
  // and expansion, so the viewer can flatten their redundant dashed frame while
  // retaining exact boundaries and expand/collapse controls.
  const directNodesByContainer = new Map<string, ProjectedNode[]>();
  const directContainersByContainer = new Map<string, ProjectedContainer[]>();
  for (const node of projectedNodes) {
    if (!node.parentContainerId) continue;
    const list = directNodesByContainer.get(node.parentContainerId) ?? [];
    list.push(node);
    directNodesByContainer.set(node.parentContainerId, list);
  }
  for (const container of containers) {
    if (!container.parentContainerId) continue;
    const list = directContainersByContainer.get(container.parentContainerId) ?? [];
    list.push(container);
    directContainersByContainer.set(container.parentContainerId, list);
  }
  for (const container of containers) {
    const childNodes = directNodesByContainer.get(container.id) ?? [];
    const childContainers = directContainersByContainer.get(container.id) ?? [];
    // A container with exactly one visible child (a declaration card or a
    // nested chapter cluster) is a redundant pass-through wrapper.
    container.passThrough = childNodes.length + childContainers.length === 1;
  }

  projectedNodes.sort((a, b) => compareStrings(a.id, b.id));
  containers.sort((a, b) => compareStrings(a.id, b.id));

  const summaryIds = new Set(
    projectedNodes
      .filter((node): node is ProjectedClusterSummaryNode => node.kind === "cluster-summary")
      .map((node) => node.id),
  );

  const edgeBuckets = new Map<string, EdgeAccumulator>();
  for (const edge of graph.edges) {
    if (!edgeMatchesLayer(edge, layer)) continue;
    if (edge.isTransitive && !showTransitive) continue;
    const from = representative.get(edge.from);
    const to = representative.get(edge.to);
    if (!from || !to || from === to) continue;
    const key = `${from}\u0000${edge.kind}\u0000${to}`;
    let bucket = edgeBuckets.get(key);
    if (!bucket) {
      bucket = { from, to, kind: edge.kind, edgeIds: [], transitiveCount: 0 };
      edgeBuckets.set(key, bucket);
    }
    bucket.edgeIds.push(edge.id);
    if (edge.isTransitive) bucket.transitiveCount += 1;
  }

  const projectedEdges: ProjectedEdge[] = [...edgeBuckets.values()]
    .map((bucket) => {
      const edgeIds = [...bucket.edgeIds].sort(compareStrings);
      return {
        id: `projected:${bucket.kind}:${bucket.from}->${bucket.to}`,
        from: bucket.from,
        to: bucket.to,
        kind: bucket.kind,
        count: edgeIds.length,
        edgeIds,
        transitiveCount: bucket.transitiveCount,
        hasTransitive: bucket.transitiveCount > 0,
        sourceIsCluster: summaryIds.has(bucket.from),
        targetIsCluster: summaryIds.has(bucket.to),
      } satisfies ProjectedEdge;
    })
    .sort((a, b) => {
      const byFrom = compareStrings(a.from, b.from);
      if (byFrom !== 0) return byFrom;
      const byTo = compareStrings(a.to, b.to);
      if (byTo !== 0) return byTo;
      return compareStrings(a.kind, b.kind);
    });

  const representativeByNodeId: Record<string, string | null> = {};
  for (const node of graph.nodes) {
    representativeByNodeId[node.id] = representative.get(node.id) ?? null;
  }

  const renderedStepCount = projectedNodes.filter(
    (node) => node.kind === "declaration" && node.isStep,
  ).length;
  const renderedDeclarationNodes = projectedNodes.filter(
    (node) => node.kind === "declaration" && !node.isStep,
  ).length;
  const collapsedClusterNodes =
    projectedNodes.length - renderedDeclarationNodes - renderedStepCount;
  const representedOriginalEdgeCount = projectedEdges.reduce(
    (sum, edge) => sum + edge.count,
    0,
  );

  const containsSorry = graph.nodes.some(
    (node) =>
      node.hasSorry ||
      node.role === "sorry" ||
      node.name === "sorryAx" ||
      node.id === "sorryAx",
  );
  const containsNonStandardAxiom = graph.nodes.some(
    (node) => node.nonStandardAxioms.length > 0,
  );
  const containsNativeDecide = graph.nodes.some((node) => node.usesNativeDecide);

  return {
    layer,
    showPlumbing,
    showTransitive,
    showExternal,
    showSteps,
    expandedClusterIds: [...expandedSet].sort(compareStrings),
    containers,
    nodes: projectedNodes,
    edges: projectedEdges,
    representativeByNodeId,
    stats: {
      totalNodes: graph.nodes.length,
      totalEdges: graph.edges.length,
      renderedDeclarationNodes,
      collapsedClusterNodes,
      expandedContainers: containers.length,
      totalPlumbingCount,
      foldedPlumbingCount: showPlumbing ? 0 : hiddenByPlumbing.length,
      hiddenExternalCount: hiddenExternal.length,
      totalStepCount,
      renderedStepCount,
      hiddenStepCount,
      projectedEdgeCount: projectedEdges.length,
      bundledEdgeCount: projectedEdges.filter((edge) => edge.count > 1).length,
      representedOriginalEdgeCount,
    },
    warnings: { containsSorry, containsNonStandardAxiom, containsNativeDecide },
  };
}

export function findNodeById(
  projected: ProjectedGraph,
  renderedId: string,
): ProjectedNode | undefined {
  return projected.nodes.find((node) => node.id === renderedId);
}

export function findContainerById(
  projected: ProjectedGraph,
  renderedId: string,
): AnyProjectedContainer | undefined {
  return projected.containers.find((container) => container.id === renderedId);
}
