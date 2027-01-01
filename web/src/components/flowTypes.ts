import type { Edge, Node } from "@xyflow/react";
import type {
  ProjectedClusterSummaryNode,
  ProjectedContainer,
  ProjectedDeclarationNode,
  ProjectedEdge,
  ProjectedFileNode,
  ProjectedFolderContainer,
} from "../graph/projection";
import type { ReadingLens } from "../graph/plain";
import type { ProgressCount } from "../graph/progress";
import type { CardDetail } from "../graph/semanticZoom";
import type { TraceTone } from "../graph/trace";

export type DeclarationNodeData = {
  kind: "declaration";
  projected: ProjectedDeclarationNode;
  selected: boolean;
  detail: CardDetail;
  dimmed: boolean;
  traceTone: TraceTone | null;
  isUnderstood: boolean;
  lens: ReadingLens;
  storyFocus?: boolean;
};

export type ClusterSummaryNodeData = {
  kind: "cluster-summary";
  projected: ProjectedClusterSummaryNode;
  selected: boolean;
  detail: CardDetail;
  dimmed: boolean;
  traceTone: TraceTone | null;
  onToggleCluster: (clusterId: string) => void;
  progress: ProgressCount | null;
  lens: ReadingLens;
  storyFocus?: boolean;
};

export type ClusterContainerNodeData = {
  kind: "cluster-container";
  projected: ProjectedContainer;
  detail: CardDetail;
  onToggleCluster: (clusterId: string) => void;
  onSelect: (id: string) => void;
  progress: ProgressCount | null;
};

export type FileNodeData = {
  kind: "file";
  projected: ProjectedFileNode;
  selected: boolean;
  detail: CardDetail;
  dimmed: boolean;
  traceTone: TraceTone | null;
  storyFocus?: boolean;
};

export type FolderContainerNodeData = {
  kind: "folder-container";
  projected: ProjectedFolderContainer;
  detail: CardDetail;
  onSelect: (id: string) => void;
};

export type LeanNodeData =
  | DeclarationNodeData
  | ClusterSummaryNodeData
  | ClusterContainerNodeData
  | FileNodeData
  | FolderContainerNodeData;

export type LeanFlowNode = Node<LeanNodeData>;

export type BundleEdgeData = {
  projected: ProjectedEdge;
  sourceLabel: string;
  targetLabel: string;
  dimmed: boolean;
  highlighted: boolean;
};

export type LeanFlowEdge = Edge<BundleEdgeData, "bundle">;
