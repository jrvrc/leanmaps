import type { ElkNode } from "elkjs/lib/elk.bundled.js";
import type { ProjectedGraph } from "../graph/projection";

export const TARGET_NODE_SIZE = { width: 288, height: 128 } as const;
export const DECLARATION_NODE_SIZE = { width: 256, height: 112 } as const;
export const CLUSTER_SUMMARY_SIZE = { width: 260, height: 132 } as const;
export const FILE_NODE_SIZE = { width: 264, height: 116 } as const;
export const STEP_NODE_SIZE = { width: 226, height: 92 } as const;
export const CLUSTER_HEADER_HEIGHT = 58;

const ROOT_ID = "__proofzoom_root__";

const ROOT_LAYOUT_OPTIONS: Record<string, string> = {
  "elk.algorithm": "layered",
  "elk.direction": "RIGHT",
  "elk.hierarchyHandling": "SEPARATE_CHILDREN",
  "elk.edgeRouting": "ORTHOGONAL",
  "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
  "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
  "elk.layered.cycleBreaking.strategy": "GREEDY",
  "elk.layered.spacing.nodeNodeBetweenLayers": "72",
  "elk.spacing.nodeNode": "40",
  "elk.spacing.edgeNode": "28",
  "elk.spacing.edgeEdge": "16",
  "elk.padding": "[top=24,left=24,bottom=24,right=24]",
  "elk.separateConnectedComponents": "false",
  "elk.spacing.componentComponent": "60",
  "elk.randomSeed": "1",
};

function containerLayoutOptions(paddingTop: number): Record<string, string> {
  return {
    ...ROOT_LAYOUT_OPTIONS,
    "elk.padding": `[top=${paddingTop},left=20,bottom=20,right=20]`,
  };
}

export type LayoutNodeKind =
  | "declaration"
  | "cluster-summary"
  | "cluster-container"
  | "file"
  | "folder-container";

export interface LayoutNode {
  id: string;
  kind: LayoutNodeKind;
  parentId: string | null;
  /** Position relative to the parent container (or root when parentId is null). */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutResult {
  nodes: LayoutNode[];
  rootWidth: number;
  rootHeight: number;
}

export interface ElkLayoutPayload {
  root: ElkNode;
  /** Serializable [nodeId, kind] entries so the layout can run in a Web Worker. */
  kinds: Array<[string, LayoutNodeKind]>;
}

function sortById<T extends { id: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function nodeSize(node: ProjectedGraph["nodes"][number]): {
  width: number;
  height: number;
} {
  if (node.kind === "cluster-summary") return CLUSTER_SUMMARY_SIZE;
  if (node.kind === "file") return FILE_NODE_SIZE;
  if (node.isStep) return STEP_NODE_SIZE;
  if (node.isTarget) return TARGET_NODE_SIZE;
  return DECLARATION_NODE_SIZE;
}

/** Pure deterministic ELK graph construction (serializable for Web Worker IPC). */
export function buildElkLayoutPayload(projected: ProjectedGraph): ElkLayoutPayload {
  const kindById = new Map<string, LayoutNodeKind>();
  const containerNodes = new Map<string, ElkNode>();

  for (const container of sortById(projected.containers)) {
    kindById.set(container.id, container.kind);
    containerNodes.set(container.id, {
      id: container.id,
      layoutOptions: containerLayoutOptions(
        CLUSTER_HEADER_HEIGHT + (container.depth === 0 ? 8 : 4),
      ),
      children: [],
    });
  }

  const nodeInputs = new Map<string, ElkNode>();
  for (const node of sortById(projected.nodes)) {
    const size = nodeSize(node);
    kindById.set(node.id, node.kind);
    nodeInputs.set(node.id, {
      id: node.id,
      width: size.width,
      height: size.height,
    });
  }

  const root: ElkNode = {
    id: ROOT_ID,
    layoutOptions: ROOT_LAYOUT_OPTIONS,
    children: [],
  };

  // Attach containers first; projection guarantees parent containers are emitted.
  for (const container of sortById(projected.containers)) {
    const elkNode = containerNodes.get(container.id)!;
    if (
      container.parentContainerId !== null &&
      containerNodes.has(container.parentContainerId)
    ) {
      containerNodes.get(container.parentContainerId)!.children!.push(elkNode);
    } else {
      root.children!.push(elkNode);
    }
  }

  for (const node of sortById(projected.nodes)) {
    const elkNode = nodeInputs.get(node.id)!;
    if (
      node.parentContainerId !== null &&
      containerNodes.has(node.parentContainerId)
    ) {
      containerNodes.get(node.parentContainerId)!.children!.push(elkNode);
    } else {
      root.children!.push(elkNode);
    }
  }

  // Stable child order for deterministic crossing minimization.
  const sortChildren = (elkNode: ElkNode) => {
    if (!elkNode.children) return;
    elkNode.children.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const child of elkNode.children) sortChildren(child);
  };
  sortChildren(root);

  root.edges = [...projected.edges]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((edge) => ({
      id: edge.id,
      sources: [edge.from],
      targets: [edge.to],
    }));

  const kinds: Array<[string, LayoutNodeKind]> = [...kindById.entries()].sort((a, b) =>
    a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
  );
  return { root, kinds };
}

/** Pure deterministic decode of an ELK layout result to parent-relative nodes. */
export function decodeElkLayoutResult(
  laidOut: ElkNode,
  kinds: Array<[string, LayoutNodeKind]>,
): LayoutResult {
  const kindById = new Map<string, LayoutNodeKind>(kinds);
  const result: LayoutNode[] = [];
  const visit = (children: ElkNode[] | undefined, parentId: string | null) => {
    if (!children) return;
    for (const child of sortById(children)) {
      const x = child.x ?? 0;
      const y = child.y ?? 0;
      const width = child.width ?? 0;
      const height = child.height ?? 0;
      const kind = kindById.get(child.id);
      if (!kind) continue;
      result.push({
        id: child.id,
        kind,
        parentId,
        x,
        y,
        width,
        height,
      });
      if (child.children && child.children.length > 0) {
        visit(child.children, child.id);
      }
    }
  };
  visit(laidOut.children, null);
  return {
    nodes: result,
    rootWidth: laidOut.width ?? 0,
    rootHeight: laidOut.height ?? 0,
  };
}

export function layoutBounds(layout: LayoutResult): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const absolute = new Map<string, { x: number; y: number }>();
  const byId = new Map(layout.nodes.map((node) => [node.id, node]));
  const absPos = (id: string): { x: number; y: number } => {
    const cached = absolute.get(id);
    if (cached) return cached;
    const node = byId.get(id);
    if (!node) return { x: 0, y: 0 };
    const parent = node.parentId ? absPos(node.parentId) : { x: 0, y: 0 };
    const pos = { x: parent.x + node.x, y: parent.y + node.y };
    absolute.set(id, pos);
    return pos;
  };
  for (const node of layout.nodes) {
    if (node.kind === "cluster-container") continue;
    const pos = absPos(node.id);
    minX = Math.min(minX, pos.x);
    minY = Math.min(minY, pos.y);
    maxX = Math.max(maxX, pos.x + node.width);
    maxY = Math.max(maxY, pos.y + node.height);
  }
  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: layout.rootWidth, maxY: layout.rootHeight };
  }
  return { minX, minY, maxX, maxY };
}
