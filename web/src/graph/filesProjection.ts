import type { Graph, GraphEdge, GraphNode } from "../types";
import {
  buildNodeFileKeyMap,
  nodeFileKey,
  type AnyProjectedContainer,
  type ProjectedEdge,
  type ProjectedFileNode,
  type ProjectedFolderContainer,
  type ProjectedGraph,
} from "./projection";

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function basename(filePath: string): string {
  const parts = filePath.split("/");
  return parts[parts.length - 1] ?? filePath;
}

function dirname(filePath: string): string {
  const index = filePath.lastIndexOf("/");
  return index <= 0 ? "" : filePath.slice(0, index);
}

function folderLabel(path: string): string {
  if (!path) return "/";
  const parts = path.split("/");
  return parts[parts.length - 1] ?? path;
}

export interface FileNodeIdentity {
  fileKey: string;
  file: string;
  folder: string;
  id: string;
}

/** Deterministic identity for a file/module bucket in the Files view. */
export function fileNodeIdentity(fileKey: string): FileNodeIdentity {
  const normalized = fileKey.replace(/\\/g, "/");
  return {
    fileKey: normalized,
    file: normalized,
    folder: dirname(normalized),
    id: `file:${normalized}`,
  };
}

export function folderIdentity(path: string): {
  id: string;
  path: string;
  label: string;
  depth: number;
  parentId: string | null;
} {
  const segments = path.split("/").filter((segment) => segment.length > 0);
  return {
    id: `folder:${path}`,
    path,
    label: folderLabel(path),
    depth: Math.max(0, segments.length - 1),
    parentId: segments.length > 1 ? `folder:${segments.slice(0, -1).join("/")}` : null,
  };
}

export function isFileProjectLocalDeclaration(node: GraphNode): boolean {
  return node.isProjectLocal && node.role !== "step";
}

/**
 * Pure "Files & imports" projection: collapse project-local declarations into
 * one node per source file/module, group nested folders into deterministic
 * containers, and aggregate cross-file proof/type edges with exact counts.
 */
