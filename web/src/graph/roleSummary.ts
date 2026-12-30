import type { GraphNode, NodeRole } from "../types";

export interface RoleSummaryInput {
  role: NodeRole;
  isLandmark: boolean;
  hasSorry: boolean;
  nonStandardAxioms: readonly string[];
  incomingCount: number;
  outgoingCount: number;
  /** Display names / ids of outgoing dependencies; sorted deterministically inside. */
  outgoingNames?: readonly string[];
  /** Member count when this declaration roots a chapter cluster, null otherwise. */
  chapterMemberCount?: number | null;
}

const ROLE_NOUNS: Record<NodeRole, string> = {
  theorem: "target theorem",
  lemma: "lemma",
  def: "definition",
  inductive: "inductive type",
  axiom: "axiom",
  sorry: "sorry placeholder",
  instance: "instance",
  plumbing: "plumbing helper",
  external: "external declaration",
  local: "declaration",
  step: "proof step",
};

function capitalizeFirst(text: string): string {
  if (text.length === 0) return text;
  return text[0]!.toUpperCase() + text.slice(1);
}

function pluralized(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

/**
 * Deterministic one-line plain-English role summary derived only from the
 * node's role/flags, edge counts, and chapter/landmark status. No LLM.
 */
export function buildRoleSummary(input: RoleSummaryInput): string {
  const noun = ROLE_NOUNS[input.role] ?? "declaration";
  const shared = input.incomingCount >= 2;
  const subject = shared ? `Shared ${noun}` : capitalizeFirst(noun);
  const usage =
    input.incomingCount === 0
      ? "not used by any node"
      : `used by ${pluralized(input.incomingCount, "node")}`;

  const names = [...new Set((input.outgoingNames ?? []).filter((name) => name.length > 0))].sort();
  let dependencies: string;
  if (input.outgoingCount === 0) {
    dependencies = "depends on nothing";
  } else if (names.length > 0) {
    const shown = names.slice(0, 3);
    const extra = Math.max(0, input.outgoingCount - shown.length);
    dependencies = `depends on ${shown.join(", ")}${extra > 0 ? ` +${extra} more` : ""}`;
  } else {
    dependencies = `depends on ${pluralized(input.outgoingCount, "node")}`;
  }

  const clauses = [`${subject} ${usage}`, dependencies];

  if (input.chapterMemberCount !== null && input.chapterMemberCount !== undefined) {
    clauses.push(`roots chapter (${pluralized(input.chapterMemberCount, "member")})`);
  }
  if (input.isLandmark) {
    clauses.push("landmark");
  }
  if (input.hasSorry) {
    clauses.push("contains sorry");
  }
  if (input.nonStandardAxioms.length > 0) {
    const axioms = [...new Set(input.nonStandardAxioms)].sort();
    clauses.push(`uses non-standard ${axioms.length === 1 ? "axiom" : "axioms"} ${axioms.join(", ")}`);
  }

  return clauses.join("; ");
}

/** Convenience wrapper deriving the fields available directly from a GraphNode. */
export function summarizeNode(
  node: Pick<GraphNode, "role" | "isLandmark" | "hasSorry" | "nonStandardAxioms">,
  edgeCounts: {
    incomingCount: number;
    outgoingCount: number;
    outgoingNames?: readonly string[];
  },
  chapterMemberCount: number | null = null,
): string {
  return buildRoleSummary({
    role: node.role,
    isLandmark: node.isLandmark,
    hasSorry: node.hasSorry,
    nonStandardAxioms: node.nonStandardAxioms,
    incomingCount: edgeCounts.incomingCount,
    outgoingCount: edgeCounts.outgoingCount,
    outgoingNames: edgeCounts.outgoingNames,
    chapterMemberCount,
  });
}
