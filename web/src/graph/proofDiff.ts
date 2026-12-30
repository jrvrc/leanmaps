import type { GraphNode, GoalState, HypothesisChange, ProofState } from "../types";

export type StepDiffTone = "added" | "removed" | "changed";

export interface StepDiffRow {
  tone: StepDiffTone;
  key: string;
  text: string;
  before?: string;
  after?: string;
}

export interface StepDiffModel {
  stepKind: string;
  label: string;
  stepName: string | null;
  parentDecl: string | null;
  stepOrder: number | null;
  goalBefore: string;
  goalAfter: string;
  goalsChanged: boolean;
  added: string[];
  removed: string[];
  changed: HypothesisChange[];
  rows: StepDiffRow[];
  hasHypothesisChanges: boolean;
  beforeGoals: string[];
  afterGoals: string[];
}

export function formatGoalState(goal: GoalState): string {
  const lines: string[] = [];
  if (goal.caseName) lines.push(`case ${goal.caseName}`);
  for (const hypothesis of goal.hypotheses) lines.push(hypothesis);
  lines.push(`⊢ ${goal.target}`);
  return lines.join("\n");
}

export function proofStateGoals(state: ProofState | undefined): string[] {
  if (!state || state.goals.length === 0) return ["no goals"];
  return state.goals.map(formatGoalState);
}

/** Pure, render-ready model for a step node's before/after proof-state diff. */
export function buildStepDiffModel(
  node: Pick<
    GraphNode,
    | "role"
    | "label"
    | "name"
    | "stepKind"
    | "stepName"
    | "stepOrder"
    | "parentDecl"
    | "stateBefore"
    | "stateAfter"
    | "stateDiff"
  >,
): StepDiffModel | null {
  if (node.role !== "step" || !node.stateDiff) return null;
  const diff = node.stateDiff;
  const added = [...diff.addedHypotheses].sort();
  const removed = [...diff.removedHypotheses].sort();
  const changed = [...diff.changedHypotheses].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  const rows: StepDiffRow[] = [
    ...added.map((text) => ({ tone: "added" as const, key: `added:${text}`, text })),
    ...removed.map((text) => ({ tone: "removed" as const, key: `removed:${text}`, text })),
    ...changed.map((change) => ({
      tone: "changed" as const,
      key: `changed:${change.name}`,
      text: change.name,
      before: change.before,
      after: change.after,
    })),
  ];
  return {
    stepKind: node.stepKind ?? "tactic",
    label: node.label ?? node.name,
    stepName: node.stepName ?? null,
    parentDecl: node.parentDecl ?? null,
    stepOrder: node.stepOrder ?? null,
    goalBefore: diff.goalBefore,
    goalAfter: diff.goalAfter,
    goalsChanged: diff.goalBefore !== diff.goalAfter,
    added,
    removed,
    changed,
    rows,
    hasHypothesisChanges: rows.length > 0,
    beforeGoals: proofStateGoals(node.stateBefore),
    afterGoals: proofStateGoals(node.stateAfter),
  };
}
