import type { Cluster, Graph, GraphNode, StepKind } from "../types";

/** Deterministic proof-shape taxonomy for v0.6.0 mini-diagrams. */
export type ProofShapeKind =
  | "induction"
  | "contradiction"
  | "cases"
  | "calc"
  | "automation"
  | "direct";

export interface ProofShapeInfo {
  kind: ProofShapeKind;
  label: string;
  description: string;
  /** Short phrase for compact card / story labels. */
  tagline: string;
}

export const PROOF_SHAPES: Record<ProofShapeKind, ProofShapeInfo> = {
  induction: {
    kind: "induction",
    label: "Domino proof (induction)",
    tagline: "Domino proof",
    description:
      "Domino proof: prove the start, then prove each step unlocks the next",
  },
  contradiction: {
    kind: "contradiction",
    label: "Proof by contradiction",
    tagline: "Contradiction",
    description:
      "Assume the opposite, hit an impossible result, so the original claim must be true",
  },
  cases: {
    kind: "cases",
    label: "Case split",
    tagline: "Split into cases",
    description: "Split into all possible situations and check each one",
  },
  calc: {
    kind: "calc",
    label: "Chain of equalities",
    tagline: "Step-by-step chain",
    description: "Chain of equalities: transform step by step",
  },
  automation: {
    kind: "automation",
    label: "Routine automation",
    tagline: "Checked automatically",
    description: "Routine step checked automatically",
  },
  direct: {
    kind: "direct",
    label: "Direct step",
    tagline: "Direct step",
    description: "Direct step from earlier results",
  },
};

export interface ProofShapeStepLike {
  stepKind?: StepKind;
  label?: string;
  stepName?: string;
  name?: string;
  statement?: string;
  sourceSnippet?: string;
}

export interface ProofShapeInput extends ProofShapeStepLike {
  role?: GraphNode["role"];
  declarationKind?: GraphNode["declarationKind"];
  childSteps?: readonly ProofShapeStepLike[];
}

const INDUCTION_RE =
  /\b(induction|Nat\.strongRecOn|strongRecOn|strong_induction|induction_on)\b/;
const CONTRADICTION_STATEMENT_RE = /^(?:\s*¬|\s*False\b)|(?:→\s*False\b)|(?:\bFalse\s*$)/;
const CONTRADICTION_SOURCE_RE = /\b(by_contra|contradiction|exfalso|absurd)\b/;
const CALC_RE = /\bcalc\b/;
const CASES_RE = /\b(cases|rcases|match|by_cases|split)\b/;
const AUTOMATION_RE =
  /\b(omega|simp|ring|linarith|decide|native_decide|norm_num|tauto|aesop)\b/;

function collectTextAndKinds(input: ProofShapeInput): {
  stepKinds: Set<StepKind>;
  text: string;
  statement: string;
  hasChildSteps: boolean;
} {
  const stepKinds = new Set<StepKind>();
  const pieces: string[] = [];
  if (input.stepKind) stepKinds.add(input.stepKind);
  for (const field of [input.statement, input.sourceSnippet, input.label, input.stepName, input.name]) {
    if (field) pieces.push(field);
  }
  let hasChildSteps = false;
  for (const child of input.childSteps ?? []) {
    hasChildSteps = true;
    if (child.stepKind) stepKinds.add(child.stepKind);
    for (const field of [child.statement, child.sourceSnippet, child.label, child.stepName, child.name]) {
      if (field) pieces.push(field);
    }
  }
  return {
    stepKinds,
    text: pieces.join("\n"),
    statement: input.statement ?? "",
    hasChildSteps,
  };
}

/**
 * Deterministically classify a declaration, step, or chapter proof shape.
 * Priority: explicit contradiction statement/tactic -> induction -> calc ->
 * cases -> automation -> direct. Unknown input falls back to `direct`.
 */
export function detectProofShape(input: ProofShapeInput): ProofShapeInfo {
  const { stepKinds, text, statement } = collectTextAndKinds(input);
  const lower = text.toLowerCase();
  const trimmedStatement = statement.trim();

  const isContradiction =
    CONTRADICTION_STATEMENT_RE.test(trimmedStatement) ||
    CONTRADICTION_SOURCE_RE.test(lower) ||
    stepKinds.has("cases") && /exfalso|false/.test(lower) && /¬|false/.test(trimmedStatement.toLowerCase());
  if (isContradiction) return PROOF_SHAPES.contradiction;

  if (stepKinds.has("induction") || INDUCTION_RE.test(text)) {
    return PROOF_SHAPES.induction;
  }

  if (stepKinds.has("calc") || CALC_RE.test(lower)) {
    return PROOF_SHAPES.calc;
  }

  if (
    stepKinds.has("cases") ||
    stepKinds.has("match") ||
    stepKinds.has("branch") ||
    CASES_RE.test(lower)
  ) {
    return PROOF_SHAPES.cases;
  }

  if (AUTOMATION_RE.test(lower)) {
    return PROOF_SHAPES.automation;
  }

  return PROOF_SHAPES.direct;
}

/**
 * Classify a graph declaration/step using its own text plus any child L3 steps.
 */
export function proofShapeForNode(node: GraphNode, graph?: Graph): ProofShapeInfo {
  const childSteps =
    node.role === "step" || !graph
      ? []
      : graph.nodes
          .filter((candidate) => candidate.role === "step" && candidate.parentDecl === node.id)
          .sort(
            (a, b) =>
              (a.stepOrder ?? 0) - (b.stepOrder ?? 0) ||
              (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
          );
  return detectProofShape({
    role: node.role,
    declarationKind: node.declarationKind,
    stepKind: node.stepKind,
    label: node.label,
    stepName: node.stepName,
    name: node.name,
    statement: node.statement,
    sourceSnippet: node.sourceSnippet,
    childSteps,
  });
}

/** Classify a chapter cluster from its root declaration and local member steps. */
export function proofShapeForCluster(
  cluster: Cluster,
  nodeMap: ReadonlyMap<string, GraphNode>,
  graph?: Graph,
): ProofShapeInfo {
  const rootNode = nodeMap.get(cluster.rootId) ?? null;
  const usableRoot =
    rootNode && !rootNode.isPlumbing && rootNode.role !== "plumbing" && rootNode.role !== "external"
      ? rootNode
      : null;
  if (usableRoot) return proofShapeForNode(usableRoot, graph);
  const members = cluster.memberIds
    .map((id) => nodeMap.get(id))
    .filter((node): node is GraphNode => Boolean(node));
  const localSemantic = members
    .filter(
      (node) =>
        node.isProjectLocal &&
        !node.isPlumbing &&
        node.role !== "plumbing" &&
        node.role !== "external" &&
        node.role !== "step" &&
        (node.role === "theorem" || node.role === "lemma"),
    )
    .sort((a, b) => {
      if (a.prominence !== b.prominence) return b.prominence - a.prominence;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  if (localSemantic[0]) return proofShapeForNode(localSemantic[0], graph);
  const childSteps = members
    .filter((node) => node.role === "step")
    .sort(
      (a, b) =>
        (a.stepOrder ?? 0) - (b.stepOrder ?? 0) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
  return detectProofShape({
    statement: members.find((node) => node.role !== "external")?.statement ?? "",
    sourceSnippet: members
      .map((node) => node.sourceSnippet ?? "")
      .filter(Boolean)
      .join("\n"),
    childSteps,
  });
}
