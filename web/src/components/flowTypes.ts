import type { Edge, Node } from "@xyflow/react";
import type {
  ProjectedClusterSummaryNode,
  ProjectedContainer,
  ProjectedDeclarationNode,
  ProjectedEdge,
} from "../graph/projection";
import type { CardDetail } from "../graph/semanticZoom";
import type { TraceTone } from "../graph/trace";

export type DeclarationNodeData = {
  kind: "declaration";
  projected: ProjectedDeclarationNode;
  selected: boolean;
  detail: CardDetail;
  dimmed: boolean;
  traceTone: TraceTone | null;
};

export type ClusterSummaryNodeData = {
  kind: "cluster-summary";
  projected: ProjectedClusterSummaryNode;
  selected: boolean;
  detail: CardDetail;
  dimmed: boolean;
  traceTone: TraceTone | null;
  onToggleCluster: (clusterId: string) => void;
};

export type ClusterContainerNodeData = {
  kind: "cluster-container";
  projected: ProjectedContainer;
  detail: CardDetail;
  onToggleCluster: (clusterId: string) => void;
  onSelect: (id: string) => void;
};

export type LeanNodeData =
  | DeclarationNodeData
  | ClusterSummaryNodeData
  | ClusterContainerNodeData;

export type LeanFlowNode = Node<LeanNodeData>;

export type BundleEdgeData = {
  projected: ProjectedEdge;
  sourceLabel: string;
  targetLabel: string;
  dimmed: boolean;
  highlighted: boolean;
};

export type LeanFlowEdge = Edge<BundleEdgeData, "bundle">;
