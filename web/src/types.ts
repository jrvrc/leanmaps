// TypeScript mirror of schema/graph.schema.json (extractor emits 3.0.0; older 1.1/1.2/1.3/2.0 JSON is accepted and normalized).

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
  | "local"
  | "step";

export type DeclarationKind =
  | "theorem"
  | "definition"
  | "axiom"
  | "inductive"
  | "constructor"
  | "recursor"
  | "opaque"
  | "quotient"
  | "step";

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

export interface GoalState {
  caseName?: string;
  hypotheses: string[];
  target: string;
}

export interface ProofState {
  goals: GoalState[];
}

export interface HypothesisChange {
  name: string;
  before: string;
  after: string;
}

export interface ProofStateDiff {
  addedHypotheses: string[];
  removedHypotheses: string[];
  changedHypotheses: HypothesisChange[];
  goalBefore: string;
  goalAfter: string;
}

export type StepKind =
  | "have"
  | "let"
  | "induction"
  | "cases"
  | "match"
  | "calc"
  | "branch"
  | "tactic";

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
  /** True when the declaration depends on a compiler-trust native_decide axiom. */
  usesNativeDecide: boolean;
  isPlumbing: boolean;
  plumbingReason: string | null;
  /** Deterministic integer scale 0..1000. */
  prominence: number;
  prominenceBreakdown: ProminenceBreakdown;
  isLandmark: boolean;
  parentDecl?: string;
  stepKind?: StepKind;
  stepOrder?: number;
  label?: string;
  stepName?: string;
  stateBefore?: ProofState;
  stateAfter?: ProofState;
  stateDiff?: ProofStateDiff;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  kind: "type" | "proof";
  isTransitive: boolean;
}

export interface BoundaryCounts {
  incoming: number;
  outgoing: number;
  incomingProof: number;
  outgoingProof: number;
  incomingType: number;
  outgoingType: number;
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
  boundaryCounts: BoundaryCounts;
  /** Legacy v1.x field: populated only by old inputs before normalization. */
  boundaryEdges?: BoundaryEdge[];
  containsSorry: boolean;
  containsNonStandardAxiom: boolean;
  containsNativeDecide: boolean;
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
  schemaVersion: "1.1.0" | "1.2.0" | "1.3.0" | "2.0.0" | "3.0.0";
  generator: "leanmaps-extractor";
  target: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  landmarks: string[];
  clusters: Cluster[];
  meta: GraphMeta;
}