export function projectFilesGraph(graph: Graph): ProjectedGraph {
  const groups = new Map<
    string,
    {
      identity: FileNodeIdentity;
      declarations: string[];
      modules: Set<string>;
      containsSorry: boolean;
      containsNonStandardAxiom: boolean;
      containsNativeDecide: boolean;
      isTargetFile: boolean;
      prominence: number;
    }
  >();
  const declarationToFile = new Map<string, string>();
  const fileKeyByNode = buildNodeFileKeyMap(graph);

  for (const node of graph.nodes) {
    if (!isFileProjectLocalDeclaration(node)) continue;
    const key = fileKeyByNode.get(node.id) ?? nodeFileKey(node);
    const identity = fileNodeIdentity(key);
    let group = groups.get(identity.id);
    if (!group) {
      group = {
        identity,
        declarations: [],
        modules: new Set(),
        containsSorry: false,
        containsNonStandardAxiom: false,
        containsNativeDecide: false,
        isTargetFile: false,
        prominence: 0,
      };
      groups.set(identity.id, group);
    }
    group.declarations.push(node.id);
    declarationToFile.set(node.id, identity.id);
    if (node.module) group.modules.add(node.module);
    if (node.hasSorry || node.role === "sorry" || node.name === "sorryAx" || node.id === "sorryAx") {
      group.containsSorry = true;
    }
    if (node.nonStandardAxioms.length > 0) group.containsNonStandardAxiom = true;
    if (node.usesNativeDecide) group.containsNativeDecide = true;
    if (node.id === graph.target || node.name === graph.target) group.isTargetFile = true;
    if (node.prominence > group.prominence) group.prominence = node.prominence;
  }

  const folderPaths = new Set<string>();
  for (const group of groups.values()) {
    const folder = group.identity.folder;
    if (!folder) continue;
    const segments = folder.split("/").filter((segment) => segment.length > 0);
    for (let i = 1; i <= segments.length; i += 1) {
      folderPaths.add(segments.slice(0, i).join("/"));
    }
  }

  const folderInfos = [...folderPaths]
    .sort(compareStrings)
    .map((path) => ({ ...folderIdentity(path), fileCount: 0, childFolderCount: 0 }));
  const folderById = new Map(folderInfos.map((info) => [info.id, info]));

  const fileNodes: ProjectedFileNode[] = [...groups.values()]
    .map((group) => {
      const folder = group.identity.folder;
      const parentContainerId = folder ? `folder:${folder}` : null;
      if (parentContainerId && folderById.has(parentContainerId)) {
        folderById.get(parentContainerId)!.fileCount += 1;
      }
      const modules = [...group.modules].sort(compareStrings);
      const declarations = [...group.declarations].sort(compareStrings);
      const label = modules[0] ?? basename(group.identity.file || group.identity.fileKey);
      return {
        id: group.identity.id,
        kind: "file" as const,
        parentContainerId,
        fileKey: group.identity.fileKey,
        label,
        file: group.identity.file,
        module: modules[0] ?? "",
        modules,
        folder,
        declarations,
        declarationCount: declarations.length,
        containsSorry: group.containsSorry,
        containsNonStandardAxiom: group.containsNonStandardAxiom,
        containsNativeDecide: group.containsNativeDecide,
        isTargetFile: group.isTargetFile,
        prominence: group.prominence,
      };
    })
    .sort((a, b) => compareStrings(a.id, b.id));

  // Account for nested folders and propagate file counts upward.
  for (const folder of folderInfos) {
    if (folder.parentId && folderById.has(folder.parentId)) {
      folderById.get(folder.parentId)!.childFolderCount += 1;
    }
  }
  const addFilesToAncestors = (folderPath: string, count: number) => {
    const segments = folderPath.split("/").filter((segment) => segment.length > 0);
    for (let i = 1; i < segments.length; i += 1) {
      const parentPath = segments.slice(0, i).join("/");
      const parent = folderById.get(`folder:${parentPath}`);
      if (parent) parent.fileCount += count;
    }
  };
  for (const node of fileNodes) {
    if (node.folder) addFilesToAncestors(node.folder, 1);
  }

  const containers: AnyProjectedContainer[] = folderInfos
    .sort((a, b) => compareStrings(a.id, b.id))
    .map(
      (info): ProjectedFolderContainer => ({
        id: info.id,
        kind: "folder-container",
        parentContainerId: info.parentId,
        path: info.path,
        label: info.label,
        depth: info.depth,
        fileCount: info.fileCount,
        childFolderCount: info.childFolderCount,
      }),
    );

  const edgeBuckets = new Map<
    string,
    {
      from: string;
      to: string;
      kind: "proof" | "type";
      edgeIds: string[];
      transitiveCount: number;
    }
  >();
  for (const edge of graph.edges) {
    const fromFile = declarationToFile.get(edge.from);
    const toFile = declarationToFile.get(edge.to);
    if (!fromFile || !toFile || fromFile === toFile) continue;
    const key = `${fromFile}\u0000${edge.kind}\u0000${toFile}`;
    let bucket = edgeBuckets.get(key);
    if (!bucket) {
      bucket = { from: fromFile, to: toFile, kind: edge.kind, edgeIds: [], transitiveCount: 0 };
      edgeBuckets.set(key, bucket);
    }
    bucket.edgeIds.push(edge.id);
    if (edge.isTransitive) bucket.transitiveCount += 1;
  }

  const edges: ProjectedEdge[] = [...edgeBuckets.values()]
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
        sourceIsCluster: false,
        targetIsCluster: false,
        isFileEdge: true,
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
    representativeByNodeId[node.id] = declarationToFile.get(node.id) ?? null;
  }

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
  const bundledEdgeCount = edges.filter((edge) => edge.count > 1).length;
  const representedOriginalEdgeCount = edges.reduce((sum, edge) => sum + edge.count, 0);

  return {
    layer: "files",
    showPlumbing: false,
    showTransitive: true,
    showExternal: false,
    showSteps: false,
    expandedClusterIds: [],
    containers,
    nodes: fileNodes,
    edges,
    representativeByNodeId,
    stats: {
      totalNodes: graph.nodes.length,
      totalEdges: graph.edges.length,
      renderedDeclarationNodes: fileNodes.reduce((sum, node) => sum + node.declarationCount, 0),
      collapsedClusterNodes: 0,
      expandedContainers: containers.length,
      totalPlumbingCount: graph.nodes.filter((node) => node.isPlumbing || node.role === "plumbing").length,
      foldedPlumbingCount: 0,
      hiddenExternalCount: graph.nodes.filter((node) => node.role === "external").length,
      totalStepCount: graph.nodes.filter((node) => node.role === "step").length,
      renderedStepCount: 0,
      hiddenStepCount: graph.nodes.filter((node) => node.role === "step").length,
      projectedEdgeCount: edges.length,
      bundledEdgeCount,
      representedOriginalEdgeCount,
      fileCount: fileNodes.length,
      folderCount: containers.length,
    },
    warnings: { containsSorry, containsNonStandardAxiom, containsNativeDecide },
  };
}

/** Expose mapped original edges for tests/verification if needed. */
export function mappedFileEdges(graph: Graph): Array<GraphEdge & { fromFile: string; toFile: string }> {
  const declarationToFile = new Map<string, string>();
  const fileKeyByNode = buildNodeFileKeyMap(graph);
  for (const node of graph.nodes) {
    if (isFileProjectLocalDeclaration(node)) {
      declarationToFile.set(
        node.id,
        fileNodeIdentity(fileKeyByNode.get(node.id) ?? nodeFileKey(node)).id,
      );
    }
  }
  const out: Array<GraphEdge & { fromFile: string; toFile: string }> = [];
  for (const edge of graph.edges) {
    const fromFile = declarationToFile.get(edge.from);
    const toFile = declarationToFile.get(edge.to);
    if (!fromFile || !toFile || fromFile === toFile) continue;
    out.push({ ...edge, fromFile, toFile });
  }
  return out;
}

/**
 * Declaration ids inside a file node, sorted deterministically. Useful for
 * inspectors and jump-back actions.
 */
export function declarationsInFile(node: ProjectedFileNode): string[] {
  return [...node.declarations].sort(compareStrings);
}
