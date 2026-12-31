import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProofStateDiff } from "../components/ProofStateDiff";
import type { GraphNode } from "../types";
import { buildStepDiffModel, formatGoalState, proofStateGoals } from "./proofDiff";

const STEP_NODE: GraphNode = {
  id: "Fixture.main_theorem#step:1",
  name: "have h : a + b = b + a := add_comm_local a b",
  role: "step",
  declarationKind: "step",
  module: "Fixture",
  isProjectLocal: true,
  source: { file: "Fixture.lean", startLine: 10, startColumn: 2, endLine: 10, endColumn: 48 },
  statement: "have h : a + b = b + a := add_comm_local a b",
  axioms: [],
  nonStandardAxioms: [],
  hasSorry: false,
  usesNativeDecide: false,
  isPlumbing: false,
  plumbingReason: null,
  prominence: 0,
  prominenceBreakdown: {
    dominatorSubtreeSize: 1,
    subtreeScore: 0,
    proofFanIn: 0,
    fanInScore: 0,
    localScore: 0,
    hiddenProofSize: 0,
    statementComplexity: 1,
    compressionRatio: 0,
  },
  isLandmark: false,
  parentDecl: "Fixture.main_theorem",
  stepKind: "have",
  stepOrder: 1,
  label: "have h : a + b = b + a := add_comm_local a b",
  stepName: "h",
  stateBefore: {
    goals: [
      {
        hypotheses: ["a : Nat", "b : Nat"],
        target: "a + b = b + a",
      },
    ],
  },
  stateAfter: {
    goals: [
      {
        hypotheses: ["a : Nat", "b : Nat", "h : a + b = b + a"],
        target: "a + b = b + a",
      },
    ],
  },
  stateDiff: {
    addedHypotheses: ["h : a + b = b + a"],
    removedHypotheses: ["tmp : Nat"],
    changedHypotheses: [
      {
        name: "old",
        before: "old : a = b",
        after: "old : a + 0 = b",
      },
    ],
    goalBefore: "⊢ a + b = b + a",
    goalAfter: "⊢ a + b = b + a",
  },
};

describe("L3 proof-state diff model", () => {
  it("formats goals and builds deterministic diff rows", () => {
    expect(
      formatGoalState({ caseName: "succ", hypotheses: ["k : Nat"], target: "k = k" }),
    ).toBe("case succ\nk : Nat\n⊢ k = k");
    expect(proofStateGoals(undefined)).toEqual(["no goals"]);
    expect(proofStateGoals({ goals: [] })).toEqual(["no goals"]);

    const model = buildStepDiffModel(STEP_NODE);
    expect(model).not.toBeNull();
    expect(model!.stepKind).toBe("have");
    expect(model!.stepName).toBe("h");
    expect(model!.rows.map((row) => row.tone)).toEqual(["added", "removed", "changed"]);
    expect(model!.rows[0]).toMatchObject({ tone: "added", text: "h : a + b = b + a" });
    expect(model!.rows[1]).toMatchObject({ tone: "removed", text: "tmp : Nat" });
    expect(model!.rows[2]).toMatchObject({
      tone: "changed",
      text: "old",
      before: "old : a = b",
      after: "old : a + 0 = b",
    });
    expect(model!.hasHypothesisChanges).toBe(true);
    expect(model!.goalsChanged).toBe(false);
  });

  it("renders crisp color-coded added/removed/changed rows and goal before/after", () => {
    const html = renderToStaticMarkup(createElement(ProofStateDiff, { node: STEP_NODE }));
    expect(html).toContain("step-diff");
    expect(html).toContain("diff-added");
    expect(html).toContain("diff-removed");
    expect(html).toContain("diff-changed");
    expect(html).toContain("+");
    expect(html).toContain("−");
    expect(html).toContain("~");
    expect(html).toContain("h : a + b = b + a");
    expect(html).toContain("tmp : Nat");
    expect(html).toContain("old : a = b");
    expect(html).toContain("old : a + 0 = b");
    expect(html).toContain("⊢ a + b = b + a");
    expect(html).toContain("Before");
    expect(html).toContain("After");
  });

  it("handles unchanged hypotheses and non-step nodes", () => {
    const unchanged = {
      ...STEP_NODE,
      stateDiff: {
        addedHypotheses: [],
        removedHypotheses: [],
        changedHypotheses: [],
        goalBefore: "⊢ P",
        goalAfter: "⊢ Q",
      },
    };
    const model = buildStepDiffModel(unchanged);
    expect(model!.rows).toEqual([]);
    expect(model!.hasHypothesisChanges).toBe(false);
    expect(model!.goalsChanged).toBe(true);
    const html = renderToStaticMarkup(createElement(ProofStateDiff, { node: unchanged }));
    expect(html).toContain("No hypothesis changes");

    expect(buildStepDiffModel({ ...STEP_NODE, role: "lemma", stateDiff: undefined })).toBeNull();
  });
});
