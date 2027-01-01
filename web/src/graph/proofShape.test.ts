import { describe, expect, it } from "vitest";
import { BUNDLED_GRAPHS } from "../data";
import {
  PROOF_SHAPES,
  detectProofShape,
  proofShapeForCluster,
  proofShapeForNode,
} from "./proofShape";

describe("Proof-shape detection (proofShape.ts)", () => {
  it("classifies all six shapes from stepKind / tactics / statements", () => {
    expect(detectProofShape({ sourceSnippet: "induction n with | zero => rfl" }).kind).toBe(
      "induction",
    );
    expect(
      detectProofShape({ statement: "¬ ∃ a b : Nat, b ≠ 0 ∧ a * a = 2 * (b * b)" }).kind,
    ).toBe("contradiction");
    expect(detectProofShape({ sourceSnippet: "by_contra h; exact h" }).kind).toBe(
      "contradiction",
    );
    expect(detectProofShape({ stepKind: "cases", statement: "P ∨ Q" }).kind).toBe("cases");
    expect(detectProofShape({ sourceSnippet: "rcases h with ⟨a, b⟩" }).kind).toBe("cases");
    expect(
      detectProofShape({ sourceSnippet: "calc\n a = b := h1\n _ = c := h2" }).kind,
    ).toBe("calc");
    expect(detectProofShape({ sourceSnippet: "  omega" }).kind).toBe("automation");
    expect(detectProofShape({ sourceSnippet: "  simp [h]" }).kind).toBe("automation");
    expect(detectProofShape({ sourceSnippet: "  native_decide" }).kind).toBe("automation");
    expect(detectProofShape({ statement: "True", sourceSnippet: "exact trivial" }).kind).toBe(
      "direct",
    );
  });

  it("uses the required plain-English descriptions", () => {
    expect(PROOF_SHAPES.induction.description).toBe(
      "Domino proof: prove the start, then prove each step unlocks the next",
    );
    expect(PROOF_SHAPES.contradiction.description).toBe(
      "Assume the opposite, hit an impossible result, so the original claim must be true",
    );
    expect(PROOF_SHAPES.cases.description).toBe(
      "Split into all possible situations and check each one",
    );
    expect(PROOF_SHAPES.calc.description).toBe(
      "Chain of equalities: transform step by step",
    );
    expect(PROOF_SHAPES.automation.description).toBe(
      "Routine step checked automatically",
    );
    expect(PROOF_SHAPES.direct.description).toBe("Direct step from earlier results");
  });

  it("classifies real bundled declarations and steps deterministically", () => {
    const sqrt2 = BUNDLED_GRAPHS.sqrt2_irrational;
    const target = sqrt2.nodes.find((node) => node.id === "Sqrt2.irrational_sqrt_two")!;
    expect(proofShapeForNode(target, sqrt2).kind).toBe("contradiction");
    const inductionLemma = sqrt2.nodes.find((node) => node.id === "Sqrt2.no_sqrt_two_aux")!;
    expect(proofShapeForNode(inductionLemma, sqrt2).kind).toBe("induction");
    const casesLemma = sqrt2.nodes.find((node) => node.id === "Sqrt2.even_or_odd")!;
    expect(proofShapeForNode(casesLemma, sqrt2).kind).toBe("cases");
    const omegaStep = sqrt2.nodes.find(
      (node) => node.role === "step" && (node.sourceSnippet ?? "").includes("omega"),
    );
    if (omegaStep) expect(proofShapeForNode(omegaStep, sqrt2).kind).toBe("automation");

    const main = BUNDLED_GRAPHS.main_theorem;
    const calcLemma = main.nodes.find((node) => node.id === "Fixture.twice_add")!;
    expect(proofShapeForNode(calcLemma, main).kind).toBe("calc");

    const cluster = sqrt2.clusters.find((item) => item.rootId === "Sqrt2.no_sqrt_two_aux")!;
    const nodeMap = new Map(sqrt2.nodes.map((node) => [node.id, node]));
    expect(proofShapeForCluster(cluster, nodeMap, sqrt2).kind).toBe("induction");

    const first = BUNDLED_GRAPHS.sqrt2_irrational.nodes.map((node) =>
      proofShapeForNode(node, sqrt2).kind,
    );
    const second = BUNDLED_GRAPHS.sqrt2_irrational.nodes.map((node) =>
      proofShapeForNode(node, sqrt2).kind,
    );
    expect(second).toEqual(first);
  });
});
