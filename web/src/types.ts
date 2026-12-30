// TypeScript mirror of schema/graph.schema.json (schemaVersion 1.2.0).

export type NodeRole =
  | "theorem"
  | "lemma"
  | "def"
  | "inductive"
  | "axiom"
  | "sorry"
  | "instance"
  | "plumbing"
  | "external"
  | "local";

export type DeclarationKind =
  | "theorem"
  | "definition"
  | "axiom"
  | "inductive"
  | "constructor"
  | "recursor"
  | "opaque"
  | "quotient";

export interface SourceSpan {
  file: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

export interface ProminenceBreakdown {
  dominatorSubtreeSize: number;
  subtreeScore: number;
  proofFanIn: number;
  fanInScore: number;
  localScore: 0 | 1000;
  hiddenProofSize: number;
  statementComplexity: number;
  compressionRatio: number;
}

export interface TheoremSignatureParts {
  binders: string[];
  hypotheses: string[];
  conclusion: string;
}

export interface DefinitionSignatureParts {
  params: string[];
  returnType: string;
  bodyPreview?: string;
}

export type SignatureParts = TheoremSignatureParts | DefinitionSignatureParts;

export interface GraphNode {
  id: string;
  name: string;
  role: NodeRole;
  declarationKind: DeclarationKind;
  module: string;
  isProjectLocal: boolean;
  source: SourceSpan | null;
  sourceSnippet?: string;
  signatureParts?: SignatureParts;
  statement: string;
  axioms: string[];
  nonStandardAxioms: string[];
  hasSorry: boolean;
  isPlumbing: boolean;
  plumbingReason: string | null;
  /** Deterministic integer scale 0..1000. */
  prominence: number;
  prominenceBreakdown: ProminenceBreakdown;
  isLandmark: boolean;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  kind: "type" | "proof";
  isTransitive: boolean;
}

export interface BoundaryEdge {
  id: string;
  from: string;
  to: string;
  kind: "type" | "proof";
  direction: "outgoing" | "incoming";
}

export interface Cluster {
  id: string;
  label: string;
  rootId: string;
  parentClusterId: string | null;
  depth: number;
  memberIds: string[];
  childClusterIds: string[];
  boundaryEdges: BoundaryEdge[];
  containsSorry: boolean;
  containsNonStandardAxiom: boolean;
}

export interface GraphMeta {
  nodeCount: number;
  edgeCount: number;
  plumbingCount: number;
  transitiveEdgeCount: number;
  clusterCount: number;
  landmarkCount: number;
  modules: string[];
  toolchain: string;
  leanVersion: string;
}

export interface Graph {
  schemaVersion: "1.2.0";
  generator: "leanmaps-extractor";
  target: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  landmarks: string[];
  clusters: Cluster[];
  meta: GraphMeta;
}
