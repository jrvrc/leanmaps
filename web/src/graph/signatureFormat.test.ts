import { describe, expect, it } from "vitest";
import {
  formatSignatureParts,
  isDefinitionSignatureParts,
  isTheoremSignatureParts,
  toSignatureView,
} from "./signatureFormat";
import type { DefinitionSignatureParts, TheoremSignatureParts } from "../types";

const THEOREM_PARTS: TheoremSignatureParts = {
  binders: ["(n : Nat)"],
  hypotheses: ["(h : n > 0)"],
  conclusion: "n + 1 > 0",
};

const DEFINITION_PARTS: DefinitionSignatureParts = {
  params: ["(n : Nat)"],
  returnType: "Nat",
  bodyPreview: "n + n",
};

describe("signatureParts formatting", () => {
  it("builds a structured Given/Proves view for theorems", () => {
    expect(isTheoremSignatureParts(THEOREM_PARTS)).toBe(true);
    expect(isDefinitionSignatureParts(THEOREM_PARTS)).toBe(false);
    const view = toSignatureView(THEOREM_PARTS);
    expect(view).toEqual({
      kind: "theorem",
      binders: ["(n : Nat)"],
      hypotheses: ["(h : n > 0)"],
      conclusion: "n + 1 > 0",
      given: ["(n : Nat)", "(h : n > 0)"],
      proves: "n + 1 > 0",
    });
    if (view?.kind === "theorem") {
      expect(view.given).toEqual([...view.binders, ...view.hypotheses]);
      expect(view.proves).toBe(view.conclusion);
    }
  });

  it("builds a params/return/body view for definitions", () => {
    expect(isDefinitionSignatureParts(DEFINITION_PARTS)).toBe(true);
    expect(toSignatureView(DEFINITION_PARTS)).toEqual({
      kind: "definition",
      params: ["(n : Nat)"],
      returnType: "Nat",
      bodyPreview: "n + n",
    });
    expect(toSignatureView({ params: [], returnType: "Nat" })).toEqual({
      kind: "definition",
      params: [],
      returnType: "Nat",
      bodyPreview: null,
    });
  });

  it("formats both signature shapes deterministically as one line", () => {
    expect(formatSignatureParts(THEOREM_PARTS)).toBe(
      "(n : Nat) (h : n > 0) ⊢ n + 1 > 0",
    );
    expect(formatSignatureParts(DEFINITION_PARTS)).toBe("(n : Nat) → Nat");
    expect(formatSignatureParts({ binders: [], hypotheses: [], conclusion: "True" })).toBe(
      "True",
    );
    expect(formatSignatureParts({ params: [], returnType: "Nat" })).toBe("Nat");
  });

  it("returns null/empty for missing or malformed signature parts", () => {
    expect(toSignatureView(undefined)).toBeNull();
    expect(toSignatureView(null)).toBeNull();
    expect(toSignatureView({ binders: [], hypotheses: [] } as unknown as TheoremSignatureParts)).toBeNull();
    expect(formatSignatureParts({} as TheoremSignatureParts)).toBe("");
  });
});
