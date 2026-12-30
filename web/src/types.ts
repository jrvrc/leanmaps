// TypeScript mirror of schema/graph.schema.json (schemaVersion 1.0.0).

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

export interface GraphNode {
  id: string;
  name: string;
  role: NodeRole;
  declarationKind: DeclarationKind;
  module: string;
  isProjectLocal: boolean;
  source: SourceSpan | null;
  statement: string;
  axioms: string[];
  nonStandardAxioms: string[];
  hasSorry: boolean;
  isPlumbing: boolean;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  kind: "type" | "proof";
  isTransitive: boolean;
}

export interface GraphMeta {
  nodeCount: number;
  edgeCount: number;
  modules: string[];
  toolchain: string;
  leanVersion: string;
}

export interface Graph {
  schemaVersion: "1.0.0";
  generator: "leanmaps-extractor";
  target: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  meta: GraphMeta;
}
